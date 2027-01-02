export const runtime = "nodejs";
import { and, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { callLogs, leads, niches } from "@/db/schema";
import { handleError, ok, parseIntOr, methodNotAllowed } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getFieldPolicy, applyToLead, fieldRoleForUser, modeFor, myLeadsFieldSet } from "@/lib/field-visibility";
import { ensureSeed } from "@/lib/seed";
import { hiddenNicheIds } from "@/lib/queries";
import { canSeeNichesFilter } from "@/lib/rbac";
import { getPublicFlags } from "@/lib/settings";

export const dynamic = "force-dynamic";

const AGENT_TABS = ["NEW", "PENDING", "IN_PROGRESS", "CALLBACK", "NO_RESPONSE", "PAYMENT_APPROVAL", "REJECTED"] as const;

export async function GET(request: Request) {
  try {
    await ensureSeed();
    const user = await requireUser();
    const url = new URL(request.url);
    const tab = (url.searchParams.get("tab") ?? "IN_PROGRESS").toUpperCase();
    const page = parseIntOr(url.searchParams.get("page"), 1);
    const pageSize = Math.min(parseIntOr(url.searchParams.get("pageSize"), 20), 100);
    // Same Admin-controlled gate as the Leadsheet: when the active role is not
    // enabled for the Niches filter bar, nicheId is forced to 0 ("All niches") so
    // the agent sees every lead assigned to them with no niche filtering.
    const flags = await getPublicFlags();
    const nicheId = canSeeNichesFilter(user.role, flags.nichesFilterRoles)
      ? parseIntOr(url.searchParams.get("nicheId"), 0)
      : 0;
    const q = (url.searchParams.get("q") ?? "").trim();

    const policy = await getFieldPolicy();

    // Niche visibility hard-lock: leads in a niche hidden from agents are removed
    // from the agent's workspace entirely — even if a stale id is posted.
    const hidden = await hiddenNicheIds();
    if (hidden.length > 0 && nicheId > 0 && hidden.includes(nicheId)) {
      return ok({
        page,
        pageSize,
        total: 0,
        totalPages: 1,
        rows: [],
        tabCounts: {},
        callsLogged: 0,
        fieldPolicy: {},
        nicheHidden: true,
      });
    }

    const filters = [
      eq(leads.assignedAgentId, user.id),
      eq(leads.archivedForAgent, false),
      sql`upper(coalesce(${leads.researchStatus}, '')) NOT IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS', 'LOST_LEAD', 'LOST')`,
      inArray(leads.status, [...AGENT_TABS]),
    ];
    if (tab !== "ALL" && (AGENT_TABS as readonly string[]).includes(tab)) {
      if (tab === "PENDING") {
        filters.push(
          sql`(${leads.status} = 'PENDING' or (${leads.status} = 'NEW' and (upper(coalesce(${leads.leadStatus}, '')) = 'PENDING' or upper(coalesce(${leads.callStatus}, '')) = 'PENDING')))`,
        );
      } else {
        filters.push(eq(leads.status, tab));
      }
    }
    // "All niches" is unconditional: a niche hidden from the sidebar never removes
    // its leads from the master view (only an explicit hidden-niche id is locked above).
    if (nicheId > 0) filters.push(eq(leads.nicheId, nicheId));
    if (q) {
      filters.push(or(ilike(leads.businessName, `%${q}%`), ilike(leads.city, `%${q}%`), ilike(leads.phone, `%${q}%`))!);
    }
    const where = and(...filters);

    const [rows, totalRow, counts] = await Promise.all([
      db
        .select({
          id: leads.id,
          leadCode: leads.leadCode,
          businessName: leads.businessName,
          contactName: leads.contactName,
          phone: leads.phone,
          phoneNormalized: leads.phoneNormalized,
          gmapLink: leads.gmapLink,
          cityKeyword: leads.cityKeyword,
          city: leads.city,
          nicheId: leads.nicheId,
          nicheName: sql<string>`coalesce(${niches.name}, 'Uncategorised')`,
          nicheColor: sql<string>`coalesce(${niches.color}, '#94a3b8')`,
          status: leads.status,
          callStatus: leads.callStatus,
          serviceStatus: leads.serviceStatus,
          websiteStatus: leads.websiteStatus,
          websiteUrl: leads.websiteUrl,
          opensAt: leads.opensAt,
          rating: leads.rating,
          reviewsCount: leads.reviewsCount,
          competitorName: leads.competitorName,
          competitorReviews: leads.competitorReviews,
          callCount: leads.callCount,
          lastTouchedAt: leads.lastTouchedAt,
          assignedAt: leads.assignedAt,
          dealAmount: leads.dealAmount,
          commissionAmount: leads.commissionAmount,
          // My Leads 15-field payload (Additive: existing keys untouched)
          leadCloseAmount: leads.leadCloseAmount,
          callOutcome: leads.callOutcome,
          callNotes: leads.callNotes,
          lastActivityAt: leads.lastActivityAt,
          leadStatus: leads.leadStatus,
          pipelineStatus: leads.pipelineStatus,
          title: leads.title,
          nicheCategory: leads.nicheCategory,
          categoryName: leads.categoryName,
          statusService: leads.statusService,
          mobileNo: leads.mobileNo,
          website: leads.website,
        })
        .from(leads)
        .leftJoin(niches, eq(niches.id, leads.nicheId))
        .where(where)
        .orderBy(desc(sql`coalesce(${leads.lastTouchedAt}, ${leads.assignedAt})`), desc(leads.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ value: count() }).from(leads).where(where),
      db
        .select({ status: leads.status, value: count() })
        .from(leads)
        .where(
          and(
            eq(leads.assignedAgentId, user.id),
            eq(leads.archivedForAgent, false),
            inArray(leads.status, [...AGENT_TABS]),
            // tab badges follow the sidebar niche selection ("All niches" = no niche filter)
            nicheId > 0 ? eq(leads.nicheId, nicheId) : undefined,
            q ? or(ilike(leads.businessName, `%${q}%`), ilike(leads.city, `%${q}%`), ilike(leads.phone, `%${q}%`)) : undefined,
          ),
        )
        .groupBy(leads.status),
    ]);

    // Mirrored lead-sheet columns (title / mobile_no / website / …) bypass the
    // field policy only when the corresponding policy field is NOT hidden, so
    // the Admin visibility matrix still wins.
    const titleVisible = modeFor(policy, "business_name", user.role) !== "HIDDEN";
    const mobileVisible = modeFor(policy, "phone", user.role) !== "HIDDEN";
    const websiteVisible = modeFor(policy, "website_url", user.role) !== "HIDDEN";

    const projected = rows.map((r) => ({
      ...applyToLead(r as unknown as Record<string, unknown>, policy, user.role),
      // The 15 workspace columns are always present for the agent's own leads.
      ...myLeadsFieldSet(r as unknown as Record<string, unknown>),
      // engine metadata (never policy-controlled)
      id: r.id,
      nicheId: r.nicheId,
      nicheColor: r.nicheColor,
      callCount: r.callCount,
      lastTouchedAt: r.lastTouchedAt,
      assignedAt: r.assignedAt,
      dealAmount: r.dealAmount,
      commissionAmount: r.commissionAmount,
      leadCloseAmount: r.leadCloseAmount ?? r.dealAmount,
      callOutcome: r.callOutcome,
      nicheCategory: r.nicheCategory ?? r.nicheName,
      categoryName: r.categoryName ?? r.nicheName,
      statusService: r.statusService ?? r.serviceStatus,
      ...(titleVisible ? { title: r.title ?? r.businessName } : {}),
      ...(mobileVisible ? { mobileNo: r.mobileNo ?? r.phone } : {}),
      ...(websiteVisible ? { website: r.website ?? r.websiteUrl } : {}),
      // dialer gating: agent may only dial when phone is VISIBLE or MASKED (masked still dials)
      canDial: modeFor(policy, "phone", user.role) !== "HIDDEN",
      dialTarget: modeFor(policy, "phone_normalized", user.role) === "HIDDEN" ? r.phone : r.phoneNormalized ?? r.phone,
    }));

    const tabCounts = Object.fromEntries(counts.map((c) => [c.status, Number(c.value)])) as Record<string, number>;

    const [walletRow] = await db
      .select({ pending: sql<number>`count(*)::int` })
      .from(callLogs)
      .where(and(eq(callLogs.agentId, user.id), sql`${callLogs.callEndedAt} is not null`));

    return ok({
      page,
      pageSize,
      total: Number(totalRow[0]?.value ?? 0),
      totalPages: Math.max(1, Math.ceil(Number(totalRow[0]?.value ?? 0) / pageSize)),
      rows: projected,
      tabCounts,
      callsLogged: Number(walletRow?.pending ?? 0),
      fieldPolicy: Object.fromEntries(
        Object.keys(policy)
          .filter((k) => modeFor(policy, k, user.role) !== "VISIBLE")
          .map((k) => [k, modeFor(policy, k, user.role)]),
      ),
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
