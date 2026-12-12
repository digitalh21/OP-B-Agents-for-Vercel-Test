import { sql } from "drizzle-orm";
import { db } from "@/db";
import { researchLeads } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { promoteResearchLeads } from "@/lib/research-leads";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/research-leads/send — "Send to SYS".
 *
 * Body: { ids: number[] }  promote the selected rows
 *       { all: true }      promote every row still in the research queue
 *
 * Each promoted lead is inserted into the LIVE `leads` table with a unique
 * `lead_code` minted when it does not already carry one, and with BOTH
 * `call_status` and `lead_status` set to 'New'. The staging rows are then
 * removed from the queue in the same request, and the created `leads.id` +
 * `lead_code` are returned so the workspace, the Leadsheet and the Lead Pipeline
 * can refresh immediately — no page reload needed.
 *
 * Staff-only: assigning live work to agents is a management action.
 */
export async function POST(request: Request) {
  try {
    await ensureTables();
    const actor = await requireStaff();
    const body = (await request.json().catch(() => ({}))) as { ids?: unknown; all?: boolean };

    let ids: number[] = [];
    if (body.all === true) {
      const rows = await db
        .select({ id: researchLeads.id })
        .from(researchLeads)
        .orderBy(researchLeads.id);
      ids = rows.map((r) => r.id);
    } else if (Array.isArray(body.ids)) {
      ids = body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
    }

    // De-duplicate so a double-click cannot promote the same row twice.
    ids = [...new Set(ids)];
    if (ids.length === 0) return fail("Nothing selected to send to SYS", 422);

    const result = await promoteResearchLeads(ids, actor.id);

    if (result.promoted.length === 0) {
      return fail(result.skipped[0]?.reason ?? "No leads could be promoted", 422);
    }

    await audit({
      actorId: actor.id,
      actorRole: actor.role,
      action: "RESEARCH_SENT_TO_SYS",
      detail: `${result.promoted.length} researched lead(s) promoted to the live leads table${
        result.skipped.length ? ` (${result.skipped.length} skipped)` : ""
      }`,
      meta: {
        promoted: result.promoted.map((p) => ({ researchId: p.researchId, leadId: p.leadId, leadCode: p.leadCode })),
        skipped: result.skipped.slice(0, 10),
      },
    });

    const remaining = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(researchLeads);

    return ok({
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
