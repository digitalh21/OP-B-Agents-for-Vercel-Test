/**
 * Client-safe constants and types for the "Research and Assign to SYS" workflow.
 *
 * Deliberately dependency-free: the workspace component is a client component,
 * and importing these from `@/lib/research-leads` would drag `@/db` (and with it
 * the Node-only `pg` driver: dns/fs/net) into the browser bundle. Server code
 * re-exports from here so there is still exactly one source of truth.
 */

/** The research queue has exactly four statuses — anything else is a bug. */
export const RESEARCH_STATUSES = ["PENDING", "RESEARCHED", "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS", "SENT"] as const;
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];

/** The status a freshly uploaded / CSV-imported lead always carries. */
export const RESEARCH_STATUS_NEW = "PENDING" as const;
/** Display copy — pills stay short, dropdowns use the full name. */
export const RESEARCH_STATUS_LABEL: Record<(typeof RESEARCH_STATUSES)[number], string> = {
  PENDING: "Pending",
  RESEARCHED: "Researched",
  RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS: "Return To Research And Assign To SYS",
  SENT: "Sent",
};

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

/** Business fields a researcher may inspect/edit before sending to SYS. */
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
