/**
 * /api/profile-activity — Profile Activity Log on Turso (Edge runtime).
 *
 *   GET    ?userId=   entries for a profile (owner: visible only, staff: all)
 *   PATCH  { id, note?, hidden? }   Admin/Management correct or hide an entry
 *   DELETE ?id=…      Admin/Management remove entries
 *   PUT    ?userId=&limit=  read-only listing of the immutable admin trail
 *
 * Every edit/delete of the user-visible log is written to the admin trail
 * FIRST — the asymmetry that makes the visible log administrable while the
 * record of administering it stays permanent. Both streams live in
 * `turso_audit_logs` now.
 *
 * With Turso unconfigured the request is forwarded untouched to the Postgres
 * implementation (`/api/internal/pg/profile-activity`).
 */
import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";
import { tursoConfigured } from "@/lib/turso";
import {
  adminAudit,
  deleteProfileActivity,
  getProfileActivityByIds,
  insertAudit,
  listAdminTrail,
  listProfileActivity,
  patchProfileActivity,
  systemAudit,
} from "@/lib/turso-audit";

export const runtime = 'edge';
export const dynamic = "force-dynamic";

const PG_FALLBACK = "/api/internal/pg/profile-activity";
const EDITABLE_ROLES = ["ADMIN", "MANAGER", "HR"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

function clientIp(request: Request): string | null {
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "").trim() || null;
}

const isProfileId = (v: unknown): v is string => typeof v === "string" && v.startsWith("profile_activity_logs:");


type RouteFn = (...args: any[]) => Promise<Response>;
const safe = (fn: RouteFn): RouteFn => async (...args: any[]) => {
  try {
    return await fn(...args);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
};

async function _GET(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const viewer = await edgeSessionUser(request);
    if (!viewer) return jsonError("Not authenticated", 401);
    const staff = isStaffRole(viewer.role);
    const url = new URL(request.url);
    const target = url.searchParams.get("userId");
    const targetId = target && UUID_RE.test(target) ? target : viewer.id;
    if (targetId !== viewer.id && !staff) return jsonError("You can only read your own activity log", 403);

    const rows = await listProfileActivity(targetId, staff);
    return NextResponse.json({
      rows,
      canEdit: staff && EDITABLE_ROLES.includes(viewer.role),
      showingHidden: staff,
      storage: "turso",
    });
  } catch (error) {
    console.error("[profile-activity/turso] list", error);
    return jsonError(error instanceof Error ? error.message : "Activity log unavailable", 500);
  }
}

async function _PATCH(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const admin = await edgeSessionUser(request);
    if (!admin) return jsonError("Not authenticated", 401);
    if (!EDITABLE_ROLES.includes(admin.role)) return jsonError("Only Admin or Management can edit activity log entries", 403);

    const body = (await request.json()) as { id?: string; note?: string; hidden?: boolean };
    if (!isProfileId(body.id)) return jsonError("id required", 422);

    const [entry] = await getProfileActivityByIds([body.id]);
    if (!entry || entry.details?.kind !== "profile") return jsonError("Activity log entry not found", 404);

    const patch: { note?: string; hidden?: boolean } = {};
    const before: Record<string, unknown> = {};
    if (body.note !== undefined) {
      before.note = entry.details.note;
      patch.note = String(body.note ?? "").slice(0, 500);
    }
    if (body.hidden !== undefined) {
      before.hidden = entry.details.hidden;
      patch.hidden = Boolean(body.hidden);
    }
    if (Object.keys(patch).length === 0) return jsonError("Nothing to update", 422);

    // Record the tamper BEFORE applying it.
    await insertAudit(
      adminAudit({
        adminId: admin.id,
        adminName: admin.name,
        adminRole: admin.role,
        action: patch.hidden !== undefined ? "PROFILE_LOG_VISIBILITY_CHANGED" : "PROFILE_LOG_EDITED",
        targetType: "profile_activity_log",
        targetId: body.id,
        detail: `Edited activity log ${body.id} (${entry.action}${entry.details.field ? ` on ${entry.details.field}` : ""}) for user ${entry.details.userId}`,
        meta: { logId: body.id, profileUserId: entry.details.userId, before, after: patch },
        ipAddress: clientIp(request),
        userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
      }),
    );

    const updated = await patchProfileActivity(body.id, patch);
    if (!updated) return jsonError("Activity log entry not found", 404);

    await insertAudit(
      systemAudit({
        actorId: admin.id,
        actorName: admin.name,
        actorRole: admin.role,
        action: "PROFILE_LOG_EDITED",
        detail: `Activity log ${body.id}: ${Object.keys(patch).join(", ")}`,
        meta: { logId: body.id, profileUserId: entry.details.userId },
      }),
    );

    return NextResponse.json({ updated: true, id: body.id, storage: "turso" });
  } catch (error) {
    console.error("[profile-activity/turso] patch", error);
    return jsonError(error instanceof Error ? error.message : "Update failed", 500);
  }
}

async function _DELETE(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const admin = await edgeSessionUser(request);
    if (!admin) return jsonError("Not authenticated", 401);
    if (!EDITABLE_ROLES.includes(admin.role)) return jsonError("Only Admin or Management can delete activity log entries", 403);

    const url = new URL(request.url);
    const ids = url.searchParams.getAll("id").filter(isProfileId);
    if (ids.length === 0) return jsonError("id required", 422);

    const entries = await getProfileActivityByIds(ids);
    if (entries.length === 0) return jsonError("No matching activity log entries", 404);

    // Snapshot the FULL rows into the immutable trail before they disappear.
    await insertAudit(
      adminAudit({
        adminId: admin.id,
        adminName: admin.name,
        adminRole: admin.role,
        action: "PROFILE_LOG_DELETED",
        targetType: "profile_activity_log",
        targetId: ids.join(","),
        detail: `Deleted ${entries.length} activity log entr${entries.length === 1 ? "y" : "ies"} (${ids.join(", ")})`,
        meta: { deleted: entries },
        ipAddress: clientIp(request),
        userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
      }),
    );

    const deleted = await deleteProfileActivity(ids);
    await insertAudit(
      systemAudit({
        actorId: admin.id,
        actorName: admin.name,
        actorRole: admin.role,
        action: "PROFILE_LOG_DELETED",
        detail: `Deleted ${entries.length} activity log entries`,
        meta: { ids },
      }),
    );

    return NextResponse.json({ deleted, ids, storage: "turso" });
  } catch (error) {
    console.error("[profile-activity/turso] delete", error);
    return jsonError(error instanceof Error ? error.message : "Delete failed", 500);
  }
}

/** Admin-only listing of the immutable trail (no write path exists by design). */
async function _PUT(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const admin = await edgeSessionUser(request);
    if (!admin) return jsonError("Not authenticated", 401);
    if (!EDITABLE_ROLES.includes(admin.role)) return jsonError("Staff access required", 403);

    const url = new URL(request.url);
    const target = url.searchParams.get("userId");
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 100) || 100, 1), 500);
    const rows = await listAdminTrail(limit, target && UUID_RE.test(target) ? target : null);

    return NextResponse.json({
      rows,
      immutable: true,
      note: "The admin trail has no update or delete path anywhere in this application.",
      storage: "turso",
    });
  } catch (error) {
    console.error("[profile-activity/turso] admin trail", error);
    return jsonError(error instanceof Error ? error.message : "Admin trail unavailable", 500);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, DELETE, PUT, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);
export const PATCH = safe(_PATCH as RouteFn);
export const DELETE = safe(_DELETE as RouteFn);
export const PUT = safe(_PUT as RouteFn);

export async function POST() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "PUT", "PATCH", "DELETE"] }, { status: 200, headers: { Allow: "GET, PUT, PATCH, DELETE, OPTIONS" } });
}
