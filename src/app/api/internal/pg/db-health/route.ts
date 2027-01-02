export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { ok, handleError } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { dbStatus } from "@/db";
import { countRows, lastIssues, probeCapabilities, tableExists } from "@/lib/db-dialect";
import { restDiagnostics } from "@/lib/supabase-rest";
import { tursoConfigured, tursoQuery } from "@/lib/turso";

/**
 * GET /api/internal/pg/db-health — per-table truth across BOTH databases.
 *
 * The Admin panel must never fail because of a schema question, so every probe here goes
 * through src/lib/db-dialect.ts: dialect-aware (information_schema on Postgres,
 * sqlite_master on SQLite), individually guarded, and always resolving to a value
 * (false / 0 / null) instead of throwing "Failed query". Nothing in this route can produce
 * a 500 that blanks the dashboard — it answers ok:true with per-table statuses even when
 * the database is unreachable, and the UI shows that as a badge rather than an error modal.
 */

const TABLES = [
  "leads",
  "pipeline_leads",
  "research_leads",
  "audit_logs",
  "admin_audit_logs",
  "profile_activity_logs",
  "tickets",
  "ticket_messages",
  "system_settings",
  "ribbon_displays",
] as const;

/** Turso mirror that is expected to hold the same logical rows. */
const TURSO_LEDGERS: Record<string, string> = {
  audit_logs: "turso_audit_logs",
  admin_audit_logs: "turso_audit_logs",
  profile_activity_logs: "turso_audit_logs",
  tickets: "turso_support_tickets",
  ticket_messages: "turso_support_messages",
};

async function tursoTableCount(table: string): Promise<number | null> {
  if (!tursoConfigured()) return null;
  try {
    const rs = await tursoQuery(
      "select count(*) as n from sqlite_master where type='table' and name='" + table.replace(/[^a-z0-9_]/gi, "") + "'",
      4_000,
    );
    if (!Number(rs.rows[0]?.n ?? 0)) return 0;
    const rows = await tursoQuery("select count(*) as n from " + table, 4_000);
    return Number(rows.rows[0]?.n ?? 0);
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    await requireStaff();
    const caps = await probeCapabilities();
    const rest = await restDiagnostics();

    const tables = await Promise.all(
      TABLES.map(async (name) => {
        const [exists, count, tursoCount] = await Promise.all([
          tableExists(name),
          countRows(name),
          tursoTableCount(TURSO_LEDGERS[name] ?? ""),
        ]);
        const status = !caps.reachable
          ? "unreachable"
          : !exists
            ? "missing"
            : count === 0
              ? tursoCount && tursoCount > 0
                ? "needs_sync"
                : "empty"
              : "ok";
        return { name, exists, count, tursoCount, status };
      }),
    );

    return ok({
      ok: true,
      postgres: dbStatus(),
      dialect: caps.dialect,
      capabilities: caps,
      supabaseRest: rest,
      turso: { configured: tursoConfigured() },
      tables,
      issues: lastIssues(),
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    return handleError(error);
  }
}
