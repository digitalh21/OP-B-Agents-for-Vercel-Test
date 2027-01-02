/**
 * GET /api/admin/db-health — Edge entry for the Admin DB status badges.
 *
 * Non-blocking and always JSON: it prefers the Node worker (which can ask Postgres directly)
 * and degrades to a Supabase-REST + Turso report when no Node tier exists (Cloudflare Pages).
 * It never throws, so the dashboard cannot turn a schema question into an error modal.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { proxyToNode } from "@/lib/edge-bridge";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { safeJson } from "@/lib/safe-json";
import { restDiagnostics } from "@/lib/supabase-rest";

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
];

export async function GET(request: Request) {
  const user = await edgeSessionUser(request).catch(() => null);
  if (!user) return Response.json({ ok: false, error: "Not authenticated" }, { status: 401 });
  if (!isStaffRole(user.role)) return Response.json({ ok: false, error: "Staff access required" }, { status: 403 });

  try {
    const res = await proxyToNode(request, "/api/internal/pg/db-health");
    const json = await safeJson<Record<string, unknown>>(res);
    if (res.ok && json && json.ok) return Response.json(json, { headers: { "cache-control": "no-store" } });
  } catch {
    /* degraded report below */
  }

  const rest = await restDiagnostics().catch(() => ({
    configured: false,
    host: null,
    users: false,
    settings: false,
    detail: "probe failed",
  }));
  return Response.json(
    {
      ok: true,
      degraded: true,
      note: "Postgres worker unreachable on this host; showing what Supabase REST and Turso can answer.",
      supabaseRest: rest,
      dialect: "unknown",
      tables: TABLES.map((name) => ({ name, exists: null, count: null, tursoCount: null, status: "unreachable" })),
      checkedAt: new Date().toISOString(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
