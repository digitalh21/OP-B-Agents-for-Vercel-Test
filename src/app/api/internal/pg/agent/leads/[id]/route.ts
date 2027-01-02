export const runtime = "nodejs";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  callLogs,
  correctionRequests,
  dealApprovals,
  leads,
  niches,
  notifications,
  templates,
  uploads,
  users,
} from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { assertWritable } from "@/lib/read-only";
import { requireUser } from "@/lib/auth";
import { applyFieldPolicy, fieldRoleForUser, getFieldPolicy, modeFor, myLeadsFieldSet, projectLead } from "@/lib/field-visibility";
import { agentHistoryVisible } from "@/lib/settings";
import { bumpDailyActivity } from "@/lib/activity";
import { resolveCommission } from "@/lib/commission";
import { crmLeads, historyAccessRequests } from "@/db/schema";
import { routeLeadsToLostTab, safeSetCrmPipelineStatus } from "@/lib/research-leads";
import { isCallOutcome } from "@/lib/my-leads";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Human label written to lead_status / pipeline_status for each status. */
const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  IN_PROGRESS: "In Process",
  CALLBACK: "Call back",
  NO_RESPONSE: "No Response",
  PAYMENT_APPROVAL: "Payment Approval",
  REJECTED: "Reject / Not Interest",
};

/** Statuses an agent may submit from the My Leads workspace. */
const REPORT_STATUSES = [
  "PENDING",
  "IN_PROGRESS",
  "CALLBACK",
  "NO_RESPONSE",
  "PAYMENT_APPROVAL",
  "REJECTED",
] as const;

/**
 * Await a side-effect (Turso audit write) for at most `ms`. The audit trail is
 * written directly to Turso, but the agent's save must never wait on it: if the
 * write is slow the response goes out immediately and the write still finishes
 * in the background on this Node process.
 */
async function withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function loadLead(id: number) {
  const [row] = await db
    .select({ lead: leads, nicheName: niches.name, nicheSlug: niches.slug })
    .from(leads)
    .leftJoin(niches, eq(niches.id, leads.nicheId))
    .where(eq(leads.id, id))
    .limit(1);
  return row;
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const policy = await getFieldPolicy();
    const fieldRole = await fieldRoleForUser(user);
    const id = Number((await params).id);
    if (!Number.isFinite(id)) return fail("Invalid lead id", 400);

    const row = await loadLead(id);
    if (!row) return fail("Lead not found", 404);

    // Universal "Open Lead": an agent may READ any lead they can reference from a
    // ticket, error report or decision notice. Write actions below stay locked to
    // leads actually assigned to them.
    if (row.lead.assignedAgentId !== user.id) {
      const [xNotes, xTpl, xProof] = await Promise.all([
        db
          .select({
            id: callLogs.id,
            status: callLogs.status,
            notes: callLogs.notes,
            durationSeconds: callLogs.durationSeconds,
            createdAt: callLogs.createdAt,
            callStartedAt: callLogs.callStartedAt,
          })
          .from(callLogs)
          .where(and(eq(callLogs.leadId, id), ne(callLogs.agentId, user.id), ne(callLogs.status, "DIALING")))
          .orderBy(desc(callLogs.createdAt))
          .limit(10),
        db
          .select({ id: templates.id, title: templates.title, body: templates.body })
          .from(templates)
          .where(sql`${templates.nicheId} is null or ${templates.nicheId} = ${row.lead.nicheId}`)
          .orderBy(templates.id),
        db
          .select({
            id: uploads.id,
            kind: uploads.kind,
            fileName: uploads.fileName,
            mimeType: uploads.mimeType,
            createdAt: uploads.createdAt,
          })
          .from(uploads)
          .where(eq(uploads.leadId, id))
          .orderBy(desc(uploads.createdAt))
          .limit(20),
      ]);

      const xFields = applyFieldPolicy(
        projectLead({
          ...row.lead,
          nicheName: row.nicheName,
          categoryName: row.nicheName,
        } as Record<string, unknown>),
        policy,
        fieldRole,
      );

      return ok({
        lead: {
          id: row.lead.id,
          callCount: row.lead.callCount,
          dealAmount: row.lead.dealAmount,
          contactName: row.lead.contactName,
          lastTouchedAt: row.lead.lastTouchedAt,
          assignedAt: row.lead.assignedAt,
          assignedAgentId: row.lead.assignedAgentId,
          ...xFields,
        },
        readOnly: true,
        assignedToMe: false,
        canDial: false,
        dialTarget: null,
        fieldPolicy: Object.fromEntries(
          Object.keys(policy)
            .filter((k) => modeFor(policy, k, fieldRole) !== "VISIBLE")
            .map((k) => [k, modeFor(policy, k, fieldRole)]),
        ),
        submitted: true,
        history: { allowed: false, pastCount: xNotes.length, requests: [] },
        pastNotes: xNotes,
        myLogs: [],
        templates: xTpl,
        uploads: xProof,
        correction: [],
        deals: [],
        lastRejection: null,
        proofLocked: true,
        commission: null,
      });
    }

    const historyAllowed = await agentHistoryVisible();
    const [pastNotes, myLogs, tpl, proof, histReqs, deals, correction] = await Promise.all([
      // Past-agent notes are returned ONLY when the admin toggle allows it.
      historyAllowed
        ? db
            .select({
              id: callLogs.id,
              status: callLogs.status,
              notes: callLogs.notes,
              durationSeconds: callLogs.durationSeconds,
              createdAt: callLogs.createdAt,
              callStartedAt: callLogs.callStartedAt,
            })
            .from(callLogs)
            .where(and(eq(callLogs.leadId, id), ne(callLogs.agentId, user.id), ne(callLogs.status, "DIALING")))
            .orderBy(desc(callLogs.createdAt))
            .limit(15)
        : Promise.resolve([] as Array<{ id: number; status: string; notes: string | null; durationSeconds: number; createdAt: string; callStartedAt: string | null }>),
      db
        .select()
        .from(callLogs)
        .where(and(eq(callLogs.leadId, id), eq(callLogs.agentId, user.id)))
        .orderBy(desc(callLogs.createdAt))
        .limit(5),
      db
        .select({ id: templates.id, title: templates.title, body: templates.body })
        .from(templates)
        .where(sql`${templates.nicheId} is null or ${templates.nicheId} = ${row.lead.nicheId}`)
        .orderBy(templates.id),
      db
        .select({
          id: uploads.id,
          kind: uploads.kind,
          fileName: uploads.fileName,
          mimeType: uploads.mimeType,
          createdAt: uploads.createdAt,
        })
        .from(uploads)
        .where(eq(uploads.leadId, id))
        .orderBy(desc(uploads.createdAt))
        .limit(20),
      db
        .select({
          id: historyAccessRequests.id,
          status: historyAccessRequests.status,
          resolvedNote: historyAccessRequests.resolvedNote,
          createdAt: historyAccessRequests.createdAt,
        })
        .from(historyAccessRequests)
        .where(and(eq(historyAccessRequests.leadId, id), eq(historyAccessRequests.userId, user.id)))
        .orderBy(desc(historyAccessRequests.createdAt))
        .limit(3),
      db
        .select({
          id: dealApprovals.id,
          status: dealApprovals.status,
          amount: dealApprovals.amount,
          commission: dealApprovals.commission,
          rejectionReason: dealApprovals.rejectionReason,
          reviewNote: dealApprovals.reviewNote,
          decidedAt: dealApprovals.decidedAt,
          createdAt: dealApprovals.createdAt,
        })
        .from(dealApprovals)
        .where(eq(dealApprovals.leadId, id))
        .orderBy(desc(dealApprovals.createdAt)),
      db
        .select({
          id: correctionRequests.id,
          status: correctionRequests.status,
          reason: correctionRequests.reason,
          createdAt: correctionRequests.createdAt,
        })
        .from(correctionRequests)
        .where(and(eq(correctionRequests.leadId, id), eq(correctionRequests.userId, user.id)))
        .orderBy(desc(correctionRequests.createdAt))
        .limit(5),
    ]);

    // Append-only timeline: a correction approval never deletes history. The form
    // unlocks when the newest APPROVED correction is newer than the newest report.
    const latestApproved = correction.find((c) => c.status === "APPROVED");
    const latestLog = myLogs.find((l) => l.status !== "DIALING");
    const submitted = Boolean(latestLog) && !(latestApproved && new Date(latestApproved.createdAt) > new Date(latestLog!.createdAt));
    const rejectedFlag = deals.some((d) => d.status === "REJECTED");

    // Strict Role Field Visibility Matrix only — there is no per-lead Locked state.
    const raw = {
      ...row.lead,
      nicheName: row.nicheName,
      categoryName: row.nicheName,
    } as Record<string, unknown>;

    const fields = applyFieldPolicy(projectLead(raw), policy, fieldRole);

    return ok({
      lead: {
        // engine metadata
        id: row.lead.id,
        callCount: row.lead.callCount,
        dealAmount: row.lead.dealAmount,
        contactName: row.lead.contactName,
        lastTouchedAt: row.lead.lastTouchedAt,
        assignedAt: row.lead.assignedAt,
        archivedForAgent: row.lead.archivedForAgent,
        cycleCount: row.lead.cycleCount,
        // policy-projected fields (hidden fields omitted entirely)
        ...fields,
        // …plus the 15 My Leads workspace columns, always present for the assignee
        ...myLeadsFieldSet(raw),
      },
      canDial: modeFor(policy, "phone", fieldRole) !== "HIDDEN",
      commission: await resolveCommission(user.id),
      dialTarget: modeFor(policy, "phone", fieldRole) === "HIDDEN" ? null : row.lead.phoneNormalized ?? row.lead.phone,
      fieldPolicy: Object.fromEntries(
        Object.keys(policy)
          .filter((k) => modeFor(policy, k, fieldRole) !== "VISIBLE")
          .map((k) => [k, modeFor(policy, k, fieldRole)]),
      ),
      submitted,
      lastRejection: (() => {
        const rejected = [...deals].reverse().find((d) => d.status === "REJECTED");
        return rejected
          ? {
              id: rejected.id,
              rejectionReason: rejected.rejectionReason,
              reviewNote: rejected.reviewNote,
              amount: rejected.amount,
              decidedAt: rejected.decidedAt,
            }
          : null;
      })(),
      proofLocked: rejectedFlag,
      history: {
        allowed: historyAllowed,
        pastCount: pastNotes.length,
        requests: histReqs,
      },
      pastNotes,
      myLogs,
      templates: tpl,
      uploads: proof,
      correction,
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireUser();
    // Read-only mode ("Disable Actions") blocks every mutation with a 403.
    const __readOnly = await assertWritable(user);
    if (__readOnly) return __readOnly;
    const policy = await getFieldPolicy();
    // Resolved once: used by the fresh-row projection returned to the client.
    const fieldRole = await fieldRoleForUser(user);
    const id = Number((await params).id);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action ?? "");

    const row = await loadLead(id);
    if (!row) return fail("Lead not found", 404);
    if (row.lead.assignedAgentId !== user.id) return fail("This lead is not assigned to you", 403);

    /* -------------------- native dialer start -------------------- */
    if (action === "call-start") {
      const [log] = await db
        .insert(callLogs)
        .values({ leadId: id, agentId: user.id, status: "DIALING", callStartedAt: new Date(), notes: null })
        .returning();
      await db
        .update(leads)
        .set({ status: row.lead.status === "NEW" ? "IN_PROGRESS" : row.lead.status, lastTouchedAt: new Date(), updatedAt: new Date() })
        .where(eq(leads.id, id));
      void audit({ actorId: user.id, actorRole: user.role, leadId: id, action: "CALL_STARTED", detail: "Native dialer opened" });
      await bumpDailyActivity(user.id, { callsMade: 1, touchedLeads: 1 });
      return ok({ logId: log.id, startedAt: log.callStartedAt });
    }

    /* -------------------- post-call report -------------------- */
    /**
     * Saves the agent's Status Update & Call Notes.
     *
     * Every submit is APPEND-ONLY: a new call_logs row + a new lead_history /
     * audit event. The earlier notes stay locked (nothing is overwritten), so
     * an agent can move the same lead Pending -> In Process -> Call back …
     * as many times as the conversation needs. The old one-shot lock returned
     * HTTP 409 on the second submit, which surfaced in the UI as an error
     * toast; that lock is gone.
     */
    if (action === "report") {
      const status = String(body.status ?? "IN_PROGRESS").trim().toUpperCase();
      if (!(REPORT_STATUSES as readonly string[]).includes(status)) {
        return fail("Unknown lead status — refresh the workspace and try again.", 422);
      }
      const notes = String(body.notes ?? "").trim();
      if (notes.length < 3) return fail("Call notes / reason is required (minimum 3 characters).", 422);
      // Proof is the ONLY extra requirement — and only when moving into Payment Approval.
      if (status === "PAYMENT_APPROVAL" && !body.uploadId && !body.proofUrl) {
        return fail("Upload the payment screenshot / proof before sending for approval.", 422);
      }

      // ₹ Lead Close Amount (accepts "25000", "25000.50" or a number).
      const amountRaw = body.leadCloseAmount ?? body.dealAmount ?? null;
      let amount: number | null = null;
      if (amountRaw !== null && amountRaw !== undefined && String(amountRaw).trim() !== "") {
        const parsed = Number(String(amountRaw).replace(/[^0-9.]/g, ""));
        if (!Number.isFinite(parsed) || parsed < 0) return fail("Lead Close Amount must be a positive number.", 422);
        amount = parsed;
      }

      const callOutcome = isCallOutcome(body.callOutcome)
        ? body.callOutcome
        : typeof body.callStatus === "string" && body.callStatus.trim()
          ? body.callStatus.trim()
          : null;
      const serviceStatus = typeof body.serviceStatus === "string" && body.serviceStatus.trim() ? body.serviceStatus.trim() : null;

      const durationSeconds = Math.max(0, Number(body.durationSeconds ?? 0));
      const callStartedAt = body.callStartedAt ? new Date(String(body.callStartedAt)) : null;
      const logId = body.logId ? Number(body.logId) : null;
      const uploadId = body.uploadId ? Number(body.uploadId) : null;

      // The single notes box doubles as the reason and is appended to the timeline.
      const storedNotes = notes;
      const [log] = await db
        .insert(callLogs)
        .values({
          leadId: id,
          agentId: user.id,
          status,
          notes: storedNotes,
          callOutcome,
          durationSeconds,
          callStartedAt,
          callEndedAt: new Date(),
          whatsappTemplateId: body.whatsappTemplateId ? Number(body.whatsappTemplateId) : null,
          whatsappSent: Boolean(body.whatsappSent),
        })
        .returning();

      if (logId) {
        await db.delete(callLogs).where(and(eq(callLogs.id, logId), eq(callLogs.status, "DIALING")));
      }

      // Section 2 — AUTOMATED UNASSIGNMENT:
      // marking a lead "No Response" or "Reject / Not Interest" releases it back to
      // the unassigned pool for recycling, but the status label is PRESERVED so it
      // appears in the correct Unassigned Pipeline column.
      const autoUnassign = status === "NO_RESPONSE" ? "AUTO_NO_RESPONSE" : status === "REJECTED" ? "AUTO_REJECTED" : null;

      const isPending = status === "PENDING";
      const label = STATUS_LABEL[status] ?? status;
      // Call Status mirrors the Call Outcome the agent picked (Connected / No
      // Answer / …) so field 13 and field 14 stay meaningfully different.
      const nextCallStatus = callOutcome ?? (typeof body.callStatus === "string" && body.callStatus.trim() ? body.callStatus.trim() : row.lead.callStatus);
      const nextAmount = amount !== null ? String(amount) : row.lead.leadCloseAmount;
      const nextOutcome = callOutcome ?? row.lead.callOutcome ?? null;
      const activityAt = new Date();

      // ---- 100% Supabase persistence (pipeline_leads + call_logs) ----------
      // Everything the workspace shows is written here in ONE update, so a page
      // refresh (or a different device) returns the exact same state.
      await db
        .update(leads)
        .set({
          status,
          leadStatus: label,
          pipelineStatus: label,
          callStatus: nextCallStatus,
          callOutcome: nextOutcome,
          // latest call note / reason — survives reloads without reading call_logs
          callNotes: storedNotes,
          lastTouchedAt: activityAt,
          lastActivityAt: activityAt,
          updatedAt: activityAt,
          callCount: sql`${leads.callCount} + 1`,
          // ₹ Lead Close Amount — the agent's quoted / agreed deal value.
          leadCloseAmount: nextAmount,
          dealAmount: amount !== null ? String(amount) : row.lead.dealAmount,
          ...(serviceStatus ? { serviceStatus, statusService: serviceStatus } : {}),
          callbackAt: body.callbackAt ? new Date(String(body.callbackAt)) : null,
          ...(autoUnassign
            ? { assignedAgentId: null, assignedAt: null, unassignReason: autoUnassign }
            : {}),
        })
        .where(eq(leads.id, id));

      if (row.lead.leadCode && isPending) {
        await db
          .update(crmLeads)
          .set({ leadStatus: "Pending", callStatus: "Pending" })
          .where(eq(crmLeads.leadCode, row.lead.leadCode));
        await safeSetCrmPipelineStatus({ leadCode: row.lead.leadCode }, "Pending");
      }

      if (uploadId) {
        await db.update(uploads).set({ leadId: id }).where(eq(uploads.id, uploadId));
      }

      if (status === "PAYMENT_APPROVAL") {
        const [agent] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
        // Agent-entered "Deal Value" — the exact amount the customer paid.
        const approvalAmount = Number(amount ?? row.lead.dealAmount ?? 0);
        // Tiered slab commission resolved from the agent's APPROVED close count.
        const resolved = await resolveCommission(user.id);
        await db.insert(dealApprovals).values({
          leadId: id,
          agentId: user.id,
          amount: String(approvalAmount),
          commission: String(resolved.amount || Number(agent?.commissionPerDeal ?? 0)),
          slabLabel: resolved.slab?.label ?? null,
          slabIndex: resolved.closes,
          proofUrl: body.proofUrl ? String(body.proofUrl) : null,
          proofUploadId: body.uploadId ? Number(body.uploadId) : null,
          agentNote: body.paymentNote ? String(body.paymentNote) : storedNotes,
          status: "PENDING",
        });
        await bumpDailyActivity(user.id, { dealsClosed: 1 });
      } else {
        await bumpDailyActivity(user.id, { statusChanges: 1 });
      }

      if (autoUnassign) {
        await db.insert(notifications).values({
          title: autoUnassign === "AUTO_NO_RESPONSE" ? "Lead auto-unassigned (No Response)" : "Lead auto-unassigned (Not Interested)",
          body: `${user.name} marked ${row.lead.businessName} (${row.lead.leadCode ?? `#${id}`}) as ${status.replace("_", " ")}. It is back in the unassigned pool for re-assignment.`,
          audienceRole: "ALL",
          sentBy: user.id,
        });
      }

      // Direct-to-Turso audit (turso_audit_logs). The Supabase write above is
      // already committed, so this is strictly best-effort: wrapped in try/catch
      // and raced against a 4s timeout — slow or failing Turso can never revert
      // or break the agent's status update.
      // Fire-and-forget: the Turso audit MUST NOT delay the agent's save. The
      // Supabase row is already committed; the audit write continues in the
      // background on this Node process (4s cap, errors swallowed).
      void withTimeout(
        audit({
          actorId: user.id,
          actorRole: user.role,
          leadId: id,
          action: "CALL_REPORT_SUBMITTED",
          detail: `Status → ${status}${amount !== null ? ` · ₹${amount}` : ""}${callOutcome ? ` · ${callOutcome}` : ""} · ${notes}${body.callbackAt ? ` · callback ${body.callbackAt}` : ""}`,
          meta: {
            durationSeconds,
            notes,
            callOutcome: nextOutcome,
            leadCloseAmount: nextAmount ?? null,
            callbackAt: body.callbackAt ?? null,
            whatsappSent: Boolean(body.whatsappSent),
          },
        }),
        4000,
      ).catch((e) => console.error("[agent/leads] Turso audit skipped:", e instanceof Error ? e.message : e));

      try {
        const { recordStatusHistory } = await import("@/lib/lead-history");
        await recordStatusHistory({
          leadId: id,
          actor: { id: user.id, role: user.role, name: user.name },
          oldStatus: row.lead.status,
          newStatus: status,
        });
      } catch {
        /* the history table is best-effort — the report itself is already saved */
      }

      // Re-read the committed row and project it exactly like GET /api/agent/leads/[id],
      // so the client can replace its lead in state with the real database record.
      let fresh: Record<string, unknown> | null = null;
      try {
        const reloaded = await loadLead(id);
        if (reloaded) {
          const rawFresh = {
            ...reloaded.lead,
            nicheName: reloaded.nicheName,
            categoryName: reloaded.nicheName,
          } as Record<string, unknown>;
          fresh = {
            ...applyFieldPolicy(projectLead(rawFresh), policy, fieldRole),
            ...myLeadsFieldSet(rawFresh),
            id: reloaded.lead.id,
            callCount: reloaded.lead.callCount,
            dealAmount: reloaded.lead.dealAmount,
            contactName: reloaded.lead.contactName,
            lastTouchedAt: reloaded.lead.lastTouchedAt,
            assignedAt: reloaded.lead.assignedAt,
            assignedAgentId: reloaded.lead.assignedAgentId,
          };
        }
      } catch {
        fresh = null;
      }

      return ok({
        ok: true,
        submitted: true,
        locked: true,
        status,
        logId: log.id,
        // Fresh DB row (falls back to the echoed values if the re-read fails).
        lead:
          fresh ??
          ({
            id,
            status,
            lead_status: label,
            pipeline_status: label,
            call_status: nextCallStatus,
            call_outcome: nextOutcome,
            call_notes: storedNotes,
            last_activity_at: activityAt.toISOString(),
            lead_close_amount: nextAmount ?? null,
            deal_amount: amount !== null ? String(amount) : row.lead.dealAmount ?? null,
            service_status: serviceStatus ?? row.lead.serviceStatus ?? null,
            callCount: Number(row.lead.callCount ?? 0) + 1,
          } as Record<string, unknown>),
      });
    }

    /* -------------------- "I Lost My Efforts" -> Lost Lead (routed to Research -> Lost Leads tab) -------------------- */
    if (action === "lost-lead") {
      const reason = String(body.reason ?? "").trim();
      if (reason.length < 10) return fail("Please describe why you are marking this as a Lost Lead (min 10 characters).", 422);

      await routeLeadsToLostTab({
        pipelineIds: [id],
        actorId: user.id,
        actorLabel: `${user.name} (${user.role})`,
        reason,
      });

      await db.insert(callLogs).values({
        leadId: id,
        agentId: user.id,
        status: "LOST",
        notes: `Marked as Lost Lead — ${reason}`,
        durationSeconds: 0,
        callEndedAt: new Date(),
      });

      await db.insert(notifications).values({
        title: "Lead marked as Lost Lead",
        body: `${user.name} marked ${row.lead.businessName} (${row.lead.leadCode ?? `#${id}`}) as Lost Lead (routed to Research → Lost Leads tab). Reason: ${reason.slice(0, 140)}`,
        audienceRole: "ALL",
        sentBy: user.id,
      });

      void audit({
        actorId: user.id,
        actorRole: user.role,
        leadId: id,
        action: "LEAD_LOST_RETURNED",
        detail: `Marked as Lost Lead (routed to Research → Lost Leads tab): ${reason}`,
      });

      await bumpDailyActivity(user.id, { statusChanges: 1 });
      return ok({ ok: true, status: "LOST", routedToLostTab: true });
    }

    /* -------------------- re-upload after rejection -------------------- */
    if (action === "reupload-proof") {
      const uploadId = body.uploadId ? Number(body.uploadId) : null;
      if (!uploadId && !body.proofUrl) return fail("Attach a new proof file first", 422);

      const [rejected] = await db
        .select({ id: dealApprovals.id })
        .from(dealApprovals)
        .where(and(eq(dealApprovals.leadId, id), eq(dealApprovals.agentId, user.id), eq(dealApprovals.status, "REJECTED")))
        .orderBy(desc(dealApprovals.createdAt))
        .limit(1);

      if (rejected) {
        await db
          .update(dealApprovals)
          .set({
            status: "PENDING",
            proofUrl: body.proofUrl ? String(body.proofUrl) : null,
            proofUploadId: uploadId,
            agentNote: body.paymentNote ? String(body.paymentNote) : null,
            rejectionReason: null,
            reviewedBy: null,
            decidedAt: null,
            createdAt: new Date(),
          })
          .where(eq(dealApprovals.id, rejected.id));
      } else {
        const [agent] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
        const resolved = await resolveCommission(user.id);
        await db.insert(dealApprovals).values({
          leadId: id,
          agentId: user.id,
          amount: String(body.dealAmount ?? row.lead.dealAmount ?? 0),
          commission: String(resolved.amount || Number(agent?.commissionPerDeal ?? 0)),
          slabLabel: resolved.slab?.label ?? null,
          slabIndex: resolved.closes,
          proofUrl: body.proofUrl ? String(body.proofUrl) : null,
          proofUploadId: uploadId,
          agentNote: body.paymentNote ? String(body.paymentNote) : null,
          status: "PENDING",
        });
      }

      await db
        .update(leads)
        .set({ status: "PAYMENT_APPROVAL", updatedAt: new Date(), lastTouchedAt: new Date() })
        .where(eq(leads.id, id));

      void audit({
        actorId: user.id,
        actorRole: user.role,
        leadId: id,
        action: "PROOF_REUPLOADED",
        detail: "Re-submitted after rejection",
      });
      return ok({ ok: true, resubmitted: true });
    }

    /* -------------------- correction request -------------------- */
    if (action === "correction") {
      const reason = String(body.reason ?? "").trim();
      if (reason.length < 5) return fail("Please describe the mistake (min 5 chars)", 422);
      const [cr] = await db
        .insert(correctionRequests)
        .values({
          leadId: id,
          userId: user.id,
          reason,
          requestedStatus: body.requestedStatus ? String(body.requestedStatus) : null,
          status: "PENDING",
        })
        .returning();
      void audit({
        actorId: user.id,
        actorRole: user.role,
        leadId: id,
        action: "CORRECTION_REQUESTED",
        detail: reason,
      });
      await db.insert(notifications).values({
        title: "Correction request raised",
        body: `${user.name} requested a correction on lead #${id}: ${reason.slice(0, 120)}`,
        audienceRole: "ADMIN",
        sentBy: user.id,
      });
      return ok({ request: cr });
    }


    if (action === "whatsapp-sent") {
      void audit({
        actorId: user.id,
        actorRole: user.role,
        leadId: id,
        action: "WHATSAPP_SENT",
        detail: String(body.templateTitle ?? "Template"),
        meta: { templateId: body.templateId ?? null },
      });
      return ok({ ok: true });
    }

    return fail("Unknown action", 400);
  } catch (error) {
    return handleError(error);
  }
}


/**
 * PATCH / PUT are aliases of POST.
 * A mis-configured proxy or an older cached client that PATCHes the report
 * endpoint used to receive an empty-body 405; aliasing the handler keeps every
 * verb on the same JSON implementation.
 */
export const PATCH = POST;
export const PUT = POST;

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, PUT, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "POST", "PUT", "PATCH"], req?.method);
}
