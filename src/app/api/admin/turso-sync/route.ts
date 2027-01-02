/**
 * POST /api/admin/turso-sync — Edge entry for Admin → "Turso to Supabase ledger sync".
 *
 * Backfills helpdesk tickets, ticket messages, audit logs, admin audit logs and profile
 * activity logs from Turso (SQLite, where they are written first) into Supabase (Postgres)
 * through idempotent upserts keyed on turso_id. Delegates to the Node worker that holds both
 * drivers, and always answers JSON so the button can show what moved.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { proxyToNode } from "@/lib/edge-bridge";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";

export async function POST(request: Request) {
  const user = await edgeSessionUser(request).catch(() => null);
  if (!user) return Response.json({ ok: false, error: "Not authenticated" }, { status: 401 });
  if (!isStaffRole(user.role)) return Response.json({ ok: false, error: "Staff access required" }, { status: 403 });
  try {
    return await proxyToNode(request, "/api/internal/pg/turso-sync");
  } catch (e) {
    return Response.json(
      { ok: false, error: `Backfill could not run: ${e instanceof Error ? e.message : String(e)}` },
      { status: 503 },
    );
  }
}
