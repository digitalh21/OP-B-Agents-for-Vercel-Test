export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { ok, handleError } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { tursoConfigured, tursoQuery } from "@/lib/turso";
import { mirrorAuditToPostgres, mirrorMessageToPostgres, mirrorTicketToPostgres } from "@/lib/mirror";

/**
 * POST /api/internal/pg/turso-sync — the Node side of Admin → "Sync Turso → Supabase".
 *
 * The helpdesk and audit ledgers were moved to Turso first, so the Supabase tables (created
 * later, or written before dual-write existed) are missing history. This reads each Turso
 * table in bounded pages and replays the rows through the idempotent upserts in
 * src/lib/mirror.ts. Re-running is always safe: ON CONFLICT DO UPDATE keeps the newer copy
 * and never duplicates; nothing is deleted from either store.
 *
 * Each table is isolated: one failing table is reported in the response while the others
 * still sync, and the route returns JSON { ok, read, written, failed, tables } even on a
 * partial failure.
 */
type Row = Record<string, unknown>;

const BATCH = 200;
/** Bound per table so one call always returns inside a serverless timeout. */
const MAX_ROWS = 1_000;
const CONCURRENCY = 10;
const MAX_PAGES = 50;

async function readTurso(table: string): Promise<Row[]> {
  const rows: Row[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const rs = await tursoQuery(
      "select * from " + table + " order by rowid limit " + BATCH + " offset " + offset,
      8_000,
    );
    const chunk = rs.rows as Row[];
    rows.push(...chunk.slice(0, Math.max(0, MAX_ROWS - rows.length)));
    if (chunk.length < BATCH || rows.length >= MAX_ROWS) break;
    offset += BATCH;
  }
  return rows;
}


async function syncTable(
  name: string,
  write: (row: Row) => Promise<{ ok: boolean; error?: string }>,
): Promise<{ read: number; written: number; failed: number; error?: string }> {
  const out = { read: 0, written: 0, failed: 0, sample_error: undefined as string | undefined } as {
    read: number;
    written: number;
    failed: number;
    error?: string;
    sample_error?: string;
  };
  try {
    const rows = await readTurso(name);
    out.read = rows.length;
    // Bounded concurrency: a remote Supabase costs a round trip per upsert, so a purely
    // serial replay of 1,000 rows would blow the function timeout. Results are counted only.
    for (let i = 0; i < rows.length; i += CONCURRENCY) {
      const slice = rows.slice(i, i + CONCURRENCY);
      const settled = await Promise.all(slice.map((row) => write(row).catch((e: unknown) => ({ ok: false, error: String(e) }))));
      for (const r of settled) {
        if (r.ok) out.written += 1;
        else {
          out.failed += 1;
          // Surface WHY, once — an Admin reading the card should not have to guess.
          if (!out.sample_error && r.error) out.sample_error = String(r.error).slice(0, 180);
        }
      }
    }
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

export async function POST() {
  try {
    await requireStaff();
    if (!tursoConfigured()) {
      return ok({ ok: false, error: "Turso is not configured (TURSO_DATABASE_URL / TURSO_AUTH_TOKEN)", tables: {} });
    }

    const tables: Record<string, { read: number; written: number; failed: number; error?: string }> = {};
    tables.turso_audit_logs = await syncTable("turso_audit_logs", (r) => mirrorAuditToPostgres(r));
    tables.turso_support_tickets = await syncTable("turso_support_tickets", (r) => mirrorTicketToPostgres(r));
    tables.turso_support_messages = await syncTable("turso_support_messages", (r) => mirrorMessageToPostgres(r));

    const totals = Object.values(tables).reduce(
      (a, t) => ({ read: a.read + t.read, written: a.written + t.written, failed: a.failed + t.failed }),
      { read: 0, written: 0, failed: 0 },
    );
    return ok({ ok: true, ...totals, tables, syncedAt: new Date().toISOString() });
  } catch (error) {
    return handleError(error);
  }
}

export const GET = POST;

