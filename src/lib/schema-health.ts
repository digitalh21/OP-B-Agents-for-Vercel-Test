/**
 * Database schema & table health (Node runtime).
 *
 * Read-only verification used by the Admin Control Panel checklist:
 *   • Supabase — required tables/columns/triggers and the settings keys, so an
 *     admin can see at a glance whether the idempotent bootstrap has run.
 *   • Turso — the three libSQL tables, created idempotently on first access.
 *
 * Nothing here writes or drops anything; the repair path is `/api/admin/sync-now`
 * (which runs the same idempotent DDL) or the migration card in Audit Trail.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { ensureTursoSchema, tursoConfigured, tursoEnvStatus, tursoQuery } from "@/lib/turso";

export type HealthItem = {
  key: string;
  label: string;
  synced: boolean;
  detail: string;
  missing: string[];
};

export type TursoTable = {
  name: string;
  label: string;
  synced: boolean;
  rows: number;
  error: string | null;
};

export type SchemaHealth = {
  checkedAt: string;
  supabase: HealthItem[];
  turso: { configured: boolean; connected: boolean; host: string | null; tables: TursoTable[]; error: string | null };
  allSynced: boolean;
};

type Column = { table_name: string; column_name: string };

/** Hard deadline for one health probe — a slow pooler can never hang the panel. */
const PROBE_TIMEOUT_MS = 4_000;

class ProbeTimeout extends Error {
  constructor(label: string) {
    super(`${label} timed out after ${PROBE_TIMEOUT_MS}ms`);
    this.name = "ProbeTimeout";
  }
}

/** Races a promise against a deadline; always clears its timer. */
async function withTimeout<T>(promise: Promise<T>, label: string, ms = PROBE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProbeTimeout(label)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Runs a probe and degrades to `fallback` on error/timeout (never throws). */
async function safeProbe<T>(label: string, run: () => Promise<T>, fallback: T, ms = PROBE_TIMEOUT_MS): Promise<{ value: T; error: string | null }> {
  try {
    return { value: await withTimeout(run(), label, ms), error: null };
  } catch (e) {
    return { value: fallback, error: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160) };
  }
}

/** Required columns per table — mirrors the requirements in the brief. */
const REQUIRED: Array<{ key: string; label: string; detail: string; table: string; columns: string[] }> = [
  {
    key: "leads",
    label: "Leads & Status Trigger",
    detail: "leads + pipeline_status / call_status / assigned_agent_id / pool_status / research_status / returned_from_pipeline_at / returned_by + assignment trigger",
    table: "leads",
    columns: ["pipeline_status", "call_status", "assigned_agent_id", "pool_status", "lead_status", "research_status", "returned_from_pipeline_at", "returned_by"],
  },
  {
    key: "queues",
    label: "Lead Submissions Queues",
    detail: "corrections · lead_requests · history_access_requests · lead_error_reports",
    table: "correction_requests",
    columns: ["status"],
  },
  {
    key: "approvals",
    label: "Approvals Center",
    detail: "deal_approvals + withdrawals with decision statuses",
    table: "deal_approvals",
    columns: ["status"],
  },
  {
    key: "hierarchy",
    label: "Org Hierarchy & Roles",
    detail: "profiles.role (Super Admin / Admin / Manager / Team Lead / HR / Agent) + profiles.reports_to",
    table: "profiles",
    columns: ["role", "reports_to"],
  },
  {
    key: "layout",
    label: "Platform Menu Layout",
    detail: "system_settings.platform_pages_layout (+ nav_layout alias)",
    table: "system_settings",
    columns: ["key", "value"],
  },
  {
    key: "autosync",
    label: "Auto-Sync Config",
    detail: "system_settings.auto_sync_config + role_menu_visibility",
    table: "system_settings",
    columns: ["key", "value"],
  },
];

/** Extra tables each checklist row depends on. */
const EXTRA_TABLES: Record<string, string[]> = {
  queues: ["lead_requests", "history_access_requests", "lead_error_reports", "lead_submissions"],
  approvals: ["withdrawals"],
};

const SETTING_KEYS: Record<string, string[]> = {
  layout: ["platform_pages_layout", "nav_layout"],
  autosync: ["auto_sync_config", "role_menu_visibility", "automation_cron_config", "auto_schedule_config"],
};

const TURSO_LABELS: Record<string, string> = {
  turso_support_tickets: "Helpdesk tickets",
  turso_support_messages: "Helpdesk messages",
  turso_audit_logs: "Audit trail logs",
};

/**
 * Full schema health. NEVER throws: every probe is wrapped in `safeProbe`
 * (4s deadline + try/catch) and a failure degrades to an empty result with a
 * readable message instead of a 500. The checklist still renders — missing
 * items are simply reported — and `/api/admin/sync-now` remains the repair path.
 */
export async function schemaHealth(): Promise<SchemaHealth> {
  const emptyCols = { rows: [] as Column[] } as { rows: Column[] };
  const emptyTriggers = { rows: [] as Array<{ tgname: string }> };
  const emptySettings = { rows: [] as Array<{ key: string }> };

  // One parallel round-trip, each statement independently timed + caught so a
  // missing table (fresh database) cannot reject the whole Promise.all.
  const [colsProbe, triggersProbe, settingsProbe] = await Promise.all([
    safeProbe(
      "information_schema.columns",
      () =>
        db.execute<Column>(sql`
          select table_name, column_name from information_schema.columns
          where table_schema = current_schema()
        `),
      emptyCols,
    ),
    safeProbe(
      "pg_trigger",
      () => db.execute<{ tgname: string }>(sql`select tgname from pg_trigger where not tgisinternal`),
      emptyTriggers,
    ),
    safeProbe(
      "system_settings",
      () => db.execute<{ key: string }>(sql`select "key" from "system_settings"`),
      emptySettings,
    ),
  ]);

  const cols = colsProbe.value;
  const triggers = triggersProbe.value;
  const settings = settingsProbe.value;
  const probeErrors = [colsProbe.error, triggersProbe.error, settingsProbe.error].filter((e): e is string => Boolean(e));

  const tableColumns = new Map<string, Set<string>>();
  for (const row of cols.rows as Column[]) {
    if (!tableColumns.has(row.table_name)) tableColumns.set(row.table_name, new Set());
    tableColumns.get(row.table_name)!.add(row.column_name);
  }
  const triggerNames = new Set((triggers.rows as Array<{ tgname: string }>).map((r) => r.tgname));
  const settingKeys = new Set((settings.rows as Array<{ key: string }>).map((r) => r.key));

  const supabase: HealthItem[] = REQUIRED.map((req) => {
    const missing: string[] = [];
    const columns = tableColumns.get(req.table);
    if (!columns) {
      missing.push(`table ${req.table}`);
    } else {
      for (const col of req.columns) if (!columns.has(col)) missing.push(`${req.table}.${col}`);
    }
    for (const extra of EXTRA_TABLES[req.key] ?? []) {
      const exists = tableColumns.has(extra);
      // views only expose columns; either way its columns exist iff the name does
      if (!exists) missing.push(`table ${extra}`);
    }
    for (const key of SETTING_KEYS[req.key] ?? []) {
      if (!settingKeys.has(key)) missing.push(`system_settings.${key}`);
    }
    if (req.key === "leads") {
      const hasTrigger = triggerNames.has("leads_assign_status_sync") || triggerNames.has("leads_assign_status_sync_pipeline");
      if (!hasTrigger) missing.push("trigger leads_assign_status_sync");
    }
    return { key: req.key, label: req.label, synced: missing.length === 0, detail: req.detail, missing };
  });

  const env = tursoEnvStatus();
  const tables: TursoTable[] = [];
  let connected = false;
  let tursoError: string | null = null;

  if (env.configured) {
    const schemaProbe = await safeProbe(
      "turso ensureTursoSchema",
      () => ensureTursoSchema(),
      { ok: false, error: "Turso schema probe failed" } as { ok: boolean; error: string | null },
      5_000,
    );
    connected = schemaProbe.value.ok;
    tursoError = schemaProbe.error ?? schemaProbe.value.error ?? null;
    if (connected) {
      for (const name of Object.keys(TURSO_LABELS)) {
        const probe = await safeProbe<{ rows: Array<{ n?: unknown }> }>(
          `turso count ${name}`,
          async () => {
            const rs = await tursoQuery(`SELECT COUNT(*) AS n FROM ${name}`);
            return { rows: (rs.rows ?? []) as Array<{ n?: unknown }> };
          },
          { rows: [] },
        );
        if (probe.error) {
          tables.push({ name, label: TURSO_LABELS[name], synced: false, rows: 0, error: probe.error });
          continue;
        }
        try {
          const n = probe.value.rows[0]?.n;
          tables.push({ name, label: TURSO_LABELS[name], synced: true, rows: Number(typeof n === "bigint" ? n : (n ?? 0)), error: null });
        } catch (e) {
          tables.push({ name, label: TURSO_LABELS[name], synced: false, rows: 0, error: e instanceof Error ? e.message.slice(0, 120) : String(e) });
        }
      }
    }
  }

  // A degraded Supabase probe means "unknown", not "healthy": report it in the
  // Turso error slot only when Turso itself is fine, so the panel can explain.
  if (probeErrors.length > 0 && !tursoError) tursoError = `Supabase probe degraded: ${probeErrors[0]}`;

  return {
    checkedAt: new Date().toISOString(),
    supabase,
    turso: { configured: env.configured, connected, host: env.host, tables, error: tursoError },
    allSynced: probeErrors.length === 0 && supabase.every((s) => s.synced) && (!env.configured || (connected && tables.every((t) => t.synced))),
  };
}

export { tursoConfigured };
