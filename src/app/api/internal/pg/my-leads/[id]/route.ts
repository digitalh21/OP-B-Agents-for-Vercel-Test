export const runtime = "nodejs";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, leads as pipelineLeads, users } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { assertWritable } from "@/lib/read-only";
import { requireUser } from "@/lib/auth";
import { consumeQuota } from "@/lib/activity-tracking";
import { fieldRoleForUser, getFieldPolicy, modeFor } from "@/lib/field-visibility";
import { recordLeadHistory } from "@/lib/lead-history";
import { isLostLeadLabel } from "@/lib/lead-sheet";
import { canEditLeadsheetField, isValidCallStatus, isValidPipelineStatus } from "@/lib/leadsheet-edit";
import { routeLeadsToLostTab, safeSetCrmPipelineStatus } from "@/lib/research-leads";
import { logAdminAudit, logProfileActivity as logProfileActivityTurso } from "@/lib/activity-log";

/** Mirrors the audit event into the profile activity log — directly to Turso. */
async function logProfileActivity(entry: {
  actor: { id: string; role: string; name?: string | null };
  action: string;
  leadId: number;
  detail: string;
  oldValue?: string | null;
  newValue?: string | null;
}) {
  await logProfileActivityTurso({
    userId: entry.actor.id,
    actor: { id: entry.actor.id, role: entry.actor.role, name: entry.actor.name ?? "" },
    action: entry.action,
    section: "leadsheet",
    field: "status",
    oldValue: entry.oldValue ?? null,
    newValue: entry.newValue ?? null,
    note: `${entry.detail} (lead #${entry.leadId})`,
  });
}

export const dynamic = "force-dynamic";

/**
 * POST /api/my-leads/[id]  { action: "reveal" }
 *
 * Returns the sensitive fields (mobile_no, gmap_link, lead_close_amount) of ONE
 * lead. An agent can only reveal leads assigned to them. Each reveal counts as a
 * lead view against the Click Quota — unless the admin has disabled the quota,
 * in which case the agent has unlimited reveals.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    // Read-only mode ("Disable Actions") blocks every mutation with a 403.
    const __readOnly = await assertWritable(user);
    if (__readOnly) return __readOnly;
    const { id: rawId } = await ctx.params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid lead id", 422);

    const body = (await request.json().catch(() => ({}))) as { action?: string };
    if (body.action !== "reveal") return fail("Unsupported action", 422);

    const isAgent = user.role === "AGENT";
    const [lead] = await db
      .select()
      .from(crmLeads)
      .where(isAgent ? and(eq(crmLeads.id, id), eq(crmLeads.assignedAgentId, user.id)) : eq(crmLeads.id, id))
      .limit(1);
    if (!lead) return fail("Lead not found", 404);

    const revealPolicy = await getFieldPolicy();
    const revealRole = await fieldRoleForUser(user);
    const hiddenForRole = (k: string) => modeFor(revealPolicy, k, revealRole) === "HIDDEN";

    let quota = null;
    if (isAgent) {
      const res = await consumeQuota(user.id, [{ type: "LEAD_OPEN", target: `lead:${id}`, path: "/lead-sheet" }]);
      quota = res.quota;
      if (res.quota.locked && res.allowed <= 0) {
        return ok({ locked: true, quota, error: "Daily click quota reached" }, 429);
      }
    }

    return ok({
      id: lead.id,
      ...(!hiddenForRole("phone") ? { mobile_no: lead.mobileNo } : {}),
      ...(!hiddenForRole("gmap_link") ? { gmap_link: lead.gmapLink } : {}),
      lead_close_amount: lead.leadCloseAmount,
      quota,
    });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * PATCH /api/my-leads/[id]  { action: "callStatus", callStatus: "Callback" }
 *
 * Inline Call Status change from the Leadsheet — immediate write to
 * `leads.call_status`, an `audit_logs` row (Audit Trail) and a lead_history
 * entry (per-lead timeline). Agents may only change leads assigned to them.
 */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const isAgent = user.role === "AGENT";
    const { id: rawId } = await ctx.params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid lead id", 422);

    const body = (await request.json().catch(() => ({}))) as { action?: string; callStatus?: unknown };
    if (!["callStatus", "pipelineStatus", "assign"].includes(String(body.action))) {
      return fail("Unsupported action", 422);
    }
    const gate = await canEditLeadsheetField(user.role, body.action as "callStatus" | "pipelineStatus" | "assign");
    if (!gate.ok) return fail(gate.reason ?? "Inline editing is disabled", 423);

    if (body.action === "callStatus") {
    const next = typeof body.callStatus === "string" ? body.callStatus.trim() : "";
    const isPreset = isValidCallStatus(next);

    const [lead] = await db
      .select({ id: crmLeads.id, leadCode: crmLeads.leadCode, callStatus: crmLeads.callStatus, title: crmLeads.title })
      .from(crmLeads)
      .where(isAgent ? and(eq(crmLeads.id, id), eq(crmLeads.assignedAgentId, user.id)) : eq(crmLeads.id, id))
      .limit(1);
    if (!lead) return fail("Lead not found", 404);
    if (!isPreset && lead.callStatus !== next) return fail("Unknown call status", 422);

    const prevValue = lead.callStatus ?? null;
    if (prevValue === next) return ok({ id: lead.id, callStatus: next, unchanged: true });

    const markedLost = isLostLeadLabel(next);
    const canonicalNext = markedLost ? "Lost Lead" : next;
    if (markedLost) {
      await routeLeadsToLostTab({
        crmIds: [id],
        leadCodes: [lead.leadCode],
        actorId: user.id,
        actorLabel: `${user.name ?? "User"} (${user.role})`,
        reason: `Call status set to Lost Lead from Lead Sheet`,
      });
    } else {
      await db.update(crmLeads).set({ callStatus: canonicalNext }).where(eq(crmLeads.id, id));
      if (canonicalNext.toLowerCase() === "pending") {
        await db
          .update(pipelineLeads)
          .set({ status: "PENDING", callStatus: "Pending", leadStatus: "Pending", pipelineStatus: "Pending", updatedAt: new Date() })
          .where(eq(pipelineLeads.leadCode, lead.leadCode));
      }
    }
    const callDetail = `${lead.title ?? "Lead"}: ${prevValue ?? "—"} → ${canonicalNext}${markedLost ? " (routed to Research → Lost Leads tab)" : ""}`;
    const returnedToPool = markedLost;
    await audit({
      actorId: user.id,
      actorRole: user.role,
      leadId: id,
      action: "CALL_STATUS_UPDATED",
      detail: callDetail,
      meta: { from: prevValue, to: next, returnedToPool },
    });
    await recordLeadHistory({
      leadId: id,
      actor: { id: user.id, role: user.role, name: user.name ?? null },
      changes: [{ field: "call_status", oldValue: prevValue ?? "", newValue: next }],
    });
    await logProfileActivity({
      actor: { id: user.id, role: user.role, name: user.name ?? null },
      action: "CALL_STATUS_UPDATED",
      leadId: id,
      detail: callDetail,
      oldValue: prevValue,
      newValue: next,
    });
    return ok({ id: lead.id, callStatus: next, returnedToPool });
    }

    if (body.action === "pipelineStatus") {
      const next = typeof (body as { pipelineStatus?: unknown }).pipelineStatus === "string"
        ? String((body as { pipelineStatus?: unknown }).pipelineStatus).trim()
        : "";
      const isPreset = isValidPipelineStatus(next);
      const [row] = await db
        .select({ id: crmLeads.id, leadCode: crmLeads.leadCode, leadStatus: crmLeads.leadStatus, title: crmLeads.title, assignedAgentId: crmLeads.assignedAgentId, poolStatus: crmLeads.poolStatus })
        .from(crmLeads)
        .where(isAgent ? and(eq(crmLeads.id, id), eq(crmLeads.assignedAgentId, user.id)) : eq(crmLeads.id, id))
        .limit(1);
      if (!row) return fail("Lead not found", 404);
      if (!isPreset && row.leadStatus !== next) return fail("Unknown pipeline status", 422);
      if (row.leadStatus === next) return ok({ id: row.id, pipelineStatus: next, unchanged: true });

      const markedLost = isLostLeadLabel(next);
      const canonicalNext = markedLost ? "Lost Lead" : next;
      const returnedToPool = canonicalNext === "Pool" || markedLost;

      if (markedLost) {
        await routeLeadsToLostTab({
          crmIds: [id],
          leadCodes: [row.leadCode],
          actorId: user.id,
          actorLabel: `${user.name ?? "User"} (${user.role})`,
          reason: `Pipeline status set to Lost Lead from Lead Sheet`,
        });
      } else {
        const updates: Partial<typeof crmLeads.$inferInsert> = { leadStatus: canonicalNext };
        if (canonicalNext === "Pool") {
          updates.assignedAgentId = null;
          updates.poolStatus = "open";
        }
        await db.update(crmLeads).set(updates).where(eq(crmLeads.id, id));
        await safeSetCrmPipelineStatus({ id }, canonicalNext);
        if (canonicalNext.toLowerCase() === "pending") {
          await db
            .update(pipelineLeads)
            .set({ status: "PENDING", leadStatus: "Pending", pipelineStatus: "Pending", callStatus: "Pending", updatedAt: new Date() })
            .where(eq(pipelineLeads.leadCode, row.leadCode));
        }
      }
      const detail = `${row.title ?? "Lead"}: ${row.leadStatus ?? "—"} → ${canonicalNext}${markedLost ? " (routed to Research → Lost Leads tab)" : returnedToPool ? " (returned to pool)" : ""}`;
      await audit({
        actorId: user.id,
        actorRole: user.role,
        leadId: id,
        action: "PIPELINE_STATUS_UPDATED",
        detail,
        meta: { from: row.leadStatus, to: next, returnedToPool },
      });
      await logAdminAudit({
        admin: { id: user.id, name: user.name ?? "Staff", role: user.role },
        action: "PIPELINE_STATUS_UPDATED",
        targetType: "lead",
        targetId: String(id),
        detail,
        meta: { from: row.leadStatus, to: next, returnedToPool },
        request,
      });
      await recordLeadHistory({
        leadId: id,
        actor: { id: user.id, role: user.role, name: user.name ?? null },
        changes: [{ field: "lead_status", oldValue: row.leadStatus ?? "", newValue: next, changeType: "STATUS_CHANGE", oldStatus: row.leadStatus ?? null, newStatus: canonicalNext }],
      });
      await logProfileActivity({
        actor: { id: user.id, role: user.role, name: user.name ?? null },
        action: "PIPELINE_STATUS_UPDATED",
        leadId: id,
        detail,
        oldValue: row.leadStatus,
        newValue: next,
      });
      return ok({ id: row.id, pipelineStatus: next, returnedToPool });
    }

    // action === "assign" — inline agent assignment (staff only; agents cannot assign from the sheet)
    if (user.role === "AGENT") return fail("Only staff can change the assigned agent", 403);
    const agentIdRaw = (body as { agentId?: unknown }).agentId;
    const agentId = typeof agentIdRaw === "string" && agentIdRaw.trim() !== "" ? agentIdRaw.trim() : null;
    if (agentId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agentId)) {
      return fail("Invalid agent id", 422);
    }
    if (agentId) {
      const [u] = await db.select({ id: users.id, isActive: users.isActive }).from(users).where(eq(users.id, agentId)).limit(1);
      if (!u) return fail("Agent not found", 404);
      if (u.isActive === false) return fail("That account is disabled", 422);
    }
    const [row] = await db
      .select({ id: crmLeads.id, leadCode: crmLeads.leadCode, title: crmLeads.title, assignedAgentId: crmLeads.assignedAgentId })
      .from(crmLeads)
      .where(eq(crmLeads.id, id))
      .limit(1);
    if (!row) return fail("Lead not found", 404);
    if (row.assignedAgentId === agentId) return ok({ id: row.id, assignedAgentId: agentId, unchanged: true });

    // Spec: any assignment (re)sets statuses to New + pool_status=assigned, in one write.
    // The leads_assign_status_sync trigger also enforces this for ALL other paths.
    // Spec: assignment (any non-null agent) → statuses New + pool_status 'assigned'; unassign → Pool.
    const assignedAtNow = new Date();
    const updates: Partial<typeof crmLeads.$inferInsert> = {
      assignedAgentId: agentId,
      assignedAt: agentId ? assignedAtNow : null,
      poolStatus: agentId ? "assigned" : "open",
      leadStatus: agentId ? "New" : "Pool",
      callStatus: agentId ? "New" : "Pool",
    };
    await db.update(crmLeads).set(updates).where(eq(crmLeads.id, id));
    await safeSetCrmPipelineStatus({ id }, agentId ? "New" : "Pool");
    await db
      .update(pipelineLeads)
      .set({
        assignedAgentId: agentId,
        assignedAt: agentId ? assignedAtNow : null,
        status: agentId ? "NEW" : undefined,
        leadStatus: agentId ? "New" : "Pool",
        pipelineStatus: agentId ? "New" : "Pool",
        callStatus: agentId ? "New" : "Pool",
        researchStatus: agentId ? "SENT" : undefined,
        poolStatus: agentId ? "assigned" : "open",
        archivedForAgent: agentId ? false : undefined,
        updatedAt: assignedAtNow,
      })
      .where(eq(pipelineLeads.leadCode, row.leadCode));
    const detail = `${row.title ?? "Lead"}: assigned → ${agentId ?? "Pool"}`;
    await audit({
      actorId: user.id,
      actorRole: user.role,
      leadId: id,
      action: "LEAD_ASSIGNED",
      detail,
      meta: { from: row.assignedAgentId, to: agentId },
    });
    await logProfileActivity({
      actor: { id: user.id, role: user.role, name: user.name ?? null },
      action: "LEAD_ASSIGNED",
      leadId: id,
      detail: agentId ? `Lead assigned to agent (${detail})` : `Lead returned to pool (${detail})`,
      oldValue: row.assignedAgentId,
      newValue: agentId,
    });
    await logAdminAudit({
      admin: { id: user.id, name: user.name ?? "Staff", role: user.role },
      action: agentId ? "LEAD_ASSIGNED" : "LEAD_UNASSIGNED",
      targetType: "lead",
      targetId: String(id),
      detail,
      meta: { from: row.assignedAgentId, to: agentId },
      request,
    });
    await recordLeadHistory({
      leadId: id,
      actor: { id: user.id, role: user.role, name: user.name ?? null },
      changes: [
        {
          field: "assigned_to",
          oldValue: row.assignedAgentId ?? "",
          newValue: agentId ?? "",
          changeType: "ASSIGNMENT",
          assignedTo: agentId,
          assignedBy: user.id,
          assignedAt: assignedAtNow,
        },
      ],
    });
    return ok({ id: row.id, assignedAgentId: agentId, assignedAt: agentId ? assignedAtNow.toISOString() : null, poolStatus: agentId ? "assigned" : "open" });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "POST, PATCH, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function GET(req: Request) {
  return methodNotAllowed(["POST", "PATCH"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["POST", "PATCH"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["POST", "PATCH"], req?.method);
}
