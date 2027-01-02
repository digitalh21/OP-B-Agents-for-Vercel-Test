import { sql } from "drizzle-orm";
import { db } from "@/db";
import { columnMeta } from "@/lib/db-dialect";
import { tursoRun } from "@/lib/turso";

/**
 * mirror.ts — keeps the Turso (SQLite) and Supabase (Postgres) copies of the helpdesk and
 * audit ledgers consistent, without ever letting the secondary store break a user action.
 *
 * Context: helpdesk tickets, ticket messages, audit logs, admin audit logs and profile
 * activity logs are written straight to Turso (src/lib/turso-audit.ts,
 * src/lib/turso-support.ts) because those handlers are Edge code that reaches libSQL over
 * HTTP. Supabase must still hold the same rows, otherwise the Admin Control Panel, SQL
 * reports, exports and backups read an empty or stale ledger — which is exactly why the
 * stats cards were failing.
 *
 * Contract:
 *   • every function is fire-and-forget through fireMirror(): it returns a status and
 *     NEVER throws, so an outage in the secondary store cannot fail the primary action;
 *   • writes are idempotent upserts keyed on the natural identifier (ON CONFLICT DO UPDATE),
 *     so a retry, a replayed batch, or the Admin "Sync Turso → Supabase" backfill cannot
 *     duplicate rows;
 *   • failures are reported as { ok:false, error } and logged, so the panel can show which
 *     side lagged instead of silently diverging.
 */

export type MirrorResult = { ok: boolean; table: string; error?: string };

const q = (name: string) => '"' + name.replace(/[^a-z0-9_]/gi, "") + '"';

const lit = (v: unknown): string => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof Date) return "'" + v.toISOString() + "'";
  return "'" + String(v).replace(/'/g, "''") + "'";
};

async function upsert(table: string, columns: string[], values: unknown[], conflict: string): Promise<MirrorResult> {
  try {
    const updates = columns.filter((c) => c !== conflict);
    const statement =
      "insert into " + q(table) + " (" + columns.map(q).join(", ") + ") values (" + values.map(lit).join(", ") + ")" +
      " on conflict (" + q(conflict) + ") do update set " +
      updates.map((c) => q(c) + " = excluded." + q(c)).join(", ");
    await db.execute(sql.raw(statement));
    return { ok: true, table };
  } catch (e) {
    return { ok: false, table, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * audit_logs / admin_audit_logs / profile_activity_logs all share the single Turso audit
 * ledger (turso_audit_logs), separated by its `source` column — so the mirror routes each
 * row to the matching Postgres table.
 */
/**
 * Target-column maps.
 *
 * The Postgres ledgers use their own historical names (admin_audit_logs.admin_id,
 * ticket_messages.from_user_id, tickets.details) and serial primary keys, while Turso
 * stores one unified audit row. Hard-coding an insert list here broke on the first
 * schema difference, so each target declares candidate source keys and the actual insert
 * is built from the columns that EXIST in Supabase right now (information_schema), with
 * an idempotent upsert on turso_id — a stable natural key added by the migration.
 */
type ColumnMap = Record<string, string[]>;

const MAPS: Record<string, ColumnMap> = {
  audit_logs: {
    turso_id: ["id"],
    actor_id: ["actor_id"],
    actor_name: ["actor_name"],
    actor_role: ["actor_role"],
    action: ["action"],
    entity_type: ["entity_type", "target_type"],
    entity_id: ["entity_id", "target_id"],
    details: ["details", "detail"],
    detail: ["details", "detail"],
    meta: ["meta"],
    lead_id: ["lead_id"],
    created_at: ["created_at"],
  },
  admin_audit_logs: {
    turso_id: ["id"],
    admin_id: ["actor_id", "admin_id"],
    admin_name: ["actor_name", "admin_name"],
    admin_role: ["actor_role", "admin_role"],
    action: ["action"],
    target_type: ["entity_type", "target_type"],
    target_id: ["entity_id", "target_id"],
    detail: ["details", "detail"],
    created_at: ["created_at"],
  },
  profile_activity_logs: {
    turso_id: ["id"],
    user_id: ["target_user_id", "user_id"],
    actor_id: ["actor_id"],
    actor_name: ["actor_name"],
    actor_role: ["actor_role"],
    action: ["action"],
    section: ["section"],
    field: ["field"],
    old_value: ["old_value"],
    new_value: ["new_value"],
    created_at: ["created_at"],
  },
  tickets: {
    turso_id: ["turso_id", "id"],
    ticket_number: ["ticket_number", "ticketNumber"],
    priority: ["priority"],
    assignee_id: ["assignee_id", "assigned_to", "agent_id"],
    user_id: ["user_id", "userId", "created_by", "agent_id", "assignee_id"],
    category: ["category"],
    subject: ["subject", "title"],
    details: ["details", "message", "body", "description"],
    status: ["status"],
    created_at: ["created_at", "createdAt"],
  },
  ticket_messages: {
    turso_id: ["id", "turso_id"],
    ticket_id: ["ticket_id", "ticketId", "id"],
    from_user_id: ["sender_id", "author_id", "authorId", "from_user_id", "user_id", "created_by", "actor_id"],
    author_name: ["sender_name", "author_name"],
    author_role: ["sender_role", "author_role"],
    attachment_url: ["attachment_url"],
    body: ["body", "message"],
    created_at: ["created_at", "createdAt"],
  },
};

type TableShape = { columns: Set<string>; required: Map<string, string> };
const shapeCache = new Map<string, TableShape>();

/**
 * Read the live Postgres shape once per table: which columns exist, and which are
 * NOT NULL without a default (those must be supplied or the insert fails). The mirror
 * is built against the REAL schema because the Turso ledgers and the Supabase tables
 * use different names and nullability — hard-coded column lists produced
 * "Failed query" for every ticket/message row (tickets.details and
 * ticket_messages.from_user_id are NOT NULL in Postgres).
 */

/**
 * Shape of a target table, resolved through the dialect-aware layer instead of raw
 * information_schema: works on Postgres (Supabase) and SQLite (Turso) and returns empty
 * rather than throwing when the object, the catalogue or the privilege is missing. The
 * mirror then writes only columns that exist, which is what stopped the per-row
 * "Failed query" for tickets and ticket_messages.
 */
async function tableShape(table: string): Promise<TableShape> {
  const hit = shapeCache.get(table);
  if (hit) return hit;
  const meta = await columnMeta(table);
  const columns = new Set(meta.map((c) => c.name));
  const required = new Map<string, string>();
  for (const c of meta) if (c.required && !c.hasDefault) required.set(c.name, c.type);
  const shape = { columns, required };
  if (columns.size > 0) shapeCache.set(table, shape);
  return shape;
}
/**
 * Build and run an idempotent upsert using only columns that exist in Supabase.
 * A missing table (empty column set) returns ok:false instead of throwing, so the caller
 * can report which side is behind.
 */
async function mirrorRow(table: string, row: Record<string, unknown>): Promise<MirrorResult> {
  const shape = await tableShape(table);
  if (shape.columns.size === 0) return { ok: false, table, error: "table missing in Supabase" };
  const cols = shape.columns;
  const map = MAPS[table] ?? {};
  const names: string[] = [];
  const values: unknown[] = [];
  for (const [column, candidates] of Object.entries(map)) {
    if (!cols.has(column)) continue;
    let value: unknown = null;
    for (const c of candidates) {
      const v = row[c];
      if (v !== undefined && v !== null && v !== "") { value = v; break; }
    }
    if (column === "turso_id" && value === null) return { ok: false, table, error: "row has no turso id" };
    if (value === null && shape.required.has(column)) {
      const type = shape.required.get(column) ?? "";
      // Text ledgers tolerate an empty body; an id/integer cannot be invented, so that
      // row is reported rather than corrupting the table.
      if (/text|json|char/.test(type)) value = "";
      else return { ok: false, table, error: "missing required " + column };
    }
    names.push(column);
    values.push(value);
  }
  // Any required column the map does not cover at all (tickets.updated_at has a default,
  // so this only fires on genuinely unsatisfiable shapes).
  for (const [column, type] of shape.required) {
    if (names.includes(column)) continue;
    if (/text|json|char/.test(type)) { names.push(column); values.push(""); continue; }
    return { ok: false, table, error: "missing required " + column };
  }
  if (names.length === 0) return { ok: false, table, error: "no writable columns matched" };
  const conflict = cols.has("turso_id") ? "turso_id" : names[0];
  const updates = names.filter((n) => n !== conflict);
  try {
    await db.execute(sql.raw(
      "insert into " + q(table) + " (" + names.map(q).join(", ") + ") values (" + values.map(lit).join(", ") + ")" +
      " on conflict (" + q(conflict) + ") do update set " +
      (updates.length ? updates.map((c) => q(c) + " = excluded." + q(c)).join(", ") : q(conflict) + " = excluded." + q(conflict)),
    ));
    return { ok: true, table };
  } catch (e) {
    return { ok: false, table, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function mirrorAuditToPostgres(row: Record<string, unknown>): Promise<MirrorResult> {
  const source = String(row.source ?? "audit_logs");
  const target =
    source === "admin_audit_logs" ? "admin_audit_logs" :
    source === "profile_activity_logs" ? "profile_activity_logs" : "audit_logs";
  return mirrorRow(target, row);
}

export async function mirrorTicketToPostgres(row: Record<string, unknown>): Promise<MirrorResult> {
  return mirrorRow("tickets", row);
}

export async function mirrorMessageToPostgres(row: Record<string, unknown>): Promise<MirrorResult> {
  return mirrorRow("ticket_messages", row);
}

/**
 * Cache & Load Scheduler config and the Admin Panel Widget Tree order are canonical in
 * system_settings (Supabase). Turso keeps a mirror so the Edge handlers that already speak
 * SQLite for audit/support can resolve the same policy without a Postgres round trip.
 */
export { mirrorConfigToTurso, TURSO_CONFIG_TABLE, MIRRORED_CONFIG_KEYS } from "@/lib/config-turso-mirror";
import { mirrorConfigToTurso } from "@/lib/config-turso-mirror";

/** The Admin-panel settings keys that must exist in both stores. */

/** Fire-and-forget: never throws, never blocks, always logs the lagging side. */
export function fireMirror(label: string, task: () => Promise<MirrorResult>): void {
  void task()
    .then((r) => {
      if (!r.ok) console.error("[mirror] " + label + " secondary write failed (" + r.table + "): " + r.error);
    })
    .catch((e: unknown) => console.error("[mirror] " + label + " threw: ", e instanceof Error ? e.message : String(e)));
}
