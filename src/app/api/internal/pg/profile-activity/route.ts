export const runtime = "nodejs";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { adminAuditLogs, profileActivityLogs } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { asUserId, isStaff, requireUser } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { logAdminAudit } from "@/lib/activity-log";

export const dynamic = "force-dynamic";

/**
 * Profile Activity Log — the USER-VISIBLE trail (Postgres fallback).
 *
 * This is the pre-Turso implementation, kept under /api/internal/pg so the
 * Edge route at /api/profile-activity can forward to it while
 * TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are not configured yet.
 *
 * GET    ?userId=   list entries for a profile. The account owner sees only
 *                   entries that are not hidden; staff see everything.
 * PATCH  { id, note?, hidden? }
 *                   Admin/Management may correct a note or hide an entry from
 *                   the user-visible log.
 * DELETE ?id=       Admin/Management may remove an entry.
 *
 * The asymmetry is the whole point: an Admin CAN edit and delete what a user
 * sees, but every one of those edits/deletions is written FIRST to
 * `admin_audit_logs`, which no code path in this app ever updates or deletes.
 * So the visible log is administrable while the record of administering it is
 * permanent.
 */

const EDITABLE_ROLES = ["ADMIN", "MANAGER", "HR"];

export async function GET(request: Request) {
  try {
    await ensureTables();
    const viewer = await requireUser();
    const url = new URL(request.url);
    const targetId = asUserId(url.searchParams.get("userId")) ?? viewer.id;
    if (targetId !== viewer.id && !isStaff(viewer.role)) {
      return fail("You can only read your own activity log", 403);
    }
    const staff = isStaff(viewer.role);

    const rows = await db
      .select({
        id: profileActivityLogs.id,
        action: profileActivityLogs.action,
        section: profileActivityLogs.section,
        field: profileActivityLogs.field,
        oldValue: profileActivityLogs.oldValue,
        newValue: profileActivityLogs.newValue,
        note: profileActivityLogs.note,
        actorName: profileActivityLogs.actorName,
        actorRole: profileActivityLogs.actorRole,
        hidden: profileActivityLogs.hidden,
        editedByAdmin: profileActivityLogs.editedByAdmin,
        createdAt: profileActivityLogs.createdAt,
      })
      .from(profileActivityLogs)
      .where(
        staff
          ? eq(profileActivityLogs.userId, targetId)
          : sql`${profileActivityLogs.userId} = ${targetId} and ${profileActivityLogs.hidden} = false`,
      )
      .orderBy(desc(profileActivityLogs.createdAt), desc(profileActivityLogs.id))
      .limit(200);

    return ok({
      rows: rows.map((r) => ({ ...r, createdAt: r.createdAt ? r.createdAt.toISOString() : null })),
      canEdit: staff && EDITABLE_ROLES.includes(viewer.role),
      showingHidden: staff,
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureTables();
    const admin = await requireUser();
    if (!EDITABLE_ROLES.includes(admin.role)) return fail("Only Admin or Management can edit activity log entries", 403);

    const body = (await request.json()) as { id?: number; note?: string; hidden?: boolean };
    const id = Number(body.id ?? 0);
    if (!id) return fail("id required", 422);

    const [entry] = await db.select().from(profileActivityLogs).where(eq(profileActivityLogs.id, id)).limit(1);
    if (!entry) return fail("Activity log entry not found", 404);

    const patch: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    if (body.note !== undefined) {
      before.note = entry.note;
      patch.note = String(body.note ?? "").slice(0, 500);
    }
    if (body.hidden !== undefined) {
      before.hidden = entry.hidden;
      patch.hidden = Boolean(body.hidden);
    }
    if (Object.keys(patch).length === 0) return fail("Nothing to update", 422);
    patch.editedByAdmin = true;

    // Record the tamper BEFORE applying it, so a failure mid-write still leaves
    // the intent on the immutable trail.
    await logAdminAudit({
      admin: { id: admin.id, name: admin.name, role: admin.role },
      action: patch.hidden !== undefined ? "PROFILE_LOG_VISIBILITY_CHANGED" : "PROFILE_LOG_EDITED",
      targetType: "profile_activity_log",
      targetId: id,
      detail: `Edited activity log #${id} (${entry.action}${entry.field ? ` on ${entry.field}` : ""}) for user ${entry.userId}`,
      meta: { logId: id, profileUserId: entry.userId, before, after: patch },
      request,
    });

    await db.update(profileActivityLogs).set(patch).where(eq(profileActivityLogs.id, id));
    await audit({
      actorId: admin.id,
      actorRole: admin.role,
      action: "PROFILE_LOG_EDITED",
      detail: `Activity log #${id}: ${Object.keys(patch).join(", ")}`,
      meta: { logId: id, profileUserId: entry.userId },
    });

    return ok({ updated: true, id });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureTables();
    const admin = await requireUser();
    if (!EDITABLE_ROLES.includes(admin.role)) return fail("Only Admin or Management can delete activity log entries", 403);

    const url = new URL(request.url);
    const ids = url.searchParams
      .getAll("id")
      .map((v) => Number(v))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) return fail("id required", 422);

    const entries = await db.select().from(profileActivityLogs).where(inArray(profileActivityLogs.id, ids));
    if (entries.length === 0) return fail("No matching activity log entries", 404);

    // Snapshot the FULL rows into the immutable trail before they disappear —
    // deleting the visible entry must never delete the evidence of it existing.
    await logAdminAudit({
      admin: { id: admin.id, name: admin.name, role: admin.role },
      action: "PROFILE_LOG_DELETED",
      targetType: "profile_activity_log",
      targetId: ids.join(","),
      detail: `Deleted ${entries.length} activity log entr${entries.length === 1 ? "y" : "ies"} (#${ids.join(", ")})`,
      meta: { deleted: entries },
      request,
    });

    await db.delete(profileActivityLogs).where(inArray(profileActivityLogs.id, ids));
    await audit({
      actorId: admin.id,
      actorRole: admin.role,
      action: "PROFILE_LOG_DELETED",
      detail: `Deleted ${entries.length} activity log entries`,
      meta: { ids },
    });

    return ok({ deleted: entries.length, ids });
  } catch (error) {
    return handleError(error);
  }
}

/** Admin-only listing of the immutable trail (no write path exists by design). */
export async function PUT(request: Request) {
  try {
    await ensureTables();
    const admin = await requireUser();
    if (!EDITABLE_ROLES.includes(admin.role)) return fail("Staff access required", 403);

    const url = new URL(request.url);
    const targetId = asUserId(url.searchParams.get("userId"));
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 100) || 100, 1), 500);

    const rows = await db
      .select({
        id: adminAuditLogs.id,
        adminId: adminAuditLogs.adminId,
        adminName: adminAuditLogs.adminName,
        adminRole: adminAuditLogs.adminRole,
        action: adminAuditLogs.action,
        targetType: adminAuditLogs.targetType,
        targetId: adminAuditLogs.targetId,
        detail: adminAuditLogs.detail,
        meta: adminAuditLogs.meta,
        ipAddress: adminAuditLogs.ipAddress,
        createdAt: adminAuditLogs.createdAt,
      })
      .from(adminAuditLogs)
      .where(targetId ? sql`${adminAuditLogs.targetId} = ${targetId} or ${adminAuditLogs.adminId} = ${targetId}::uuid` : undefined)
      .orderBy(desc(adminAuditLogs.createdAt), desc(adminAuditLogs.id))
      .limit(limit);

    return ok({
      rows: rows.map((r) => ({ ...r, createdAt: r.createdAt ? r.createdAt.toISOString() : null })),
      immutable: true,
      note: "admin_audit_logs has no update or delete path anywhere in this application.",
    });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, DELETE, PUT, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET", "PUT", "PATCH", "DELETE"], req?.method);
}
