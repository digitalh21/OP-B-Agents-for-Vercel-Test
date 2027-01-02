import { NextResponse } from "next/server";
export const runtime = "nodejs";

import { inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { researchLeads } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { logAdminAudit } from "@/lib/activity-log";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { recordAssignmentHistory } from "@/lib/lead-history";
import {
  assignReadyLeads,
  sendLeadsToFreshOrReturned,
  sendLeadsToReadyToAssign,
  sendLeadsToVerified,
} from "@/lib/research-leads";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/internal/pg/research-leads/send
 *
 * Supports:
 *   1. `targetStage: "VERIFIED"` — "Send to Verified Leads" (from Fresh Upload Leads / Return to Research and Assign to SYS / Lost Leads)
 *   2. `targetStage: "READY_TO_ASSIGN"` — "Send to Ready To Assign" (from Verified Leads)
 *   3. `targetStage: "SENT"` — direct allocation to an agent from Ready To Assign
 */
export async function POST(request: Request) {
  try {
    await ensureTables();
    const actor = await requireStaff();
    const body = (await request.json().catch(() => ({}))) as {
      ids?: unknown;
      all?: boolean;
      tab?: string;
      targetStage?: "VERIFIED" | "READY_TO_ASSIGN" | "SENT" | "FRESH" | "RETURNED";
      assignedAgentId?: string | null;
      random?: boolean;
    };

    const tab = (body.tab ?? "").trim().toLowerCase();
    const requestedStage = (body.targetStage ?? "").toUpperCase();
    const targetStage: "VERIFIED" | "READY_TO_ASSIGN" | "SENT" | "FRESH" | "RETURNED" =
      requestedStage === "VERIFIED"
        ? "VERIFIED"
        : requestedStage === "READY_TO_ASSIGN"
          ? "READY_TO_ASSIGN"
          : requestedStage === "SENT"
            ? "SENT"
            : requestedStage === "FRESH"
              ? "FRESH"
              : requestedStage === "RETURNED"
                ? "RETURNED"
                : tab === "verified"
                  ? "READY_TO_ASSIGN"
                  : tab === "ready" || tab === "ready_to_assign"
                    ? "SENT"
                    : "VERIFIED";

    let ids: number[] = [];
    if (body.all === true) {
      const rows = await db
        .select({ id: researchLeads.id })
        .from(researchLeads)
        .where(
          tab === "returned"
            ? inArray(researchLeads.researchStatus, ["RETURNED", "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS", "RETURNED_TO_RESEARCH"])
            : tab === "fresh"
              ? inArray(researchLeads.researchStatus, ["FRESH", "FRESH_UPLOAD", "PENDING", "RESEARCHED"])
              : tab === "verified"
                ? inArray(researchLeads.researchStatus, ["VERIFIED", "VERIFIED_LEAD"])
                : tab === "ready" || tab === "ready_to_assign"
                  ? inArray(researchLeads.researchStatus, ["READY_TO_ASSIGN", "READY"])
                  : tab === "lost" || tab === "lost_leads"
                    ? inArray(researchLeads.researchStatus, ["LOST_LEAD", "LOST"])
                    : sql`${researchLeads.researchStatus} NOT IN ('SENT')`,
        )
        .orderBy(researchLeads.id);
      ids = rows.map((r) => r.id);
    } else if (Array.isArray(body.ids)) {
      ids = body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
    }

    ids = [...new Set(ids)];
    if (ids.length === 0) return fail("Nothing selected to send", 422);

    // SENT from Ready To Assign: specific agent OR Auto / Random Agent distribution.
    if (targetStage === "SENT") {
      const specificAgent =
        typeof body.assignedAgentId === "string" && body.assignedAgentId.trim() ? body.assignedAgentId.trim() : null;
      const { assignments, skipped } = await assignReadyLeads({
        researchIds: ids,
        actor: { id: actor.id, name: actor.name, role: actor.role },
        agentId: specificAgent,
        random: !specificAgent || body.random === true,
      });
      if (assignments.length === 0) {
        return fail(skipped[0]?.reason ?? "No leads could be assigned (agents may be at their Per Day Lead Limit)", 422);
      }
      for (const a of assignments) {
        await recordAssignmentHistory({
          leadId: a.leadId,
          actor: { id: actor.id, name: actor.name, role: actor.role },
          assignedTo: a.agentId,
          assignedToName: a.agentName,
          assignedAt: new Date(a.assignedAt),
        });
      }
      await Promise.all([
        audit({
          actorId: actor.id,
          actorRole: actor.role,
          action: "RESEARCH_ASSIGNED_TO_AGENT",
          detail: `${assignments.length} Ready To Assign lead(s) assigned to agent(s)${specificAgent ? "" : " (Auto / Random Agent)"}`,
          meta: { targetStage, assignments, skipped: skipped.slice(0, 10) },
        }),
        logAdminAudit({
          admin: { id: actor.id, name: actor.name, role: actor.role },
          action: "RESEARCH_ASSIGNED_TO_AGENT",
          targetType: "lead",
          targetId: assignments.map((a) => a.leadCode).join(",").slice(0, 500),
          detail: `${assignments.length} Ready To Assign lead(s) assigned${specificAgent ? "" : " via Auto / Random Agent"}`,
          meta: { targetStage, assignments, skipped },
          request,
        }),
      ]);
      return ok({
        targetStage,
        assignments,
        promoted: assignments.map((a) => ({
          researchId: a.researchId,
          leadId: a.leadId,
          leadCode: a.leadCode,
          title: a.title,
          assignedAgentId: a.agentId,
          assignedAt: a.assignedAt,
          targetStatus: "SENT",
        })),
        skipped,
        promotedCount: assignments.length,
        skippedCount: skipped.length,
      });
    }

    const result =
      targetStage === "VERIFIED"
        ? await sendLeadsToVerified(ids, actor.id)
        : targetStage === "READY_TO_ASSIGN"
          ? await sendLeadsToReadyToAssign(ids, actor.id)
          : await sendLeadsToFreshOrReturned(ids, { id: actor.id, label: `${actor.name} (${actor.role})` }, targetStage);

    if (result.promoted.length === 0) {
      return fail(result.skipped[0]?.reason ?? "No leads could be moved", 422);
    }

    const actionCode =
      targetStage === "VERIFIED"
        ? "RESEARCH_SENT_TO_VERIFIED"
        : targetStage === "READY_TO_ASSIGN"
          ? "RESEARCH_SENT_TO_READY_TO_ASSIGN"
          : targetStage === "FRESH"
            ? "RESEARCH_SENT_TO_FRESH"
            : "RESEARCH_RETURNED_TO_RESEARCH_TAB";

    const detailMsg =
      targetStage === "VERIFIED"
        ? `${result.promoted.length} lead(s) moved to Verified Leads tab`
        : targetStage === "READY_TO_ASSIGN"
          ? `${result.promoted.length} verified lead(s) moved to Ready To Assign tab`
          : targetStage === "FRESH"
            ? `${result.promoted.length} verified lead(s) sent back to Fresh Upload Leads tab`
            : `${result.promoted.length} verified lead(s) returned to Return to Research and Assign tab`;

    await Promise.all([
      audit({
        actorId: actor.id,
        actorRole: actor.role,
        action: actionCode,
        detail: `${detailMsg}${result.skipped.length ? ` (${result.skipped.length} skipped)` : ""}`,
        meta: {
          targetStage,
          promoted: result.promoted.map((p) => ({
            researchId: p.researchId,
            leadId: p.leadId,
            leadCode: p.leadCode,
            assignedAgentId: p.assignedAgentId,
          })),
          skipped: result.skipped.slice(0, 10),
        },
      }),
      logAdminAudit({
        admin: { id: actor.id, name: actor.name, role: actor.role },
        action: actionCode,
        targetType: "lead",
        targetId: result.promoted.map((p) => p.leadCode).join(",").slice(0, 500),
        detail: detailMsg,
        meta: { targetStage, promoted: result.promoted, skipped: result.skipped },
        request,
      }),
    ]);

    const remaining = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(researchLeads)
      .where(sql`${researchLeads.researchStatus} NOT IN ('SENT')`);

    return ok({
      targetStage,
      promoted: result.promoted,
      skipped: result.skipped,
      promotedCount: result.promoted.length,
      skippedCount: result.skipped.length,
      remainingInQueue: remaining[0]?.n ?? 0,
    });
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
