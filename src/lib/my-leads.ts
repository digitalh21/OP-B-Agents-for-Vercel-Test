/**
 * Shared vocabulary for the Agent `My Leads` workspace.
 *
 * Dependency-free (no DB, no React, no Node built-ins) so it can be imported
 * from client components, server components and API routes alike — which is
 * what keeps the 8 layouts, the detail view and the report API in agreement.
 */

/* ------------------------------------------------------------------ */
/* Workspace layout styles — catalogued in my-leads-themes.ts (25)      */
/* ------------------------------------------------------------------ */
export type { AgentLeadsLayoutStyle } from "@/lib/my-leads-themes";
export { AGENT_LEADS_LAYOUT_STYLES, isAgentLeadsLayoutStyle, MY_LEADS_STYLES, myLeadsStyle } from "@/lib/my-leads-themes";

/* ------------------------------------------------------------------ */
/* Status pills                                                        */
/* ------------------------------------------------------------------ */

export type MyLeadsStatusKey =
  | "PENDING"
  | "IN_PROGRESS"
  | "CALLBACK"
  | "NO_RESPONSE"
  | "PAYMENT_APPROVAL"
  | "REJECTED";

export type MyLeadsStatusPill = {
  key: MyLeadsStatusKey;
  /** Label used on pills, KPI cards and the lead badge. */
  label: string;
  /** Short label for tight spots (tables, mobile chips). */
  short: string;
  dot: string;
  /** Tailwind classes for a pill in the light theme. */
  pill: string;
  /** Tailwind classes for a pill in the Dark Midnight theme. */
  pillDark: string;
};

/** The six working statuses an agent can move a lead through. */
export const MY_LEADS_STATUS_PILLS: MyLeadsStatusPill[] = [
  {
    key: "PENDING",
    label: "Pending",
    short: "Pending",
    dot: "bg-cyan-500",
    pill: "border-cyan-200 bg-cyan-50 text-cyan-700",
    pillDark: "border-cyan-500/40 bg-cyan-500/10 text-cyan-300",
  },
  {
    key: "IN_PROGRESS",
    label: "In Process",
    short: "In Process",
    dot: "bg-blue-500",
    pill: "border-blue-200 bg-blue-50 text-blue-700",
    pillDark: "border-blue-500/40 bg-blue-500/10 text-blue-300",
  },
  {
    key: "CALLBACK",
    label: "Call back",
    short: "Call back",
    dot: "bg-amber-500",
    pill: "border-amber-200 bg-amber-50 text-amber-700",
    pillDark: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  {
    key: "NO_RESPONSE",
    label: "No Response",
    short: "No Resp.",
    dot: "bg-orange-500",
    pill: "border-orange-200 bg-orange-50 text-orange-700",
    pillDark: "border-orange-500/40 bg-orange-500/10 text-orange-300",
  },
  {
    key: "PAYMENT_APPROVAL",
    label: "Payment Approval",
    short: "Payment",
    dot: "bg-violet-500",
    pill: "border-violet-200 bg-violet-50 text-violet-700",
    pillDark: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  },
  {
    key: "REJECTED",
    label: "Reject / Not Interest",
    short: "Reject",
    dot: "bg-rose-500",
    pill: "border-rose-200 bg-rose-50 text-rose-700",
    pillDark: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  },
];

const PILL_BY_KEY = new Map(MY_LEADS_STATUS_PILLS.map((p) => [p.key, p]));

export function statusPill(key: string | null | undefined): MyLeadsStatusPill | null {
  return PILL_BY_KEY.get(String(key ?? "").toUpperCase() as MyLeadsStatusKey) ?? null;
}

/** Human label for any stored status value (falls back to Title Case). */
export function statusLabel(key: string | null | undefined): string {
  const k = String(key ?? "").trim();
  if (!k) return "—";
  const known = statusPill(k);
  if (known) return known.label;
  return k
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Statuses that can be submitted straight from a quick form (Focus Dialer /
 * bottom sheet / drawer) — everything EXCEPT Payment Approval, which needs a
 * payment screenshot and is therefore only offered in the full detail view.
 */
export const QUICK_STATUS_KEYS: MyLeadsStatusKey[] = [
  "PENDING",
  "IN_PROGRESS",
  "CALLBACK",
  "NO_RESPONSE",
  "REJECTED",
];

/* ------------------------------------------------------------------ */
/* Call outcome                                                        */
/* ------------------------------------------------------------------ */

export const CALL_OUTCOMES = [
  "Connected",
  "No Answer",
  "Switched Off",
  "Busy",
  "Wrong Number",
  "Not Dialed",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export function isCallOutcome(value: unknown): value is CallOutcome {
  return typeof value === "string" && (CALL_OUTCOMES as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------ */
/* The 15 lead fields                                                  */
/* ------------------------------------------------------------------ */

export type LeadFieldKind = "text" | "link" | "phone" | "rating" | "reviews" | "money" | "status";

export type LeadFieldSpec = {
  /** Stable id (also used as the React key). */
  id: number;
  label: string;
  short: string;
  kind: LeadFieldKind;
  /**
   * Candidate source keys, in priority order. The first non-empty value wins,
   * so the same renderer works for the permission-projected API payload
   * (snake_case: lead_code, city_keyword…) and the raw row (camelCase).
   */
  keys: string[];
  /** Field-policy keys (Admin → Field Visibility) that govern this field. */
  policyKeys?: string[];
  hint?: string;
};

/**
 * ALL 15 agent-facing fields, in the order requested by the workspace spec.
 * Nothing is ever conditionally removed from this list: an empty value renders
 * as an em-dash so an agent always sees the same 15 rows.
 */
export const LEAD_15_FIELDS: LeadFieldSpec[] = [
  { id: 1, label: "Lead Code / Serial No", short: "Lead #", kind: "text", keys: ["lead_code", "leadCode"] },
  { id: 2, label: "City Keyword", short: "City", kind: "text", keys: ["city_keyword", "cityKeyword", "city"], policyKeys: ["city_keyword"] },
  { id: 3, label: "Gmap Link", short: "Map", kind: "link", keys: ["gmap_link", "gmapLink"], policyKeys: ["gmap_link"] },
  { id: 4, label: "Title / Business Name", short: "Business", kind: "text", keys: ["title", "business_name", "businessName"], policyKeys: ["business_name"] },
  { id: 5, label: "Rating", short: "Rating", kind: "rating", keys: ["rating"], policyKeys: ["rating"] },
  { id: 6, label: "Reviews", short: "Reviews", kind: "reviews", keys: ["reviews_count", "reviewsCount", "reviews"], policyKeys: ["reviews_count"] },
  { id: 7, label: "Niche / Category", short: "Niche", kind: "text", keys: ["niche_category", "category_name", "nicheName", "niche"], policyKeys: ["niche_category"] },
  { id: 8, label: "Opens at", short: "Opens", kind: "text", keys: ["opens_at", "opensAt"], policyKeys: ["opens_at"] },
  { id: 9, label: "Mobile NO", short: "Mobile", kind: "phone", keys: ["phone", "mobile_no", "phone_e164", "phone_normalized", "dialTarget"], policyKeys: ["phone"] },
  { id: 10, label: "Website Status", short: "Web status", kind: "text", keys: ["website_status", "websiteStatus"], policyKeys: ["website_status"] },
  { id: 11, label: "Website", short: "Website", kind: "link", keys: ["website", "website_url", "websiteUrl"], policyKeys: ["website_url"] },
  { id: 12, label: "Status Service", short: "Service", kind: "text", keys: ["status_service", "statusService"], policyKeys: ["service_status"] },
  { id: 13, label: "Call Status", short: "Call status", kind: "text", keys: ["call_status", "callStatus", "call_outcome", "callOutcome"], policyKeys: ["call_status"] },
  { id: 14, label: "Lead Status", short: "Lead status", kind: "status", keys: ["lead_status", "leadStatus", "pipeline_status", "pipelineStatus", "status"] },
  { id: 15, label: "Lead Close Amount", short: "Close ₹", kind: "money", keys: ["lead_close_amount", "deal_amount", "dealAmount", "leadCloseAmount"] },
];

const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** First non-empty candidate value, stringified — or null. */
export function rawFieldValue(lead: Record<string, unknown>, spec: LeadFieldSpec): string | null {
  for (const key of spec.keys) {
    if (key in lead && !isBlank(lead[key])) return String(lead[key]).trim();
  }
  return null;
}

/** True when the Admin's field-visibility matrix hides every key of this field. */
export function isFieldHidden(lead: Record<string, unknown>, spec: LeadFieldSpec, policy?: Record<string, string>): boolean {
  if (!policy) return false;
  const keys = spec.policyKeys ?? [];
  if (keys.length === 0) return false;
  return keys.every((k) => policy[k] === "HIDDEN") && !(spec.keys.some((k) => !isBlank(lead[k])));
}

export function isFieldMasked(spec: LeadFieldSpec, policy?: Record<string, string>): boolean {
  if (!policy) return false;
  return (spec.policyKeys ?? []).some((k) => policy[k] === "MASKED");
}

/** `₹1,25,000` style INR formatting; returns null when there is no amount. */
export function formatInr(value: unknown): string | null {
  if (isBlank(value)) return null;
  const n = Number(String(value).replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(n)) return null;
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/**
 * Renders one field for display. ALWAYS returns a string —
 * `—` when empty, masked (`•••••• ••01`) / hidden ("Restricted") otherwise.
 */
export function fieldDisplay(
  lead: Record<string, unknown>,
  spec: LeadFieldSpec,
  policy?: Record<string, string>,
): { text: string; href: string | null; masked: boolean; hidden: boolean; empty: boolean } {
  const raw = rawFieldValue(lead, spec);
  const hidden = !raw && isFieldHidden(lead, spec, policy);
  if (hidden) return { text: "Restricted", href: null, masked: false, hidden: true, empty: true };
  if (!raw) return { text: "—", href: null, masked: false, hidden: false, empty: true };
  const masked = isFieldMasked(spec, policy) && /^[•*]/.test(raw);

  if (spec.kind === "money") {
    return { text: formatInr(raw) ?? raw, href: null, masked, hidden: false, empty: false };
  }
  if (spec.kind === "link" && !masked) {
    const looksLikeUrl = /^(https?:\/\/|www\.)/i.test(raw) || /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(raw);
    const href = looksLikeUrl ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : null;
    return { text: raw, href, masked: false, hidden: false, empty: false };
  }
  if (spec.kind === "reviews") {
    const competitor = lead["competitor_reviews"] ?? lead["competitorReviews"] ?? lead["competitor_reviews_count"];
    const compName = lead["competitor_name"] ?? lead["competitorName"];
    const suffix = isBlank(competitor)
      ? ""
      : ` vs ${String(competitor)}${isBlank(compName) ? " (competitor)" : ` (${String(compName)})`}`;
    return { text: `${raw}${suffix}`, href: null, masked, hidden: false, empty: false };
  }
  if (spec.kind === "rating") {
    const n = Number(raw);
    return { text: Number.isFinite(n) ? n.toFixed(1) : raw, href: null, masked, hidden: false, empty: false };
  }
  if (spec.kind === "status") {
    return { text: statusLabel(raw), href: null, masked: false, hidden: false, empty: false };
  }
  return { text: raw, href: null, masked, hidden: false, empty: false };
}

/** Row summary helper used by layouts (keeps every layout's header identical). */
export function leadHeadline(lead: Record<string, unknown>): string {
  const title = rawFieldValue(lead, LEAD_15_FIELDS[3]!);
  if (title) return title;
  const code = rawFieldValue(lead, LEAD_15_FIELDS[0]!);
  return code ?? `Lead #${String(lead.id ?? "")}`;
}
