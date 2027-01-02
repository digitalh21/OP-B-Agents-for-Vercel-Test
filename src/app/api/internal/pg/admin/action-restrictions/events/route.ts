export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { actionRestrictionEvents, actionRestrictionHistory } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, methodNotAllowed, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { logAdminAudit } from "@/lib/activity-log";

export const dynamic = "force-dynamic";

/**
 * /api/admin/action-restrictions/events — the read-only Action History log.
 *
 *   DELETE ?id=  → remove ONE history row (Admin only, audited to Turso)
 *
 * The log is the audit view of every disable / schedule / edit / complete /
 * delete action, so removing a row is itself recorded on the Turso trail.
 */
export async function DELETE(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return fail("Only an Admin can manage the action history", 403);
    await ensureTables();

    let id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    if (!Number.isInteger(id) || id <= 0) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      id = Number(body.id ?? 0);
    }
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid history entry id", 422);

    // Prefer the canonical history table; fall back to the legacy events table
    // (an id can exist in either one after the one-time backfill).
    const [hist] = await db.select().from(actionRestrictionHistory).where(eq(actionRestrictionHistory.id, id)).limit(1);
    const [legacy] = hist ? [null] : await db.select().from(actionRestrictionEvents).where(eq(actionRestrictionEvents.id, id)).limit(1);
    const row = hist ?? legacy;
    if (!row) return fail("History entry not found", 404);

    if (hist) {
      await db.delete(actionRestrictionHistory).where(eq(actionRestrictionHistory.id, id));
    } else {
      await db.delete(actionRestrictionEvents).where(eq(actionRestrictionEvents.id, id));
    }

    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: "ACTION_RESTRICTION_HISTORY_DELETED",
      targetType: "action_restriction_event",
      targetId: String(id),
      detail: `Removed history entry: ${row.targetLabel} (${row.status})`,
      meta: { id, targetLabel: row.targetLabel, status: row.status },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, deleted: id });
  } catch (error) {
    return handleError(error);
  }
}

export function GET() {
  return methodNotAllowed(["DELETE"], "GET");
}
export function POST() {
  return methodNotAllowed(["DELETE"], "POST");
}
export function PATCH() {
  return methodNotAllowed(["DELETE"], "PATCH");
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "DELETE, OPTIONS" } });
}
