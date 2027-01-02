export const runtime = "nodejs";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { actionRestrictionEvents, actionRestrictionHistory, actionRestrictions, users } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, methodNotAllowed, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { logAdminAudit } from "@/lib/activity-log";
import {
  isRestrictionStatus,
  isScope,
  RESTRICTED_ROLE_KEYS,
  ruleTargetLabel,
  type RestrictionEvent,
  type RestrictionRule,
} from "@/lib/action-restrictions";

export const dynamic = "force-dynamic";

/**
 * /api/admin/action-restrictions — Role & User-Based Read-Only Mode.
 *
 *   GET    → rules + action history (ADMIN only)
 *   POST   → create a rule (role or user) + history row + Turso audit
 *   PATCH  → edit / schedule / complete a rule (status, window, reason)
 *   DELETE → remove a rule
 *
 * Super Admin can never be restricted: an ADMIN-scoped role never appears in
 * RESTRICTED_ROLE_KEYS and ruleTargets() short-circuits for ADMIN sessions.
 * Every handler is wrapped in try/catch and answers JSON only.
 */

type Row = typeof actionRestrictions.$inferSelect;

function toRule(row: Row, userLabel?: string | null): RestrictionRule {
  return {
    id: row.id,
    scope: row.scope === "USER" ? "USER" : "ROLE",
    role: row.role ?? null,
    userId: row.userId ?? null,
    userLabel: userLabel ?? null,
    status: isRestrictionStatus(row.status) ? row.status : "ACTIVE",
    startAt: row.startAt ? new Date(row.startAt).toISOString() : null,
    endAt: row.endAt ? new Date(row.endAt).toISOString() : null,
    reason: row.reason ?? "",
    createdByName: row.createdByName ?? null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
  };
}

function toEvent(row: typeof actionRestrictionHistory.$inferSelect): RestrictionEvent {
  return {
    id: row.id,
    restrictionId: row.restrictionId ?? null,
    targetLabel: row.targetLabel ?? "",
    status: row.status ?? "ACTIVE",
    scheduleStart: row.scheduleStart ? new Date(row.scheduleStart).toISOString() : null,
    scheduleEnd: row.scheduleEnd ? new Date(row.scheduleEnd).toISOString() : null,
    reason: row.reason ?? "",
    changedByName: row.changedByName ?? null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
  };
}

const parseDate = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v.trim()) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

async function recordEvent(
  restrictionId: number | null,
  label: string,
  status: string,
  startAt: Date | null,
  endAt: Date | null,
  reason: string,
  actor: { id: string; name: string | null },
) {
  const row = {
    restrictionId,
    targetLabel: label,
    status,
    scheduleStart: startAt,
    scheduleEnd: endAt,
    reason,
    changedBy: actor.id,
    changedByName: actor.name,
  };
  // `action_restriction_history` is the canonical Action History table; the
  // legacy `action_restriction_events` row is kept for back-compat.
  try {
    await db.insert(actionRestrictionHistory).values(row);
  } catch {
    /* history is best-effort — the rule itself is already saved */
  }
  try {
    await db.insert(actionRestrictionEvents).values(row);
  } catch {
    /* legacy mirror — ignore */
  }
}

export async function GET() {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return fail("Only an Admin can manage read-only mode", 403);
    await ensureTables();

    const [ruleRows, eventRows, userRows] = await Promise.all([
      db.select().from(actionRestrictions).orderBy(desc(actionRestrictions.id)).limit(200),
      db.select().from(actionRestrictionHistory).orderBy(desc(actionRestrictionHistory.id)).limit(300),
      db.select({ id: users.id, name: users.name, email: users.email, role: users.role }).from(users).orderBy(users.name).limit(500),
    ]);
    const byId = new Map(userRows.map((u) => [u.id, u]));

    return ok({
      ok: true,
      rules: ruleRows.map((r) => {
        const u = r.userId ? byId.get(r.userId) : undefined;
        return toRule(r, u ? `${u.name} (${u.email})` : r.userId ?? null);
      }),
      events: eventRows.map(toEvent),
      users: userRows
        .filter((u) => u.role !== "ADMIN")
        .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role })),
      canEdit: true,
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return fail("Only an Admin can manage read-only mode", 403);
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const scope = String(body.scope ?? "");
    if (!isScope(scope)) return fail("Scope must be ROLE or USER", 422);

    let role: string | null = null;
    let userId: string | null = null;
    let label = "";

    if (scope === "ROLE") {
      role = String(body.role ?? "").toUpperCase();
      if (!RESTRICTED_ROLE_KEYS.includes(role)) {
        return fail("Choose a restrictable role (Sales Manager, HR Manager, Team Lead or Agent). Super Admin can never be locked out.", 422);
      }
      label = ruleTargetLabel({ scope, role, userId: null });
    } else {
      userId = String(body.userId ?? "").trim() || null;
      if (!userId) return fail("Select a user to restrict", 422);
      const [target] = await db.select({ id: users.id, name: users.name, email: users.email, role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
      if (!target) return fail("User not found", 404);
      if (target.role === "ADMIN") return fail("Super Admin accounts can never be restricted", 422);
      label = ruleTargetLabel({ scope, role: null, userId, userLabel: `${target.name} (${target.email})` });
    }

    const status = isRestrictionStatus(body.status) ? body.status : "ACTIVE";
    const startAt = parseDate(body.startAt);
    const endAt = parseDate(body.endAt);
    if (status === "SCHEDULED" && !startAt) return fail("Pick a start date/time for a scheduled restriction", 422);
    if (startAt && endAt && endAt.getTime() <= startAt.getTime()) return fail("End time must be after the start time", 422);
    const reason = String(body.reason ?? "").trim().slice(0, 500);

    const [created] = await db
      .insert(actionRestrictions)
      .values({
        scope,
        role,
        userId,
        status,
        startAt,
        endAt,
        reason,
        createdBy: staff.id,
        createdByName: staff.name ?? null,
      })
      .returning();

    await recordEvent(
      created!.id,
      label,
      status === "SCHEDULED" ? "SCHEDULED" : "CREATED",
      startAt,
      endAt,
      reason,
      { id: staff.id, name: staff.name ?? null },
    );
    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: "ACTION_RESTRICTION_CREATED",
      targetType: "action_restriction",
      targetId: String(created!.id),
      detail: `Read-only rule created for ${label} (${status})${reason ? ` — ${reason}` : ""}`,
      meta: { scope, role, userId, status, startAt, endAt, reason },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, rule: toRule(created!, label) });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return fail("Only an Admin can manage read-only mode", 403);
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = Number(body.id ?? 0);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid rule id", 422);
    const [row] = await db.select().from(actionRestrictions).where(eq(actionRestrictions.id, id)).limit(1);
    if (!row) return fail("Rule not found", 404);

    const updates: Partial<typeof actionRestrictions.$inferInsert> = { updatedAt: new Date() };
    if (isRestrictionStatus(body.status)) updates.status = body.status;
    if (body.startAt !== undefined) updates.startAt = parseDate(body.startAt);
    if (body.endAt !== undefined) updates.endAt = parseDate(body.endAt);
    if (typeof body.reason === "string") updates.reason = body.reason.trim().slice(0, 500);

    const nextStart = updates.startAt !== undefined ? (updates.startAt as Date | null) : row.startAt;
    const nextEnd = updates.endAt !== undefined ? (updates.endAt as Date | null) : row.endAt;
    const nextStatus = (updates.status ?? row.status) as string;
    if (nextStatus === "SCHEDULED" && !nextStart) return fail("Pick a start date/time for a scheduled restriction", 422);
    if (nextStart && nextEnd && nextEnd.getTime() <= nextStart.getTime()) return fail("End time must be after the start time", 422);

    const [updated] = await db.update(actionRestrictions).set(updates).where(eq(actionRestrictions.id, id)).returning();

    let label = ruleTargetLabel({ scope: updated!.scope === "USER" ? "USER" : "ROLE", role: updated!.role, userId: updated!.userId });
    if (updated!.userId) {
      const [u] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, updated!.userId)).limit(1);
      if (u) label = ruleTargetLabel({ scope: "USER", role: null, userId: updated!.userId, userLabel: `${u.name} (${u.email})` });
    }

    // History event name mirrors what the Admin actually did.
    const eventStatus =
      nextStatus === "COMPLETED"
        ? "COMPLETED"
        : nextStatus === "SCHEDULED"
          ? "SCHEDULED"
          : row.status === "SCHEDULED"
            ? "ACTIVATED"
            : "EDITED";
    await recordEvent(updated!.id, label, eventStatus, nextStart, nextEnd, updated!.reason ?? "", {
      id: staff.id,
      name: staff.name ?? null,
    });
    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: nextStatus === "COMPLETED" ? "ACTION_RESTRICTION_COMPLETED" : "ACTION_RESTRICTION_UPDATED",
      targetType: "action_restriction",
      targetId: String(updated!.id),
      detail: `${label} → ${nextStatus}`,
      meta: { previousStatus: row.status, status: nextStatus, startAt: nextStart, endAt: nextEnd },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, rule: toRule(updated!, label) });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return fail("Only an Admin can manage read-only mode", 403);
    await ensureTables();

    let id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    if (!Number.isInteger(id) || id <= 0) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      id = Number(body.id ?? 0);
    }
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid rule id", 422);
    const [row] = await db.select().from(actionRestrictions).where(eq(actionRestrictions.id, id)).limit(1);
    if (!row) return fail("Rule not found", 404);

    const label = ruleTargetLabel({ scope: row.scope === "USER" ? "USER" : "ROLE", role: row.role, userId: row.userId });
    await db.delete(actionRestrictions).where(eq(actionRestrictions.id, id));
    await recordEvent(
      id,
      label,
      "DELETED",
      row.startAt ? new Date(row.startAt) : null,
      row.endAt ? new Date(row.endAt) : null,
      row.reason || "Rule deleted",
      { id: staff.id, name: staff.name ?? null },
    );
    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: "ACTION_RESTRICTION_DELETED",
      targetType: "action_restriction",
      targetId: String(id),
      detail: `Read-only rule deleted for ${label}`,
      meta: { scope: row.scope, role: row.role, userId: row.userId },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, deleted: id });
  } catch (error) {
    return handleError(error);
  }
}

export const PUT = PATCH;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" } });
}

// Every other verb answers structured JSON instead of a 405.
export function HEAD() {
  return methodNotAllowed(["GET", "POST", "PUT", "PATCH", "DELETE"], "HEAD");
}
