export const runtime = "nodejs";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { ribbonDisplays } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, methodNotAllowed, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { logAdminAudit } from "@/lib/activity-log";
import { assertWritable } from "@/lib/read-only";
import {
  isRibbonMode,
  isRibbonScheduleMode,
  isRibbonStatus,
  RIBBON_DEVICES,
  RIBBON_ROLES,
  type RibbonRow,
  type RibbonScheduleMode,
  type RibbonStatus,
} from "@/lib/ribbon-displays";

export const dynamic = "force-dynamic";

/**
 * /api/ribbon-displays — the Ribbon Display lifecycle manager.
 *
 *   GET    → every display + lifecycle counts (staff)
 *   POST   → create (status running | scheduled | paused)
 *   PATCH  → edit content/schedule/targeting, or a lifecycle action
 *            (`action: "pause" | "resume" | "complete" | "duplicate"`)
 *   DELETE → remove ?id= / { id }
 *
 * Every mutation writes an audit row straight to Turso (`turso_audit_logs`)
 * inside a non-blocking fire-and-forget call, and every verb answers JSON.
 */
type Row = typeof ribbonDisplays.$inferSelect;

const COLOR = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

const toRow = (r: Row): RibbonRow => ({
  id: r.id,
  title: r.title ?? "",
  message: r.message ?? "",
  mode: r.mode === "sticky_peek" ? "sticky_peek" : "dismissible",
  status: isRibbonStatus(r.status) ? r.status : "running",
  scheduleMode: isRibbonScheduleMode(r.scheduleMode) ? r.scheduleMode : "immediate",
  startAt: r.startAt ? new Date(r.startAt).toISOString() : null,
  endAt: r.endAt ? new Date(r.endAt).toISOString() : null,
  dates: Array.isArray(r.dates) ? (r.dates as string[]) : [],
  drip: (r.drip ?? {}) as RibbonRow["drip"],
  roles: Array.isArray(r.roles) && r.roles.length ? (r.roles as string[]) : ["ALL"],
  devices: Array.isArray(r.devices) && r.devices.length ? (r.devices as string[]) : ["all"],
  gradientId: r.gradientId ?? null,
  bgFrom: r.bgFrom ?? "#1d4ed8",
  bgTo: r.bgTo ?? "#4338ca",
  textColor: r.textColor ?? "#ffffff",
  linkLabel: r.linkLabel ?? "",
  linkUrl: r.linkUrl ?? "",
  createdByName: r.createdByName ?? null,
  createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
  updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : new Date().toISOString(),
});

const parseDate = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v.trim()) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

const strList = (v: unknown, allowed: string[], fallback: string): string[] => {
  if (!Array.isArray(v)) return [fallback];
  const clean = v.map((x) => String(x)).filter((x) => allowed.includes(x));
  return clean.length ? Array.from(new Set(clean)) : [fallback];
};

function fieldsFromBody(body: Record<string, unknown>, partial: boolean) {
  const out: Partial<typeof ribbonDisplays.$inferInsert> = {};
  if (body.title !== undefined) out.title = String(body.title ?? "").trim().slice(0, 140);
  if (body?.message !== undefined) out.message = String(body?.message ?? "").trim().slice(0, 400);
  if (body.mode !== undefined && isRibbonMode(body.mode)) out.mode = body.mode;
  if (body.status !== undefined && isRibbonStatus(body.status)) out.status = body.status;
  if (body.scheduleMode !== undefined && isRibbonScheduleMode(body.scheduleMode)) {
    out.scheduleMode = body.scheduleMode as RibbonScheduleMode;
  }
  if (body.startAt !== undefined) out.startAt = parseDate(body.startAt);
  if (body.endAt !== undefined) out.endAt = parseDate(body.endAt);
  if (body.dates !== undefined) {
    out.dates = Array.isArray(body.dates)
      ? body.dates.map((d) => String(d)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 60)
      : [];
  }
  if (body.drip !== undefined && body.drip && typeof body.drip === "object" && !Array.isArray(body.drip)) {
    out.drip = body.drip as Record<string, unknown>;
  }
  if (body.roles !== undefined) out.roles = strList(body.roles, RIBBON_ROLES.map((r) => r.value), "ALL");
  if (body.devices !== undefined) out.devices = strList(body.devices, RIBBON_DEVICES.map((d) => d.value), "all");
  if (body.gradientId !== undefined) out.gradientId = body.gradientId ? String(body.gradientId).slice(0, 60) : null;
  if (typeof body.bgFrom === "string" && COLOR.test(body.bgFrom.trim())) out.bgFrom = body.bgFrom.trim();
  if (typeof body.bgTo === "string" && COLOR.test(body.bgTo.trim())) out.bgTo = body.bgTo.trim();
  if (typeof body.textColor === "string" && COLOR.test(body.textColor.trim())) out.textColor = body.textColor.trim();
  if (body.linkLabel !== undefined) out.linkLabel = String(body.linkLabel ?? "").trim().slice(0, 60);
  if (body.linkUrl !== undefined) out.linkUrl = String(body.linkUrl ?? "").trim().slice(0, 300);
  if (!partial) {
    out.title = out.title ?? "";
    out.message = out?.message ?? "";
  }
  return out;
}

export async function GET() {
  try {
    await requireStaff();
    await ensureTables();
    const rows = await db.select().from(ribbonDisplays).orderBy(desc(ribbonDisplays.id)).limit(200);
    const items = rows.map(toRow);
    const counts = {
      scheduled: items.filter((r) => r.status === "scheduled").length,
      running: items.filter((r) => r.status === "running").length,
      paused: items.filter((r) => r.status === "paused").length,
      completed: items.filter((r) => r.status === "completed").length,
      total: items.length,
    };
    return ok({ ok: true, rows: items, counts });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    const blocked = await assertWritable(staff);
    if (blocked) return blocked;
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const values = fieldsFromBody(body, false);
    if (!values.message || String(values.message).length < 4) return fail("Add a ribbon message (min 4 characters)", 422);
    if (String(values.message).length > 400) return fail("Message is too long (max 400 characters)", 422);

    const status: RibbonStatus = isRibbonStatus(body.status) ? (body.status as RibbonStatus) : "running";
    const scheduleMode: RibbonScheduleMode = isRibbonScheduleMode(body.scheduleMode)
      ? (body.scheduleMode as RibbonScheduleMode)
      : "immediate";
    if (scheduleMode === "range" && !values.startAt) return fail("Pick a start date for a date-range schedule", 422);
    if (scheduleMode === "multi_date" && (!Array.isArray(values.dates) || values.dates.length === 0)) {
      return fail("Pick at least one date for a multi-date schedule", 422);
    }

    const [created] = await db
      .insert(ribbonDisplays)
      .values({
        ...values,
        message: String(values.message),
        status,
        scheduleMode,
        createdBy: staff.id,
        createdByName: staff.name ?? null,
      })
      .returning();

    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: "RIBBON_CREATED",
      targetType: "ribbon_display",
      targetId: String(created!.id),
      detail: `Ribbon created (${status}, ${scheduleMode}): ${created!.title || created!.message.slice(0, 80)}`,
      meta: { id: created!.id, status, scheduleMode, roles: created!.roles, devices: created!.devices },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, ribbon: toRow(created!) }, 201);
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const staff = await requireStaff();
    const blocked = await assertWritable(staff);
    if (blocked) return blocked;
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = Number(body.id ?? 0);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid ribbon id", 422);
    const [row] = await db.select().from(ribbonDisplays).where(eq(ribbonDisplays.id, id)).limit(1);
    if (!row) return fail("Ribbon not found", 404);

    const action = String(body.action ?? "").toLowerCase();

    /* -------------------------- lifecycle actions -------------------------- */
    if (action === "duplicate") {
      const copy = toRow(row);
      const [dup] = await db
        .insert(ribbonDisplays)
        .values({
          title: `${copy.title} (copy)` as string,
          message: copy.message,
          mode: copy.mode,
          status: "paused" as RibbonStatus,
          scheduleMode: copy.scheduleMode,
          startAt: row.startAt,
          endAt: row.endAt,
          dates: copy.dates,
          drip: copy.drip as Record<string, unknown>,
          roles: copy.roles,
          devices: copy.devices,
          gradientId: copy.gradientId,
          bgFrom: copy.bgFrom,
          bgTo: copy.bgTo,
          textColor: copy.textColor,
          linkLabel: copy.linkLabel,
          linkUrl: copy.linkUrl,
          createdBy: staff.id,
          createdByName: staff.name ?? null,
        })
        .returning();
      void logAdminAudit({
        admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
        action: "RIBBON_DUPLICATED",
        targetType: "ribbon_display",
        targetId: String(dup!.id),
        detail: `Ribbon #${id} duplicated → #${dup!.id} (paused)`,
        meta: { from: id, to: dup!.id },
        request,
      }).catch(() => undefined);
      return ok({ ok: true, ribbon: toRow(dup!) }, 201);
    }

    if (action === "pause" || action === "resume" || action === "complete") {
      const nextStatus: RibbonStatus = action === "pause" ? "paused" : action === "resume" ? "running" : "completed";
      const [updated] = await db
        .update(ribbonDisplays)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(ribbonDisplays.id, id))
        .returning();
      void logAdminAudit({
        admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
        action: action === "pause" ? "RIBBON_PAUSED" : action === "resume" ? "RIBBON_RESUMED" : "RIBBON_COMPLETED",
        targetType: "ribbon_display",
        targetId: String(id),
        detail: `Ribbon #${id}: ${row.status} → ${nextStatus}`,
        meta: { from: row.status, to: nextStatus },
        request,
      }).catch(() => undefined);
      return ok({ ok: true, ribbon: toRow(updated!) });
    }

    /* ------------------------------- edit ------------------------------- */
    const values = fieldsFromBody(body, true);
    if (values.message !== undefined && String(values.message).length < 4) {
      return fail("Add a ribbon message (min 4 characters)", 422);
    }
    const nextSchedule = (values.scheduleMode ?? row.scheduleMode) as RibbonScheduleMode;
    if (nextSchedule === "range" && !(values.startAt ?? row.startAt)) return fail("Pick a start date for a date-range schedule", 422);

    const [updated] = await db
      .update(ribbonDisplays)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(ribbonDisplays.id, id))
      .returning();

    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: "RIBBON_UPDATED",
      targetType: "ribbon_display",
      targetId: String(id),
      detail: `Ribbon #${id} edited: ${updated!.title || updated!.message.slice(0, 80)}`,
      meta: { keys: Object.keys(values) },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, ribbon: toRow(updated!) });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const staff = await requireStaff();
    const blocked = await assertWritable(staff);
    if (blocked) return blocked;
    await ensureTables();

    let id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    if (!Number.isInteger(id) || id <= 0) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      id = Number(body.id ?? 0);
    }
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid ribbon id", 422);
    const [row] = await db.select().from(ribbonDisplays).where(eq(ribbonDisplays.id, id)).limit(1);
    if (!row) return fail("Ribbon not found", 404);

    await db.delete(ribbonDisplays).where(eq(ribbonDisplays.id, id));
    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: "RIBBON_DELETED",
      targetType: "ribbon_display",
      targetId: String(id),
      detail: `Ribbon #${id} deleted: ${row.title || row.message.slice(0, 80)}`,
      meta: { status: row.status },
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

export function HEAD(req: Request) {
  return methodNotAllowed(["GET", "POST", "PUT", "PATCH", "DELETE"], req?.method);
}
