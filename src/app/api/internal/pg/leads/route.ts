export const runtime = "nodejs";
import { NextResponse } from "next/server";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { callLogs, leads, niches, users } from "@/db/schema";
import { audit, handleError, ok, parseIntOr } from "@/lib/api";
import { asUserId, requireStaff } from "@/lib/auth";
import { DEFAULT_PAGESIZE } from "@/lib/rbac";
import { nicheOptions } from "@/lib/queries";
import { applyToLead, fieldRoleForUser, getFieldPolicy, modeFor } from "@/lib/field-visibility";
import { ensureSeed } from "@/lib/seed";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await ensureSeed();
    // requireStaff() hits the database — it was being called twice per request.
    const staff = await requireStaff();
    const url = new URL(request.url);
    const page = parseIntOr(url.searchParams.get("page"), 1);
    const pageSize = Math.min(parseIntOr(url.searchParams.get("pageSize"), DEFAULT_PAGESIZE), 500);
    const nicheId = parseIntOr(url.searchParams.get("nicheId"), 0);
    const status = url.searchParams.get("status") ?? "";
    const agentId = asUserId(url.searchParams.get("agentId"));
    const q = (url.searchParams.get("q") ?? "").trim();
    const view = url.searchParams.get("view") ?? "table";
    const assignedOnly = url.searchParams.get("assignedOnly") === "1";
    const sort = url.searchParams.get("sort") ?? "recent";

    const filters = [
      sql`upper(coalesce(${leads.researchStatus}, '')) NOT IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS', 'LOST_LEAD', 'LOST', 'VERIFIED', 'READY_TO_ASSIGN', 'READY')`,
      sql`upper(coalesce(${leads.poolStatus}, '')) NOT IN ('RETURNED_TO_RESEARCH', 'LOST_LEAD')`,
      sql`${leads.status} <> 'LOST'`,
      ...(status === "ARCHIVED"
        ? [sql`(${leads.status} = 'ARCHIVED' or ${leads.archivedForAgent} = true)`]
        : [eq(leads.archivedForAgent, false), sql`${leads.status} <> 'ARCHIVED'`]),
    ];
    if (nicheId > 0) filters.push(eq(leads.nicheId, nicheId));
    if (status && status !== "ALL" && status !== "ARCHIVED") {
      if (status === "UNASSIGNED") {
        filters.push(sql`${leads.assignedAgentId} is null`);
      } else if (status === "PENDING") {
        filters.push(
          sql`(${leads.status} = 'PENDING' or (${leads.status} = 'NEW' and (upper(coalesce(${leads.leadStatus}, '')) = 'PENDING' or upper(coalesce(${leads.callStatus}, '')) = 'PENDING')))`,
        );
      } else {
        filters.push(eq(leads.status, status));
      }
    }
    if (assignedOnly) filters.push(sql`${leads.assignedAgentId} is not null`);
    if (agentId) filters.push(eq(leads.assignedAgentId, agentId));
    if (q) {
      filters.push(
        or(ilike(leads.businessName, `%${q}%`), ilike(leads.phone, `%${q}%`), ilike(leads.city, `%${q}%`))!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;

    const orderBy =
      sort === "reviews"
        ? [desc(leads.reviewsCount)]
        : sort === "business"
          ? [asc(leads.businessName)]
          : [desc(leads.updatedAt), desc(leads.id)];

    const policy = await getFieldPolicy();
    const fieldRole = await fieldRoleForUser(staff);

    const baseSelect = {
      id: leads.id,
      leadCode: leads.leadCode,
      gmapLink: leads.gmapLink,
      cityKeyword: leads.cityKeyword,
      opensAt: leads.opensAt,
      phoneNormalized: leads.phoneNormalized,
      websiteStatus: leads.websiteStatus,
      websiteUrl: leads.websiteUrl,
      serviceStatus: leads.serviceStatus,
      callStatus: leads.callStatus,
      businessName: leads.businessName,
      contactName: leads.contactName,
      phone: leads.phone,
      city: leads.city,
      status: leads.status,
      rating: leads.rating,
      reviewsCount: leads.reviewsCount,
      competitorName: leads.competitorName,
      competitorReviews: leads.competitorReviews,
      nicheId: leads.nicheId,
      nicheName: sql<string>`coalesce(${niches.name}, 'Uncategorised')`,
      assignedAgentId: leads.assignedAgentId,
      assignedAt: leads.assignedAt,
      agentName: users.name,
      accessUnlocked: leads.accessUnlocked,
      callCount: leads.callCount,
      dealAmount: leads.dealAmount,
      commissionAmount: leads.commissionAmount,
      lastTouchedAt: leads.lastTouchedAt,
      updatedAt: leads.updatedAt,
      createdAt: leads.createdAt,
      batchId: leads.batchId,
    };

    const [rows, totalRow, statusCounts, nicheRows] = await Promise.all([
      db
        .select(baseSelect)
        .from(leads)
        .leftJoin(niches, eq(niches.id, leads.nicheId))
        .leftJoin(users, eq(users.id, leads.assignedAgentId))
        .where(where)
        .orderBy(...orderBy)
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ value: count() }).from(leads).where(where),
      db
        .select({ status: leads.status, value: count() })
        .from(leads)
        .where(where ?? sql`true`)
        .groupBy(leads.status),
      nicheOptions(),
    ]);

    // Metrics respect the sidebar niche selection so the header always matches the board.
    const [globalStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        unassigned: sql<number>`(select count(*)::int from research_leads rl where upper(coalesce(rl.research_status, '')) in ('READY_TO_ASSIGN', 'READY'))`,
        closed: sql<number>`count(*) filter (where ${leads.status} = 'CLOSED')::int`,
        paymentPending: sql<number>`count(*) filter (where ${leads.status} = 'PAYMENT_APPROVAL')::int`,
        revenue: sql<number>`coalesce(sum(${leads.dealAmount}), 0)::float`,
      })
      .from(leads)
      .where(where ?? sql`true`);

    const agents = await db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        isOnline: users.isOnline,
        activeLeadCount: sql<number>`(select count(*) from pipeline_leads pl where pl.assigned_agent_id = "users"."id")::int`,
      })
      .from(users)
      .where(inArray(users.role, ["AGENT", "MANAGER", "HR", "ADMIN"]))
      .orderBy(users.name);

    const [callStats] = await db
      .select({
        totalCalls: sql<number>`count(*)::int`,
        talkSeconds: sql<number>`coalesce(sum(${callLogs.durationSeconds}), 0)::int`,
      })
      .from(callLogs)
      .where(
        nicheId > 0
          ? and(isNotNull(callLogs.callEndedAt), sql`${callLogs.leadId} in (select id from ${leads} where ${leads.nicheId} = ${nicheId})`)
          : isNotNull(callLogs.callEndedAt),
      );

    const projectedRows = rows.map((r) => ({
      ...applyToLead(r as unknown as Record<string, unknown>, policy, fieldRole),
      id: r.id,
      nicheId: r.nicheId,
      assignedAgentId: r.assignedAgentId,
      assignedAt: r.assignedAt,
      agentName: r.agentName,
      accessUnlocked: r.accessUnlocked,
      callCount: r.callCount,
      dealAmount: r.dealAmount,
      lastTouchedAt: r.lastTouchedAt,
      updatedAt: r.updatedAt,
      createdAt: r.createdAt,
      batchId: r.batchId,
    }));

    return ok({
      page,
      pageSize,
      total: Number(totalRow[0]?.value ?? 0),
      totalPages: Math.max(1, Math.ceil(Number(totalRow[0]?.value ?? 0) / pageSize)),
      rows: projectedRows,
      statusCounts: Object.fromEntries(statusCounts.map((s) => [s.status, Number(s.value)])),
      niches: nicheRows,
      agents,
      globalStats: {
        ...globalStats,
        ...callStats,
      },
      view,
      fieldPolicy: Object.fromEntries(
        Object.keys(policy)
          .filter((k) => modeFor(policy, k, fieldRole) !== "VISIBLE")
          .map((k) => [k, modeFor(policy, k, fieldRole)]),
      ),
    });
  } catch (error) {
    return handleError(error);
  }
}




export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

export async function POST() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}
