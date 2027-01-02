export const runtime = "nodejs";

import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, leads as pipelineLeads, profiles, researchLeads, users } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { logAdminAudit } from "@/lib/activity-log";
import { requireStaff, requireUser } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { recordLeadHistory } from "@/lib/lead-history";
import {
  assignableAgents,
  isFreshResearchStatus,
  isLostResearchStatus,
  isReadyToAssignResearchStatus,
  isReturnedResearchStatus,
  isVerifiedResearchStatus,
  normalizeResearchStatus,
  parseLeadsCsv,
  promoteResearchLeads,
  safeSetCrmPipelineStatus,
  sendLeadsToReadyToAssign,
  sendLeadsToVerified,
  validateResearchLead,
  type ResearchLeadInput,
  type ResearchStatus,
} from "@/lib/research-leads";
import { isManagementRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireManagementRole() {
  const user = await requireUser();
  const [uRow] = await db
    .select({ orgLevel: users.orgLevel, profileRole: profiles.role })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, user.id))
    .limit(1);
  const effectiveOrg = uRow?.profileRole ?? uRow?.orgLevel ?? null;
  if (!isManagementRole(user.role, effectiveOrg)) {
    throw Object.assign(
      new Error("Only Management roles (Super Admin, Admin, Manager, Team Lead) can return leads to Research"),
      { status: 403 },
    );
  }
  return user;
}

async function withDisplayNames<
  T extends {
    assigned_agent_id: string | null;
    returned_by: string | null;
    researched_by: string | null;
  },
>(rows: T[]) {
  const uuids = [
    ...new Set(
      rows
        .flatMap((r) => [r.assigned_agent_id, r.returned_by, r.researched_by])
        .filter((v): v is string => Boolean(v && UUID_RE.test(v))),
    ),
  ];
  const byId = new Map<string, string>();
  if (uuids.length) {
    const found = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, uuids));
    for (const u of found) byId.set(u.id, u.name);
  }
  return rows.map((r) => {
    const rawReturnedBy = r.returned_by?.trim() || null;
    const resolvedReturnedBy =
      rawReturnedBy && UUID_RE.test(rawReturnedBy)
        ? (byId.get(rawReturnedBy) ?? rawReturnedBy)
        : rawReturnedBy ?? (r.researched_by ? (byId.get(r.researched_by) ?? null) : null);
    return {
      ...r,
      assigned_agent_name: r.assigned_agent_id ? (byId.get(r.assigned_agent_id) ?? null) : null,
      returned_by: resolvedReturnedBy,
    };
  });
}

function toRow(r: typeof researchLeads.$inferSelect) {
  const normalizedStatus: ResearchStatus = normalizeResearchStatus(r.researchStatus);
  return {
    id: r.id,
    lead_code: r.leadCode,
    city_keyword: r.cityKeyword,
    gmap_link: r.gmapLink,
    title: r.title,
    rating: r.rating,
    reviews: r.reviews,
    niche_or_category: r.nicheOrCategory,
    opens_at: r.opensAt,
    mobile_no: r.mobileNo,
    website_status: r.websiteStatus,
    website: r.website,
    status_service: r.statusService,
    call_status: r.callStatus,
    lead_status: r.leadStatus,
    lead_close_amount: r.leadCloseAmount,
    assigned_agent_id: r.assignedAgentId,
    research_status: normalizedStatus,
    research_notes: r.researchNotes,
    source: r.source,
    researched_by: r.researchedBy,
    returned_from_pipeline_at: r.returnedFromPipelineAt ? r.returnedFromPipelineAt.toISOString() : null,
    returned_by: r.returnedBy ?? null,
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
    updated_at: r.updatedAt ? r.updatedAt.toISOString() : null,
    promoted_lead_id: r.promotedLeadId,
  };
}

/**
 * Ensures any lead marked `RETURNED` or `LOST` / `Lost Lead` in `pipeline_leads`
 * or `leads` is mirrored into `research_leads` so the `Return to Research and Assign to SYS`
 * and `Lost Leads` tabs stay in sync.
 */
async function syncReturnedAndLostLeadsToStaging() {
  try {
    // 1. Returned leads
    const returnedPl = await db
      .select()
      .from(pipelineLeads)
      .where(
        sql`coalesce(${pipelineLeads.researchStatus}, '') IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS', 'returned_to_research')
            OR coalesce(${pipelineLeads.poolStatus}, '') = 'RETURNED_TO_RESEARCH'`,
      )
      .limit(200);

    for (const pl of returnedPl) {
      const code = pl.leadCode?.trim() || null;
      const [existing] = await db
        .select({ id: researchLeads.id, researchStatus: researchLeads.researchStatus })
        .from(researchLeads)
        .where(
          code
            ? or(eq(researchLeads.promotedLeadId, pl.id), eq(researchLeads.leadCode, code))
            : eq(researchLeads.promotedLeadId, pl.id),
        )
        .limit(1);

      if (existing) {
        if (
          !isReturnedResearchStatus(existing.researchStatus) &&
          !isVerifiedResearchStatus(existing.researchStatus) &&
          !isReadyToAssignResearchStatus(existing.researchStatus) &&
          existing.researchStatus !== "SENT"
        ) {
          await db
            .update(researchLeads)
            .set({
              researchStatus: "RETURNED",
              poolStatus: "RETURNED_TO_RESEARCH",
              assignedAgentId: null,
              returnedFromPipelineAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
              returnedBy: pl.returnedBy ?? null,
              promotedLeadId: pl.id,
              updatedAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
            })
            .where(eq(researchLeads.id, existing.id));
        }
      } else {
        await db.insert(researchLeads).values({
          leadCode: code,
          cityKeyword: pl.cityKeyword ?? pl.city ?? null,
          gmapLink: pl.gmapLink ?? null,
          title: pl.businessName || pl.title || "Untitled lead",
          rating: pl.rating ?? "0",
          reviews: pl.reviews ?? pl.reviewsCount ?? 0,
          nicheOrCategory: pl.nicheCategory ?? null,
          opensAt: pl.opensAt ?? null,
          mobileNo: pl.mobileNo ?? pl.phone ?? null,
          websiteStatus: pl.websiteStatus ?? null,
          website: pl.website ?? pl.websiteUrl ?? null,
          statusService: pl.statusService ?? pl.serviceStatus ?? null,
          callStatus: pl.callStatus ?? null,
          leadStatus: null,
          leadCloseAmount: pl.leadCloseAmount ?? pl.dealAmount ?? "0",
          assignedAgentId: null,
          researchStatus: "RETURNED",
          poolStatus: "RETURNED_TO_RESEARCH",
          returnedFromPipelineAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
          returnedBy: pl.returnedBy ?? null,
          researchNotes: "Returned from Lead Pipeline",
          source: "FIND_LEAD",
          promotedLeadId: pl.id,
          updatedAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
        });
      }
    }

    // 2. Lost leads (`status = 'LOST'` or `research_status = 'LOST_LEAD'` or `lead_status = 'Lost Lead'`)
    const lostPl = await db
      .select()
      .from(pipelineLeads)
      .where(
        sql`${pipelineLeads.status} = 'LOST'
            OR upper(coalesce(${pipelineLeads.researchStatus}, '')) IN ('LOST', 'LOST_LEAD')
            OR lower(coalesce(${pipelineLeads.leadStatus}, '')) IN ('lost lead', 'lost / returned to pool')
            OR lower(coalesce(${pipelineLeads.callStatus}, '')) IN ('lost lead', 'lost / returned to pool')`,
      )
      .limit(200);

    for (const pl of lostPl) {
      const code = pl.leadCode?.trim() || `LEAD-${String(pl.id).padStart(6, "0")}`;
      const [existing] = await db
        .select({ id: researchLeads.id, researchStatus: researchLeads.researchStatus })
        .from(researchLeads)
        .where(or(eq(researchLeads.promotedLeadId, pl.id), eq(researchLeads.leadCode, code)))
        .limit(1);

      if (existing) {
        if (
          !isLostResearchStatus(existing.researchStatus) &&
          !isVerifiedResearchStatus(existing.researchStatus) &&
          !isReadyToAssignResearchStatus(existing.researchStatus) &&
          existing.researchStatus !== "SENT"
        ) {
          await db
            .update(researchLeads)
            .set({
              researchStatus: "LOST_LEAD",
              poolStatus: "LOST_LEAD",
              callStatus: "Lost Lead",
              leadStatus: "Lost Lead",
              assignedAgentId: null,
              returnedFromPipelineAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
              returnedBy: pl.returnedBy ?? null,
              promotedLeadId: pl.id,
              updatedAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
            })
            .where(eq(researchLeads.id, existing.id));
        }
      } else {
        await db.insert(researchLeads).values({
          leadCode: code,
          cityKeyword: pl.cityKeyword ?? pl.city ?? null,
          gmapLink: pl.gmapLink ?? null,
          title: pl.businessName || pl.title || "Untitled lead",
          rating: pl.rating ?? "0",
          reviews: pl.reviews ?? pl.reviewsCount ?? 0,
          nicheOrCategory: pl.nicheCategory ?? null,
          opensAt: pl.opensAt ?? null,
          mobileNo: pl.mobileNo ?? pl.phone ?? null,
          websiteStatus: pl.websiteStatus ?? null,
          website: pl.website ?? pl.websiteUrl ?? null,
          statusService: pl.statusService ?? pl.serviceStatus ?? null,
          callStatus: "Lost Lead",
          leadStatus: "Lost Lead",
          leadCloseAmount: pl.leadCloseAmount ?? pl.dealAmount ?? "0",
          assignedAgentId: null,
          researchStatus: "LOST_LEAD",
          poolStatus: "LOST_LEAD",
          returnedFromPipelineAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
          returnedBy: pl.returnedBy ?? null,
          researchNotes: "Marked as Lost Lead",
          source: "FIND_LEAD",
          promotedLeadId: pl.id,
          updatedAt: pl.returnedFromPipelineAt ?? pl.updatedAt ?? new Date(),
        });
      }
    }
  } catch (e) {
    console.error("[research-leads] syncReturnedAndLostLeadsToStaging failed:", e instanceof Error ? e.message : e);
  }
}

export async function GET(request: Request) {
  try {
    await ensureTables();
    await requireStaff();
    await syncReturnedAndLostLeadsToStaging();

    const url = new URL(request.url);
    const tab = (url.searchParams.get("tab") ?? "").trim().toLowerCase();
    const status = (url.searchParams.get("status") ?? "").trim().toUpperCase();
    const niche = (url.searchParams.get("niche") ?? "").trim();
    const q = (url.searchParams.get("q") ?? "").trim();

    const conds = [
      tab === "fresh"
        ? inArray(researchLeads.researchStatus, ["FRESH", "FRESH_UPLOAD", "PENDING", "RESEARCHED"])
        : tab === "returned"
          ? inArray(researchLeads.researchStatus, ["RETURNED", "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS", "RETURNED_TO_RESEARCH"])
          : tab === "verified"
            ? inArray(researchLeads.researchStatus, ["VERIFIED", "VERIFIED_LEAD"])
            : tab === "ready" || tab === "ready_to_assign"
              ? inArray(researchLeads.researchStatus, ["READY_TO_ASSIGN", "READY"])
              : tab === "assigned"
                ? inArray(researchLeads.researchStatus, ["SENT", "ASSIGNED"])
                : tab === "lost" || tab === "lost_leads"
                  ? inArray(researchLeads.researchStatus, ["LOST_LEAD", "LOST"])
                  : undefined,
      status && status !== "ALL"
        ? status === "RETURNED" || status === "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS"
          ? inArray(researchLeads.researchStatus, ["RETURNED", "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS", "RETURNED_TO_RESEARCH"])
          : status === "FRESH"
            ? inArray(researchLeads.researchStatus, ["FRESH", "FRESH_UPLOAD", "PENDING"])
            : status === "VERIFIED"
              ? inArray(researchLeads.researchStatus, ["VERIFIED", "VERIFIED_LEAD"])
              : status === "READY_TO_ASSIGN"
                ? inArray(researchLeads.researchStatus, ["READY_TO_ASSIGN", "READY"])
                : status === "LOST_LEAD" || status === "LOST"
                  ? inArray(researchLeads.researchStatus, ["LOST_LEAD", "LOST"])
                  : eq(researchLeads.researchStatus, status)
        : undefined,
      niche ? eq(researchLeads.nicheOrCategory, niche) : undefined,
      q
        ? sql`(${researchLeads.title} ilike ${`%${q}%`} or ${researchLeads.leadCode} ilike ${`%${q}%`} or ${researchLeads.cityKeyword} ilike ${`%${q}%`} or ${researchLeads.mobileNo} ilike ${`%${q}%`} or coalesce(${researchLeads.returnedBy}, '') ilike ${`%${q}%`})`
        : undefined,
    ].filter(Boolean);

    const isReturnedOrLostOrdering =
      tab === "returned" ||
      tab === "lost" ||
      tab === "lost_leads" ||
      status === "RETURNED" ||
      status === "LOST_LEAD" ||
      status === "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS";

    const rows = await db
      .select()
      .from(researchLeads)
      .where(conds.length ? sql`${sql.join(conds, sql` and `)}` : undefined)
      .orderBy(
        isReturnedOrLostOrdering
          ? sql`coalesce(${researchLeads.returnedFromPipelineAt}, ${researchLeads.updatedAt}, ${researchLeads.createdAt}) desc`
          : desc(researchLeads.updatedAt),
        desc(researchLeads.id),
      )
      .limit(1000);

    const mapped = await withDisplayNames(rows.map(toRow));
    const countsRaw = await db
      .select({ status: researchLeads.researchStatus, value: sql<number>`count(*)::int` })
      .from(researchLeads)
      .groupBy(researchLeads.researchStatus);

    const counts: Record<string, number> = {};
    let freshCount = 0;
    let returnedCount = 0;
    let verifiedCount = 0;
    let readyToAssignCount = 0;
    let lostCount = 0;
    let sentCount = 0;

    for (const c of countsRaw) {
      const st = (c.status ?? "").toUpperCase();
      const val = Number(c.value ?? 0);
      counts[st] = (counts[st] ?? 0) + val;
      if (isFreshResearchStatus(st)) freshCount += val;
      else if (isReturnedResearchStatus(st)) returnedCount += val;
      else if (isVerifiedResearchStatus(st)) verifiedCount += val;
      else if (isReadyToAssignResearchStatus(st)) readyToAssignCount += val;
      else if (isLostResearchStatus(st)) lostCount += val;
      else if (st === "SENT") sentCount += val;
    }

    counts.FRESH = (counts.FRESH ?? 0) + (counts.PENDING ?? 0) + (counts.FRESH_UPLOAD ?? 0);
    counts.RETURNED = returnedCount;
    counts.RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS = returnedCount;
    counts.VERIFIED = verifiedCount;
    counts.READY_TO_ASSIGN = readyToAssignCount;
    counts.LOST_LEAD = lostCount;
    counts.SENT = sentCount;

    const nichesList = await db
      .selectDistinct({ niche: researchLeads.nicheOrCategory })
      .from(researchLeads);

    return ok({
      rows: mapped,
      total: mapped.length,
      counts,
      tabCounts: {
        fresh: freshCount,
        returned: returnedCount,
        verified: verifiedCount,
        readyToAssign: readyToAssignCount,
        assigned: sentCount,
        lost: lostCount,
        sent: sentCount,
      },
      niches: nichesList.map((n) => n.niche).filter((v): v is string => Boolean(v)).sort(),
      agents: await assignableAgents(),
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    await ensureTables();
    const actor = await requireStaff();
    const body = (await request.json()) as {
      csv?: string;
      rows?: ResearchLeadInput[];
    } & ResearchLeadInput;

    let inputs: ResearchLeadInput[] = [];
    let source: "MANUAL" | "CSV" = "MANUAL";
    let csvErrors: Array<{ line: number; error: string }> = [];
    let unmapped: string[] = [];

    if (typeof body.csv === "string" && body.csv.trim()) {
      const parsed = parseLeadsCsv(body.csv);
      inputs = parsed.rows as ResearchLeadInput[];
      csvErrors = parsed.errors;
      unmapped = parsed.unmapped;
      source = "CSV";
      if (inputs.length === 0) {
        return fail(csvErrors[0]?.error ?? "No usable rows found in that CSV", 422);
      }
    } else if (Array.isArray(body.rows)) {
      inputs = body.rows;
      source = "CSV";
    } else {
      inputs = [body];
    }

    const created: Array<Record<string, unknown>> = [];
    const rejected: Array<{ index: number; error: string }> = [];

    for (let i = 0; i < inputs.length; i++) {
      const v = validateResearchLead(inputs[i] ?? {});
      if (!v.ok) {
        rejected.push({ index: i, error: v.error });
        continue;
      }
      const [row] = await db
        .insert(researchLeads)
        .values({
          ...v.value,
          researchStatus: v.value.researchStatus ?? "FRESH",
          source,
          researchedBy: actor.id,
        })
        .returning();
      if (row) created.push(toRow(row));
    }

    if (created.length === 0) {
      return fail(rejected[0]?.error ?? "Nothing could be added", 422);
    }

    await audit({
      actorId: actor.id,
      actorRole: actor.role,
      action: "RESEARCH_LEAD_ADDED",
      detail: `${created.length} lead(s) staged in Fresh Upload Leads via ${source}${rejected.length ? ` (${rejected.length} rejected)` : ""}`,
      meta: { count: created.length, source, rejected: rejected.slice(0, 10) },
    });

    return ok(
      { created: await withDisplayNames(created as never[]), rejected, csvErrors, unmapped, count: created.length },
      201,
    );
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureTables();
    const actor = await requireStaff();
    const body = (await request.json()) as { id?: number; ids?: unknown; pool?: boolean } & ResearchLeadInput;

    if (Array.isArray(body.ids)) {
      const ids = [...new Set(body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
      if (ids.length === 0) return fail("ids required", 422);

      const statusParamRaw =
        typeof (body as { research_status?: unknown }).research_status === "string"
          ? String((body as { research_status?: unknown }).research_status).trim()
          : null;
      const statusParam = statusParamRaw ? normalizeResearchStatus(statusParamRaw) : null;

      if (statusParam) {
        if (statusParam === "VERIFIED") {
          const res = await sendLeadsToVerified(ids, actor.id);
          await audit({
            actorId: actor.id,
            actorRole: actor.role,
            action: "RESEARCH_SENT_TO_VERIFIED",
            detail: `${res.promoted.length} lead(s) moved to Verified Leads tab`,
            meta: { promoted: res.promoted, skipped: res.skipped },
          });
          return ok({
            updated: res.promoted.length,
            skipped: res.skipped.length,
            researchStatus: "VERIFIED",
            promoted: res.promoted,
          });
        }
        if (statusParam === "READY_TO_ASSIGN") {
          const res = await sendLeadsToReadyToAssign(ids, actor.id);
          await audit({
            actorId: actor.id,
            actorRole: actor.role,
            action: "RESEARCH_SENT_TO_READY_TO_ASSIGN",
            detail: `${res.promoted.length} verified lead(s) moved to Ready To Assign tab`,
            meta: { promoted: res.promoted, skipped: res.skipped },
          });
          return ok({
            updated: res.promoted.length,
            skipped: res.skipped.length,
            researchStatus: "READY_TO_ASSIGN",
            promoted: res.promoted,
          });
        }
        const updated = await db
          .update(researchLeads)
          .set({ researchStatus: statusParam, researchedBy: actor.id, updatedAt: new Date() })
          .where(and(inArray(researchLeads.id, ids), ne(researchLeads.researchStatus, "SENT")))
          .returning({ id: researchLeads.id });
        await audit({
          actorId: actor.id,
          actorRole: actor.role,
          action: "RESEARCH_STATUS_UPDATED",
          detail: `${updated.length} staged lead(s) marked ${statusParam}`,
          meta: { ids: updated.map((r) => r.id), researchStatus: statusParam, requested: ids.length },
        });
        const skipped = ids.length - updated.length;
        return ok({ updated: updated.length, skipped, researchStatus: statusParam });
      }

      let agentId: string | null = null;
      if (body.pool !== true) {
        const v = validateResearchLead({ title: "bulk", assigned_agent_id: body.assigned_agent_id ?? null });
        if (!v.ok) return fail(v.error, 422);
        agentId = (v.value.assignedAgentId as string | null | undefined) ?? null;
        if (!agentId) return fail("assigned_agent_id is required unless pool is true", 422);
      }
      const updated = await db
        .update(researchLeads)
        .set({ assignedAgentId: agentId, updatedAt: new Date(), researchedBy: actor.id })
        .where(inArray(researchLeads.id, ids))
        .returning({ id: researchLeads.id });
      await audit({
        actorId: actor.id,
        actorRole: actor.role,
        action: "RESEARCH_LEAD_ASSIGNED",
        detail: `${updated.length} staged lead(s) ${agentId ? "pre-assigned to an agent" : "set to Unassigned"}`,
        meta: { ids: updated.map((r) => r.id), agentId },
      });
      return ok({ updated: updated.length, ids: updated.map((r) => r.id), assignedAgentId: agentId, pool: agentId === null });
    }

    const id = Number(body.id ?? 0);
    if (!id) return fail("id required", 422);

    const [existing] = await db.select().from(researchLeads).where(eq(researchLeads.id, id)).limit(1);
    if (!existing) return fail("Research lead not found", 404);

    const v = validateResearchLead({
      title: body.title ?? existing.title,
      city_keyword: body.city_keyword !== undefined ? body.city_keyword : existing.cityKeyword,
      gmap_link: body.gmap_link !== undefined ? body.gmap_link : existing.gmapLink,
      rating: body.rating !== undefined ? body.rating : existing.rating,
      reviews: body.reviews !== undefined ? body.reviews : existing.reviews,
      niche_or_category: body.niche_or_category !== undefined ? body.niche_or_category : existing.nicheOrCategory,
      opens_at: body.opens_at !== undefined ? body.opens_at : existing.opensAt,
      mobile_no: body.mobile_no !== undefined ? body.mobile_no : existing.mobileNo,
      website_status: body.website_status !== undefined ? body.website_status : existing.websiteStatus,
      website: body.website !== undefined ? body.website : existing.website,
      status_service: body.status_service !== undefined ? body.status_service : existing.statusService,
      lead_close_amount: body.lead_close_amount !== undefined ? body.lead_close_amount : existing.leadCloseAmount,
      lead_code: body.lead_code !== undefined ? body.lead_code : existing.leadCode,
      research_notes: body.research_notes !== undefined ? body.research_notes : existing.researchNotes,
      research_status: body.research_status !== undefined ? body.research_status : existing.researchStatus,
      assigned_agent_id: body.assigned_agent_id !== undefined ? body.assigned_agent_id : existing.assignedAgentId,
    });
    if (!v.ok) return fail(v.error, 422);

    const [row] = await db
      .update(researchLeads)
      .set({ ...v.value, updatedAt: new Date(), researchedBy: actor.id })
      .where(eq(researchLeads.id, id))
      .returning();

    if (v.value.researchStatus === "VERIFIED") {
      await sendLeadsToVerified([id], actor.id);
    } else if (v.value.researchStatus === "READY_TO_ASSIGN") {
      await sendLeadsToReadyToAssign([id], actor.id);
    } else if (v.value.researchStatus === "SENT") {
      await promoteResearchLeads([id], actor.id, {
        assignedAgentId: v.value.assignedAgentId,
        targetStage: "SENT",
      });
    }

    await audit({
      actorId: actor.id,
      actorRole: actor.role,
      action:
        v.value.researchStatus === "VERIFIED"
          ? "RESEARCH_SENT_TO_VERIFIED"
          : v.value.researchStatus === "READY_TO_ASSIGN"
            ? "RESEARCH_SENT_TO_READY_TO_ASSIGN"
            : "RESEARCH_LEAD_UPDATED",
      detail: `Staged lead #${id} (${row?.title ?? ""}) updated (${v.value.researchStatus ?? existing.researchStatus})`,
      meta: { researchId: id, changed: Object.keys(v.value) },
    });

    const [refreshed] = await db.select().from(researchLeads).where(eq(researchLeads.id, id)).limit(1);
    const [mapped] = await withDisplayNames([toRow(refreshed ?? row!)]);
    return ok({ updated: true, row: mapped });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureTables();
    const actor = await requireStaff();
    const url = new URL(request.url);
    const ids = url.searchParams
      .getAll("id")
      .map((v) => Number(v))
      .filter((n) => Number.isInteger(n) && n > 0);
    const single = Number(url.searchParams.get("id") ?? 0);
    const targets = ids.length ? ids : single ? [single] : [];
    if (targets.length === 0) return fail("id required", 422);

    const removed = await db
      .delete(researchLeads)
      .where(inArray(researchLeads.id, targets))
      .returning({ id: researchLeads.id, title: researchLeads.title });

    await audit({
      actorId: actor.id,
      actorRole: actor.role,
      action: "RESEARCH_LEAD_DELETED",
      detail: `${removed.length} staged lead(s) discarded`,
      meta: { ids: removed.map((r) => r.id) },
    });
    return ok({ deleted: removed.length, ids: removed.map((r) => r.id) });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * PUT — "Return to Research" / "Return to Research and Assign to SYS".
 */
export async function PUT(request: Request) {
  try {
    await ensureTables();
    const actor = await requireManagementRole();
    const body = (await request.json().catch(() => ({}))) as {
      leadIds?: unknown;
      codes?: unknown;
      stagingIds?: unknown;
      reason?: string;
    };

    const ids = Array.isArray(body.leadIds)
      ? [...new Set(body.leadIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))]
      : [];
    const stagingIds = Array.isArray(body.stagingIds)
      ? [...new Set(body.stagingIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))]
      : [];
    const codes = Array.isArray(body.codes)
      ? [...new Set(body.codes.map((v) => String(v).trim()).filter(Boolean))].slice(0, 500)
      : [];
    if (ids.length === 0 && codes.length === 0 && stagingIds.length === 0) {
      return fail("leadIds, stagingIds or codes required", 422);
    }

    const now = new Date();
    const returnedByLabel = actor.name ? `${actor.name} (${actor.role})` : actor.id;

    if (stagingIds.length) {
      const staged = await db.select().from(researchLeads).where(inArray(researchLeads.id, stagingIds));
      if (staged.length === 0) return fail("Those research rows no longer exist", 404);
      const reasonS = String(body.reason ?? "").trim().slice(0, 200) || "Returned to research queue for re-verification";
      const returnedS: Array<{ leadCode: string | null; title: string; researchId: number }> = [];

      for (const st of staged) {
        if (st.leadCode || st.promotedLeadId) {
          await db
            .update(pipelineLeads)
            .set({
              assignedAgentId: null,
              assignedAt: null,
              accessUnlocked: false,
              archivedForAgent: true,
              status: "ARCHIVED",
              pipelineStatus: null,
              leadStatus: "RETURNED",
              researchStatus: "RETURNED",
              poolStatus: "RETURNED_TO_RESEARCH",
              unassignReason: "RETURNED_TO_RESEARCH",
              returnedFromPipelineAt: now,
              returnedBy: returnedByLabel,
              updatedAt: now,
            })
            .where(
              st.promotedLeadId && st.leadCode
                ? or(eq(pipelineLeads.id, st.promotedLeadId), eq(pipelineLeads.leadCode, st.leadCode))
                : st.promotedLeadId
                  ? eq(pipelineLeads.id, st.promotedLeadId)
                  : eq(pipelineLeads.leadCode, st.leadCode!),
            );
        }
        if (st.leadCode) {
          await db
            .update(crmLeads)
            .set({
              assignedAgentId: null,
              leadStatus: "RETURNED",
              researchStatus: "RETURNED",
              poolStatus: "RETURNED_TO_RESEARCH",
              returnedFromPipelineAt: now,
              returnedBy: returnedByLabel,
            })
            .where(eq(crmLeads.leadCode, st.leadCode));
          await safeSetCrmPipelineStatus({ leadCode: st.leadCode }, null);
        }
        await db
          .update(researchLeads)
          .set({
            researchStatus: "RETURNED",
            poolStatus: "RETURNED_TO_RESEARCH",
            assignedAgentId: null,
            researchedBy: actor.id,
            returnedFromPipelineAt: now,
            returnedBy: returnedByLabel,
            updatedAt: now,
            researchNotes: reasonS,
          })
          .where(eq(researchLeads.id, st.id));
        returnedS.push({ leadCode: st.leadCode, title: st.title, researchId: st.id });
      }

      await audit({
        actorId: actor.id,
        actorRole: actor.role,
        action: "LEAD_RETURNED_TO_RESEARCH",
        detail: `${returnedS.length} lead(s) moved to Return to Research and Assign to SYS queue by ${returnedByLabel} — ${reasonS}`,
        meta: { returned: returnedS, reason: reasonS, stagingIds, returnedBy: returnedByLabel, returnedAt: now.toISOString() },
      });
      await logAdminAudit({
        admin: { id: actor.id, name: actor.name, role: actor.role },
        action: "LEAD_RETURNED_TO_RESEARCH",
        targetType: "research_leads",
        targetId: returnedS.map((r) => r.leadCode ?? r.researchId).join(",").slice(0, 500),
        detail: `${returnedS.length} lead(s) moved to Return to Research and Assign to SYS queue — ${reasonS}`,
        meta: { returned: returnedS, reason: reasonS, stagingIds, returnedBy: returnedByLabel },
        request,
      });
      return ok({ returned: returnedS.length, rows: returnedS, reason: reasonS });
    }

    const pipelineRows = await db
      .select({
        id: pipelineLeads.id,
        leadCode: pipelineLeads.leadCode,
        title: pipelineLeads.businessName,
        cityKeyword: pipelineLeads.cityKeyword,
        city: pipelineLeads.city,
        gmapLink: pipelineLeads.gmapLink,
        rating: pipelineLeads.rating,
        reviews: pipelineLeads.reviews,
        reviewsCount: pipelineLeads.reviewsCount,
        niche: pipelineLeads.nicheCategory,
        opensAt: pipelineLeads.opensAt,
        mobileNo: pipelineLeads.mobileNo,
        phone: pipelineLeads.phone,
        websiteStatus: pipelineLeads.websiteStatus,
        website: pipelineLeads.website,
        websiteUrl: pipelineLeads.websiteUrl,
        statusService: pipelineLeads.serviceStatus,
        callStatus: pipelineLeads.callStatus,
        leadStatus: pipelineLeads.leadStatus,
        leadCloseAmount: pipelineLeads.leadCloseAmount,
        dealAmount: pipelineLeads.dealAmount,
        assignedAgentId: pipelineLeads.assignedAgentId,
      })
      .from(pipelineLeads)
      .where(
        ids.length && codes.length
          ? sql`${inArray(pipelineLeads.id, ids)} or ${inArray(pipelineLeads.leadCode, codes)}`
          : ids.length
            ? inArray(pipelineLeads.id, ids)
            : inArray(pipelineLeads.leadCode, codes),
      )
      .limit(500);

    const foundCodes = new Set(pipelineRows.map((r) => r.leadCode).filter(Boolean));
    const crmFallbackRows =
      pipelineRows.length === 0
        ? await db
            .select()
            .from(crmLeads)
            .where(
              ids.length && codes.length
                ? sql`${inArray(crmLeads.id, ids)} or ${inArray(crmLeads.leadCode, codes)}`
                : ids.length
                  ? inArray(crmLeads.id, ids)
                  : inArray(crmLeads.leadCode, codes),
            )
            .limit(500)
        : [];

    if (pipelineRows.length === 0 && crmFallbackRows.length === 0) {
      return fail("No matching leads were found in the Lead Pipeline", 404);
    }

    const reason = String(body.reason ?? "").trim().slice(0, 200) || "Returned from Lead Pipeline for re-verification";
    const returned: Array<{ leadId: number; leadCode: string | null; title: string; researchId: number }> = [];

    for (const r of pipelineRows) {
      const code = r.leadCode?.trim() || `LEAD-${String(r.id).padStart(6, "0")}`;

      await db
        .update(pipelineLeads)
        .set({
          leadCode: code,
          researchStatus: "RETURNED",
          poolStatus: "RETURNED_TO_RESEARCH",
          pipelineStatus: null,
          leadStatus: "RETURNED",
          status: "ARCHIVED",
          assignedAgentId: null,
          assignedAt: null,
          accessUnlocked: false,
          archivedForAgent: true,
          unassignReason: "RETURNED_TO_RESEARCH",
          returnedFromPipelineAt: now,
          returnedBy: returnedByLabel,
          updatedAt: now,
        })
        .where(eq(pipelineLeads.id, r.id));

      await db
        .update(crmLeads)
        .set({
          researchStatus: "RETURNED",
          poolStatus: "RETURNED_TO_RESEARCH",
          leadStatus: "RETURNED",
          assignedAgentId: null,
          returnedFromPipelineAt: now,
          returnedBy: returnedByLabel,
        })
        .where(eq(crmLeads.leadCode, code));
      await safeSetCrmPipelineStatus({ leadCode: code }, null);

      const [existingStaged] = await db
        .select({ id: researchLeads.id })
        .from(researchLeads)
        .where(or(eq(researchLeads.leadCode, code), eq(researchLeads.promotedLeadId, r.id)))
        .limit(1);

      let researchId = existingStaged?.id ?? 0;
      if (existingStaged) {
        await db
          .update(researchLeads)
          .set({
            leadCode: code,
            cityKeyword: r.cityKeyword ?? r.city ?? null,
            gmapLink: r.gmapLink ?? null,
            title: r.title || "Untitled lead",
            rating: r.rating ?? "0",
            reviews: r.reviews || r.reviewsCount || 0,
            nicheOrCategory: r.niche ?? null,
            opensAt: r.opensAt ?? null,
            mobileNo: r.mobileNo ?? r.phone ?? null,
            websiteStatus: r.websiteStatus ?? null,
            website: r.website ?? r.websiteUrl ?? null,
            statusService: r.statusService ?? null,
            callStatus: r.callStatus ?? null,
            leadStatus: null,
            leadCloseAmount: r.leadCloseAmount ?? r.dealAmount ?? "0",
            assignedAgentId: null,
            researchStatus: "RETURNED",
            poolStatus: "RETURNED_TO_RESEARCH",
            returnedFromPipelineAt: now,
            returnedBy: returnedByLabel,
            researchNotes: reason,
            researchedBy: actor.id,
            promotedLeadId: r.id,
            updatedAt: now,
          })
          .where(eq(researchLeads.id, existingStaged.id));
      } else {
        const [created] = await db
          .insert(researchLeads)
          .values({
            leadCode: code,
            cityKeyword: r.cityKeyword ?? r.city ?? null,
            gmapLink: r.gmapLink ?? null,
            title: r.title || "Untitled lead",
            rating: r.rating ?? "0",
            reviews: r.reviews || r.reviewsCount || 0,
            nicheOrCategory: r.niche ?? null,
            opensAt: r.opensAt ?? null,
            mobileNo: r.mobileNo ?? r.phone ?? null,
            websiteStatus: r.websiteStatus ?? null,
            website: r.website ?? r.websiteUrl ?? null,
            statusService: r.statusService ?? null,
            callStatus: r.callStatus ?? null,
            leadStatus: null,
            leadCloseAmount: r.leadCloseAmount ?? r.dealAmount ?? "0",
            assignedAgentId: null,
            researchStatus: "RETURNED",
            poolStatus: "RETURNED_TO_RESEARCH",
            returnedFromPipelineAt: now,
            returnedBy: returnedByLabel,
            researchNotes: reason,
            source: "FIND_LEAD",
            researchedBy: actor.id,
            promotedLeadId: r.id,
            updatedAt: now,
          })
          .returning({ id: researchLeads.id });
        researchId = created?.id ?? 0;
      }

      await recordLeadHistory({
        leadId: r.id,
        actor: { id: actor.id, role: actor.role, name: actor.name },
        changes: [
          { field: "research_status", oldValue: null, newValue: "RETURNED" },
          { field: "pipeline_status", oldValue: r.leadStatus ?? "New", newValue: null },
          ...(r.assignedAgentId ? [{ field: "assigned_agent_id", oldValue: r.assignedAgentId, newValue: null }] : []),
        ],
      });

      returned.push({ leadId: r.id, leadCode: code, title: r.title || "", researchId });
    }

    for (const c of crmFallbackRows) {
      if (foundCodes.has(c.leadCode)) continue;
      await db
        .update(crmLeads)
        .set({
          researchStatus: "RETURNED",
          poolStatus: "RETURNED_TO_RESEARCH",
          leadStatus: "RETURNED",
          assignedAgentId: null,
          returnedFromPipelineAt: now,
          returnedBy: returnedByLabel,
        })
        .where(eq(crmLeads.id, c.id));
      await safeSetCrmPipelineStatus({ id: c.id }, null);

      const [existingStaged] = await db
        .select({ id: researchLeads.id })
        .from(researchLeads)
        .where(eq(researchLeads.leadCode, c.leadCode))
        .limit(1);

      let researchId = existingStaged?.id ?? 0;
      if (existingStaged) {
        await db
          .update(researchLeads)
          .set({
            assignedAgentId: null,
            researchStatus: "RETURNED",
            poolStatus: "RETURNED_TO_RESEARCH",
            returnedFromPipelineAt: now,
            returnedBy: returnedByLabel,
            researchNotes: reason,
            researchedBy: actor.id,
            updatedAt: now,
          })
          .where(eq(researchLeads.id, existingStaged.id));
      } else {
        const [created] = await db
          .insert(researchLeads)
          .values({
            leadCode: c.leadCode,
            cityKeyword: c.cityKeyword,
            gmapLink: c.gmapLink,
            title: c.title,
            rating: c.rating ?? "0",
            reviews: c.reviews ?? 0,
            nicheOrCategory: c.nicheOrCategory,
            opensAt: c.opensAt,
            mobileNo: c.mobileNo,
            websiteStatus: c.websiteStatus,
            website: c.website,
            statusService: c.statusService,
            callStatus: c.callStatus,
            leadStatus: null,
            leadCloseAmount: c.leadCloseAmount ?? "0",
            assignedAgentId: null,
            researchStatus: "RETURNED",
            poolStatus: "RETURNED_TO_RESEARCH",
            returnedFromPipelineAt: now,
            returnedBy: returnedByLabel,
            researchNotes: reason,
            source: "FIND_LEAD",
            researchedBy: actor.id,
            updatedAt: now,
          })
          .returning({ id: researchLeads.id });
        researchId = created?.id ?? 0;
      }
      returned.push({ leadId: c.id, leadCode: c.leadCode, title: c.title, researchId });
    }

    await Promise.all([
      ...returned.map((item) =>
        audit({
          actorId: actor.id,
          actorRole: actor.role,
          leadId: item.leadId,
          action: "LEAD_RETURNED_TO_RESEARCH",
          detail: `Lead ${item.leadCode ?? `#${item.leadId}`} (${item.title}) moved to Return to Research and Assign to SYS queue by ${returnedByLabel} — ${reason}`,
          meta: {
            leadId: item.leadId,
            leadCode: item.leadCode,
            researchId: item.researchId,
            researchStatus: "RETURNED",
            poolStatus: "RETURNED_TO_RESEARCH",
            returnedBy: returnedByLabel,
            returnedFromPipelineAt: now.toISOString(),
            reason,
          },
        }),
      ),
      logAdminAudit({
        admin: { id: actor.id, name: actor.name, role: actor.role },
        action: "LEAD_RETURNED_TO_RESEARCH",
        targetType: "lead",
        targetId: returned.map((r) => r.leadCode ?? r.leadId).join(","),
        detail: `${returned.length} lead(s) moved from Lead Pipeline back to Return to Research and Assign to SYS queue by ${returnedByLabel} — ${reason}`,
        meta: {
          returned,
          reason,
          returnedBy: returnedByLabel,
          returnedFromPipelineAt: now.toISOString(),
        },
        request,
      }),
    ]);

    return ok({
      returned: returned.length,
      rows: returned,
      reason,
      returnedBy: returnedByLabel,
      returnedFromPipelineAt: now.toISOString(),
    });
  } catch (error) {
    if (error && typeof error === "object" && "status" in error && (error as { status?: number }).status === 403) {
      return fail(error instanceof Error ? error.message : "Forbidden", 403);
    }
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, DELETE, PUT, OPTIONS" } });
}
