export const runtime = "nodejs";
import { fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { loadProfile } from "@/lib/db-profiles";
import { logAdminAudit } from "@/lib/activity-log";
import {
  compareColumns,
  countRows,
  ensureTargetTable,
  insertChunk,
  isSafeIdentifier,
  listTables,
  readChunk,
  tableColumns,
  tableExists,
  type ColumnInfo,
  type Row,
} from "@/lib/multi-db";

export const dynamic = "force-dynamic";

/**
 * /api/admin/migrations — the table-level migration engine behind the
 * "Databases & Migrations" studio.
 *
 *  GET  ?from=<id>&to=<id>
 *        → every table in FROM with row + column counts, size, and whether it
 *          already exists in TO (+ how many columns are missing there).
 *
 *  POST { op: "preview", from, to, tables: [] }
 *        → per-table schema match (common / missing columns) + row counts.
 *
 *  POST { op: "run", from, to, table, offset, limit }
 *        → copies ONE chunk of ONE table (idempotent, non-destructive) and
 *          reports `done` so the client can loop. One chunk per request keeps
 *          every call far below any Edge/HTTP timeout → no 504s.
 *
 * All answers are JSON. Timeouts return `{ ok:false, error }` with HTTP 200 so
 * the browser never shows a gateway error page mid-migration.
 */

const jsonOk = (body: Record<string, unknown>) => new Response(JSON.stringify({ ok: true, ...body }), {
  status: 200,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

const jsonFail = (error: string, status = 400) => fail(error, status);

async function resolvePair(body: Record<string, unknown>) {
  const fromId = Number(body.from ?? 0);
  const toId = Number(body.to ?? 0);
  if (!Number.isInteger(fromId) || fromId <= 0) return { error: "Select a FROM database" as string };
  if (!Number.isInteger(toId) || toId <= 0) return { error: "Select a TO database" as string };
  if (fromId === toId) return { error: "FROM and TO must be two different databases" as string };
  const [from, to] = await Promise.all([loadProfile(fromId), loadProfile(toId)]);
  if (!from) return { error: "FROM database profile not found" as string };
  if (!to) return { error: "TO database profile not found" as string };
  if (!from.url) return { error: "FROM database has no connection URL (check its env var)" as string };
  if (!to.url) return { error: "TO database has no connection URL (check its env var)" as string };
  return { from, to };
}

export async function GET(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return jsonFail("Only an Admin can use the migration studio", 403);
    await ensureTables();

    const url = new URL(request.url);
    const fromId = Number(url.searchParams.get("from") ?? 0);
    const toId = Number(url.searchParams.get("to") ?? 0);
    if (!Number.isInteger(fromId) || fromId <= 0) return jsonFail("Select a FROM database", 422);

    const from = await loadProfile(fromId);
    if (!from) return jsonFail("FROM database profile not found", 404);
    if (!from.url) return jsonFail("This database profile has no connection URL — check the env var name", 422);
    const to = toId && toId !== fromId ? await loadProfile(toId) : null;

    const tables = await listTables(from);

    // Which of them already exist in TO (and how complete are they)?
    let targetTables = new Set<string>();
    let targetColumns = new Map<string, ColumnInfo[]>();
    if (to?.url) {
      try {
        const toList = await listTables(to);
        targetTables = new Set(toList.map((t) => t.name));
        for (const t of toList) {
          if (!tables.some((s) => s.name === t.name)) continue;
          targetColumns.set(t.name, await tableColumns(to, t.name).catch(() => []));
        }
      } catch {
        /* target unreachable — the picker still works, only the sync badges are unknown */
      }
    }

    const annotated = tables.map((t) => {
      const exists = targetTables.has(t.name);
      const tc = targetColumns.get(t.name);
      return {
        ...t,
        existsInTarget: to?.url ? exists : null,
        targetColumns: tc?.length ?? null,
      };
    });

    return ok({
      ok: true,
      from: { id: from.id, nickname: from.nickname, engine: from.engine },
      to: to ? { id: to.id, nickname: to.nickname, engine: to.engine } : null,
      tables: annotated,
    });
  } catch (error) {
    if (error instanceof Error && /timed out/i.test(error.message)) {
      return jsonOk({ error: error.message });
    }
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return jsonFail("Only an Admin can run migrations", 403);
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const op = String(body.op ?? "");
    const pair = await resolvePair(body);
    if ("error" in pair) return jsonFail(pair.error as string, 422);
    const { from, to } = pair;

    /* ------------------------------ preview ------------------------------ */
    if (op === "preview") {
      const wanted = Array.isArray(body.tables) ? body.tables.map((t) => String(t)) : [];
      if (wanted.length === 0) return jsonFail("Select at least one table to preview", 422);

      const items: Array<Record<string, unknown>> = [];
      for (const table of wanted.slice(0, 60)) {
        if (!isSafeIdentifier(table)) {
          items.push({ table, error: "Unsupported table name" });
          continue;
        }
        try {
          const [sourceColumns, rows] = await Promise.all([
            tableColumns(from, table),
            countRows(from, table).catch(() => null),
          ]);
          const exists = await tableExists(to, table);
          const targetColumns = exists ? await tableColumns(to, table) : [];
          const cmp = exists
            ? compareColumns(sourceColumns, targetColumns)
            : { common: sourceColumns.map((c) => c.name), missingInTarget: sourceColumns.map((c) => c.name), extraInTarget: [] };
          items.push({
            table,
            rowCount: rows,
            sourceColumns: sourceColumns.length,
            targetExists: exists,
            targetColumns: targetColumns.length,
            copyColumns: cmp.common.length,
            columnsToCopy: cmp.common,
            missingInTarget: cmp.missingInTarget,
            extraInTarget: cmp.extraInTarget,
            willCreateTable: !exists,
            schemaMatch: exists ? cmp.missingInTarget.length === 0 && cmp.common.length === sourceColumns.length : false,
          });
        } catch (e) {
          items.push({ table, error: e instanceof Error ? e.message : "Preview failed" });
        }
      }
      return ok({ ok: true, from: from.nickname, to: to.nickname, items });
    }

    /* -------------------------------- run -------------------------------- */
    if (op === "run") {
      const table = String(body.table ?? "");
      if (!isSafeIdentifier(table)) return jsonFail("Unsupported table name", 422);
      const offset = Math.max(0, Number(body.offset ?? 0));
      const limit = Math.min(Math.max(1, Number(body.limit ?? 250)), 500);

      // One chunk: read from source, ensure the target table exists, insert.
      let rows: Row[] = [];
      let sourceColumns: ColumnInfo[] = [];
      let total = 0;
      try {
        [sourceColumns, total] = await Promise.all([tableColumns(from, table), countRows(from, table)]);
        rows = await readChunk(from, table, offset, limit);
      } catch (e) {
        const message = e instanceof Error ? e.message : "Could not read the source table";
        return jsonOk({ error: `Source read failed for "${table}": ${message}` });
      }

      let targetColumns: ColumnInfo[] = [];
      try {
        const exists = await tableExists(to, table);
        if (!exists) await ensureTargetTable(to, table, sourceColumns);
        targetColumns = await tableColumns(to, table);
      } catch (e) {
        const message = e instanceof Error ? e.message : "Could not prepare the target table";
        return jsonOk({ error: `Target prepare failed for "${table}": ${message}` });
      }

      const cmp = compareColumns(sourceColumns, targetColumns);
      const columns = cmp.common;
      const types = new Map(targetColumns.map((c) => [c.name, c.type]));

      let copied = 0;
      let skipped = 0;
      try {
        if (rows.length > 0) {
          const res = await insertChunk(to, table, columns, types, rows);
          copied = res.rowsCopied;
          skipped = res.skipped;
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : "Insert failed";
        return jsonOk({ error: `Write failed for "${table}" at offset ${offset}: ${message}` });
      }

      const processed = offset + rows.length;
      const done = rows.length < limit || processed >= total;

      // Audit the completed table copy directly to Turso (non-blocking).
      if (done) {
        void logAdminAudit({
          admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
          action: "DB_TABLE_MIGRATED",
          targetType: "database_table",
          targetId: `${from.nickname} → ${to.nickname} · ${table}`,
          detail: `Migrated table "${table}" from ${from.nickname} (${from.engine}) to ${to.nickname} (${to.engine}) — ${total} rows, ${cmp.missingInTarget.length} column(s) not present in target`,
          meta: { from: from.nickname, to: to.nickname, table, totalRows: total, copiedColumns: columns.length, skippedColumns: cmp.missingInTarget },
          request,
        }).catch(() => undefined);
      }

      return jsonOk({
        table,
        processed,
        total,
        done,
        copied,
        skipped,
        columnsCopied: columns.length,
        skippedColumns: cmp.missingInTarget,
      });
    }

    return jsonFail("Unsupported operation", 422);
  } catch (error) {
    if (error instanceof Error && /timed out/i.test(error.message)) {
      return jsonOk({ error: error.message });
    }
    return handleError(error);
  }
}

/** PUT behaves exactly like POST (no 405 for a mis-configured client). */
export const PUT = POST;

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function PATCH(req: Request) {
  return methodNotAllowed(["GET", "POST", "PUT"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "POST", "PUT"], req?.method);
}
