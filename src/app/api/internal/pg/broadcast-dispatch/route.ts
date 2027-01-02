import { NextResponse } from "next/server";
export const runtime = "nodejs";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { broadcastDripSteps, broadcasts, users } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Broadcast dispatcher — promotes DUE scheduled/drip steps into live `broadcasts`
 * rows so agents actually see them.
 *
 * Trigger it from the Admin "Run dispatcher now" button, or point an external
 * scheduler (Supabase cron / pg_cron / GitHub Actions) at it every few minutes
 * with `Authorization: Bearer <CRON_SECRET>`. A signed-in staff session is also
 * accepted, matching the existing /api/cron/daily-cleanup pattern.
 *
 * Idempotent by construction:
 *   SCHEDULED_DATES / ONE_OFF  -> marked SENT with the created broadcast id, so a
 *                                 second run can never double-send
 *   WEEKLY_RECURRING           -> sends, then advances run_at to the next matching
 *                                 weekday, staying SCHEDULED
 *   ONBOARDING_DRIP (user join)-> the parent step stays ACTIVE_DRIP; one child row
 *                                 per user records the send, which is the dedupe key
 */

const ISO_WEEKDAY = ["", "1", "2", "3", "4", "5", "6", "7"]; // Sun..Sat -> ISO 1..7

async function authorize(request: Request): Promise<{ id: string; name: string; role: string } | null> {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  const header = request.headers.get("authorization") ?? "";
  if (secret && header === `Bearer ${secret}`) {
    return { id: "00000000-0000-4000-8000-000000000000", name: "Broadcast scheduler", role: "SYSTEM" };
  }
  try {
    const staff = await requireStaff();
    return { id: staff.id, name: staff.name, role: staff.role };
  } catch {
    return null;
  }
}

/** Next occurrence of one of the ISO weekdays at HH:MM IST, strictly after `from`. */
function nextWeeklyOccurrence(weekdays: string, timeOfDay: string, from: Date): Date | null {
  const wanted = weekdays
    .split(",")
    .map((d) => Number(d.trim()))
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  if (wanted.length === 0) return null;
  const [hh, mm] = (timeOfDay || "10:00").split(":").map((n) => Number(n) || 0);
  for (let add = 0; add <= 8; add++) {
    const candidate = new Date(from.getTime() + add * 86_400_000);
    // IST wall time -> UTC
    candidate.setUTCHours(0, 0, 0, 0);
    candidate.setUTCMinutes((hh ?? 10) * 60 + (mm ?? 0) - 330);
    if (candidate.getTime() <= from.getTime()) continue;
    const iso = Number(ISO_WEEKDAY[candidate.getUTCDay()] ?? 0);
    // The weekday of the IST date, not the UTC date.
    const istDate = new Date(candidate.getTime() + 330 * 60_000);
    const istIso = Number(ISO_WEEKDAY[new Date(istDate).getUTCDay()] ?? 0);
    if (wanted.includes(istIso) || wanted.includes(iso)) return candidate;
  }
  return null;
}

export async function POST(request: Request) {
  try {
    await ensureTables();
    const actor = await authorize(request);
    if (!actor) return fail("Not authorized — sign in as staff or send Authorization: Bearer <CRON_SECRET>", 401);

    const now = new Date();
    const sent: Array<{ stepId: number; broadcastId: number; title: string }> = [];
    const failed: Array<{ stepId: number; reason: string }> = [];

    /* ---------- 1. absolute-time steps that are due ---------- */
    const due = await db
      .select()
      .from(broadcastDripSteps)
      .where(
        and(
          inArray(broadcastDripSteps.status, ["SCHEDULED"]),
          sql`${broadcastDripSteps.runAt} is not null`,
          sql`${broadcastDripSteps.runAt} <= ${now}`,
        ),
      )
      .orderBy(broadcastDripSteps.runAt)
      .limit(100);

    for (const step of due) {
      try {
        const [created] = await db
          .insert(broadcasts)
          .values({
            title: step.title,
            body: step.body,
            kind: "POPUP",
            broadcastType: step.broadcastType,
            audienceRole: step.audienceRole,
            requireAcknowledgment: step.broadcastType === "strict_lock" || step.broadcastType === "management_lock",
            displayFormat: step.displayFormat,
            format: step.displayFormat,
            mediaType: step.displayFormat,
            imageUrl: step.imageUrl,
            audioUrl: step.audioUrl,
            videoUrl: step.videoUrl,
            isActive: true,
            scheduledAt: step.runAt,
            createdBy: step.createdBy,
          })
          .returning({ id: broadcasts.id });
        if (!created) throw new Error("insert returned no row");

        if (step.mode === "WEEKLY_RECURRING") {
          // Advance to the next matching weekday instead of retiring the step.
          const next = nextWeeklyOccurrence(step.weekdays ?? "", step.timeOfDay, now);
          await db
            .update(broadcastDripSteps)
            .set({ runAt: next, sentAt: now, broadcastId: created.id, lastError: null, updatedAt: now, status: next ? "SCHEDULED" : "CANCELLED" })
            .where(eq(broadcastDripSteps.id, step.id));
        } else {
          await db
            .update(broadcastDripSteps)
            .set({ status: "SENT", sentAt: now, broadcastId: created.id, lastError: null, updatedAt: now })
            .where(eq(broadcastDripSteps.id, step.id));
        }
        sent.push({ stepId: step.id, broadcastId: created.id, title: step.title });
      } catch (e) {
        const reason = e instanceof Error ? e.message.slice(0, 200) : "unknown";
        await db
          .update(broadcastDripSteps)
          .set({ status: "FAILED", lastError: reason, updatedAt: now })
          .where(eq(broadcastDripSteps.id, step.id));
        failed.push({ stepId: step.id, reason });
      }
    }

    /* ---------- 2. onboarding drips keyed to each user's join date ---------- */
    const drips = await db
      .select()
      .from(broadcastDripSteps)
      .where(and(eq(broadcastDripSteps.mode, "ONBOARDING_DRIP"), eq(broadcastDripSteps.status, "ACTIVE_DRIP"), isNull(broadcastDripSteps.runAt)))
      .limit(50);

    let dripSends = 0;
    for (const step of drips) {
      try {
        // Eligible = active users in the audience whose account is at least
        // dayOffset days old and who have not already received THIS step.
        const audienceFilter =
          step.audienceRole === "ALL"
            ? sql`true`
            : sql`${users.role} = ${step.audienceRole}`;
        const eligible = await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(
            and(
              eq(users.isActive, true),
              audienceFilter,
              sql`${users.createdAt} <= ${new Date(now.getTime() - step.dayOffset * 86_400_000)}`,
              // Qualified as "users"."id" — an unqualified ${users.id} would
              // resolve to the inner d.id (integer) and fail against the uuid
              // column, silently breaking onboarding-drip dispatch.
              sql`not exists (
                select 1 from broadcast_drip_steps d
                where d.campaign_id = ${step.campaignId}
                  and d.step_index = ${step.stepIndex}
                  and d.target_user_id = "users"."id"
              )`,
            ),
          )
          .limit(200);

        for (const u of eligible) {
          const [created] = await db
            .insert(broadcasts)
            .values({
              title: step.title,
              body: step.body,
              kind: "POPUP",
              broadcastType: step.broadcastType,
              audienceRole: step.audienceRole,
              targetUserId: u.id,
              requireAcknowledgment: step.broadcastType === "strict_lock" || step.broadcastType === "management_lock",
              displayFormat: step.displayFormat,
              format: step.displayFormat,
              mediaType: step.displayFormat,
              imageUrl: step.imageUrl,
              audioUrl: step.audioUrl,
              videoUrl: step.videoUrl,
              isActive: true,
              scheduledAt: now,
              createdBy: step.createdBy,
            })
            .returning({ id: broadcasts.id });
          if (!created) continue;
          // Child row = the per-user dedupe record; the parent stays ACTIVE_DRIP.
          await db.insert(broadcastDripSteps).values({
            campaignId: step.campaignId,
            campaignName: step.campaignName,
            mode: "ONBOARDING_DRIP",
            stepIndex: step.stepIndex,
            dayOffset: step.dayOffset,
            timeOfDay: step.timeOfDay,
            title: step.title,
            body: step.body,
            displayFormat: step.displayFormat,
            imageUrl: step.imageUrl,
            audioUrl: step.audioUrl,
            videoUrl: step.videoUrl,
            audienceRole: step.audienceRole,
            broadcastType: step.broadcastType,
            targetUserId: u.id,
            status: "SENT",
            sentAt: now,
            broadcastId: created.id,
            createdBy: step.createdBy,
          });
          dripSends += 1;
        }
      } catch (e) {
        const reason = e instanceof Error ? e.message.slice(0, 200) : "unknown";
        await db.update(broadcastDripSteps).set({ lastError: reason, updatedAt: now }).where(eq(broadcastDripSteps.id, step.id));
        failed.push({ stepId: step.id, reason });
      }
    }

    /* ---------- 3. activate broadcasts whose start time has passed ----------
       A broadcast created with a future scheduledAt is stored INACTIVE so it
       cannot be seen early; this flips it on at its start time. */
    const activated = await db
      .update(broadcasts)
      .set({ isActive: true })
      .where(and(eq(broadcasts.isActive, false), sql`${broadcasts.scheduledAt} is not null`, sql`${broadcasts.scheduledAt} <= ${now}`))
      .returning({ id: broadcasts.id, title: broadcasts.title });

    if (sent.length || dripSends || activated.length) {
      await audit({
        actorId: actor.role === "SYSTEM" ? null : actor.id,
        actorRole: actor.role,
        action: "BROADCAST_DISPATCH",
        detail: `Dispatched ${sent.length} scheduled step(s), ${dripSends} onboarding message(s), activated ${activated.length} timed broadcast(s)`,
        meta: { sent, dripSends, failed },
      });
    }

    return ok({ ranAt: now.toISOString(), dispatched: sent.length, dripSends, activated: activated.length, failed, sent });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
}

export async function GET() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}
