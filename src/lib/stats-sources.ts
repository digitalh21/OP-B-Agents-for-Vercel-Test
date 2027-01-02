import { db } from "@/db";
import { countDistinct, countRecent, countRows } from "@/lib/db-dialect";
import { tursoConfigured, tursoQuery } from "@/lib/turso";

/**
 * stats-sources.ts — count helpers for the Admin Control Panel that cannot take the
 * panel down.
 *
 * The failure this replaces: one Postgres statement
 *
 *   with all_events as (
 *     select action, created_at from audit_logs
 *     union all select action, created_at from admin_audit_logs
 *     union all select action, created_at from profile_activity_logs
 *   ) select count(*)::int, … , (select count(*)::int from admin_audit_logs), …
 *
 * Because the CTE and the sub-selects are a single statement, ONE missing or unreadable
 * table aborts the whole query and every stats card in the panel shows an error — even the
 * ones for tables that exist. It also ignored where the rows actually live now: helpdesk
 * tickets, ticket messages, audit, admin-audit and profile-activity events are written
 * straight to Turso (see src/lib/turso-audit.ts and src/lib/api.ts), so Postgres counts
 * are historical, not authoritative.
 *
 * Rules applied here:
 *   • every table is counted in its OWN query, inside its own try/catch;
 *   • a Postgres table that is missing/denied falls back to its Turso mirror;
 *   • if neither source answers, the count is 0 and the reason is reported, never thrown;
 *   • `sources` tells the UI where each number came from, so a Turso-backed figure is not
 *     mistaken for a Supabase one.
 */

export type StatName =
  | "tickets"
  | "ticket_messages"
  | "audit_logs"
  | "admin_audit_logs"
  | "profile_activity_logs";

export type StatResult = {
  count: number;
  source: "supabase" | "turso" | "none";
  error?: string;
};

/** Postgres table -> Turso mirror used when the Supabase read fails (null = no mirror). */
const TURSO_MIRROR: Record<StatName, string | null> = {
  tickets: "turso_support_tickets",
  ticket_messages: "turso_support_messages",
  audit_logs: "turso_audit_logs",
  admin_audit_logs: "turso_audit_logs",
  profile_activity_logs: "turso_audit_logs",
};

/** Turso mirrors hold several logical sources in one table; this splits them again. */
const TURSO_FILTER: Partial<Record<StatName, string>> = {
  admin_audit_logs: "source = 'admin_audit_logs'",
  profile_activity_logs: "source = 'profile_activity_logs'",
  audit_logs: "source = 'audit_logs'",
};

const ident = (name: string) => `"${name.replace(/[^a-z0-9_]/gi, "")}"`;

/**
 * Count via the dialect layer: works on Postgres (Supabase) and on SQLite, and never
 * throws — a missing table or a denied role yields source "none" so the caller can
 * fall back to the Turso mirror instead of failing the panel card.
 */
async function countInPostgres(table: StatName): Promise<StatResult> {
  try {
    const n = await countRows(table);
    return { count: n, source: "supabase" };
  } catch (e) {
    return { count: 0, source: "none", error: e instanceof Error ? e.message : String(e) };
  }
}
async function countInTurso(table: StatName): Promise<StatResult> {
  const mirror = TURSO_MIRROR[table];
  if (!mirror || !tursoConfigured()) return { count: 0, source: "none" };
  try {
    const filter = TURSO_FILTER[table];
    const statement = filter
      ? `select count(*) as n from ${mirror} where ${filter}`
      : `select count(*) as n from ${mirror}`;
    const rs = await tursoQuery(statement, 4_000);
    const raw = rs.rows[0]?.["n"];
    const n = typeof raw === "number" ? raw : Number(raw ?? 0);
    return { count: Number.isFinite(n) ? n : 0, source: Number.isFinite(n) ? "turso" : "none" };
  } catch (e) {
    return { count: 0, source: "none", error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Count one stats table. Postgres first (system of record for the ledger after the
 * Turso -> Supabase backfill), Turso mirror as fallback, 0 with a reason as last resort.
 */
export async function statCount(table: StatName): Promise<StatResult> {
  const pg = await countInPostgres(table);
  if (pg.source === "supabase") return pg;
  const turso = await countInTurso(table);
  if (turso.source === "turso") return turso;
  return { count: 0, source: "none", error: pg.error ?? turso.error };
}

export type PanelStats = {
  counts: Record<StatName, number>;
  sources: Record<StatName, StatResult["source"]>;
  errors: Partial<Record<StatName, string>>;
  ok: true;
};

/** All five tables in parallel; a failure of one never affects the others. */
export async function panelStats(): Promise<PanelStats> {
  const names: StatName[] = [
    "tickets",
    "ticket_messages",
    "audit_logs",
    "admin_audit_logs",
    "profile_activity_logs",
  ];
  const settled = await Promise.all(names.map((n) => statCount(n)));
  const counts = {} as Record<StatName, number>;
  const sources = {} as Record<StatName, StatResult["source"]>;
  const errors: Partial<Record<StatName, string>> = {};
  names.forEach((n, i) => {
    counts[n] = settled[i].count;
    sources[n] = settled[i].source;
    if (settled[i].error) errors[n] = settled[i].error as string;
  });
  return { counts, sources, errors, ok: true };
}

/**
 * Audit totals assembled from independent per-table reads instead of one union query.
 * `today` and `action_types` degrade to per-table best effort; a missing table contributes
 * nothing rather than failing everything.
 */
export async function auditTotals(): Promise<{
  total: number;
  today: number;
  actionTypes: number;
  adminTotal: number;
  profileTotal: number;
  sources: Record<StatName, StatResult["source"]>;
}> {
  const stats = await panelStats();
  // One probe per table, through the dialect layer: Postgres gets `now() - interval`,
  // SQLite gets datetime('now', …), and a missing ledger or a denied role yields 0
  // instead of throwing "Failed query" and blanking every card at once.
  const today = await Promise.all(
    (["audit_logs", "admin_audit_logs", "profile_activity_logs"] as StatName[]).map((tbl) =>
      countRecent(tbl, "created_at", 24),
    ),
  );
  const actionTypes = await countDistinct("audit_logs", "action");
  return {
    total: stats.counts.audit_logs + stats.counts.admin_audit_logs + stats.counts.profile_activity_logs,
    today: today.reduce((a, b) => a + b, 0),
    actionTypes,
    adminTotal: stats.counts.admin_audit_logs,
    profileTotal: stats.counts.profile_activity_logs,
    sources: stats.sources,
  };
}
