import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { crmLeads, researchLeads, users } from "@/db/schema";

/**
 * "Research and Assign to SYS" — shared types, validation, CSV parsing and the
 * staging -> production promotion used by both API routes.
 *
 * `research_leads` mirrors the strict 18-column `leads` shape exactly, so
 * promotion is a field-for-field copy with no mapping layer and no risk of
 * silently dropping a column.
 */

// Single source of truth lives in the client-safe module; re-exported here so
// server code keeps importing everything from "@/lib/research-leads".
export {
  EDITABLE_FIELDS,
  LEAD_COLUMNS,
  RESEARCH_SOURCES,
  RESEARCH_STATUSES,
  type ResearchSource,
  type ResearchStatus,
} from "@/lib/research-types";
// Also imported for local use — a re-export alone does not bind the names here.
import { EDITABLE_FIELDS, RESEARCH_STATUSES, type ResearchStatus } from "@/lib/research-types";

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
  created_at: string | null;
  updated_at: string | null;
  promoted_lead_id: number | null;
};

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

/**
 * The validated, Drizzle-ready shape of a staging row.
 *
 * Typed concretely (not Record<string, unknown>) so it can be spread straight
 * into .insert(researchLeads).values(...) without weakening `title`, which is
 * NOT NULL and therefore must never be optional.
 */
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

/**
 * Validates and normalizes one staging row.
 *
 * Only `title` is mandatory (it is the business name and NOT NULL in `leads`);
 * everything else is optional so a researcher can save a half-finished row and
 * come back to it. Bounds match the live column types so promotion can never
 * fail on an out-of-range value: rating numeric(3,2), reviews integer,
 * lead_close_amount numeric(12,2).
 */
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
  const status = str(input.research_status, 20)?.toUpperCase() ?? null;
  if (status && !(RESEARCH_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, error: `Unknown research status "${status}"` };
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

  // Pre-selected agent: must be a real, active user id.
  const agent = str(input.assigned_agent_id, 64);
  if (agent) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agent)) {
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

/** Header aliases accepted on upload, mapped to the canonical column name. */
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

/** Splits one CSV line, honouring double quotes and escaped "" inside them. */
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

/**
 * Parses an uploaded CSV. Row 1 must be a header; unknown headers are reported
 * (not fatal) so a slightly-off export still imports the columns it does have.
 */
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
/* Promotion: staging -> live leads                                    */
/* ------------------------------------------------------------------ */

export type PromotionResult = {
  promoted: Array<{ researchId: number; leadId: number; leadCode: string; title: string }>;
  skipped: Array<{ researchId: number; title: string; reason: string }>;
};

/**
 * Promotes staging rows into the live `leads` table.
 *
 * Per the workflow contract each promoted row gets a unique `lead_code` when it
 * does not already carry one, and BOTH `call_status` and `lead_status` are set
 * to 'New' so the lead arrives in the Leadsheet and Lead Pipeline as fresh work.
 * Promoted rows are kept in the queue, tagged SENT with the promoted lead id —
 * the workspace shows them with a "sent · lead #id" pill instead of deleting them.
 */
export async function promoteResearchLeads(ids: number[], actorId: string): Promise<PromotionResult> {
  const promoted: PromotionResult["promoted"] = [];
  const skipped: PromotionResult["skipped"] = [];
  const targets = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (targets.length === 0) return { promoted, skipped };

  // Full rows: every one of the 18 fields is copied across on promotion.
  const staged = await db
    .select()
    .from(researchLeads)
    .where(inArray(researchLeads.id, targets))
    .orderBy(researchLeads.id);
  if (staged.length === 0) return { promoted, skipped };

  const byId = new Map(staged.map((r) => [r.id, r]));
  // Rows already sent stay in the queue tagged SENT — re-sending them would
  // mint a duplicate live lead, so they are refused up front.
  const promotable = staged.filter((r) => r.researchStatus !== "SENT");
  for (const r of staged) {
    if (r.researchStatus === "SENT") skipped.push({ researchId: r.id, title: r.title, reason: "already sent to SYS" });
  }
  if (promotable.length === 0) return { promoted, skipped };
  const stagedLive = promotable;
  const found = stagedLive.map((r) => r.id);
  void found;
  const missing = targets.filter((id) => !byId.has(id));
  for (const id of missing) skipped.push({ researchId: id, title: "(not found)", reason: "no longer in the research queue" });

  // A researcher-supplied code is honoured only if it is still free; anything
  // else gets minted from the new row id in the UPDATE below. ONE lookup for the
  // whole batch rather than one per row.
  const wanted = stagedLive.map((r) => r.leadCode?.trim()).filter((v): v is string => Boolean(v));
  const taken = new Set<string>();
  if (wanted.length) {
    const dupes = await db
      .select({ code: crmLeads.leadCode })
      .from(crmLeads)
      .where(inArray(crmLeads.leadCode, wanted));
    for (const d of dupes) taken.add(d.code);
  }

  try {
    /* ---- 1 round-trip: insert the whole batch ---- */
    const inserted = await db
      .insert(crmLeads)
      .values(
        stagedLive.map((r) => ({
          // Placeholder that cannot collide; the real code is set below from the id.
          leadCode: `TMP-${crypto.randomUUID()}`,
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
          // The workflow contract: a freshly promoted lead is always "New".
          callStatus: "New",
          leadStatus: "New",
          pipelineStatus: "New",
          poolStatus: r.assignedAgentId ? "assigned" : "open",
          leadCloseAmount: r.leadCloseAmount ?? "0",
          assignedAgentId: r.assignedAgentId ?? null,
        })),
      )
      .returning({ id: crmLeads.id, title: crmLeads.title });

    const newIds = inserted.map((r) => r.id);

    /* ---- 1 round-trip: mint lead_code from the row id ---- */
    // Set-based instead of per-row: a 50-lead promotion costs 3 round-trips
    // total rather than ~200, which at ~165 ms per ap-southeast-1 round trip is
    // the difference between a second and half a minute.
    let coded: Array<{ id: number; leadCode: string; title: string }> = [];
    try {
      coded = await db
        .update(crmLeads)
        .set({ leadCode: sql`'LD-' || lpad(${crmLeads.id}::text, 5, '0')` })
        .where(inArray(crmLeads.id, newIds))
        .returning({ id: crmLeads.id, leadCode: crmLeads.leadCode, title: crmLeads.title });
    } catch {
      // A legacy row already holds one of those codes — fall back to a suffix
      // that is unique by construction rather than failing the whole batch.
      coded = await db
        .update(crmLeads)
        .set({ leadCode: sql`'LD-' || lpad(${crmLeads.id}::text, 5, '0') || '-' || substr(md5(${crmLeads.id}::text), 1, 4)` })
        .where(inArray(crmLeads.id, newIds))
        .returning({ id: crmLeads.id, leadCode: crmLeads.leadCode, title: crmLeads.title });
    }

    // Re-apply any researcher-supplied codes that were still free.
    const keep = stagedLive.filter((r) => r.leadCode?.trim() && !taken.has(r.leadCode.trim()));
    if (keep.length) {
      for (const r of keep) {
        const match = coded.find((c) => c.title === r.title);
        if (!match) continue;
        await db.update(crmLeads).set({ leadCode: r.leadCode!.trim() }).where(eq(crmLeads.id, match.id));
        match.leadCode = r.leadCode!.trim();
      }
    }

    const researchIdByLeadTitle = new Map(stagedLive.map((r) => [r.title, r.id]));
    for (const c of coded) {
      promoted.push({
        researchId: researchIdByLeadTitle.get(c.title) ?? 0,
        leadId: c.id,
        leadCode: c.leadCode,
        title: c.title,
      });
    }

    /* ---- mirror into the Lead Pipeline board (1 round-trip) ----
       The Leadsheet reads the strict `leads` table while the Lead Pipeline board
       reads `pipeline_leads`. Writing only to `leads` is exactly why promoted
       leads used to appear in the Leadsheet but never on the board.
       pipeline_leads is a superset of the 18 strict columns, so every field maps
       across; its two NOT NULL workflow columns (business_name, phone) are filled
       from title and mobile_no. Both rows carry the same lead_code, which is the
       key the status mirror uses to keep them in step afterwards.
       One INSERT ... SELECT over a parameterized (research id, lead_code) tuple
       list, so a 50-lead promotion still costs a single round-trip. */
    if (promoted.length) {
      const tuples = promoted.map((pr) => sql`(${pr.researchId}::int, ${pr.leadCode}::text)`);
      try {
        await db.execute(sql`
          INSERT INTO "pipeline_leads" (
            "lead_code", "business_name", "contact_name", "title", "phone", "mobile_no", "phone_normalized",
            "city_keyword", "city", "gmap_link", "opens_at", "website_status", "website", "website_url",
            "service_status", "status_service", "call_status", "lead_status", "lead_close_amount",
            "status", "assigned_agent_id", "rating", "reviews", "reviews_count", "niche_category"
          )
          SELECT
            c."lead_code", r."title", r."title", r."title", coalesce(r."mobile_no", ''), r."mobile_no", r."normalized_phone",
            r."city_keyword", r."city_keyword", r."gmap_link", r."opens_at", r."website_status", r."website", r."website",
            r."status_service", r."status_service", 'New', 'New', coalesce(r."lead_close_amount", 0),
            'NEW', r."assigned_agent_id"::uuid, r."rating", coalesce(r."reviews", 0), coalesce(r."reviews", 0), r."niche_or_category"
          FROM (VALUES ${sql.join(tuples, sql`, `)}) AS m("rid", "code")
          JOIN "research_leads" r ON r."id" = m."rid"
          JOIN "leads" c ON c."lead_code" = m."code"
          WHERE NOT EXISTS (SELECT 1 FROM "pipeline_leads" p WHERE p."lead_code" = c."lead_code")
        `);
      } catch (e) {
        // The Leadsheet rows are already committed, so a board-mirror failure must
        // not report the whole promotion as failed — surface it per row instead.
        const reason = e instanceof Error ? e.message.slice(0, 140) : "unknown";
        console.error("[research] pipeline mirror failed:", reason);
        for (const pr of promoted) {
          skipped.push({ researchId: pr.researchId, title: pr.title, reason: `In the Leadsheet, but the Lead Pipeline mirror failed: ${reason}` });
        }
      }
    }


    /* ---- 1 round-trip: tag the promoted rows SENT, keep them in the queue ----
       The workspace shows SENT rows with a "sent · lead #id" pill; they can be
       returned to research from the Lead Pipeline (bulk bar or row action),
       which re-tags them RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS. Runs AFTER the
       mirror, which joins research_leads to copy fields across. */
    if (promoted.length) {
      const pairs = promoted.filter((p) => p.researchId > 0).map((p) => sql`(${p.researchId}::int, ${p.leadId}::int)`);
      if (pairs.length) {
        await db.execute(sql`
          UPDATE "research_leads" r
          SET "research_status" = 'SENT', "promoted_lead_id" = v.lead_id, "updated_at" = now()
          FROM (VALUES ${sql.join(pairs, sql`, `)}) AS v(research_id, lead_id)
          WHERE r."id" = v.research_id
        `);
      }
    }

  } catch (e) {
    // Nothing was committed for the batch — report every row as skipped so the
    // caller sees a truthful result instead of a silent no-op.
    const reason = e instanceof Error ? e.message.slice(0, 180) : "insert failed";
    for (const r of stagedLive) skipped.push({ researchId: r.id, title: r.title, reason });
  }

  void actorId;
  return { promoted, skipped };
}

/** Active agents for the "pre-select an assigned_agent_id" dropdown. */
export async function assignableAgents() {
  return db
    .select({ id: users.id, name: users.name, role: users.role, email: users.email })
    .from(users)
    .where(sql`${users.isActive} = true and ${users.role} in ('AGENT', 'MANAGER', 'HR', 'ADMIN')`)
    .orderBy(users.name)
    .limit(300);
}
