export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tickets } from "@/db/schema";
import { handleError, methodNotAllowed, ok, fail } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { assertWritable } from "@/lib/read-only";
import { audit } from "@/lib/api";
import { tursoConfigured } from "@/lib/turso";
import { adjustTicketQueue, getTicketRecord } from "@/lib/turso-support";
import { computeQueueNo, queueStepMinutes } from "@/lib/request-queue";
import { getSetting, invalidateSettings, setSetting } from "@/lib/settings";

/** Durable Supabase mirror of every queue adjustment (key/value, no schema change). */
const QUEUE_MIRROR_KEY = "queue_overrides";

/**
 * Mirrors a queue change into Supabase so the override survives even when the
 * ticket itself lives in Turso (the authoritative store for helpdesk tickets).
 * Keeps the last 300 changes as `{ [ticketId]: { ticketNumber, initialQueueNo,
 * queueOverride, queueNo, updatedAt, updatedBy } }`.
 */
async function mirrorOverride(
  ticketId: string,
  entry: { ticketNumber?: string | null; initialQueueNo: number; queueOverride: number | null; queueNo: number },
  actorId: string,
) {
  try {
    const raw = await getSetting(QUEUE_MIRROR_KEY).catch(() => "");
    let map: Record<string, unknown> = {};
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) map = parsed as Record<string, unknown>;
      } catch {
        map = {};
      }
    }
    map[ticketId] = {
      ticketNumber: entry.ticketNumber ?? null,
      initialQueueNo: entry.initialQueueNo,
      queueOverride: entry.queueOverride,
      queueNo: entry.queueNo,
      updatedAt: new Date().toISOString(),
      updatedBy: actorId,
    };
    const keys = Object.keys(map);
    if (keys.length > 300) {
      keys
        .sort((x, y) => String((map[x] as { updatedAt?: string })?.updatedAt ?? "").localeCompare(String((map[y] as { updatedAt?: string })?.updatedAt ?? "")))
        .slice(0, keys.length - 300)
        .forEach((k) => delete map[k]);
    }
    await setSetting(QUEUE_MIRROR_KEY, JSON.stringify(map), actorId);
    invalidateSettings();
  } catch {
    /* the mirror is best-effort — Turso/Postgres already hold the value */
  }
}

export const dynamic = "force-dynamic";

/**
 * POST /api/support/queue  { ticketId, delta }
 *
 * Management queue control — every Queue # badge carries a small "−1" control
 * for staff. It shifts the ticket's stored starting value by `delta` (never
 * below 1) so the displayed Queue # and its countdown move immediately and the
 * change is persisted (Turso when configured, otherwise Supabase `tickets`).
 * Staff only, blocked by read-only mode, audited to Turso.
 */
export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    const blocked = await assertWritable(staff);
    if (blocked) return blocked;

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const ticketId = String(body.ticketId ?? "").trim();
    if (!ticketId) return fail("ticketId is required", 422);
    // Two modes: relative (-1 / -5 via `delta`) or absolute ("Edit Queue #" via
    // `queueNo` / `set`). Both persist `initial_queue_no` + `queue_override`.
    const hasSet = body.queueNo !== undefined || body.set !== undefined;
    const rawSet = Number(body.queueNo ?? body.set ?? 0);
    if (hasSet && (!Number.isFinite(rawSet) || rawSet < 1)) return fail("Queue number must be 1 or more", 422);
    const rawDelta = Number(body.delta ?? -1);
    const delta = Number.isFinite(rawDelta) ? Math.max(-50, Math.min(50, Math.trunc(rawDelta))) : -1;

    if (tursoConfigured()) {
      const res = await adjustTicketQueue(ticketId, hasSet ? { set: rawSet } : { delta });
      if (!res) return fail("Ticket not found", 404);

      // Mirror into the Supabase `tickets` row (matched by ticket number) so the
      // override is stored in PostgreSQL as well — best-effort.
      try {
        const record = await getTicketRecord(ticketId);
        if (record?.ticketNumber) {
          await db
            .update(tickets)
            .set({ initialQueueNo: res.initialQueueNo, queueOverride: res.queueNo, updatedAt: new Date() })
            .where(eq(tickets.ticketNumber, record.ticketNumber));
        }
      } catch {
        /* Supabase is optional here — Turso stays authoritative for tickets */
      }
      await mirrorOverride(ticketId, { initialQueueNo: res.initialQueueNo, queueOverride: res.queueOverride, queueNo: res.queueNo }, staff.id);

      void audit({
        actorId: staff.id,
        actorRole: staff.role,
        action: "QUEUE_NUMBER_ADJUSTED",
        detail: hasSet
          ? `Queue # for ticket ${ticketId} set to ${res.queueNo}`
          : `Queue # for ticket ${ticketId} adjusted by ${delta} → ${res.queueNo}`,
        meta: { ticketId, delta: hasSet ? null : delta, set: hasSet ? rawSet : null, initialQueueNo: res.initialQueueNo, queueOverride: res.queueOverride, queueNo: res.queueNo },
      });
      return ok({ ok: true, ticketId, initialQueueNo: res.initialQueueNo, queueOverride: res.queueOverride, queueNo: res.queueNo, storage: "turso" });
    }

    // Supabase-only path (tickets table).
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
    void audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "QUEUE_NUMBER_ADJUSTED",
      detail: hasSet ? `Queue # for ticket ${numericId} set to ${queueNo}` : `Queue # for ticket ${numericId} adjusted by ${delta} → ${queueNo}`,
      meta: { ticketId: numericId, delta: hasSet ? null : delta, set: hasSet ? rawSet : null, initialQueueNo: next, queueOverride: override, queueNo },
    });
    return ok({ ok: true, ticketId: numericId, initialQueueNo: next, queueOverride: override, queueNo, storage: "postgres" });
  } catch (error) {
    return handleError(error);
  }
}

export function GET() {
  return methodNotAllowed(["POST"], "GET");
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
