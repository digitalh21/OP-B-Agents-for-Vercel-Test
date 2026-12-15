/**
 * Client-safe constants and types for the "Research and Assign to SYS" workflow.
 *
 * Deliberately dependency-free: the workspace component is a client component,
 * and importing these from `@/lib/research-leads` would drag `@/db` (and with it
 * the Node-only `pg` driver: dns/fs/net) into the browser bundle. Server code
 * re-exports from here so there is still exactly one source of truth.
 */

export const RESEARCH_STATUSES = [
  "FRESH",
  "PENDING",
  "RESEARCHED",
  "RETURNED",
  "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS",
  "VERIFIED",
  "READY_TO_ASSIGN",
  "LOST_LEAD",
  "SENT",
] as const;
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];

/** The status a freshly uploaded / CSV-imported lead carries. */
export const RESEARCH_STATUS_NEW = "FRESH" as const;

/** Display copy — pills stay short, dropdowns use the full name. */
export const RESEARCH_STATUS_LABEL: Record<(typeof RESEARCH_STATUSES)[number], string> = {
  FRESH: "Fresh Upload",
  PENDING: "Pending Research",
  RESEARCHED: "Researched",
  RETURNED: "Returned to Research",
  RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS: "Return To Research And Assign To SYS",
  VERIFIED: "Verified Lead",
  READY_TO_ASSIGN: "Ready To Assign",
  LOST_LEAD: "Lost Lead",
  SENT: "Assigned to Agent",
};

/** Normalizes any DB or API research_status alias into canonical ResearchStatus. */
export function normalizeResearchStatus(status: string | null | undefined): ResearchStatus {
  const s = (status ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (s === "FRESH_UPLOAD" || s === "FRESH") return "FRESH";
  if (s === "PENDING") return "PENDING";
  if (s === "RESEARCHED") return "RESEARCHED";
  if (s === "RETURNED" || s === "RETURNED_TO_RESEARCH") return "RETURNED";
  if (s === "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS") return "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS";
  if (s === "VERIFIED" || s === "VERIFIED_LEAD") return "VERIFIED";
  if (s === "READY_TO_ASSIGN" || s === "READY") return "READY_TO_ASSIGN";
  if (s === "LOST_LEAD" || s === "LOST" || s === "LOST_RETURNED_TO_POOL") return "LOST_LEAD";
  if (s === "SENT" || s === "ASSIGNED") return "SENT";
  return "FRESH";
}

/** Tab 1: `Fresh Upload Leads` */
export function isFreshResearchStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toUpperCase();
  return s === "FRESH" || s === "FRESH_UPLOAD" || s === "PENDING" || s === "RESEARCHED" || s === "";
}

/** Tab 2: `Return to Research and Assign to SYS` */
export function isReturnedResearchStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toUpperCase();
  return s === "RETURNED" || s === "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS" || s === "RETURNED_TO_RESEARCH";
}

/** Tab 3: `Verified Leads` */
export function isVerifiedResearchStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toUpperCase();
  return s === "VERIFIED" || s === "VERIFIED_LEAD";
}

/** Tab 4: `Ready To Assign` */
export function isReadyToAssignResearchStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toUpperCase();
  return s === "READY_TO_ASSIGN" || s === "READY";
}

/** Tab 5: `Lost Leads` */
export function isLostResearchStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toUpperCase();
  return s === "LOST_LEAD" || s === "LOST";
}

export const RESEARCH_SOURCES = ["MANUAL", "CSV", "FIND_LEAD"] as const;
export type ResearchSource = (typeof RESEARCH_SOURCES)[number];

/** The 18 promoted columns, in the exact order the spec lists them. */
export const LEAD_COLUMNS = [
  "lead_code",
  "city_keyword",
  "gmap_link",
  "title",
  "rating",
  "reviews",
  "niche_or_category",
  "opens_at",
  "mobile_no",
  "website_status",
  "website",
  "status_service",
  "call_status",
  "lead_status",
  "lead_close_amount",
  "assigned_agent_id",
  "created_at",
] as const;

/** Business fields a researcher may inspect/edit before sending to Verified Leads / Ready To Assign. */
export const EDITABLE_FIELDS = [
  "city_keyword",
  "gmap_link",
  "title",
  "rating",
  "reviews",
  "niche_or_category",
  "opens_at",
  "mobile_no",
  "website_status",
  "website",
  "status_service",
] as const;
