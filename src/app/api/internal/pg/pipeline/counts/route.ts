export const runtime = "nodejs";
import { NextResponse } from "next/server";
import { and, count, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { leads } from "@/db/schema";
import { handleError, ok, parseIntOr } from "@/lib/api";
import { asUserId, requireUser } from "@/lib/auth";
import { ensureSeed } from "@/lib/seed";
import { hiddenNicheIds } from "@/lib/queries";

export const dynamic = "force-dynamic";

const STAGE_KEYS = [
  "ALL",
  "PENDING",
  "IN_PROGRESS",
  "CALLBACK",
  "NO_RESPONSE",
  "PAYMENT_APPROVAL",
  "REJECTED",
] as const;

export async function GET(request: Request) {
  try {
    await ensureSeed();
    const user = await requireUser();
    const url = new URL(request.url);
    const nicheId = parseIntOr(url.searchParams.get("nicheId"), 0);
    const agentId = asUserId(url.searchParams.get("agentId"));
    const q = (url.searchParams.get("q") ?? "").trim();
    const forceMine = user.role === "AGENT" || url.searchParams.get("mine") === "true";
    const owner = forceMine ? user.id : agentId;

    const hidden = user.role === "AGENT" ? await hiddenNicheIds() : [];
    if (hidden.length > 0 && nicheId > 0 && hidden.includes(nicheId)) {
      return ok({
        counters: {
          ALL: 0,
          PENDING: 0,
          IN_PROGRESS: 0,
          CALLBACK: 0,
          NO_RESPONSE: 0,
          PAYMENT_APPROVAL: 0,
          REJECTED: 0,
          NEW: 0,
          CLOSED: 0,
          ARCHIVED: 0,
        },
        byStatus: {},
        scope: { role: user.role, mine: forceMine, agentId: owner ?? null, nicheId: nicheId || null, niches: "hidden" },
      });
    }

    const base = [
      eq(leads.archivedForAgent, false),
      sql`upper(coalesce(${leads.researchStatus}, '')) NOT IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS', 'LOST_LEAD', 'LOST', 'VERIFIED', 'READY_TO_ASSIGN', 'READY')`,
      sql`upper(coalesce(${leads.poolStatus}, '')) NOT IN ('RETURNED_TO_RESEARCH', 'LOST_LEAD', 'READY_TO_ASSIGN')`,
      sql`${leads.status} NOT IN ('ARCHIVED', 'LOST')`,
      nicheId > 0 ? eq(leads.nicheId, nicheId) : undefined,
      owner ? eq(leads.assignedAgentId, owner) : undefined,
      q ? or(ilike(leads.businessName, `%${q}%`), ilike(leads.phone, `%${q}%`), ilike(leads.city, `%${q}%`)) : undefined,
    ].filter(Boolean) as never[];

    const rows = await db
      .select({
        status: sql<string>`case when ${leads.status} = 'NEW' and (upper(coalesce(${leads.leadStatus}, '')) = 'PENDING' or upper(coalesce(${leads.callStatus}, '')) = 'PENDING') then 'PENDING' else ${leads.status} end`,
        value: count(),
      })
      .from(leads)
      .where(and(...base))
      .groupBy(
        sql`case when ${leads.status} = 'NEW' and (upper(coalesce(${leads.leadStatus}, '')) = 'PENDING' or upper(coalesce(${leads.callStatus}, '')) = 'PENDING') then 'PENDING' else ${leads.status} end`,
      );

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const row of rows) {
      const n = Number(row.value);
      byStatus[row.status] = (byStatus[row.status] ?? 0) + n;
      total += n;
    }

    const counters: Record<string, number> = {
      ALL: total,
      PENDING: byStatus.PENDING ?? 0,
      IN_PROGRESS: byStatus.IN_PROGRESS ?? 0,
      CALLBACK: byStatus.CALLBACK ?? 0,
      NO_RESPONSE: byStatus.NO_RESPONSE ?? 0,
      PAYMENT_APPROVAL: byStatus.PAYMENT_APPROVAL ?? 0,
      REJECTED: byStatus.REJECTED ?? 0,
      NEW: byStatus.NEW ?? 0,
      CLOSED: byStatus.CLOSED ?? 0,
    };

    return ok({
      pipeline: "assigned",
      counters,
      byStatus,
      scope: {
        role: user.role,
        mine: forceMine,
        agentId: owner ?? null,
        nicheId: nicheId || null,
        niches: nicheId > 0 ? "filtered" : "all",
      },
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
