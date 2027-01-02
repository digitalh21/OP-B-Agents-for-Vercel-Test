/**
 * Org hierarchy model — Super Admin / Admin → Manager → Team Lead → Agent.
 *
 * Two columns drive it in Supabase:
 *   profiles.role       SUPER_ADMIN | ADMIN | MANAGER | TEAM_LEAD | HR | AGENT
 *   profiles.reports_to the person this profile reports to (uuid)
 *
 * `users.role` remains the app's coarse permission role (ADMIN/HR/MANAGER/AGENT),
 * so the two never fight: the profile value refines it (TEAM_LEAD is a MANAGER
 * permission-wise, SUPER_ADMIN is an ADMIN). The legacy `users.reporting_to_id`
 * / `users.org_level` columns are kept in sync as a fallback.
 *
 * Pure + dependency-free so the server API, the Edge routes, the client tree and
 * the agent portal all share one definition.
 */
import { parseOrgVisibility, type OrgVisibility } from "@/lib/nav-layout";

export type OrgLevel = "admin" | "manager" | "teamLead" | "hr" | "agent";
export type Position = "SUPER_ADMIN" | "ADMIN" | "MANAGER" | "TEAM_LEAD" | "HR" | "AGENT";

export const ORG_LEVEL_ORDER: OrgLevel[] = ["admin", "manager", "teamLead", "hr", "agent"];

export const ORG_LEVEL_META: Record<OrgLevel, { label: string; className: string; ring: string }> = {
  admin: { label: "Super Admin", className: "border-violet-300 bg-violet-50 text-violet-800", ring: "ring-2 ring-violet-500" },
  manager: { label: "Sales Manager", className: "border-blue-300 bg-blue-50 text-blue-800", ring: "ring-2 ring-blue-500" },
  teamLead: { label: "Team Lead", className: "border-amber-300 bg-amber-50 text-amber-800", ring: "ring-2 ring-amber-500" },
  hr: { label: "HR Manager", className: "border-slate-300 bg-slate-50 text-slate-700", ring: "ring-2 ring-slate-400" },
  agent: { label: "Agent", className: "border-teal-300 bg-teal-50 text-teal-800", ring: "ring-2 ring-teal-500" },
};

export type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  orgLevel: string | null;
  reportingToId: string | null;
  isActive: boolean;
};

export function levelOf(person: { role: string; orgLevel?: string | null }): OrgLevel {
  const refined = (person.orgLevel ?? "").toUpperCase();
  if (person.role === "ADMIN" || refined === "SUPER_ADMIN") return "admin";
  if (person.role === "MANAGER") return refined === "TEAM_LEAD" ? "teamLead" : "manager";
  if (person.role === "HR") return "hr";
  return "agent";
}

/** The stored values for a chosen position — app role, refinement and profile role. */
export function positionToFields(position: Position): { role: string; orgLevel: string | null; profileRole: Position } {
  switch (position) {
    case "SUPER_ADMIN":
      return { role: "ADMIN", orgLevel: "SUPER_ADMIN", profileRole: position };
    case "ADMIN":
      return { role: "ADMIN", orgLevel: "ADMIN", profileRole: position };
    case "MANAGER":
      return { role: "MANAGER", orgLevel: "MANAGER", profileRole: position };
    case "TEAM_LEAD":
      return { role: "MANAGER", orgLevel: "TEAM_LEAD", profileRole: position };
    case "HR":
      return { role: "HR", orgLevel: null, profileRole: position };
    default:
      return { role: "AGENT", orgLevel: null, profileRole: "AGENT" };
  }
}

export function positionOf(person: { role: string; orgLevel?: string | null }): Position {
  const refined = (person.orgLevel ?? "").toUpperCase();
  if (person.role === "ADMIN") return "SUPER_ADMIN";
  if (person.role === "MANAGER") return refined === "TEAM_LEAD" ? "TEAM_LEAD" : "MANAGER";
  if (person.role === "HR") return "HR";
  return "AGENT";
}

export const POSITION_LABELS: Record<Position, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Super Admin",
  MANAGER: "Sales Manager",
  TEAM_LEAD: "Team Lead",
  HR: "HR Manager",
  AGENT: "Agent",
};

/** Reporting pairs the tree allows (drag-and-drop and the dropdown both use this).
 *  Enforced hierarchy: Super Admin > Sales Manager > HR Manager > Team Lead > Agent
 */
const ALLOWED_PARENT: Record<OrgLevel, OrgLevel[]> = {
  agent: ["teamLead"],
  teamLead: ["hr", "manager", "admin"],
  hr: ["manager", "admin"],
  manager: ["admin"],
  admin: [],
};

export function canReportTo(child: OrgLevel, parent: OrgLevel): boolean {
  return ALLOWED_PARENT[child].includes(parent);
}

/** Everyone who may appear in a given person's "reports to" dropdown. */
export function validManagersFor(person: Person, people: Person[]): Person[] {
  const level = levelOf(person);
  return people.filter((p) => p.id !== person.id && p.isActive && canReportTo(level, levelOf(p)));
}

/** True when assigning `parentId` to `personId` would create a loop. */
export function wouldCycle(personId: string, parentId: string | null, people: Person[]): boolean {
  if (!parentId) return false;
  if (parentId === personId) return true;
  const byId = new Map(people.map((p) => [p.id, p]));
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === personId) return true;
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.reportingToId ?? null;
  }
  return false;
}

export type ReportingChain = { admin: Person | null; manager: Person | null; teamLead: Person | null };

/**
 * The visible reporting line for a person, honouring the Admin's Profile
 * Visibility Settings. A hidden level is removed entirely (name AND role), so
 * nothing leaks through the label.
 */
export function visibleReportingChain(people: Person[], subjectId: string, visibility: OrgVisibility): ReportingChain {
  const byId = new Map(people.map((p) => [p.id, p]));
  const chain: ReportingChain = { admin: null, manager: null, teamLead: null };
  const seen = new Set<string>([subjectId]);
  let cursor = byId.get(subjectId)?.reportingToId ?? null;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const person = byId.get(cursor);
    if (!person) break;
    const level = levelOf(person);
    if (level === "admin" && !chain.admin) chain.admin = person;
    else if (level === "manager" && !chain.manager) chain.manager = person;
    else if (level === "teamLead" && !chain.teamLead) chain.teamLead = person;
    cursor = person.reportingToId;
  }
  return {
    admin: visibility.admin ? chain.admin : null,
    manager: visibility.manager ? chain.manager : null,
    teamLead: visibility.teamLead ? chain.teamLead : null,
  };
}

export type OrgTreeNode = Person & { level: OrgLevel; children: OrgTreeNode[] };

/** Builds the mind-map tree, rooting at every Admin (plus unassigned people). */
export function buildOrgTree(people: Person[]): { roots: OrgTreeNode[]; unassigned: Person[] } {
  const nodes = new Map<string, OrgTreeNode>();
  for (const p of people) nodes.set(p.id, { ...p, level: levelOf(p), children: [] });
  const roots: OrgTreeNode[] = [];
  const unassigned: Person[] = [];
  for (const node of nodes.values()) {
    const parent = node.reportingToId ? nodes.get(node.reportingToId) : undefined;
    if (parent && parent.id !== node.id) parent.children.push(node);
    else if (node.level === "admin") roots.push(node);
    else unassigned.push(node);
  }
  const sort = (list: OrgTreeNode[]) => {
    list.sort((a, b) => ORG_LEVEL_ORDER.indexOf(a.level) - ORG_LEVEL_ORDER.indexOf(b.level) || a.name.localeCompare(b.name));
    for (const child of list) sort(child.children);
  };
  sort(roots);
  return { roots, unassigned };
}

export { parseOrgVisibility };
export type { OrgVisibility };
