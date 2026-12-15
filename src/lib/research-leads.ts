import { eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, leads as pipelineLeads, niches, researchLeads, users } from "@/db/schema";

export {
  EDITABLE_FIELDS,
  LEAD_COLUMNS,
  RESEARCH_SOURCES,
  RESEARCH_STATUSES,
  RESEARCH_STATUS_LABEL,
  RESEARCH_STATUS_NEW,
  isFreshResearchStatus,
  isLostResearchStatus,
  isReadyToAssignResearchStatus,
  isReturnedResearchStatus,
  isVerifiedResearchStatus,
  normalizeResearchStatus,
  type ResearchSource,
  type ResearchStatus,
} from "@/lib/research-types";
import {
  EDITABLE_FIELDS,
  RESEARCH_STATUSES,
  normalizeResearchStatus,
  type ResearchStatus,
} from "@/lib/research-types";

export type ResearchLeadInput = Partial<Record<(typeof EDITABLE_FIELDS)[number], unknown>> & {
  assigned_agent_id?: unknown;
  research_status?: unknown;
  research_notes?: unknown;
  lead_close_amount?: unknown;
  call_status?: unknown;
  lead_status?: unknown;
  lead_code?: unknown;
};

export type ResearchLeadRow = {
  id: number;
  lead_code: string | null;
  city_keyword: string | null;
  gmap_link: string | null;
  title: string;
  rating: string | null;
  reviews: number | null;
  niche_or_category: string | null;
  opens_at: string | null;
  mobile_no: string | null;
  website_status: string | null;
  website: string | null;
  status_service: string | null;
  call_status: string | null;
  lead_status: string | null;
  lead_close_amount: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  research_status: ResearchStatus;
  research_notes: string | null;
  source: string;
  researched_by: string | null;
  returned_from_pipeline_at: string | null;
  returned_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  promoted_lead_id: number | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const str = (v: unknown, max = 500): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
};

const num = (v: unknown): number | null => {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  const n = Number(String(v).replace(/[^\d.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
};

export type ValidatedResearchLead = {
  title: string;
  cityKeyword: string | null;
  gmapLink: string | null;
  rating: string;
  reviews: number;
  nicheOrCategory: string | null;
  opensAt: string | null;
  mobileNo: string | null;
  websiteStatus: string | null;
  website: string | null;
  statusService: string | null;
  leadCloseAmount: string;
  leadCode: string | null;
  researchNotes: string | null;
  researchStatus?: string;
  assignedAgentId?: string | null;
};

export type ValidationResult = { ok: true; value: ValidatedResearchLead } | { ok: false; error: string };

export function validateResearchLead(input: ResearchLeadInput): ValidationResult {
  const title = str(input.title, 300);
  if (!title) return { ok: false, error: "Business name (title) is required" };

  const rating = num(input.rating);
  if (rating !== null && (rating < 0 || rating > 9.99)) {
    return { ok: false, error: "Rating must be between 0 and 9.99" };
  }
  const reviews = num(input.reviews);
  if (reviews !== null && (!Number.isInteger(reviews) || reviews < 0)) {
    return { ok: false, error: "Reviews must be a non-negative whole number" };
  }
  const amount = num(input.lead_close_amount);
  if (amount !== null && (amount < 0 || amount > 9_999_999_999)) {
    return { ok: false, error: "Lead close amount is out of range" };
  }
  for (const key of ["gmap_link", "website"] as const) {
    const v = str(input[key], 900);
    if (v && !/^https?:\/\//i.test(v)) return { ok: false, error: `${key} must start with http:// or https://` };
  }
  const rawStatus = str(input.research_status, 60);
  const status = rawStatus ? normalizeResearchStatus(rawStatus) : null;
  if (rawStatus && !(RESEARCH_STATUSES as readonly string[]).includes(status ?? "")) {
    return { ok: false, error: `Unknown research status "${rawStatus}"` };
  }

  const value: ValidatedResearchLead = {
    title,
    cityKeyword: str(input.city_keyword, 160),
    gmapLink: str(input.gmap_link, 900),
    rating: rating === null ? "0" : rating.toFixed(2),
    reviews: reviews ?? 0,
    nicheOrCategory: str(input.niche_or_category, 160),
    opensAt: str(input.opens_at, 160),
    mobileNo: str(input.mobile_no, 60),
    websiteStatus: str(input.website_status, 120),
    website: str(input.website, 900),
    statusService: str(input.status_service, 160),
    leadCloseAmount: amount === null ? "0" : amount.toFixed(2),
    leadCode: str(input.lead_code, 50),
    researchNotes: str(input.research_notes, 2000),
  };
  if (status) value.researchStatus = status;

  const agent = str(input.assigned_agent_id, 64);
  if (agent) {
    if (!UUID_RE.test(agent)) {
      return { ok: false, error: "assigned_agent_id must be a valid user UUID" };
    }
    value.assignedAgentId = agent;
  } else if (input.assigned_agent_id !== undefined) {
    value.assignedAgentId = null;
  }
  return { ok: true, value };
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

const HEADER_ALIASES: Record<string, string> = {
  lead_code: "lead_code", leadcode: "lead_code", code: "lead_code",
  city_keyword: "city_keyword", citykeyword: "city_keyword", city: "city_keyword",
  gmap_link: "gmap_link", gmaplink: "gmap_link", map: "gmap_link", google_map: "gmap_link", maps: "gmap_link",
  title: "title", business_name: "title", businessname: "title", business: "title", name: "title",
  rating: "rating", stars: "rating",
  reviews: "reviews", review_count: "reviews", reviewcount: "reviews",
  niche_or_category: "niche_or_category", nicheorcategory: "niche_or_category", niche: "niche_or_category", category: "niche_or_category",
  opens_at: "opens_at", opensat: "opens_at", opening_hours: "opens_at", opens: "opens_at",
  mobile_no: "mobile_no", mobileno: "mobile_no", mobile: "mobile_no", phone: "mobile_no", contact: "mobile_no",
  website_status: "website_status", websitestatus: "website_status",
  website: "website", website_url: "website", url: "website",
  status_service: "status_service", statusservice: "status_service", service_status: "status_service",
  call_status: "call_status", callstatus: "call_status",
  lead_status: "lead_status", leadstatus: "lead_status",
  lead_close_amount: "lead_close_amount", leadcloseamount: "lead_close_amount", amount: "lead_close_amount", close_amount: "lead_close_amount",
  assigned_agent_id: "assigned_agent_id", assignedagentid: "assigned_agent_id", agent_id: "assigned_agent_id", agent: "assigned_agent_id",
  research_notes: "research_notes", notes: "research_notes", note: "research_notes",
};

const slug = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "");

export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

export type CsvParseResult = {
  rows: Array<Record<string, string>>;
  errors: Array<{ line: number; error: string }>;
  headers: string[];
  unmapped: string[];
};

export function parseLeadsCsv(text: string, maxRows = 1000): CsvParseResult {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { rows: [], errors: [{ line: 0, error: "The file is empty" }], headers: [], unmapped: [] };

  const headerCells = splitCsvLine(lines[0]!);
  const headers = headerCells.map((h) => HEADER_ALIASES[slug(h)] ?? "");
  const unmapped = headerCells.filter((_, i) => !headers[i]).map((h) => h.trim()).filter(Boolean);

  const rows: Array<Record<string, string>> = [];
  const errors: Array<{ line: number; error: string }> = [];

  for (let i = 1; i < lines.length; i++) {
    if (rows.length >= maxRows) {
      errors.push({ line: i + 1, error: `Stopped at ${maxRows} rows — split the file and upload the rest` });
      break;
    }
    const cells = splitCsvLine(lines[i]!);
    const row: Record<string, string> = {};
    headers.forEach((key, idx) => {
      if (key) row[key] = (cells[idx] ?? "").trim();
    });
    if (!row.title) {
      errors.push({ line: i + 1, error: "Missing business name (title)" });
      continue;
    }
    rows.push(row);
  }
  return { rows, errors, headers: headerCells.map((h) => h.trim()), unmapped };
}

/* ------------------------------------------------------------------ */
/* Stage transitions & Promotion                                       */
/* ------------------------------------------------------------------ */

export type PromotionResult = {
  promoted: Array<{
    researchId: number;
    leadId: number;
    leadCode: string;
    title: string;
    assignedAgentId: string | null;
    targetStatus?: string;
  }>;
  skipped: Array<{ researchId: number; title: string; reason: string }>;
};

export async function safeSetCrmPipelineStatus(leadCodeOrId: { id?: number; leadCode?: string }, pipelineStatus: string | null) {
  try {
    if (leadCodeOrId.id) {
      await db.execute(sql`UPDATE "leads" SET "pipeline_status" = ${pipelineStatus} WHERE "id" = ${leadCodeOrId.id}`);
    } else if (leadCodeOrId.leadCode) {
      await db.execute(sql`UPDATE "leads" SET "pipeline_status" = ${pipelineStatus} WHERE "lead_code" = ${leadCodeOrId.leadCode}`);
    }
  } catch {
    // Generated column on remote DB: automatically mirrors `lead_status`.
  }
}

/**
 * Step 1 -> Step 3: "Send to Verified Leads"
 * Moves rows from `Fresh Upload Leads`, `Return to Research and Assign to SYS`, or `Lost Leads`
 * into the `Verified Leads` tab (`research_status = 'VERIFIED'`).
 */
export async function sendLeadsToVerified(ids: number[], actorId: string): Promise<PromotionResult> {
  const promoted: PromotionResult["promoted"] = [];
  const skipped: PromotionResult["skipped"] = [];
  const targets = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (targets.length === 0) return { promoted, skipped };

  const staged = await db
    .select()
    .from(researchLeads)
    .where(inArray(researchLeads.id, targets))
    .orderBy(researchLeads.id);

  if (staged.length === 0) return { promoted, skipped };
  const now = new Date();

  for (const r of staged) {
    try {
      const code = r.leadCode?.trim() || `RSH-${String(r.id).padStart(5, "0")}`;
      await db
        .update(researchLeads)
        .set({
          leadCode: code,
          researchStatus: "VERIFIED",
          poolStatus: "VERIFIED",
          researchedBy: actorId,
          updatedAt: now,
        })
        .where(eq(researchLeads.id, r.id));

      if (r.leadCode) {
        await db
          .update(crmLeads)
          .set({
            researchStatus: "VERIFIED",
            poolStatus: "VERIFIED",
            leadStatus: "Verified",
          })
          .where(eq(crmLeads.leadCode, r.leadCode));
        await safeSetCrmPipelineStatus({ leadCode: r.leadCode }, null);
      }
      if (r.promotedLeadId || r.leadCode) {
        await db
          .update(pipelineLeads)
          .set({
            researchStatus: "VERIFIED",
            poolStatus: "VERIFIED",
            pipelineStatus: null,
            archivedForAgent: true,
            updatedAt: now,
          })
          .where(
            r.promotedLeadId && r.leadCode
              ? or(eq(pipelineLeads.id, r.promotedLeadId), eq(pipelineLeads.leadCode, r.leadCode))
              : r.promotedLeadId
                ? eq(pipelineLeads.id, r.promotedLeadId)
                : eq(pipelineLeads.leadCode, r.leadCode!),
          );
      }

      promoted.push({
        researchId: r.id,
        leadId: r.promotedLeadId ?? r.id,
        leadCode: code,
        title: r.title,
        assignedAgentId: r.assignedAgentId ?? null,
        targetStatus: "VERIFIED",
      });
    } catch (e) {
      const reason = e instanceof Error ? e.message.slice(0, 180) : "verify failed";
      skipped.push({ researchId: r.id, title: r.title, reason });
    }
  }

  return { promoted, skipped };
}

/**
 * Step 3 -> Step 4: "Send to Ready To Assign"
 * Moves rows from `Verified Leads` into the `Ready To Assign` queue tab
 * (`research_status = 'READY_TO_ASSIGN'`) and materializes/updates the lead in
 * `leads` and `pipeline_leads` as `READY_TO_ASSIGN` (unassigned, ready to be
 * picked up by Automation / Cron).
 */
export async function sendLeadsToReadyToAssign(ids: number[], actorId: string): Promise<PromotionResult> {
  const promoted: PromotionResult["promoted"] = [];
  const skipped: PromotionResult["skipped"] = [];
  const targets = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (targets.length === 0) return { promoted, skipped };

  const staged = await db
    .select()
    .from(researchLeads)
    .where(inArray(researchLeads.id, targets))
    .orderBy(researchLeads.id);
  if (staged.length === 0) return { promoted, skipped };

  const allNiches = await db.select({ id: niches.id, name: niches.name, slug: niches.slug }).from(niches);
  const resolveNicheId = (cat: string | null): number | null => {
    if (!cat) return allNiches[0]?.id ?? null;
    const needle = cat.trim().toLowerCase();
    const match = allNiches.find((n) => n.name.toLowerCase() === needle || n.slug.toLowerCase() === needle);
    return match?.id ?? allNiches[0]?.id ?? null;
  };

  const now = new Date();

  for (const r of staged) {
    try {
      const nicheId = resolveNicheId(r.nicheOrCategory);
      const cleanPhone = (r.mobileNo ?? "").replace(/[^0-9]/g, "");
      const normPhone = r.normalizedPhone ?? (cleanPhone.length >= 10 ? `+91${cleanPhone.slice(-10)}` : null);
      const existingCode = r.leadCode?.trim() || null;

      const [existingCrm] = existingCode
        ? await db.select().from(crmLeads).where(eq(crmLeads.leadCode, existingCode)).limit(1)
        : [];

      const [existingPipeline] =
        r.promotedLeadId || existingCode
          ? await db
              .select()
              .from(pipelineLeads)
              .where(
                r.promotedLeadId && existingCode
                  ? or(eq(pipelineLeads.id, r.promotedLeadId), eq(pipelineLeads.leadCode, existingCode))
                  : r.promotedLeadId
                    ? eq(pipelineLeads.id, r.promotedLeadId)
                    : eq(pipelineLeads.leadCode, existingCode!),
              )
              .limit(1)
          : [];

      let finalLeadCode = existingCode ?? existingPipeline?.leadCode ?? existingCrm?.leadCode ?? null;
      let crmLeadId = existingCrm?.id ?? null;

      if (existingCrm) {
        await db
          .update(crmLeads)
          .set({
            cityKeyword: r.cityKeyword,
            gmapLink: r.gmapLink,
            title: r.title,
            rating: r.rating ?? "0",
            reviews: r.reviews ?? 0,
            nicheOrCategory: r.nicheOrCategory,
            opensAt: r.opensAt,
            mobileNo: r.mobileNo,
            websiteStatus: r.websiteStatus,
            website: r.website,
            statusService: r.statusService,
            callStatus: "Pending",
            leadStatus: "Ready To Assign",
            researchStatus: "READY_TO_ASSIGN",
            poolStatus: "READY_TO_ASSIGN",
            leadCloseAmount: r.leadCloseAmount ?? "0",
            assignedAgentId: null,
            returnedFromPipelineAt: null,
            returnedBy: null,
          })
          .where(eq(crmLeads.id, existingCrm.id));
        await safeSetCrmPipelineStatus({ id: existingCrm.id }, "Ready To Assign");
      } else {
        const provisionalCode = finalLeadCode ?? `TMP-${crypto.randomUUID()}`;
        const [insertedCrm] = await db
          .insert(crmLeads)
          .values({
            leadCode: provisionalCode,
            cityKeyword: r.cityKeyword,
            gmapLink: r.gmapLink,
            title: r.title,
            rating: r.rating ?? "0",
            reviews: r.reviews ?? 0,
            nicheOrCategory: r.nicheOrCategory,
            opensAt: r.opensAt,
            mobileNo: r.mobileNo,
            websiteStatus: r.websiteStatus,
            website: r.website,
            statusService: r.statusService,
            callStatus: "Pending",
            leadStatus: "Ready To Assign",
            researchStatus: "READY_TO_ASSIGN",
            poolStatus: "READY_TO_ASSIGN",
            leadCloseAmount: r.leadCloseAmount ?? "0",
            assignedAgentId: null,
            returnedFromPipelineAt: null,
            returnedBy: null,
          })
          .returning({ id: crmLeads.id });

        crmLeadId = insertedCrm!.id;
        if (!finalLeadCode) {
          finalLeadCode = `LD-${String(crmLeadId).padStart(5, "0")}`;
          try {
            await db.update(crmLeads).set({ leadCode: finalLeadCode }).where(eq(crmLeads.id, crmLeadId));
          } catch {
            finalLeadCode = `LD-${String(crmLeadId).padStart(5, "0")}-${String(Date.now()).slice(-4)}`;
            await db.update(crmLeads).set({ leadCode: finalLeadCode }).where(eq(crmLeads.id, crmLeadId));
          }
        }
        await safeSetCrmPipelineStatus({ id: crmLeadId }, "Ready To Assign");
      }

      let pipelineLeadId = existingPipeline?.id ?? null;
      if (existingPipeline) {
        await db
          .update(pipelineLeads)
          .set({
            leadCode: finalLeadCode,
            nicheId: nicheId ?? existingPipeline.nicheId,
            businessName: r.title,
            contactName: existingPipeline.contactName ?? r.title,
            title: r.title,
            phone: r.mobileNo ?? existingPipeline.phone ?? "",
            mobileNo: r.mobileNo ?? existingPipeline.mobileNo,
            phoneNormalized: normPhone ?? existingPipeline.phoneNormalized,
            cityKeyword: r.cityKeyword,
            city: r.cityKeyword ?? existingPipeline.city,
            gmapLink: r.gmapLink,
            opensAt: r.opensAt,
            websiteStatus: r.websiteStatus,
            website: r.website,
            websiteUrl: r.website,
            serviceStatus: r.statusService,
            statusService: r.statusService,
            rating: r.rating ?? "0",
            reviews: r.reviews ?? 0,
            reviewsCount: r.reviews ?? 0,
            nicheCategory: r.nicheOrCategory,
            leadCloseAmount: r.leadCloseAmount ?? "0",
            callStatus: "Pending",
            leadStatus: "Ready To Assign",
            pipelineStatus: "Ready To Assign",
            status: "NEW",
            researchStatus: "READY_TO_ASSIGN",
            poolStatus: "READY_TO_ASSIGN",
            assignedAgentId: null,
            assignedAt: null,
            archivedForAgent: false,
            unassignReason: null,
            returnedFromPipelineAt: null,
            returnedBy: null,
            updatedAt: now,
          })
          .where(eq(pipelineLeads.id, existingPipeline.id));
      } else {
        const [insertedPl] = await db
          .insert(pipelineLeads)
          .values({
            leadCode: finalLeadCode,
            nicheId,
            businessName: r.title,
            contactName: r.title,
            title: r.title,
            phone: r.mobileNo ?? "",
            mobileNo: r.mobileNo,
            phoneNormalized: normPhone,
            cityKeyword: r.cityKeyword,
            city: r.cityKeyword,
            gmapLink: r.gmapLink,
            opensAt: r.opensAt,
            websiteStatus: r.websiteStatus,
            website: r.website,
            websiteUrl: r.website,
            serviceStatus: r.statusService,
            statusService: r.statusService,
            rating: r.rating ?? "0",
            reviews: r.reviews ?? 0,
            reviewsCount: r.reviews ?? 0,
            nicheCategory: r.nicheOrCategory,
            leadCloseAmount: r.leadCloseAmount ?? "0",
            callStatus: "Pending",
            leadStatus: "Ready To Assign",
            pipelineStatus: "Ready To Assign",
            status: "NEW",
            researchStatus: "READY_TO_ASSIGN",
            poolStatus: "READY_TO_ASSIGN",
            assignedAgentId: null,
            assignedAt: null,
            archivedForAgent: false,
            unassignReason: null,
            returnedFromPipelineAt: null,
            returnedBy: null,
            batchId: "READY_TO_ASSIGN",
            updatedAt: now,
          })
          .returning({ id: pipelineLeads.id });
        pipelineLeadId = insertedPl!.id;
      }

      const effectiveLeadId = pipelineLeadId ?? crmLeadId ?? 0;

      await db
        .update(researchLeads)
        .set({
          leadCode: finalLeadCode,
          researchStatus: "READY_TO_ASSIGN",
          poolStatus: "READY_TO_ASSIGN",
          callStatus: "Pending",
          leadStatus: "Ready To Assign",
          promotedLeadId: effectiveLeadId,
          promotedAt: now,
          researchedBy: actorId,
          updatedAt: now,
        })
        .where(eq(researchLeads.id, r.id));

      promoted.push({
        researchId: r.id,
        leadId: effectiveLeadId,
        leadCode: finalLeadCode ?? `LD-${effectiveLeadId}`,
        title: r.title,
        assignedAgentId: r.assignedAgentId ?? null,
        targetStatus: "READY_TO_ASSIGN",
      });
    } catch (e) {
      const reason = e instanceof Error ? e.message.slice(0, 180) : "move to Ready To Assign failed";
      skipped.push({ researchId: r.id, title: r.title, reason });
    }
  }

  return { promoted, skipped };
}

/**
 * Promotes staging rows (or Ready To Assign rows) into active agent work (`SENT`)
 * or into the requested target stage (`VERIFIED` | `READY_TO_ASSIGN` | `SENT`).
 */
export async function promoteResearchLeads(
  ids: number[],
  actorId: string,
  opts?: {
    assignedAgentId?: string | null;
    forceVerify?: boolean;
    targetStage?: "VERIFIED" | "READY_TO_ASSIGN" | "SENT";
  },
): Promise<PromotionResult> {
  const stage = opts?.targetStage ?? "READY_TO_ASSIGN";
  if (stage === "VERIFIED") {
    return sendLeadsToVerified(ids, actorId);
  }
  if (stage === "READY_TO_ASSIGN" && !opts?.assignedAgentId) {
    return sendLeadsToReadyToAssign(ids, actorId);
  }

  // Direct assignment to an agent from Ready To Assign
  const readyRes = await sendLeadsToReadyToAssign(ids, actorId);
  const now = new Date();
  const agentUuid =
    opts?.assignedAgentId && UUID_RE.test(opts.assignedAgentId.trim()) ? opts.assignedAgentId.trim() : null;

  if (agentUuid && readyRes.promoted.length > 0) {
    for (const p of readyRes.promoted) {
      await db
        .update(researchLeads)
        .set({
          assignedAgentId: agentUuid,
          researchStatus: "SENT",
          poolStatus: "assigned",
          callStatus: "New",
          leadStatus: "New",
          updatedAt: now,
        })
        .where(eq(researchLeads.id, p.researchId));

      await db
        .update(pipelineLeads)
        .set({
          assignedAgentId: agentUuid,
          assignedAt: now,
          status: "NEW",
          callStatus: "New",
          leadStatus: "New",
          pipelineStatus: "New",
          researchStatus: "SENT",
          poolStatus: "assigned",
          archivedForAgent: false,
          updatedAt: now,
        })
        .where(eq(pipelineLeads.id, p.leadId));

      await db
        .update(crmLeads)
        .set({
          assignedAgentId: agentUuid,
          assignedAt: now,
          callStatus: "New",
          leadStatus: "New",
          researchStatus: "SENT",
          poolStatus: "assigned",
        })
        .where(eq(crmLeads.leadCode, p.leadCode));
      await safeSetCrmPipelineStatus({ leadCode: p.leadCode }, "New");
      p.assignedAgentId = agentUuid;
      p.targetStatus = "SENT";
    }
  }

  return readyRes;
}

/**
 * Automatically routes leads marked as `Lost Lead` into Research and Assign to SYS
 * under the dedicated `Lost Leads` tab (`research_status = 'LOST_LEAD'`).
 */
export async function routeLeadsToLostTab(input: {
  pipelineIds?: number[];
  crmIds?: number[];
  leadCodes?: string[];
  actorId: string;
  actorLabel: string;
  reason?: string;
}): Promise<Array<{ leadId: number; leadCode: string; title: string; researchId: number }>> {
  const now = new Date();
  const reason = (input.reason ?? "Marked as Lost Lead").trim().slice(0, 300);
  const routed: Array<{ leadId: number; leadCode: string; title: string; researchId: number }> = [];

  const pIds = [...new Set((input.pipelineIds ?? []).filter((n) => Number.isInteger(n) && n > 0))];
  const cIds = [...new Set((input.crmIds ?? []).filter((n) => Number.isInteger(n) && n > 0))];
  const codes = [...new Set((input.leadCodes ?? []).map((c) => c.trim()).filter(Boolean))];

  // 1. Load matching pipeline_leads rows
  const plRows =
    pIds.length || codes.length
      ? await db
          .select()
          .from(pipelineLeads)
          .where(
            pIds.length && codes.length
              ? or(inArray(pipelineLeads.id, pIds), inArray(pipelineLeads.leadCode, codes))
              : pIds.length
                ? inArray(pipelineLeads.id, pIds)
                : inArray(pipelineLeads.leadCode, codes),
          )
      : [];

  const handledCodes = new Set<string>();

  for (const pl of plRows) {
    const code = pl.leadCode?.trim() || `LEAD-${String(pl.id).padStart(6, "0")}`;
    handledCodes.add(code);

    await db
      .update(pipelineLeads)
      .set({
        leadCode: code,
        status: "LOST",
        leadStatus: "Lost Lead",
        pipelineStatus: null,
        callStatus: "Lost Lead",
        researchStatus: "LOST_LEAD",
        poolStatus: "LOST_LEAD",
        assignedAgentId: null,
        assignedAt: null,
        accessUnlocked: false,
        archivedForAgent: true,
        unassignReason: "LOST_LEAD",
        returnedFromPipelineAt: now,
        returnedBy: input.actorLabel,
        updatedAt: now,
      })
      .where(eq(pipelineLeads.id, pl.id));

    await db
      .update(crmLeads)
      .set({
        leadStatus: "Lost Lead",
        callStatus: "Lost Lead",
        researchStatus: "LOST_LEAD",
        poolStatus: "LOST_LEAD",
        assignedAgentId: null,
        returnedFromPipelineAt: now,
        returnedBy: input.actorLabel,
      })
      .where(eq(crmLeads.leadCode, code));
    await safeSetCrmPipelineStatus({ leadCode: code }, null);

    const [existingStaged] = await db
      .select({ id: researchLeads.id })
      .from(researchLeads)
      .where(or(eq(researchLeads.leadCode, code), eq(researchLeads.promotedLeadId, pl.id)))
      .limit(1);

    let researchId = existingStaged?.id ?? 0;
    if (existingStaged) {
      await db
        .update(researchLeads)
        .set({
          leadCode: code,
          title: pl.businessName || pl.title || "Untitled lead",
          cityKeyword: pl.cityKeyword ?? pl.city ?? null,
          gmapLink: pl.gmapLink ?? null,
          rating: pl.rating ?? "0",
          reviews: pl.reviews || pl.reviewsCount || 0,
          nicheOrCategory: pl.nicheCategory ?? null,
          opensAt: pl.opensAt ?? null,
          mobileNo: pl.mobileNo ?? pl.phone ?? null,
          websiteStatus: pl.websiteStatus ?? null,
          website: pl.website ?? pl.websiteUrl ?? null,
          statusService: pl.statusService ?? pl.serviceStatus ?? null,
          callStatus: "Lost Lead",
          leadStatus: "Lost Lead",
          assignedAgentId: null,
          researchStatus: "LOST_LEAD",
          poolStatus: "LOST_LEAD",
          returnedFromPipelineAt: now,
          returnedBy: input.actorLabel,
          researchNotes: reason,
          researchedBy: input.actorId,
          promotedLeadId: pl.id,
          updatedAt: now,
        })
        .where(eq(researchLeads.id, existingStaged.id));
    } else {
      const [created] = await db
        .insert(researchLeads)
        .values({
          leadCode: code,
          title: pl.businessName || pl.title || "Untitled lead",
          cityKeyword: pl.cityKeyword ?? pl.city ?? null,
          gmapLink: pl.gmapLink ?? null,
          rating: pl.rating ?? "0",
          reviews: pl.reviews || pl.reviewsCount || 0,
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
          returnedFromPipelineAt: now,
          returnedBy: input.actorLabel,
          researchNotes: reason,
          source: "FIND_LEAD",
          researchedBy: input.actorId,
          promotedLeadId: pl.id,
          updatedAt: now,
        })
        .returning({ id: researchLeads.id });
      researchId = created?.id ?? 0;
    }

    routed.push({ leadId: pl.id, leadCode: code, title: pl.businessName || pl.title || "", researchId });
  }

  // 2. Also handle crmLeads rows passed by id or code that were not in plRows
  if (cIds.length || codes.length) {
    const crmRows = await db
      .select()
      .from(crmLeads)
      .where(
        cIds.length && codes.length
          ? or(inArray(crmLeads.id, cIds), inArray(crmLeads.leadCode, codes))
          : cIds.length
            ? inArray(crmLeads.id, cIds)
            : inArray(crmLeads.leadCode, codes),
      );

    for (const c of crmRows) {
      if (handledCodes.has(c.leadCode)) continue;
      handledCodes.add(c.leadCode);

      await db
        .update(crmLeads)
        .set({
          leadStatus: "Lost Lead",
          callStatus: "Lost Lead",
          researchStatus: "LOST_LEAD",
          poolStatus: "LOST_LEAD",
          assignedAgentId: null,
          returnedFromPipelineAt: now,
          returnedBy: input.actorLabel,
        })
        .where(eq(crmLeads.id, c.id));
      await safeSetCrmPipelineStatus({ id: c.id }, null);

      await db
        .update(pipelineLeads)
        .set({
          status: "LOST",
          leadStatus: "Lost Lead",
          pipelineStatus: null,
          callStatus: "Lost Lead",
          researchStatus: "LOST_LEAD",
          poolStatus: "LOST_LEAD",
          assignedAgentId: null,
          assignedAt: null,
          accessUnlocked: false,
          archivedForAgent: true,
          unassignReason: "LOST_LEAD",
          returnedFromPipelineAt: now,
          returnedBy: input.actorLabel,
          updatedAt: now,
        })
        .where(eq(pipelineLeads.leadCode, c.leadCode));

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
            callStatus: "Lost Lead",
            leadStatus: "Lost Lead",
            researchStatus: "LOST_LEAD",
            poolStatus: "LOST_LEAD",
            returnedFromPipelineAt: now,
            returnedBy: input.actorLabel,
            researchNotes: reason,
            researchedBy: input.actorId,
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
            callStatus: "Lost Lead",
            leadStatus: "Lost Lead",
            leadCloseAmount: c.leadCloseAmount ?? "0",
            assignedAgentId: null,
            researchStatus: "LOST_LEAD",
            poolStatus: "LOST_LEAD",
            returnedFromPipelineAt: now,
            returnedBy: input.actorLabel,
            researchNotes: reason,
            source: "FIND_LEAD",
            researchedBy: input.actorId,
            updatedAt: now,
          })
          .returning({ id: researchLeads.id });
        researchId = created?.id ?? 0;
      }

      routed.push({ leadId: c.id, leadCode: c.leadCode, title: c.title, researchId });
    }
  }

  return routed;
}

/** Default Per Day Lead Limit when Admin has not set a custom limit (Agents & HR -> Agent Slabs & Quotas). */
export const DEFAULT_PER_DAY_LIMIT = 40;

/** Effective Per Day Lead Limit: daily_lead_limit wins, legacy quota fallback, default 40. 0 = paused. */
export function effectivePerDayLimit(agent: { dailyLeadLimit?: number | null; dailyLeadQuota?: number | null }): number {
  const raw = agent.dailyLeadLimit ?? agent.dailyLeadQuota;
  if (raw === null || raw === undefined) return DEFAULT_PER_DAY_LIMIT;
  return Math.max(0, Math.floor(Number(raw) || 0));
}

export type AssignableAgent = {
  id: string;
  name: string;
  role: string;
  email: string;
  perDayLimit: number;
  untouchedNew: number;
  remainingCapacity: number;
};

/** Active agents with live Per Day Lead Limit / untouched NEW count / remaining capacity. */
export async function assignableAgents(): Promise<AssignableAgent[]> {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
      email: users.email,
      dailyLeadLimit: users.dailyLeadLimit,
      dailyLeadQuota: users.dailyLeadQuota,
      untouchedNew: sql<number>`(select count(*)::int from "pipeline_leads" pl where pl."assigned_agent_id" = "users"."id" and pl."status" = 'NEW')`,
    })
    .from(users)
    .where(sql`${users.isActive} = true and ${users.role} in ('AGENT', 'MANAGER', 'HR', 'ADMIN')`)
    .orderBy(users.name)
    .limit(300);
  return rows.map((r) => {
    const perDayLimit = effectivePerDayLimit(r);
    const untouchedNew = Number(r.untouchedNew ?? 0);
    return {
      id: r.id,
      name: r.name,
      role: r.role,
      email: r.email,
      perDayLimit,
      untouchedNew,
      remainingCapacity: Math.max(0, perDayLimit - untouchedNew),
    };
  });
}

/**
 * Bulk re-routing from Verified Leads: moves selected leads back to
 * Fresh Upload Leads (FRESH) or Return to Research and Assign (RETURNED).
 */
export async function sendLeadsToFreshOrReturned(
  ids: number[],
  actor: { id: string; label: string },
  target: "FRESH" | "RETURNED",
): Promise<PromotionResult> {
  const promoted: PromotionResult["promoted"] = [];
  const skipped: PromotionResult["skipped"] = [];
  const targets = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (targets.length === 0) return { promoted, skipped };
  const staged = await db.select().from(researchLeads).where(inArray(researchLeads.id, targets)).orderBy(researchLeads.id);
  const now = new Date();
  for (const r of staged) {
    try {
      const isReturnedTarget = target === "RETURNED";
      await db
        .update(researchLeads)
        .set({
          researchStatus: target,
          poolStatus: isReturnedTarget ? "RETURNED_TO_RESEARCH" : "pool",
          assignedAgentId: null,
          researchedBy: actor.id,
          returnedFromPipelineAt: isReturnedTarget ? now : r.returnedFromPipelineAt,
          returnedBy: isReturnedTarget ? actor.label : r.returnedBy,
          updatedAt: now,
        })
        .where(eq(researchLeads.id, r.id));
      if (r.leadCode) {
        await db
          .update(crmLeads)
          .set({
            researchStatus: target,
            poolStatus: isReturnedTarget ? "RETURNED_TO_RESEARCH" : "open",
            assignedAgentId: null,
            leadStatus: isReturnedTarget ? "RETURNED" : "New",
            ...(isReturnedTarget ? { returnedFromPipelineAt: now, returnedBy: actor.label } : {}),
          })
          .where(eq(crmLeads.leadCode, r.leadCode));
        await safeSetCrmPipelineStatus({ leadCode: r.leadCode }, null);
      }
      if (r.promotedLeadId || r.leadCode) {
        await db
          .update(pipelineLeads)
          .set({
            researchStatus: target,
            poolStatus: isReturnedTarget ? "RETURNED_TO_RESEARCH" : "open",
            pipelineStatus: null,
            assignedAgentId: null,
            assignedAt: null,
            archivedForAgent: true,
            status: "ARCHIVED",
            ...(isReturnedTarget
              ? { leadStatus: "RETURNED", unassignReason: "RETURNED_TO_RESEARCH", returnedFromPipelineAt: now, returnedBy: actor.label }
              : {}),
            updatedAt: now,
          })
          .where(
            r.promotedLeadId && r.leadCode
              ? or(eq(pipelineLeads.id, r.promotedLeadId), eq(pipelineLeads.leadCode, r.leadCode))
              : r.promotedLeadId
                ? eq(pipelineLeads.id, r.promotedLeadId)
                : eq(pipelineLeads.leadCode, r.leadCode!),
          );
      }
      promoted.push({
        researchId: r.id,
        leadId: r.promotedLeadId ?? r.id,
        leadCode: r.leadCode ?? `RSH-${r.id}`,
        title: r.title,
        assignedAgentId: null,
        targetStatus: target,
      });
    } catch (e) {
      skipped.push({ researchId: r.id, title: r.title, reason: e instanceof Error ? e.message.slice(0, 180) : "re-route failed" });
    }
  }
  return { promoted, skipped };
}

export type ReadyAssignment = {
  researchId: number;
  leadId: number;
  leadCode: string;
  title: string;
  agentId: string;
  agentName: string;
  assignedAt: string;
};

/**
 * Assigns Ready To Assign leads to one specific agent, or randomly across
 * eligible agents (Auto / Random Agent) respecting each agent's remaining
 * daily capacity (Per Day Lead Limit - untouched NEW leads).
 * Records the exact assigned_at timestamp on pipeline_leads (and leads).
 */
export async function assignReadyLeads(opts: {
  researchIds: number[];
  actor: { id: string; name: string; role: string };
  agentId?: string | null;
  random?: boolean;
}): Promise<{ assignments: ReadyAssignment[]; skipped: Array<{ researchId: number; title: string; reason: string }> }> {
  const assignments: ReadyAssignment[] = [];
  const skipped: Array<{ researchId: number; title: string; reason: string }> = [];
  const targets = [...new Set(opts.researchIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (targets.length === 0) return { assignments, skipped };

  // Ensure the leads exist in pipeline_leads / leads in READY_TO_ASSIGN state.
  await sendLeadsToReadyToAssign(targets, opts.actor.id);

  const staged = await db.select().from(researchLeads).where(inArray(researchLeads.id, targets)).orderBy(researchLeads.id);
  const agents = (await assignableAgents()).filter((a) => a.role === "AGENT");
  const agentPool = opts.agentId ? agents.filter((a) => a.id === opts.agentId) : agents;
  if (opts.agentId && agentPool.length === 0) {
    for (const r of staged) skipped.push({ researchId: r.id, title: r.title, reason: "Selected agent is not an eligible active agent" });
    return { assignments, skipped };
  }
  const remaining = new Map(agentPool.map((a) => [a.id, a.remainingCapacity]));
  const now = new Date();

  for (const r of staged) {
    const eligible = agentPool.filter((a) => (remaining.get(a.id) ?? 0) > 0);
    if (eligible.length === 0) {
      skipped.push({ researchId: r.id, title: r.title, reason: "No eligible agent has remaining daily capacity" });
      continue;
    }
    const chosen = opts.agentId
      ? eligible[0]!
      : eligible[Math.floor(Math.random() * eligible.length)]!;
    remaining.set(chosen.id, (remaining.get(chosen.id) ?? 0) - 1);
    const pipelineId = r.promotedLeadId ?? 0;
    try {
      if (pipelineId) {
        await db
          .update(pipelineLeads)
          .set({
            assignedAgentId: chosen.id,
            assignedAt: now,
            status: "NEW",
            callStatus: "New",
            leadStatus: "New",
            pipelineStatus: "New",
            researchStatus: "SENT",
            poolStatus: "assigned",
            archivedForAgent: false,
            updatedAt: now,
          })
          .where(eq(pipelineLeads.id, pipelineId));
      }
      if (r.leadCode) {
        await db
          .update(crmLeads)
          .set({ assignedAgentId: chosen.id, assignedAt: now, callStatus: "New", leadStatus: "New", researchStatus: "SENT", poolStatus: "assigned" })
          .where(eq(crmLeads.leadCode, r.leadCode));
        await safeSetCrmPipelineStatus({ leadCode: r.leadCode }, "New");
        if (!pipelineId) {
          await db
            .update(pipelineLeads)
            .set({ assignedAgentId: chosen.id, assignedAt: now, status: "NEW", callStatus: "New", leadStatus: "New", pipelineStatus: "New", researchStatus: "SENT", poolStatus: "assigned", archivedForAgent: false, updatedAt: now })
            .where(eq(pipelineLeads.leadCode, r.leadCode));
        }
      }
      await db
        .update(researchLeads)
        .set({ assignedAgentId: chosen.id, researchStatus: "SENT", poolStatus: "assigned", callStatus: "New", leadStatus: "New", updatedAt: now })
        .where(eq(researchLeads.id, r.id));
      assignments.push({
        researchId: r.id,
        leadId: pipelineId || r.id,
        leadCode: r.leadCode ?? `RSH-${r.id}`,
        title: r.title,
        agentId: chosen.id,
        agentName: chosen.name,
        assignedAt: now.toISOString(),
      });
    } catch (e) {
      skipped.push({ researchId: r.id, title: r.title, reason: e instanceof Error ? e.message.slice(0, 180) : "assignment failed" });
    }
  }
  return { assignments, skipped };
}
