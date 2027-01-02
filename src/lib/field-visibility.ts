import { sql } from "drizzle-orm";
import { db } from "@/db";
import { LEAD_FIELDS, canonicalFieldKey, normalizeFieldRole, type FieldMode, type RoleKey } from "@/lib/fields";

export { normalizeFieldRole };

/**
 * Resolves the effective Role Field Visibility Matrix role for a signed-in user,
 * honouring the org refinement in profiles.role / users.org_level
 * (SUPER_ADMIN and TEAM_LEAD refine the coarse ADMIN / MANAGER roles).
 */
export async function fieldRoleForUser(user: { id: string; role: string }): Promise<RoleKey> {
  try {
    const rows = await db.execute<{ profile_role: string | null; org_level: string | null }>(sql`
      select p."role" as profile_role, u."org_level" as org_level
      from "users" u
      left join "profiles" p on p."user_id" = u."id"
      where u."id" = ${user.id}
      limit 1
    `);
    const row = rows.rows[0];
    return normalizeFieldRole(user.role, row?.profile_role ?? row?.org_level ?? null);
  } catch {
    return normalizeFieldRole(user.role);
  }
}

export type FieldPolicy = Record<string, Record<string, FieldMode>>;

let cache: { policy: FieldPolicy; at: number } | null = null;
const TTL_MS = 10_000;

/** Default policy derived from the field registry. */
export function defaultPolicy(): FieldPolicy {
  const policy: FieldPolicy = {};
  for (const field of LEAD_FIELDS) {
    policy[field.key] = { ...(field.defaults as Record<RoleKey, FieldMode>) };
  }
  return policy;
}

export function invalidateFieldPolicy() {
  cache = null;
}

/** Loads the admin-configured matrix (10s cache) merged over defaults. */
export async function getFieldPolicy(): Promise<FieldPolicy> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.policy;
  const policy = defaultPolicy();
  try {
    const rows = await db.execute<{ field_key: string; role: string; mode: string }>(
      sql`select field_key, role, mode from field_permissions`,
    );
    for (const row of rows.rows) {
      const mode = String(row.mode).toUpperCase() as FieldMode;
      if (!["VISIBLE", "MASKED", "HIDDEN"].includes(mode)) continue;
      policy[row.field_key] = { ...(policy[row.field_key] ?? {}), [row.role]: mode };
    }
  } catch {
    // table not provisioned yet — fall back to defaults
  }
  cache = { policy, at: Date.now() };
  return policy;
}

/** Resolves the effective mode for a role, defaulting to the registry default. */
export function modeFor(policy: FieldPolicy, fieldKey: string, role: string): FieldMode {
  const canonical = canonicalFieldKey(fieldKey);
  const entry = policy[canonical];
  const roleKey = normalizeFieldRole(role);
  // Direct rule, then hierarchy fallbacks (Super Admin -> Admin, Team Lead -> Manager).
  const mode =
    entry?.[roleKey] ??
    (roleKey === "SUPER_ADMIN" ? entry?.["ADMIN"] : undefined) ??
    (roleKey === "TEAM_LEAD" ? entry?.["MANAGER"] : undefined);
  if (mode) return mode;
  const field = LEAD_FIELDS.find((f) => f.key === canonical);
  return (field?.defaults[roleKey] ?? "VISIBLE") as FieldMode;
}

/** Field keys (canonical) that are NOT hidden for a role — the strict allow-list. */
export function visibleFieldKeys(policy: FieldPolicy, role: string): string[] {
  return LEAD_FIELDS.filter((f) => modeFor(policy, f.key, role) !== "HIDDEN").map((f) => f.key);
}

/* ------------------------------ masking ------------------------------ */

export function maskPhone(value: string | null | undefined) {
  const digits = (value ?? "").replace(/[^0-9+]/g, "");
  if (!digits) return "••••••••";
  const tail = digits.slice(-2);
  const head = digits.slice(0, Math.min(3, digits.length));
  const hidden = Math.max(3, digits.length - head.length - tail.length);
  return `${head}${"•".repeat(hidden)}${tail}`;
}

export function maskText(value: string | null | undefined) {
  const text = (value ?? "").toString().trim();
  if (!text) return "••••••";
  if (text.length <= 3) return "•".repeat(text.length);
  if (text.length <= 8) return `${text.slice(0, 1)}${"•".repeat(text.length - 2)}${text.slice(-1)}`;
  return `${text.slice(0, 3)}${"•".repeat(Math.min(6, text.length - 5))}${text.slice(-2)}`;
}

export function maskLink(value: string | null | undefined) {
  const text = (value ?? "").toString().trim();
  if (!text) return "••••••";
  try {
    const host = new URL(text.startsWith("http") ? text : `https://${text}`).hostname;
    return `${host.slice(0, 6)}•••/${"•".repeat(4)}`;
  } catch {
    return maskText(text);
  }
}

/** Maps a lead row into the field keys exposed by the visibility engine. */
export function projectLead(lead: Record<string, unknown>) {
  return {
    lead_code: lead.leadCode ?? (lead.id ? `LC-${String(lead.id).padStart(7, "0")}` : null),
    city_keyword: lead.cityKeyword ?? lead.city ?? null,
    gmap_link: lead.gmapLink ?? null,
    business_name: lead.businessName ?? null,
    rating: lead.rating ?? null,
    reviews_count: lead.reviewsCount ?? null,
    competitor_reviews: lead.competitorReviews ?? null,
    competitor_name: lead.competitorName ?? null,
    niche_category: lead.nicheCategory ?? lead.categoryName ?? lead.nicheName ?? null,
    opens_at: lead.opensAt ?? null,
    phone: lead.phone ?? null,
    phone_normalized: lead.phoneNormalized ?? null,
    website_status: lead.websiteStatus ?? null,
    website_url: lead.websiteUrl ?? lead.website ?? null,
    service_status: lead.serviceStatus ?? null,
    call_status: lead.callStatus ?? null,
    status: lead.status ?? null,
  } as Record<string, unknown>;
}

/**
 * Applies the admin visibility matrix to a single projected lead.
 * STRICT enforcement: HIDDEN keys are completely omitted from the result
 * (no key, no null placeholder, no flag) so hidden fields never reach the UI
 * or the API response for that role. MASKED keys are obfuscated in place.
 */
export function applyFieldPolicy<T extends Record<string, unknown>>(
  projected: T,
  policy: FieldPolicy,
  role: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [rawKey, rawValue] of Object.entries(projected)) {
    if (rawKey.endsWith("__hidden") || rawKey.endsWith("__masked")) continue;
    const key = canonicalFieldKey(rawKey);
    if (Object.prototype.hasOwnProperty.call(out, key)) continue;
    const mode = modeFor(policy, key, role);
    if (mode === "HIDDEN") {
      continue;
    }
    if (mode === "MASKED") {
      const value = (rawValue ?? "") as string;
      out[key] =
        key.startsWith("phone")
          ? maskPhone(value)
          : key === "gmap_link" || key === "website_url"
            ? maskLink(value)
            : maskText(value);
      out[`${key}__masked`] = true;
      continue;
    }
    out[key] = rawValue;
  }
  return out;
}

/**
 * My Leads 15-field guarantee.
 *
 * The agent `My Leads` workspace must ALWAYS show all 15 lead-sheet fields for
 * the leads assigned to that agent — Lead Code, City Keyword, Opens at, Website
 * Status, Status Service and Lead Close Amount included — with "—" for empty
 * values. The Admin Field Visibility matrix still governs every other surface
 * (leadsheet page, staff views, exports) and still governs which *extra* fields
 * exist; this helper only re-supplies the 15 canonical workspace columns for
 * rows that are already scoped to the signed-in agent.
 *
 * Secret-bearing columns (passwords, tokens, bank details) are never part of
 * this set, so nothing sensitive can leak through it.
 */
export function myLeadsFieldSet(raw: Record<string, unknown>): Record<string, unknown> {
  const txt = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v));
  const numOrNull = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" ? null : v);
  return {
    lead_code: txt(raw.leadCode) ?? (raw.id ? `LC-${String(raw.id).padStart(7, "0")}` : null),
    city_keyword: txt(raw.cityKeyword) ?? txt(raw.city),
    gmap_link: txt(raw.gmapLink),
    business_name: txt(raw.businessName) ?? txt(raw.title),
    title: txt(raw.title) ?? txt(raw.businessName),
    rating: numOrNull(raw.rating),
    reviews_count: numOrNull(raw.reviewsCount ?? raw.reviews),
    competitor_reviews: numOrNull(raw.competitorReviews),
    competitor_name: txt(raw.competitorName),
    niche_category: txt(raw.nicheCategory) ?? txt(raw.categoryName) ?? txt(raw.nicheName),
    opens_at: txt(raw.opensAt),
    phone: txt(raw.phone) ?? txt(raw.mobileNo),
    phone_normalized: txt(raw.phoneNormalized),
    mobile_no: txt(raw.mobileNo) ?? txt(raw.phone),
    website_status: txt(raw.websiteStatus),
    website_url: txt(raw.websiteUrl) ?? txt(raw.website),
    website: txt(raw.website) ?? txt(raw.websiteUrl),
    service_status: txt(raw.serviceStatus),
    status_service: txt(raw.statusService) ?? txt(raw.serviceStatus),
    call_status: txt(raw.callStatus),
    call_outcome: txt(raw.callOutcome),
    lead_status: txt(raw.leadStatus),
    pipeline_status: txt(raw.pipelineStatus),
    status: txt(raw.status),
    lead_close_amount: numOrNull(raw.leadCloseAmount ?? raw.dealAmount),
    deal_amount: numOrNull(raw.dealAmount ?? raw.leadCloseAmount),
    call_notes: txt(raw.callNotes) ?? txt(raw.call_notes),
    last_activity_at: raw.lastActivityAt ?? raw.last_activity_at ?? null,
  };
}

/** Convenience: project + apply in one call. */
export function applyToLead(lead: Record<string, unknown>, policy: FieldPolicy, role: string) {
  return applyFieldPolicy(projectLead(lead), policy, role);
}

/** Server-side helper: does this role still get the raw phone for dialing? */
export function canSeeRawPhone(policy: FieldPolicy, role: string) {
  return modeFor(policy, "phone", role) === "VISIBLE";
}
