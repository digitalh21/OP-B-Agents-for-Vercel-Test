export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tickets } from "@/db/schema";
import { audit, fail, handleError, methodNotAllowed, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { assertWritable } from "@/lib/read-only";
import { tursoConfigured } from "@/lib/turso";
import { adjustTicketQueue, getTicketRecord } from "@/lib/turso-support";
import { computeQueueNo, queueStepMinutes } from "@/lib/request-queue";
import { getSetting, invalidateSettings, setSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Durable Supabase mirror of every queue adjustment (key/value, no schema change). */
const QUEUE_MIRROR_KEY = "queue_overrides";

type MirrorEntry = {
  ticketNumber?: string | null;
  initialQueueNo?: number;
  queueOverride?: number | null;
  queueNo?: number;
  updatedAt?: string;
  updatedBy?: string;
};

async function readMirror(): Promise<Record<string, MirrorEntry>> {
  try {
    const raw = await getSetting(QUEUE_MIRROR_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, MirrorEntry>) : {};
  } catch {
    return {};
  }
}

async function writeMirror(key: string, entry: MirrorEntry, actorId: string): Promise<void> {
  try {
    const map = await readMirror();
    map[key] = { ...entry, updatedAt: new Date().toISOString(), updatedBy: actorId };
    const keys = Object.keys(map);
    if (keys.length > 300) {
      keys
        .sort((x, y) => String(map[x]?.updatedAt ?? "").localeCompare(String(map[y]?.updatedAt ?? "")))
        .slice(0, keys.length - 300)
        .forEach((k) => delete map[k]);
    }
    await setSetting(QUEUE_MIRROR_KEY, JSON.stringify(map), actorId);
    invalidateSettings();
  } catch {
    /* best-effort mirror */
  }
}

/**
 * POST /api/queue/adjust — management queue control, everywhere.
 *
 *   { ticketId, delta | queueNo }          → help-desk ticket queue
 *   { entity, entityId, delta | queueNo }  → approvals / lead requests / corrections …
 *
 * Management/Admin only (staff), blocked by read-only mode, persisted in
 * Supabase (`tickets.queue_override` when the row exists + the durable
 * `system_settings.queue_overrides` map) AND Turso, audited as
 * `QUEUE_NUMBER_ADJUSTED`. Never drops below 1.
 */
export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    const blocked = await assertWritable(staff);
    if (blocked) return blocked;

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const entity = String(body.entity ?? "").trim();
    const entityId = String(body.entityId ?? "").trim();
    const ticketId = String(body.ticketId ?? (entity === "ticket" ? entityId : "")).trim();
    if (!ticketId && !(entity && entityId)) {
      return fail("ticketId (or entity + entityId) is required", 422);
    }

    const hasSet = body.queueNo !== undefined || body.set !== undefined;
    const rawSet = Number(body.queueNo ?? body.set ?? 0);
    if (hasSet && (!Number.isFinite(rawSet) || rawSet < 1)) return fail("Queue number must be 1 or more", 422);
    const rawDelta = Number(body.delta ?? -1);
    const delta = Number.isFinite(rawDelta) ? Math.max(-50, Math.min(50, Math.trunc(rawDelta))) : -1;

    /* ------------------------- help-desk ticket ------------------------- */
    if (ticketId) {
      if (tursoConfigured()) {
        const res = await adjustTicketQueue(ticketId, hasSet ? { set: rawSet } : { delta });
        if (!res) return fail("Ticket not found", 404);

        try {
          const record = await getTicketRecord(ticketId);
          if (record?.ticketNumber) {
            await db
              .update(tickets)
              .set({ initialQueueNo: res.initialQueueNo, queueOverride: res.queueNo, updatedAt: new Date() })
              .where(eq(tickets.ticketNumber, record.ticketNumber));
          }
          await writeMirror(
            ticketId,
            { ticketNumber: record?.ticketNumber ?? null, initialQueueNo: res.initialQueueNo, queueOverride: res.queueOverride, queueNo: res.queueNo },
            staff.id,
          );
        } catch {
          /* Supabase mirror is best-effort — Turso stays authoritative for tickets */
        }

        void audit({
          actorId: staff.id,
          actorRole: staff.role,
          action: "QUEUE_NUMBER_ADJUSTED",
          detail: hasSet
            ? `Queue # for ticket ${ticketId} set to ${res.queueNo}`
            : `Queue # for ticket ${ticketId} adjusted by ${delta} → ${res.queueNo}`,
          meta: { ticketId, delta: hasSet ? null : delta, set: hasSet ? rawSet : null, queueNo: res.queueNo },
        });
        return ok({ ok: true, ticketId, initialQueueNo: res.initialQueueNo, queueOverride: res.queueOverride, queueNo: res.queueNo, storage: "turso" });
      }

      const numericId = Number(ticketId);
      if (!Number.isInteger(numericId) || numericId <= 0) return fail("Invalid ticket id", 422);
      const [row] = await db.select().from(tickets).where(eq(tickets.id, numericId)).limit(1);
      if (!row) return fail("Ticket not found", 404);
      const step = Number(row.queueStepMinutes ?? 0) || queueStepMinutes();
      const shown = computeQueueNo(row.initialQueueNo ?? null, step, row.createdAt, Date.now(), row.queueOverride ?? null) ?? 50;
      const base = Number(row.initialQueueNo ?? 0) > 0 ? Number(row.initialQueueNo) : shown;
      const next = hasSet ? Math.max(1, Math.round(rawSet)) : Math.max(1, base + delta);
      const override = hasSet ? next : null;
      await db
        .update(tickets)
        .set({ initialQueueNo: next, queueStepMinutes: step, queueOverride: override, updatedAt: new Date() })
        .where(eq(tickets.id, numericId));
      const queueNo = hasSet ? next : (computeQueueNo(next, step, row.createdAt, Date.now(), null) ?? next);
      await writeMirror(ticketId, { initialQueueNo: next, queueOverride: override, queueNo }, staff.id);
      void audit({
        actorId: staff.id,
        actorRole: staff.role,
        action: "QUEUE_NUMBER_ADJUSTED",
        detail: hasSet ? `Queue # for ticket ${numericId} set to ${queueNo}` : `Queue # for ticket ${numericId} adjusted by ${delta} → ${queueNo}`,
        meta: { ticketId: numericId, delta: hasSet ? null : delta, set: hasSet ? rawSet : null, queueNo },
      });
      return ok({ ok: true, ticketId: numericId, initialQueueNo: next, queueOverride: override, queueNo, storage: "postgres" });
    }

    /* --------- approvals / lead requests / corrections (generic rows) -------- */
    const key = `${entity}:${entityId}`;
    const mirror = await readMirror();
    const current = mirror[key];
    const currentNo = Number(current?.queueNo ?? 0) || null;
    if (currentNo === null && !hasSet) return fail("No queue override yet — set an explicit queue number first", 422);
    const next = hasSet ? Math.max(1, Math.round(rawSet)) : Math.max(1, (currentNo ?? 50) + delta);
    await writeMirror(key, { initialQueueNo: next, queueOverride: next, queueNo: next }, staff.id);

    void audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "QUEUE_NUMBER_ADJUSTED",
      detail: hasSet ? `Queue # for ${key} set to ${next}` : `Queue # for ${key} adjusted by ${delta} → ${next}`,
      meta: { entity, entityId, delta: hasSet ? null : delta, set: hasSet ? rawSet : null, queueNo: next },
    });
    return ok({ ok: true, entity, entityId, initialQueueNo: next, queueOverride: next, queueNo: next, storage: "postgres" });
  } catch (error) {
    return handleError(error);
  }
}

export function GET() {
  return methodNotAllowed(["POST"], "GET");
}
export function PUT() {
  return methodNotAllowed(["POST"], "PUT");
}
export function PATCH() {
  return methodNotAllowed(["POST"], "PATCH");
}
export function DELETE() {
  return methodNotAllowed(["POST"], "DELETE");
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
}
