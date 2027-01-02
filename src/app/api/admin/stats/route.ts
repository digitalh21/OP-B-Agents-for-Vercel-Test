/**
 * GET /api/admin/stats — Edge handler for the Admin Control Panel stat cards.
 *
 * Helpdesk tickets, ticket messages, audit logs, admin audit logs and profile activity
 * logs live in Turso (SQLite) as well as Supabase (Postgres). This route answers from
 * src/lib/stats-sources.ts, which counts each table separately with a Turso fallback and
 * resolves to 0 rather than throwing, so a missing table can never blank the panel. It
 * also reports Turso/Supabase reachability so the Admin sees WHY a number is 0.
 *
 * Always JSON, always 200 unless the caller is not staff.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { proxyToNode } from "@/lib/edge-bridge";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { safeJson } from "@/lib/safe-json";

export async function GET(request: Request) {
  const user = await edgeSessionUser(request).catch(() => null);
  if (!user) {
    return Response.json({ ok: false, error: "Not authenticated", counts: null }, { status: 401 });
  }
  if (!isStaffRole(user.role)) {
    return Response.json({ ok: false, error: "Staff access required", counts: null }, { status: 403 });
  }
  try {
    const res = await proxyToNode(request, "/api/internal/pg/admin-stats");
    const json = (await safeJson(res)) as Record<string, unknown>;
    if (res.ok) return Response.json(json, { headers: { "cache-control": "no-store" } });
  } catch {
    /* fall through to an honest zero response below */
  }
  return Response.json(
    {
      ok: true,
      degraded: true,
      error: "Stats tier unreachable from this host; counts reported as 0 rather than failing the panel.",
      counts: {
        tickets: 0,
        ticket_messages: 0,
        audit_logs: 0,
        admin_audit_logs: 0,
        profile_activity_logs: 0,
      },
      sources: {},
    },
    { headers: { "cache-control": "no-store" } },
  );
}
