export const runtime = "nodejs";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, users, profiles } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { canSeeNichesFilter } from "@/lib/rbac";
import { canSeeMenu, normalizeRole } from "@/lib/menu-visibility";
import { getPublicFlags } from "@/lib/settings";
import { requireUser } from "@/lib/auth";
import { maskPhone, type LeadRow } from "@/lib/lead-sheet";
import { fieldRoleForUser, getFieldPolicy, modeFor } from "@/lib/field-visibility";

export const dynamic = "force-dynamic";

/**
 * GET /api/my-leads?q=&niche=&status=
 *
 *  - AGENT: ONLY leads where leads.assigned_agent_id = the signed-in user's id.
 *           Sensitive fields (mobile_no, gmap_link, lead_close_amount) are
 *           masked server-side — they are only sent via the reveal endpoint.
 *  - ADMIN / HR / MANAGER: all leads, unmasked (the UI still offers the toggle).
 */
export async function GET(request: Request) {
  try {
    await ensureTables();
    const user = await requireUser();

    // Leadsheet visibility is Admin-controlled (role_menu_visibility). Enforced
    // here as well as on the page, so calling the API directly cannot bypass
    // the Admin Control Panel.
    const flags = await getPublicFlags();
    if (!canSeeMenu("/lead-sheet", normalizeRole(user.role), flags.menuVisibility)) {
      return fail("Leadsheet is turned off for your role. Ask an Administrator to enable it in the Role Menu Visibility Matrix.", 403);
    }

    const isAgent = user.role === "AGENT";
    const fieldPolicy = await getFieldPolicy();
    const fieldRole = await fieldRoleForUser(user);
    const hiddenForRole = (key: string) => modeFor(fieldPolicy, key, fieldRole) === "HIDDEN";
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").trim();
    // Niches filter visibility is Admin-controlled per role. When the active
    // role is not enabled the parameter is IGNORED server-side, so the client
    // cannot re-introduce niche filtering by hand-crafting the query string.
    const niche = canSeeNichesFilter(user.role, flags.nichesFilterRoles)
      ? (url.searchParams.get("niche") ?? "").trim()
      : "";
    // legacy: `status` is still honoured (mapped onto pipelineStatus above) so old bookmarks keep working.
    const scope = url.searchParams.get("scope") === "unassigned" && !isAgent ? "unassigned" : "all";
    const assignedRaw = (url.searchParams.get("assigned") ?? "").trim();
    const callStatus = (url.searchParams.get("callStatus") ?? "").trim();
    const pipelineStatus = (url.searchParams.get("pipelineStatus") ?? url.searchParams.get("status") ?? "").trim();
    const fromRaw = (url.searchParams.get("from") ?? "").trim();
    const toRaw = (url.searchParams.get("to") ?? "").trim();
    const fromDate = fromRaw && !Number.isNaN(new Date(fromRaw).getTime()) ? new Date(fromRaw) : null;
    const toDate = toRaw && !Number.isNaN(new Date(`${toRaw}T23:59:59.999`).getTime()) ? new Date(`${toRaw}T23:59:59.999`) : null;
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const assignedIsUnassigned = assignedRaw.toLowerCase() === "unassigned";
    const assignedAgent = !assignedIsUnassigned && UUID_RE.test(assignedRaw) ? assignedRaw : null;

    const conds = [
      sql`upper(coalesce(${crmLeads.researchStatus}, '')) NOT IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS', 'LOST_LEAD', 'LOST')`,
      sql`upper(coalesce(${crmLeads.poolStatus}, '')) NOT IN ('RETURNED_TO_RESEARCH', 'LOST_LEAD')`,
      sql`lower(coalesce(${crmLeads.leadStatus}, '')) NOT IN ('lost lead', 'lost / returned to pool')`,
      isAgent ? eq(crmLeads.assignedAgentId, user.id) : undefined,
      (assignedIsUnassigned || scope === "unassigned") && !isAgent ? sql`${crmLeads.assignedAgentId} is null` : undefined,
      assignedAgent && !isAgent ? eq(crmLeads.assignedAgentId, assignedAgent) : undefined,
      niche ? eq(crmLeads.nicheOrCategory, niche) : undefined,
      pipelineStatus ? eq(crmLeads.leadStatus, pipelineStatus) : undefined,
      callStatus ? eq(crmLeads.callStatus, callStatus) : undefined,
      fromDate ? sql`${crmLeads.createdAt} >= ${fromDate}` : undefined,
      toDate ? sql`${crmLeads.createdAt} <= ${toDate}` : undefined,
      q
        ? or(
            ilike(crmLeads.title, `%${q}%`),
            ilike(crmLeads.leadCode, `%${q}%`),
            ilike(crmLeads.cityKeyword, `%${q}%`),
          )
        : undefined,
    ].filter(Boolean);

    const where = conds.length ? and(...conds) : undefined;

    const { leads: pipelineLeadsTable } = await import("@/db/schema");
    const rowsRaw = await db
      .select({ lead: crmLeads, pipelineAssignedAt: pipelineLeadsTable.assignedAt })
      .from(crmLeads)
      .leftJoin(pipelineLeadsTable, eq(pipelineLeadsTable.leadCode, crmLeads.leadCode))
      .where(where)
      .orderBy(desc(crmLeads.createdAt), desc(crmLeads.id))
      .limit(500);
    const rows = rowsRaw.map((x) => ({ ...x.lead, assignedAt: x.lead.assignedAt ?? x.pipelineAssignedAt ?? null }));

    // filter options reflect what THIS viewer is allowed to see
    const base = isAgent ? eq(crmLeads.assignedAgentId, user.id) : undefined;
    const [nicheRows, statusRows, callStatuses, agentRows, statusCountsRows, pipelineCountsRows] = await Promise.all([
      db
        .selectDistinct({ v: crmLeads.nicheOrCategory })
        .from(crmLeads)
        .where(base)
        .orderBy(asc(crmLeads.nicheOrCategory)),
      db
        .selectDistinct({ v: crmLeads.leadStatus })
        .from(crmLeads)
        .where(base)
        .orderBy(asc(crmLeads.leadStatus)),
      db
        .selectDistinct({ v: crmLeads.callStatus })
        .from(crmLeads)
        .where(base)
        .orderBy(asc(crmLeads.callStatus)),
      db
        .select({ id: users.id, name: users.name, role: users.role, customUserId: profiles.customUserId })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(users.isActive, true))
        .orderBy(asc(users.name)),
      db
        .select({ v: crmLeads.callStatus, n: sql<number>`count(*)::int` })
        .from(crmLeads)
        .where(base)
        .groupBy(crmLeads.callStatus),
      db
        .select({ v: crmLeads.leadStatus, n: sql<number>`count(*)::int` })
        .from(crmLeads)
        .where(base)
        .groupBy(crmLeads.leadStatus),
    ]);

    const data: LeadRow[] = rows.map((r) => {
      const base: LeadRow = {
        id: r.id,
        lead_code: r.leadCode,
        city_keyword: r.cityKeyword,
        title: r.title,
        rating: r.rating === null ? null : Number(r.rating),
        reviews: r.reviews,
        niche_or_category: r.nicheOrCategory,
        opens_at: r.opensAt,
        website_status: r.websiteStatus,
        website: r.website,
        status_service: r.statusService,
        call_status: r.callStatus,
        lead_status: r.leadStatus,
        pipeline_status: r.pipelineStatus,
        pool_status: r.poolStatus,
        assigned_agent_id: r.assignedAgentId,
        assigned_at: r.assignedAt ? new Date(r.assignedAt).toISOString() : null,
        created_at: r.createdAt ? r.createdAt.toISOString() : null,
        mobile_no: isAgent ? maskPhone(r.mobileNo) : r.mobileNo,
        gmap_link: isAgent ? null : r.gmapLink,
        lead_close_amount: isAgent ? null : r.leadCloseAmount,
        has_gmap: Boolean(r.gmapLink),
        has_amount: r.leadCloseAmount !== null,
        masked: isAgent,
      };
      // Strict Role Field Visibility Matrix: omit hidden fields entirely for this role.
      if (hiddenForRole("phone")) delete (base as Partial<LeadRow>).mobile_no;
      if (hiddenForRole("gmap_link")) delete (base as Partial<LeadRow>).gmap_link;
      if (hiddenForRole("city_keyword")) delete (base as Partial<LeadRow>).city_keyword;
      if (hiddenForRole("opens_at")) delete (base as Partial<LeadRow>).opens_at;
      if (hiddenForRole("website_status")) delete (base as Partial<LeadRow>).website_status;
      if (hiddenForRole("website_url")) delete (base as Partial<LeadRow>).website;
      if (hiddenForRole("service_status")) delete (base as Partial<LeadRow>).status_service;
      if (hiddenForRole("rating")) delete (base as Partial<LeadRow>).rating;
      if (hiddenForRole("reviews_count")) delete (base as Partial<LeadRow>).reviews;
      if (hiddenForRole("niche_category")) delete (base as Partial<LeadRow>).niche_or_category;
      if (hiddenForRole("business_name")) delete (base as Partial<LeadRow>).title;
      if (hiddenForRole("lead_code")) delete (base as Partial<LeadRow>).lead_code;
      if (hiddenForRole("call_status")) delete (base as Partial<LeadRow>).call_status;
      return base;
    });

    return ok({
      leads: data,
      total: data.length,
      viewer: { id: user.id, role: user.role, isAgent },
      niches: nicheRows.map((n) => n.v).filter(Boolean),
      statuses: statusRows.map((n) => n.v).filter((v): v is string => Boolean(v) && !['ready to assign','returned','ready_to_assign'].includes(String(v).toLowerCase())),
      callStatuses: callStatuses.map((n) => n.v).filter(Boolean),
      statusCounts: Object.fromEntries(statusCountsRows.filter((r) => r.v).map((r) => [String(r.v), Number(r.n)])),
      pipelineStatusCounts: Object.fromEntries(pipelineCountsRows.filter((r) => r.v && !['ready to assign','returned','ready_to_assign'].includes(String(r.v).toLowerCase())).map((r) => [String(r.v), Number(r.n)])),
      agents: agentRows.map((a) => ({ id: a.id, name: a.name, role: a.role, customUserId: a.customUserId })),
    });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
