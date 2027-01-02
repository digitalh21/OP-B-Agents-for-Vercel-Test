/**
 * Team & Payouts hub tab identifiers.
 *
 * Deliberately NOT a "use client" module: the /agents server component needs to
 * validate ?tab= before rendering, and Next.js forbids calling a function that
 * lives in a client module from the server. Both the page and the client hub
 * import from here, so there is one definition.
 */
export type TeamTab =
  | "agents"
  | "compensation"
  | "hierarchy"
  /** Admin Control Panel widget tree (drag & drop tab/widget ordering). */
  | "admin-tree"
  | "pages"
  | "niches"
  | "audit";

/** Exact left-to-right tab order inside /agents (Audit Trail is always last). */
const VALID: readonly TeamTab[] = ["agents", "compensation", "hierarchy", "admin-tree", "pages", "niches", "audit"];

export function isTeamTab(value: unknown): value is TeamTab {
  return typeof value === "string" && (VALID as readonly string[]).includes(value);
}

/** Normalizes an arbitrary ?tab= value, defaulting to the directory tab. */
export function toTeamTab(value: unknown): TeamTab {
  if (value === "commission" || value === "slabs") return "compensation";
  return isTeamTab(value) ? value : "agents";
}
