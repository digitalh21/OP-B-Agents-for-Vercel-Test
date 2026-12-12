import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, researchLeads, users, leads as pipelineLeads } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { logAdminAudit } from "@/lib/activity-log";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import {
  assignableAgents,
  parseLeadsCsv,
  validateResearchLead,
  type ResearchLeadInput,
} from "@/lib/research-leads";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Research / staging queue for "Research and Assign to SYS".
 *
 * Staff-only (ADMIN / HR / MANAGER): promoting a lead into the live `leads`
 * table and pre-assigning it to an agent are management actions, so an AGENT
 * never reaches this route at all — the nav item, the page guard and this
 * handler all reject the role.
 *
 * GET    ?status=&niche=&q=   list the queue (newest first) + assignable agents
 * POST   { ...fields }        add one researched lead
 * POST   { csv: "..." }       bulk upload (header row required)
 * POST   { rows: [ {...} ] }  bulk add pre-parsed rows
 * PATCH  { id, ...fields }    edit a staged lead
 * DELETE ?id=                 drop one staged lead
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Attaches the pre-selected agent's display name (text -> uuid is done in JS). */
async function withAgentNames<T extends { assigned_agent_id: string | null }>(rows: T[]) {
  const ids = [...new Set(rows.map((r) => r.assigned_agent_id).filter((v): v is string => Boolean(v && UUID_RE.test(v))))];
  const byId = new Map<string, string>();
  if (ids.length) {
    const found = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, ids));
    for (const u of found) byId.set(u.id, u.name);
  }
  return rows.map((r) => ({
    ...r,
    assigned_agent_name: r.assigned_agent_id ? (byId.get(r.assigned_agent_id) ?? null) : null,
  }));
}

/** Maps a Drizzle row to the snake_case shape the workspace renders. */
function toRow(r: typeof researchLeads.$inferSelect) {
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
    research_status: r.researchStatus,
    research_notes: r.researchNotes,
    source: r.source,
    researched_by: r.researchedBy,
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
    updated_at: r.updatedAt ? r.updatedAt.toISOString() : null,
    promoted_lead_id: r.promotedLeadId,
  };
}

export async function GET(request: Request) {
  try {
    await ensureTables();
    await requireStaff();
    const url = new URL(request.url);
    const status = (url.searchParams.get("status") ?? "").trim().toUpperCase();
    const niche = (url.searchParams.get("niche") ?? "").trim();
    const q = (url.searchParams.get("q") ?? "").trim();

    const conds = [
      status && status !== "ALL" ? eq(researchLeads.researchStatus, status) : undefined,
      niche ? eq(researchLeads.nicheOrCategory, niche) : undefined,
      q
        ? sql`(${researchLeads.title} ilike ${`%${q}%`} or ${researchLeads.leadCode} ilike ${`%${q}%`} or ${researchLeads.cityKeyword} ilike ${`%${q}%`} or ${researchLeads.mobileNo} ilike ${`%${q}%`})`
        : undefined,
    ].filter(Boolean);

    const rows = await db
      .select()
      .from(researchLeads)
      .where(conds.length ? sql`${sql.join(conds, sql` and `)}` : undefined)
      .orderBy(desc(researchLeads.updatedAt), desc(researchLeads.id))
      .limit(1000);

    const mapped = await withAgentNames(rows.map(toRow));
    const counts = await db
      .select({ status: researchLeads.researchStatus, value: sql<number>`count(*)::int` })
      .from(researchLeads)
      .groupBy(researchLeads.researchStatus);
    const niches = await db
      .selectDistinct({ niche: researchLeads.nicheOrCategory })
      .from(researchLeads);

    return ok({
      rows: mapped,
      total: mapped.length,
      counts: Object.fromEntries(counts.map((c) => [c.status, c.value])),
      niches: niches.map((n) => n.niche).filter((v): v is string => Boolean(v)).sort(),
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

    /* ---- bulk: raw CSV text ---- */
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
      detail: `${created.length} lead(s) staged for research via ${source}${rejected.length ? ` (${rejected.length} rejected)` : ""}`,
      meta: { count: created.length, source, rejected: rejected.slice(0, 10) },
    });

    return ok(
      { created: await withAgentNames(created as never[]), rejected, csvErrors, unmapped, count: created.length },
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

    /* ---- bulk assignment (Bulk Action Bar) ----
       One round-trip for the whole selection instead of N sequential PATCHes,
       which at ~165 ms per ap-southeast-1 round trip matters at 20+ rows.
       `pool: true` clears the assignment, sending the leads to the open Pool. */
    if (Array.isArray(body.ids)) {
      const ids = [...new Set(body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
      if (ids.length === 0) return fail("ids required", 422);
      // Bulk status: Mark Researched / Mark Pending. SENT rows are never
      // re-tagged here — they are already live work.
      const statusParam = typeof (body as { research_status?: unknown }).research_status === "string"
        ? String((body as { research_status?: unknown }).research_status).trim().toUpperCase()
        : null;
      if (statusParam) {
        if (!["PENDING", "RESEARCHED", "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS"].includes(statusParam)) {
          return fail("research_status must be PENDING, RESEARCHED or RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS", 422);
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
        detail: `${updated.length} staged lead(s) ${agentId ? "assigned to an agent" : "moved to the open Pool"}`,
        meta: { ids: updated.map((r) => r.id), agentId },
      });
      return ok({ updated: updated.length, ids: updated.map((r) => r.id), assignedAgentId: agentId, pool: agentId === null });
    }

    const id = Number(body.id ?? 0);
    if (!id) return fail("id required", 422);

    const [existing] = await db.select().from(researchLeads).where(eq(researchLeads.id, id)).limit(1);
    if (!existing) return fail("Research lead not found", 404);

    const v = validateResearchLead({
      // Merge over the stored row so a partial edit cannot blank a field.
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

    await audit({
      actorId: actor.id,
      actorRole: actor.role,
      action: "RESEARCH_LEAD_UPDATED",
      detail: `Staged lead #${id} (${row?.title ?? ""}) updated`,
      meta: { researchId: id, changed: Object.keys(v.value) },
    });

    const [mapped] = await withAgentNames([toRow(row!)]);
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
 * PUT — "Return to Research and Assign to SYS".
 *
 * Moves lead(s) OUT of the live Lead Pipeline / Pool and back into the
 * `research_leads` staging queue so the team can re-verify the business details,
 * fix phone / website / Maps info and re-assign cleanly.
 *
 * Body: { leadIds?: number[]; codes?: string[]; reason?: string }
 *
 * The pipeline row's assignment is cleared and the row is archived rather than
 * hard-deleted, so no history is lost; the research row carries the original
 * lead_code so a later "Send to SYS" can reuse it. Every return is written to the
 * audit trail and to the immutable admin trail.
 */
export async function PUT(request: Request) {
  try {
    await ensureTables();
    const actor = await requireStaff();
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
    if (ids.length === 0 && codes.length === 0 && stagingIds.length === 0) return fail("leadIds, stagingIds or codes required", 422);

    // Return path from the research queue itself: SENT rows whose lead already
    // exists in the pipeline are archived there; the staging row is re-tagged
    // RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS so it can be researched and re-sent.
    if (stagingIds.length) {
      const staged = await db.select().from(researchLeads).where(inArray(researchLeads.id, stagingIds));
      if (staged.length === 0) return fail("Those research rows no longer exist", 404);
      const reasonS = String(body.reason ?? "").trim().slice(0, 200) || "Returned from the research queue for re-verification";
      const returnedS: Array<{ leadCode: string | null; title: string }> = [];
      for (const st of staged) {
        if (st.leadCode) {
          await db
            .update(pipelineLeads)
            .set({ assignedAgentId: null, archivedForAgent: true, updatedAt: new Date() })
            .where(eq(pipelineLeads.leadCode, st.leadCode));
          await db.update(crmLeads).set({ assignedAgentId: null }).where(eq(crmLeads.leadCode, st.leadCode));
        }
        await db
          .update(researchLeads)
          .set({ researchStatus: "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS", assignedAgentId: null, researchedBy: actor.id, updatedAt: new Date(), researchNotes: reasonS })
          .where(eq(researchLeads.id, st.id));
        returnedS.push({ leadCode: st.leadCode, title: st.title });
      }
      await audit({
        actorId: actor.id,
        actorRole: actor.role,
        action: "LEAD_RETURNED_TO_RESEARCH",
        detail: `${returnedS.length} SENT lead(s) returned to research — ${reasonS}`,
        meta: { returned: returnedS, reason: reasonS, stagingIds },
      });
      await logAdminAudit({
        admin: { id: actor.id, name: actor.name, role: actor.role },
        action: "LEAD_RETURNED_TO_RESEARCH",
        targetType: "research_leads",
        targetId: returnedS.map((r) => r.leadCode ?? r.title).join(",").slice(0, 500),
        detail: `${returnedS.length} SENT lead(s) returned to the research queue from the research pane — ${reasonS}`,
        meta: { returned: returnedS, reason: reasonS, stagingIds },
        request,
      });
      return ok({ returned: returnedS.length, rows: returnedS, reason: reasonS });
    }

    // Pull the live rows from BOTH lead tables — the pipeline board and the strict
    // leads sheet — matching on id or lead_code.
    const pipelineRows = await db
      .select({
        id: pipelineLeads.id,
        leadCode: pipelineLeads.leadCode,
        title: pipelineLeads.businessName,
        cityKeyword: pipelineLeads.cityKeyword,
        gmapLink: pipelineLeads.gmapLink,
        rating: pipelineLeads.rating,
        reviews: pipelineLeads.reviews,
        niche: pipelineLeads.nicheCategory,
        opensAt: pipelineLeads.opensAt,
        mobileNo: pipelineLeads.mobileNo,
        websiteStatus: pipelineLeads.websiteStatus,
        website: pipelineLeads.website,
        statusService: pipelineLeads.serviceStatus,
        callStatus: pipelineLeads.callStatus,
        leadStatus: pipelineLeads.leadStatus,
      })
      .from(pipelineLeads)
      // inArray, not `= any($1)`: node-postgres sends a JS array as a single
      // parameter whose element type Postgres cannot infer here, which fails the
      // whole query. inArray expands to a typed IN list.
      .where(
        ids.length && codes.length
          ? sql`${inArray(pipelineLeads.id, ids)} or ${inArray(pipelineLeads.leadCode, codes)}`
          : ids.length
            ? inArray(pipelineLeads.id, ids)
            : inArray(pipelineLeads.leadCode, codes),
      )
      .limit(500);

    if (pipelineRows.length === 0) return fail("No matching leads were found in the Lead Pipeline", 404);

    const reason = String(body.reason ?? "").trim().slice(0, 200) || "Returned from Lead Pipeline for re-verification";
    const returned: Array<{ leadCode: string | null; title: string; researchId: number }> = [];

    for (const r of pipelineRows) {
      // Re-staging a lead that is already in the queue would duplicate it.
      if (r.leadCode) {
        const [dupe] = await db
          .select({ id: researchLeads.id })
          .from(researchLeads)
          .where(eq(researchLeads.leadCode, r.leadCode))
          .limit(1);
        if (dupe) continue;
      }
      const [created] = await db
        .insert(researchLeads)
        .values({
          leadCode: r.leadCode ?? null,
          cityKeyword: r.cityKeyword ?? null,
          gmapLink: r.gmapLink ?? null,
          title: r.title || "Untitled lead",
          rating: r.rating ?? "0",
          reviews: r.reviews ?? 0,
          nicheOrCategory: r.niche ?? null,
          opensAt: r.opensAt ?? null,
          mobileNo: r.mobileNo ?? null,
          websiteStatus: r.websiteStatus ?? null,
          website: r.website ?? null,
          statusService: r.statusService ?? null,
          callStatus: r.callStatus ?? null,
          leadStatus: r.leadStatus ?? null,
          // Deliberately unassigned: it goes back to the queue, not to an agent.
          assignedAgentId: null,
          researchStatus: "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS",
          researchNotes: reason,
          source: "FIND_LEAD",
          researchedBy: actor.id,
        })
        .returning({ id: researchLeads.id });
      if (!created) continue;
      returned.push({ leadCode: r.leadCode, title: r.title || "", researchId: created.id });

      // Clear the Pool/pipeline assignment and archive the pipeline row so it no
      // longer shows as live work, without destroying its history.
      await db
        .update(pipelineLeads)
        .set({ assignedAgentId: null, archivedForAgent: true, updatedAt: new Date() })
        .where(eq(pipelineLeads.id, r.id));
      if (r.leadCode) {
        await db.update(crmLeads).set({ assignedAgentId: null }).where(eq(crmLeads.leadCode, r.leadCode));
      }
    }

    if (returned.length === 0) return fail("Those leads are already back in the research queue", 409);

    await audit({
      actorId: actor.id,
      actorRole: actor.role,
      action: "LEAD_RETURNED_TO_RESEARCH",
      detail: `${returned.length} lead(s) returned to Research and Assign to SYS — ${reason}`,
      meta: { returned, reason },
    });
    await logAdminAudit({
      admin: { id: actor.id, name: actor.name, role: actor.role },
      action: "LEAD_RETURNED_TO_RESEARCH",
      targetType: "lead",
      targetId: returned.map((r) => r.leadCode ?? r.researchId).join(","),
      detail: `${returned.length} lead(s) moved from Lead Pipeline / Pool back to the research queue — ${reason}`,
      meta: { returned, reason },
      request,
    });

    return ok({ returned: returned.length, rows: returned, reason });
  } catch (error) {
    return handleError(error);
  }
}
