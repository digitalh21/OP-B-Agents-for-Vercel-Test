import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, users, profileActivityLogs } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { consumeQuota } from "@/lib/activity-tracking";
import { recordLeadHistory } from "@/lib/lead-history";
import { canEditLeadsheetField, isValidCallStatus, isValidPipelineStatus } from "@/lib/leadsheet-edit";
import { logAdminAudit } from "@/lib/activity-log";

/** Mirrors the audit event into profile_activity_logs as the spec requires. */
async function logProfileActivity(entry: {
  actor: { id: string; role: string; name?: string | null };
  action: string;
  leadId: number;
  detail: string;
  oldValue?: string | null;
  newValue?: string | null;
}) {
  try {
    await db.insert(profileActivityLogs).values({
      userId: entry.actor.id,
      actorId: entry.actor.id,
      actorName: entry.actor.name ?? null,
      actorRole: entry.actor.role,
      action: entry.action,
      section: "leadsheet",
      field: "status",
      oldValue: entry.oldValue ?? null,
      newValue: entry.newValue ?? null,
      note: `${entry.detail} (lead #${entry.leadId})`,
    });
  } catch (e) {
    console.error("[my-leads] profile_activity_logs write failed", e instanceof Error ? e.message : e);
  }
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
      mobile_no: lead.mobileNo,
      gmap_link: lead.gmapLink,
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
      .select({ id: crmLeads.id, callStatus: crmLeads.callStatus, title: crmLeads.title })
      .from(crmLeads)
      .where(isAgent ? and(eq(crmLeads.id, id), eq(crmLeads.assignedAgentId, user.id)) : eq(crmLeads.id, id))
      .limit(1);
    if (!lead) return fail("Lead not found", 404);
    if (!isPreset && lead.callStatus !== next) return fail("Unknown call status", 422);

    const prevValue = lead.callStatus ?? null;
    if (prevValue === next) return ok({ id: lead.id, callStatus: next, unchanged: true });

    const returnedToPool = next === "Lost / Returned to Pool";
    const callUpdates: Partial<typeof crmLeads.$inferInsert> = { callStatus: next };
    if (returnedToPool) {
      callUpdates.assignedAgentId = null;
      callUpdates.poolStatus = "open";
    }
    await db.update(crmLeads).set(callUpdates).where(eq(crmLeads.id, id));
    const callDetail = `${lead.title ?? "Lead"}: ${prevValue ?? "—"} → ${next}${returnedToPool ? " (returned to pool)" : ""}`;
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
        .select({ id: crmLeads.id, leadStatus: crmLeads.leadStatus, title: crmLeads.title, assignedAgentId: crmLeads.assignedAgentId, poolStatus: crmLeads.poolStatus })
        .from(crmLeads)
        .where(isAgent ? and(eq(crmLeads.id, id), eq(crmLeads.assignedAgentId, user.id)) : eq(crmLeads.id, id))
        .limit(1);
      if (!row) return fail("Lead not found", 404);
      if (!isPreset && row.leadStatus !== next) return fail("Unknown pipeline status", 422);
      if (row.leadStatus === next) return ok({ id: row.id, pipelineStatus: next, unchanged: true });

      const returnedToPool = next === "Pool";
      const updates: Partial<typeof crmLeads.$inferInsert> = { leadStatus: next, pipelineStatus: next };
      if (returnedToPool) {
        updates.assignedAgentId = null;
        updates.poolStatus = "open";
      }

      await db.update(crmLeads).set(updates).where(eq(crmLeads.id, id));
      const detail = `${row.title ?? "Lead"}: ${row.leadStatus ?? "—"} → ${next}${returnedToPool ? " (returned to pool)" : ""}`;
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
        changes: [{ field: "lead_status", oldValue: row.leadStatus ?? "", newValue: next }],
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
      .select({ id: crmLeads.id, title: crmLeads.title, assignedAgentId: crmLeads.assignedAgentId })
      .from(crmLeads)
      .where(eq(crmLeads.id, id))
      .limit(1);
    if (!row) return fail("Lead not found", 404);
    if (row.assignedAgentId === agentId) return ok({ id: row.id, assignedAgentId: agentId, unchanged: true });

    // Spec: any assignment (re)sets statuses to New + pool_status=assigned, in one write.
    // The leads_assign_status_sync trigger also enforces this for ALL other paths.
    // Spec: assignment (any non-null agent) → statuses New + pool_status 'assigned'; unassign → Pool.
    const updates: Partial<typeof crmLeads.$inferInsert> = {
      assignedAgentId: agentId,
      poolStatus: agentId ? "assigned" : "open",
      leadStatus: agentId ? "New" : "Pool",
      pipelineStatus: agentId ? "New" : "Pool",
      callStatus: agentId ? "New" : "Pool",
    };
    await db.update(crmLeads).set(updates).where(eq(crmLeads.id, id));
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
      changes: [{ field: "assigned_agent_id", oldValue: row.assignedAgentId ?? "", newValue: agentId ?? "" }],
    });
    return ok({ id: row.id, assignedAgentId: agentId, poolStatus: agentId ? "assigned" : "open" });
  } catch (error) {
    return handleError(error);
  }
}
