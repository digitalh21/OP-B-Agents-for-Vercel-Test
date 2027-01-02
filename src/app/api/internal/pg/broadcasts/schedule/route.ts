import { NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { broadcastDripSteps, broadcastSchedules } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Broadcast scheduler — the "Scheduled & Drip Queue" behind Banners & Popups.
 *
 * ONE campaign row in `broadcast_schedules` (name, mode, audience, the ordered
 * step list as jsonb, status) plus ONE `broadcast_drip_steps` row per slot, so a
 * single submission can schedule many dates and each slot can still be edited,
 * paused, resumed or deleted individually.
 *
 * Modes
 *   single   — one broadcast, optionally at a future `scheduledAt`
 *   scheduled— "Multi-Date Schedule": N explicit calendar slots in one campaign
 *   drip     — day offsets from a trigger (campaign start, or each user's join date)
 *   recurring— weekly, on ISO weekdays at a time of day
 *
 * Times are stored as TIMESTAMPTZ. The form collects IST wall-clock values and
 * converts them, so nothing depends on the server's timezone.
 */

const MODES = ["single", "scheduled", "drip", "recurring"] as const;
type Mode = (typeof MODES)[number];

const AUDIENCES = ["ALL", "AGENT", "MANAGER", "HR", "ADMIN"] as const;
const STEP_STATUSES = ["SCHEDULED", "ACTIVE_DRIP", "SENT", "PAUSED", "CANCELLED", "FAILED"] as const;

type Slot = {
  title?: string;
  body?: string;
  runAt?: string | null;
  dayOffset?: number | null;
  timeOfDay?: string | null;
  weekdays?: string | null;
  expiresAt?: string | null;
  /** TEXT | IMAGE | AUDIO | VIDEO */
  displayFormat?: string | null;
  imageUrl?: string | null;
  audioUrl?: string | null;
  videoUrl?: string | null;
};

const FORMATS = ["TEXT", "IMAGE", "AUDIO", "VIDEO"] as const;
function normFormat(v: unknown, img?: unknown, aud?: unknown, vid?: unknown): string {
  // Accepts the "TEXT ONLY" label as well as the stored TEXT value.
  const raw = String(v ?? "").trim().toUpperCase().replace(/[\s_-]+/g, "") === "TEXTONLY"
    ? "TEXT"
    : String(v ?? "").trim().toUpperCase();
  if ((FORMATS as readonly string[]).includes(raw)) return raw;
  if (img) return "IMAGE";
  if (aud) return "AUDIO";
  if (vid) return "VIDEO";
  return "TEXT";
}

/** Parses an ISO/`datetime-local` value into a Date, or null. */
function when(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "HH:MM" -> minutes, clamped; defaults to 10:00. */
function minutesOf(t: unknown): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t ?? "").trim());
  if (!m) return 10 * 60;
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return hh * 60 + mm;
}

/** Adds a day offset + time-of-day to a base date. */
function atOffset(base: Date, dayOffset: number, timeOfDay: unknown): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + dayOffset);
  const mins = minutesOf(timeOfDay);
  // IST is UTC+05:30 — the form collects IST wall time.
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCMinutes(mins - 330);
  return d;
}

export async function GET() {
  try {
    await ensureTables();
    await requireStaff();
    const [campaigns, steps] = await Promise.all([
      db.select().from(broadcastSchedules).orderBy(desc(broadcastSchedules.createdAt)).limit(200),
      db.select().from(broadcastDripSteps).orderBy(desc(broadcastDripSteps.runAt), desc(broadcastDripSteps.id)).limit(500),
    ]);
    return ok({
      campaigns: campaigns.map((c) => ({
        id: c.id,
        name: c.name,
        mode: c.mode,
        audienceRole: c.audienceRole,
        status: c.status,
        stepCount: Array.isArray(c.steps) ? (c.steps as unknown[]).length : 0,
        createdAt: c.createdAt?.toISOString() ?? null,
        updatedAt: c.updatedAt?.toISOString() ?? null,
      })),
      steps: steps.map((s) => ({
        id: s.id,
        campaignId: s.campaignId,
        campaignName: s.campaignName,
        mode: s.mode,
        stepIndex: s.stepIndex,
        dayOffset: s.dayOffset,
        runAt: s.runAt?.toISOString() ?? null,
        weekdays: s.weekdays,
        timeOfDay: s.timeOfDay,
        title: s.title,
        body: s.body,
        audienceRole: s.audienceRole,
        displayFormat: s.displayFormat,
        imageUrl: s.imageUrl,
        audioUrl: s.audioUrl,
        videoUrl: s.videoUrl,
        status: s.status,
        sentAt: s.sentAt?.toISOString() ?? null,
        broadcastId: s.broadcastId,
        lastError: s.lastError,
      })),
      counts: Object.fromEntries(
        STEP_STATUSES.map((st) => [st, steps.filter((s) => s.status === st).length]),
      ),
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    await ensureTables();
    const staff = await requireStaff();
    const body = (await request.json()) as {
      mode?: string;
      name?: string;
      audienceRole?: string;
      broadcastType?: string;
      trigger?: string;
      startDate?: string;
      title?: string;
      bodyText?: string;
      scheduledAt?: string;
      expiresAt?: string;
      displayFormat?: string;
      imageUrl?: string;
      audioUrl?: string;
      videoUrl?: string;
      slots?: Slot[];
      steps?: Slot[];
    };

    const mode = (MODES as readonly string[]).includes(body.mode ?? "") ? (body.mode as Mode) : "single";
    const audience = (AUDIENCES as readonly string[]).includes(body.audienceRole ?? "")
      ? (body.audienceRole as (typeof AUDIENCES)[number])
      : "AGENT";
    const broadcastType = body.broadcastType ?? "dismissible_popup";
    const name = (body.name ?? "").trim().slice(0, 140);
    if (!name) return fail("Campaign name is required", 422);

    /* ---- normalize every mode into one list of concrete steps ---- */
    type Prepared = {
      title: string;
      body: string;
      runAt: Date | null;
      dayOffset: number;
      weekdays: string | null;
      timeOfDay: string;
      stepIndex: number;
      displayFormat: string;
      imageUrl: string | null;
      audioUrl: string | null;
      videoUrl: string | null;
    };
    const prepared: Prepared[] = [];
    const push = (slot: Slot, i: number, fallbackTitle: string) => {
      const title = (slot.title ?? "").trim();
      const text = (slot.body ?? "").trim();
      if (!title || !text) throw Object.assign(new Error(`Step ${i + 1} needs both a title and a message`), { status: 422 });
      prepared.push({
        title: title.slice(0, 160),
        body: text.slice(0, 4000),
        runAt: when(slot.runAt),
        dayOffset: Math.max(0, Math.min(365, Number(slot.dayOffset ?? 0) || 0)),
        weekdays: slot.weekdays ? String(slot.weekdays).slice(0, 20) : null,
        timeOfDay: String(slot.timeOfDay ?? "10:00").slice(0, 5),
        stepIndex: i + 1,
        displayFormat: normFormat(slot.displayFormat, slot.imageUrl, slot.audioUrl, slot.videoUrl),
        imageUrl: slot.imageUrl ? String(slot.imageUrl).slice(0, 900) : null,
        audioUrl: slot.audioUrl ? String(slot.audioUrl).slice(0, 900) : null,
        videoUrl: slot.videoUrl ? String(slot.videoUrl).slice(0, 900) : null,
      });
    };

    try {
      if (mode === "single") {
        push(
          {
            title: body.title,
            body: body.bodyText,
            runAt: body.scheduledAt ?? null,
            timeOfDay: "10:00",
            displayFormat: body.displayFormat,
            imageUrl: body.imageUrl,
            audioUrl: body.audioUrl,
            videoUrl: body.videoUrl,
          },
          0,
          "Broadcast",
        );
      } else if (mode === "scheduled") {
        const slots = Array.isArray(body.slots) ? body.slots : [];
        if (slots.length === 0) return fail("Add at least one date & time slot", 422);
        if (slots.length > 60) return fail("A campaign may hold at most 60 scheduled dates", 422);
        slots.forEach((sl, i) => push(sl, i, "Slot"));
        for (const p of prepared) {
          if (!p.runAt) throw Object.assign(new Error("Every scheduled slot needs a date & time"), { status: 422 });
        }
      } else if (mode === "drip") {
        const steps = Array.isArray(body.steps) ? body.steps : [];
        if (steps.length === 0) return fail("Add at least one drip step", 422);
        if (steps.length > 30) return fail("A drip sequence may hold at most 30 steps", 422);
        steps.forEach((st, i) => push(st, i, "Drip step"));
        // Campaign-start drips get an absolute runAt now; user-join drips keep
        // only the offset, because each user's clock starts on their join date.
        const trigger = body.trigger === "user_join" ? "user_join" : "campaign_start";
        if (trigger === "campaign_start") {
          const base = when(body.startDate) ?? new Date();
          for (const p of prepared) p.runAt = atOffset(base, p.dayOffset, p.timeOfDay);
        } else {
          for (const p of prepared) p.runAt = null;
        }
      } else {
        // Recurring weekly — the dispatcher computes each next occurrence.
        const list = (Array.isArray(body.steps) ? body.steps : Array.isArray(body.slots) ? body.slots : []) as Slot[];
        if (list.length === 0) return fail("Add at least one recurring step", 422);
        list.forEach((st, i) => push(st, i, "Weekly step"));
        for (const p of prepared) {
          if (!p.weekdays) throw Object.assign(new Error("Recurring steps need at least one weekday"), { status: 422 });
        }
      }
    } catch (e) {
      const err = e as { message?: string; status?: number };
      return fail(err.message ?? "Invalid schedule", err.status ?? 422);
    }

    const trigger = body.trigger === "user_join" ? "user_join" : "campaign_start";

    const [campaign] = await db
      .insert(broadcastSchedules)
      .values({
        name,
        mode: mode === "scheduled" ? "scheduled" : mode,
        audienceRole: audience,
        steps: prepared.map((p) => ({
          stepIndex: p.stepIndex,
          title: p.title,
          body: p.body,
          runAt: p.runAt?.toISOString() ?? null,
          dayOffset: p.dayOffset,
          timeOfDay: p.timeOfDay,
          weekdays: p.weekdays,
        })),
        status: "active",
        createdBy: staff.id,
        displayFormat: prepared[0]?.displayFormat ?? "TEXT",
        imageUrl: prepared[0]?.imageUrl ?? null,
        audioUrl: prepared[0]?.audioUrl ?? null,
        videoUrl: prepared[0]?.videoUrl ?? null,
      })
      .returning({ id: broadcastSchedules.id });
    if (!campaign) return fail("Could not create the campaign", 500);
    const campaignKey = String(campaign.id);

    await db.insert(broadcastDripSteps).values(
      prepared.map((p) => ({
        campaignId: campaignKey,
        campaignName: name,
        mode: mode === "scheduled" ? "SCHEDULED_DATES" : mode === "drip" ? "ONBOARDING_DRIP" : mode === "recurring" ? "WEEKLY_RECURRING" : "ONE_OFF",
        stepIndex: p.stepIndex,
        dayOffset: p.dayOffset,
        runAt: p.runAt,
        weekdays: p.weekdays,
        timeOfDay: p.timeOfDay,
        title: p.title,
        body: p.body,
        audienceRole: audience,
        broadcastType,
        displayFormat: p.displayFormat,
        imageUrl: p.imageUrl,
        audioUrl: p.audioUrl,
        videoUrl: p.videoUrl,
        status: mode === "drip" && trigger === "user_join" ? "ACTIVE_DRIP" : "SCHEDULED",
        createdBy: staff.id,
      })),
    );

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "BROADCAST_SCHEDULED",
      detail: `${name}: ${mode} campaign with ${prepared.length} step(s) for ${audience}`,
      meta: { campaignId: campaign.id, mode, trigger, steps: prepared.length },
    });

    return ok({ created: true, campaignId: campaign.id, mode, trigger, steps: prepared.length }, 201);
  } catch (error) {
    return handleError(error);
  }
}

/** Edit, pause or resume one step, or pause/resume/cancel a whole campaign. */
export async function PATCH(request: Request) {
  try {
    await ensureTables();
    const staff = await requireStaff();
    const body = (await request.json()) as {
      stepId?: number;
      campaignId?: number;
      status?: string;
      title?: string;
      bodyText?: string;
      runAt?: string;
    };

    if (body.stepId) {
      const [step] = await db.select().from(broadcastDripSteps).where(eq(broadcastDripSteps.id, Number(body.stepId))).limit(1);
      if (!step) return fail("Scheduled step not found", 404);
      if (step.status === "SENT") return fail("A sent step can no longer be edited", 409);

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (body.status) {
        const next = body.status.trim().toUpperCase();
        if (!(STEP_STATUSES as readonly string[]).includes(next)) return fail(`Unknown status "${body.status}"`, 422);
        if (next === "SENT") return fail("Steps are marked SENT only by the dispatcher", 422);
        patch.status = next;
      }
      if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim().slice(0, 160);
      if (typeof body.bodyText === "string" && body.bodyText.trim()) patch.body = body.bodyText.trim().slice(0, 4000);
      if (body.runAt !== undefined) {
        const d = when(body.runAt);
        if (body.runAt && !d) return fail("Invalid date & time", 422);
        patch.runAt = d;
      }

      await db.update(broadcastDripSteps).set(patch).where(eq(broadcastDripSteps.id, step.id));
      await audit({
        actorId: staff.id,
        actorRole: staff.role,
        action: "BROADCAST_STEP_UPDATED",
        detail: `Step #${step.id} of "${step.campaignName}": ${Object.keys(patch).filter((k) => k !== "updatedAt").join(", ") || "no change"}`,
        meta: { stepId: step.id, campaignId: step.campaignId, patch: Object.keys(patch) },
      });
      return ok({ updated: true, stepId: step.id });
    }

    if (body.campaignId) {
      const [campaign] = await db.select().from(broadcastSchedules).where(eq(broadcastSchedules.id, Number(body.campaignId))).limit(1);
      if (!campaign) return fail("Campaign not found", 404);
      const next = (body.status ?? "").trim().toLowerCase();
      if (!["active", "paused", "cancelled", "completed"].includes(next)) return fail("Status must be active, paused, cancelled or completed", 422);

      const now = new Date();
      await db.update(broadcastSchedules).set({
        status: next,
        updatedAt: now,
        ...(next === "completed" ? { completedAt: now } : {}),
      }).where(eq(broadcastSchedules.id, campaign.id));
      // Pausing or cancelling a campaign pauses its pending steps too; resuming
      // restores only those that were paused, never ones already sent.
      if (next === "paused" || next === "cancelled" || next === "completed") {
        await db
          .update(broadcastDripSteps)
          .set({ status: next === "paused" ? "PAUSED" : next === "completed" ? "SENT" : "CANCELLED", updatedAt: now })
          .where(and(eq(broadcastDripSteps.campaignId, String(campaign.id)), inArray(broadcastDripSteps.status, ["SCHEDULED", "ACTIVE_DRIP", "PAUSED"])));
      } else if (next === "active") {
        await db
          .update(broadcastDripSteps)
          .set({ status: "SCHEDULED", updatedAt: now })
          .where(and(eq(broadcastDripSteps.campaignId, String(campaign.id)), eq(broadcastDripSteps.status, "PAUSED")));
      }

      await audit({
        actorId: staff.id,
        actorRole: staff.role,
        action: "BROADCAST_CAMPAIGN_UPDATED",
        detail: `Campaign "${campaign.name}" set to ${next}`,
        meta: { campaignId: campaign.id, status: next },
      });
      return ok({ updated: true, campaignId: campaign.id, status: next });
    }

    return fail("stepId or campaignId is required", 422);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureTables();
    const staff = await requireStaff();
    const url = new URL(request.url);
    const stepId = Number(url.searchParams.get("stepId") ?? 0);
    const campaignId = Number(url.searchParams.get("campaignId") ?? 0);

    if (stepId) {
      const removed = await db.delete(broadcastDripSteps).where(eq(broadcastDripSteps.id, stepId)).returning({ id: broadcastDripSteps.id, campaignName: broadcastDripSteps.campaignName, title: broadcastDripSteps.title });
      if (removed.length === 0) return fail("Scheduled step not found", 404);
      await audit({ actorId: staff.id, actorRole: staff.role, action: "BROADCAST_STEP_DELETED", detail: `Deleted step #${stepId} ("${removed[0]?.title}") from "${removed[0]?.campaignName}"`, meta: { stepId } });
      return ok({ deleted: 1, stepId });
    }

    if (campaignId) {
      const [campaign] = await db.select().from(broadcastSchedules).where(eq(broadcastSchedules.id, campaignId)).limit(1);
      if (!campaign) return fail("Campaign not found", 404);
      const steps = await db.delete(broadcastDripSteps).where(eq(broadcastDripSteps.campaignId, String(campaignId))).returning({ id: broadcastDripSteps.id });
      await db.delete(broadcastSchedules).where(eq(broadcastSchedules.id, campaignId));
      await audit({ actorId: staff.id, actorRole: staff.role, action: "BROADCAST_CAMPAIGN_DELETED", detail: `Deleted campaign "${campaign.name}" and ${steps.length} step(s)`, meta: { campaignId, steps: steps.length } });
      return ok({ deleted: steps.length, campaignId });
    }

    return fail("stepId or campaignId is required", 422);
  } catch (error) {
    return handleError(error);
  }
}

/** The canonical step statuses, shared with the dispatcher. */
const SCHEDULE_STEP_STATUSES = STEP_STATUSES;


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST", "PATCH", "DELETE"] }, { status: 200, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" } });
}
