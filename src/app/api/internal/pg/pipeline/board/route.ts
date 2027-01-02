export const runtime = "nodejs";
import { NextResponse } from "next/server";

import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, leads, niches, users } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { asUserId, requireStaff } from "@/lib/auth";
import { ASSIGNED_STAGES, DEALS_WON_STAGES } from "@/lib/rbac";
import { applyToLead, getFieldPolicy } from "@/lib/field-visibility";
import { recordLeadHistory } from "@/lib/lead-history";
import { routeLeadsToLostTab, safeSetCrmPipelineStatus } from "@/lib/research-leads";
import { ensureSeed } from "@/lib/seed";

export const dynamic = "force-dynamic";

const PER_COLUMN = 12;

const CARD_COLUMNS = {
  id: leads.id,
  businessName: leads.businessName,
  contactName: leads.contactName,
  phone: leads.phone,
  city: leads.city,
  rating: leads.rating,
  reviewsCount: leads.reviewsCount,
  competitorReviews: leads.competitorReviews,
  status: leads.status,
  callStatus: leads.callStatus,
  leadStatus: leads.leadStatus,
  leadCode: leads.leadCode,
  assignedAgentId: leads.assignedAgentId,
  assignedAt: leads.assignedAt,
  lastTouchedAt: leads.lastTouchedAt,
  unassignReason: leads.unassignReason,
  dealAmount: leads.dealAmount,
  commissionAmount: leads.commissionAmount,
  accessUnlocked: leads.accessUnlocked,
  callCount: leads.callCount,
  updatedAt: leads.updatedAt,
};

/**
 * GET /api/pipeline/board?pipeline=assigned|deals
 *
 * 1. Assigned Leads Pipeline (`assigned`):
 *    New · Pending · In Process · Call back · No Response · Reject / Not Interest
 * 2. Deals Won Pipeline (`deals`):
 *    Payment Approval · Closed Won · Archived
 */
export async function GET(request: Request) {
  try {
    await ensureSeed();
    const staff = await requireStaff();
    const url = new URL(request.url);
    const pipelineParam = url.searchParams.get("pipeline") ?? "assigned";
    const which: "assigned" | "deals" = pipelineParam === "deals" ? "deals" : "assigned";
    const nicheId = Number(url.searchParams.get("nicheId") ?? 0) || 0;
    const agentId = asUserId(url.searchParams.get("agentId"));
    const q = (url.searchParams.get("q") ?? "").trim();
    const perColumn = Math.min(Number(url.searchParams.get("perColumn") ?? PER_COLUMN), 50);

    const policy = await getFieldPolicy();

    const shared = [
      sql`upper(coalesce(${leads.researchStatus}, '')) NOT IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS', 'LOST_LEAD', 'LOST', 'VERIFIED', 'READY_TO_ASSIGN', 'READY')` as never,
      sql`upper(coalesce(${leads.poolStatus}, '')) NOT IN ('RETURNED_TO_RESEARCH', 'LOST_LEAD', 'READY_TO_ASSIGN')` as never,
      sql`${leads.status} <> 'LOST'` as never,
      nicheId ? eq(leads.nicheId, nicheId) : undefined,
      agentId ? eq(leads.assignedAgentId, agentId) : undefined,
      q
        ? (sql`(${leads.businessName} ilike ${`%${q}%`} or ${leads.phone} ilike ${`%${q}%`} or coalesce(${leads.leadCode}, '') ilike ${`%${q}%`})` as never)
        : undefined,
    ].filter(Boolean) as never[];

    // Assigned Leads Pipeline kanban columns (matches reference layout):
    // New, In Process, Call back, No Response, Reject / Not Interest.
    const BOARD_ASSIGNED = ASSIGNED_STAGES.filter(
      (st) => !["PENDING", "PAYMENT_APPROVAL", "CLOSED"].includes(st.key),
    );
    const stages = which === "deals" ? DEALS_WON_STAGES : BOARD_ASSIGNED;

    /* ---------- per-column counts ---------- */
    const countList = await Promise.all(
      stages.map(async (stage) => {
        const where = and(...(buildStageFilter(stage.key, shared, which) as never[]));
        const [row] = await db.select({ value: count() }).from(leads).where(where);
        return { key: stage.key, count: Number(row?.value ?? 0) };
      }),
    );

    /* ---------- agent roster (avatars) ---------- */
    const roster = await db
      .select({ id: users.id, name: users.name, role: users.role, isOnline: users.isOnline, lastSeenAt: users.lastSeenAt })
      .from(users)
      .orderBy(users.name);

    /* ---------- cards ---------- */
    const columnValues = await Promise.all(
      stages.map(async (stage) => {
        const where = and(...(buildStageFilter(stage.key, shared, which) as never[]));
        const rows = await db
          .select({
            ...CARD_COLUMNS,
            agentName: users.name,
            agentRole: users.role,
            agentOnline: users.isOnline,
            agentSeen: users.lastSeenAt,
            nicheName: sql<string>`coalesce(${niches.name}, 'Uncategorised')`,
          })
          .from(leads)
          .leftJoin(users, eq(users.id, leads.assignedAgentId))
          .leftJoin(niches, eq(niches.id, leads.nicheId))
          .where(where)
          .orderBy(sql`coalesce(${leads.lastTouchedAt}, ${leads.updatedAt}) desc`)
          .limit(perColumn);

        return rows.map((row) => serializeCard(row, policy, staff.role));
      }),
    );

    const columns = stages.map((stage, i) => ({
      key: stage.key,
      label: stage.label,
      staffOnly: stage.staffOnly,
      virtual: Boolean(stage.virtual),
      count: countList.find((c) => c.key === stage.key)?.count ?? 0,
      cards: columnValues[i] ?? [],
    }));

    /* ---------- header totals ---------- */
    const scopeWhere = and(...shared) as never;
    const [totals] = await db
      .select({
        total: sql<number>`count(*) filter (where ${leads.archivedForAgent} = false and ${leads.status} <> 'ARCHIVED')::int`,
        pending: sql<number>`count(*) filter (where ${leads.archivedForAgent} = false and (${leads.status} = 'PENDING' or (${leads.status} = 'NEW' and (upper(coalesce(${leads.leadStatus}, '')) = 'PENDING' or upper(coalesce(${leads.callStatus}, '')) = 'PENDING'))))::int`,
        paymentApproval: sql<number>`count(*) filter (where ${leads.status} = 'PAYMENT_APPROVAL' and ${leads.archivedForAgent} = false)::int`,
        won: sql<number>`count(*) filter (where ${leads.status} = 'CLOSED')::int`,
        archived: sql<number>`count(*) filter (where ${leads.status} = 'ARCHIVED' or ${leads.archivedForAgent} = true)::int`,
        value: sql<number>`coalesce(sum(${leads.dealAmount}) filter (where ${leads.status} in ('CLOSED', 'ARCHIVED')), 0)::float`,
      })
      .from(leads)
      .where(scopeWhere);

    return ok({
      pipeline: which,
      columns,
      roster,
      totals,
      viewerRole: staff.role,
      stages: stages.map((s) => ({ key: s.key, label: s.label, staffOnly: s.staffOnly })),
    });
  } catch (error) {
    return handleError(error);
  }
}

/** Builds the WHERE clause for a stage within its pipeline. */
function buildStageFilter(stageKey: string, shared: never[], which: "assigned" | "deals") {
  const filters: never[] = [...shared];

  // Deals Won Pipeline: Payment Approval -> Closed Won -> Archived
  if (which === "deals") {
    if (stageKey === "PAYMENT_APPROVAL") {
      filters.push(eq(leads.status, "PAYMENT_APPROVAL") as never);
      filters.push(eq(leads.archivedForAgent, false) as never);
    } else if (stageKey === "CLOSED") {
      filters.push(eq(leads.status, "CLOSED") as never);
      filters.push(eq(leads.archivedForAgent, false) as never);
    } else if (stageKey === "ARCHIVED") {
      filters.push(sql`(${leads.status} = 'ARCHIVED' or ${leads.archivedForAgent} = true)` as never);
    }
    return filters;
  }

  // Assigned Leads Pipeline: New, Pending, In Process, Call back, No Response, Reject / Not Interest
  filters.push(eq(leads.archivedForAgent, false) as never);
  filters.push(sql`${leads.status} <> 'ARCHIVED'` as never);

  if (stageKey === "PENDING") {
    filters.push(
      sql`(${leads.status} = 'PENDING' or (${leads.status} = 'NEW' and (upper(coalesce(${leads.leadStatus}, '')) = 'PENDING' or upper(coalesce(${leads.callStatus}, '')) = 'PENDING')))` as never,
    );
  } else if (stageKey === "NEW") {
    filters.push(
      sql`(${leads.status} = 'NEW' and upper(coalesce(${leads.leadStatus}, '')) <> 'PENDING' and upper(coalesce(${leads.callStatus}, '')) <> 'PENDING')` as never,
    );
  } else {
    filters.push(eq(leads.status, stageKey) as never);
  }
  return filters;
}

/** Maps a joined row into a policy-aware card. */
function serializeCard(
  row: Record<string, unknown>,
  policy: ReturnType<typeof getFieldPolicy> extends Promise<infer T> ? T : never,
  role: string,
) {
  const rawStatus = String(row.status ?? "NEW");
  const isPendingAlias =
    rawStatus === "NEW" &&
    (String(row.leadStatus ?? "").toUpperCase() === "PENDING" ||
      String(row.callStatus ?? "").toUpperCase() === "PENDING");
  const effectiveStatus = isPendingAlias ? "PENDING" : rawStatus;

  return {
    ...applyToLead(row, policy, role),
    id: row.id as number,
    status: effectiveStatus,
    assignedAgentId: row.assignedAgentId as number | null,
    accessUnlocked: row.accessUnlocked as boolean,
    callCount: row.callCount as number,
    dealAmount: row.dealAmount as string | null,
    commissionAmount: row.commissionAmount as string | null,
    assignedAt: row.assignedAt as string | null,
    lastTouchedAt: row.lastTouchedAt as string | null,
    unassignReason: row.unassignReason as string | null,
    updatedAt: row.updatedAt as string,
    nicheName: row.nicheName as string | null,
    agent: row.assignedAgentId
      ? {
          id: row.assignedAgentId as number,
          name: (row.agentName as string | null) ?? "Agent",
          role: (row.agentRole as string | null) ?? "AGENT",
          isOnline: Boolean(row.agentOnline),
          lastSeenAt: (row.agentSeen as string | null) ?? null,
        }
      : null,
  };
}

/**
 * PATCH — drag-and-drop or stage move on the Pipeline Board.
 */
export async function PATCH(request: Request) {
  try {
    const staff = await requireStaff();
    const body = (await request.json()) as {
      leadId?: number;
      toStage?: string;
      agentId?: number | null;
      reason?: string;
    };
    const leadId = Number(body.leadId ?? 0);
    const toStage = String(body.toStage ?? "").trim().toUpperCase();
    if (!leadId || !toStage) return fail("leadId and toStage are required", 422);

    const [leadBefore] = await db
      .select({
        id: leads.id,
        leadCode: leads.leadCode,
        status: leads.status,
        assignedAgentId: leads.assignedAgentId,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!leadBefore) return fail("Lead not found", 404);

    // Marking a lead as LOST ("Lost Lead") automatically routes it into Research -> Lost Leads tab
    if (toStage === "LOST" || toStage === "LOST_LEAD") {
      const routed = await routeLeadsToLostTab({
        pipelineIds: [leadId],
        actorId: staff.id,
        actorLabel: `${staff.name} (${staff.role})`,
        reason: body.reason || "Marked as Lost Lead from Lead Pipeline",
      });
      await audit({
        actorId: staff.id,
        actorRole: staff.role,
        leadId,
        action: "LEAD_MARKED_LOST",
        detail: `Lead routed to Research → Lost Leads tab`,
        meta: { toStage: "LOST", routed },
      });
      return ok({ lead: { id: leadId, status: "LOST" }, routedToLostTab: true });
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };

    if (toStage === "PENDING") {
      patch.status = "PENDING";
      patch.leadStatus = "Pending";
      patch.pipelineStatus = "Pending";
      patch.callStatus = "Pending";
      patch.archivedForAgent = false;
    } else if (toStage === "ARCHIVED") {
      patch.status = "ARCHIVED";
      patch.leadStatus = "Archived";
      patch.pipelineStatus = "Archived";
      patch.callStatus = "Archived";
      patch.archivedForAgent = true;
    } else if (toStage === "CLOSED") {
      patch.status = "CLOSED";
      patch.leadStatus = "Closed Won";
      patch.pipelineStatus = "Closed Won";
      patch.callStatus = "Closed Won";
      patch.archivedForAgent = false;
    } else if (toStage === "PAYMENT_APPROVAL") {
      patch.status = "PAYMENT_APPROVAL";
      patch.leadStatus = "Payment Approval";
      patch.pipelineStatus = "Payment Approval";
      patch.callStatus = "Payment Approval";
      patch.archivedForAgent = false;
    } else if (
      toStage === "NEW" ||
      toStage === "IN_PROGRESS" ||
      toStage === "CALLBACK" ||
      toStage === "NO_RESPONSE" ||
      toStage === "REJECTED"
    ) {
      patch.status = toStage;
      patch.archivedForAgent = false;
      patch.unassignReason = null;
      if (toStage === "NEW") {
        patch.leadStatus = "New";
        patch.pipelineStatus = "New";
        patch.callStatus = "New";
      }
      const moveAgentId = asUserId(body.agentId);
      if (moveAgentId) {
        patch.assignedAgentId = moveAgentId;
        patch.assignedAt = new Date();
      }
    } else {
      return fail("Invalid stage", 422);
    }

    const [updated] = await db
      .update(leads)
      .set(patch as never)
      .where(eq(leads.id, leadId))
      .returning({
        id: leads.id,
        status: leads.status,
        assignedAgentId: leads.assignedAgentId,
        unassignReason: leads.unassignReason,
      });

    if (leadBefore.leadCode && typeof patch.leadStatus === "string") {
      await db
        .update(crmLeads)
        .set({
          leadStatus: patch.leadStatus,
          callStatus: (patch.callStatus as string | undefined) ?? undefined,
        })
        .where(eq(crmLeads.leadCode, leadBefore.leadCode));
      await safeSetCrmPipelineStatus({ leadCode: leadBefore.leadCode }, patch.leadStatus);
    }

    if (updated) {
      await recordLeadHistory({
        leadId,
        actor: { id: staff.id, role: staff.role, name: staff.name },
        changes: [
          { field: "Status", oldValue: leadBefore.status, newValue: updated.status },
          ...(updated.assignedAgentId !== leadBefore.assignedAgentId
            ? [{ field: "Assigned Agent", oldValue: leadBefore.assignedAgentId, newValue: updated.assignedAgentId }]
            : []),
        ],
      });
    }

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      leadId,
      action: "LEAD_STAGE_CHANGED",
      detail: `→ ${toStage}${body.reason ? ` (${body.reason})` : ""}`,
      meta: { toStage },
    });

    return ok({ lead: updated });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, OPTIONS" } });
}

export async function POST() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "PATCH"] }, { status: 200, headers: { Allow: "GET, PATCH, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "PATCH"] }, { status: 200, headers: { Allow: "GET, PATCH, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "PATCH"] }, { status: 200, headers: { Allow: "GET, PATCH, OPTIONS" } });
}
