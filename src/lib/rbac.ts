import { canSeeMenu, normalizeRole, type MenuVisibility } from "@/lib/menu-visibility";
import type { Role } from "./auth";

export const LEAD_STATUSES = [
  "NEW",
  "PENDING",
  "IN_PROGRESS",
  "CALLBACK",
  "NO_RESPONSE",
  "REJECTED",
  "PAYMENT_APPROVAL",
  "CLOSED",
  "ARCHIVED",
  "LOST",
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const AGENT_FILTERS = [
  { key: "PENDING", label: "Pending", dot: "bg-cyan-500" },
  { key: "IN_PROGRESS", label: "In Process", dot: "bg-blue-500" },
  { key: "CALLBACK", label: "Call back", dot: "bg-amber-500" },
  { key: "NO_RESPONSE", label: "No Response", dot: "bg-orange-500" },
  { key: "PAYMENT_APPROVAL", label: "Payment Approval", dot: "bg-violet-500" },
  { key: "REJECTED", label: "Reject / Not Interest", dot: "bg-rose-500" },
] as const;

export type PipelineStage = {
  key: string;
  label: string;
  staffOnly: boolean;
  virtual: boolean;
};

export const PIPELINE_STAGES: PipelineStage[] = [
  { key: "NEW", label: "New", staffOnly: false, virtual: false },
  { key: "PENDING", label: "Pending", staffOnly: false, virtual: false },
  { key: "IN_PROGRESS", label: "In Process", staffOnly: false, virtual: false },
  { key: "CALLBACK", label: "Call back", staffOnly: false, virtual: false },
  { key: "NO_RESPONSE", label: "No Response", staffOnly: false, virtual: false },
  { key: "REJECTED", label: "Reject / Not Interest", staffOnly: false, virtual: false },
  { key: "PAYMENT_APPROVAL", label: "Payment Approval", staffOnly: false, virtual: false },
  { key: "CLOSED", label: "Closed Won", staffOnly: true, virtual: false },
];

/**
 * Assigned Leads Pipeline (active work owned by an agent).
 */
export const ASSIGNED_STAGES: PipelineStage[] = PIPELINE_STAGES;

/**
 * Deals Won Pipeline: Payment Approval -> Closed Won -> Archived.
 */
export const DEALS_WON_STAGES: PipelineStage[] = [
  { key: "PAYMENT_APPROVAL", label: "Payment Approval", staffOnly: true, virtual: false },
  { key: "CLOSED", label: "Closed Won", staffOnly: true, virtual: false },
  { key: "ARCHIVED", label: "Archived", staffOnly: true, virtual: false },
];

/** Retained empty for legacy compatibility — Pool Leads Pipeline was removed. */
export const UNASSIGNED_STAGES: PipelineStage[] = [];

/** Flat list of every status value used anywhere. */
export const ALL_STATUS_KEYS = [
  "NEW",
  "PENDING",
  "IN_PROGRESS",
  "CALLBACK",
  "NO_RESPONSE",
  "REJECTED",
  "PAYMENT_APPROVAL",
  "CLOSED",
  "LOST",
  "ARCHIVED",
] as const;

export const STAFF_ONLY_STAGES = ["CLOSED", "ARCHIVED"];

export const STATUS_META: Record<string, { label: string; className: string; kanban: string }> = {
  NEW: {
    label: "New",
    className: "bg-slate-100 text-slate-700 border-slate-200",
    kanban: "bg-slate-50 border-slate-300",
  },
  PENDING: {
    label: "Pending",
    className: "bg-cyan-50 text-cyan-700 border-cyan-200",
    kanban: "bg-cyan-50/60 border-cyan-300",
  },
  UNASSIGNED: {
    label: "Ready To Assign",
    className: "bg-zinc-100 text-zinc-600 border-zinc-200",
    kanban: "bg-zinc-50 border-zinc-300",
  },
  IN_PROGRESS: {
    label: "In Process",
    className: "bg-blue-50 text-blue-700 border-blue-200",
    kanban: "bg-blue-50/60 border-blue-300",
  },
  NO_RESPONSE: {
    label: "No Response",
    className: "bg-orange-50 text-orange-700 border-orange-200",
    kanban: "bg-orange-50/60 border-orange-300",
  },
  UNASSIGNED_NO_RESPONSE: {
    label: "No Response",
    className: "bg-orange-50 text-orange-700 border-orange-200",
    kanban: "bg-orange-50/60 border-orange-300",
  },
  UNASSIGNED_REJECTED: {
    label: "Reject / Not Interest",
    className: "bg-rose-50 text-rose-700 border-rose-200",
    kanban: "bg-rose-50/60 border-rose-300",
  },
  LOST: {
    label: "Lost Lead",
    className: "bg-rose-50 text-rose-700 border-rose-300",
    kanban: "bg-rose-50/60 border-rose-300",
  },
  CALLBACK: {
    label: "Callback",
    className: "bg-amber-50 text-amber-700 border-amber-200",
    kanban: "bg-amber-50/60 border-amber-300",
  },
  PAYMENT_APPROVAL: {
    label: "Payment Approval",
    className: "bg-violet-50 text-violet-700 border-violet-200",
    kanban: "bg-violet-50/60 border-violet-300",
  },
  REJECTED: {
    label: "Reject / Not Interest",
    className: "bg-rose-50 text-rose-700 border-rose-200",
    kanban: "bg-rose-50/60 border-rose-300",
  },
  CLOSED: {
    label: "Closed Won",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
    kanban: "bg-emerald-50/60 border-emerald-300",
  },
  ARCHIVED: {
    label: "Archived",
    className: "bg-zinc-100 text-zinc-600 border-zinc-200",
    kanban: "bg-zinc-50 border-zinc-300",
  },
};

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  roles: Role[];
  badge?: "approvals" | "submissions" | "tickets";
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "grid", roles: ["ADMIN", "HR", "MANAGER", "AGENT"] },
  { href: "/agent", label: "My Leads", icon: "phone", roles: ["AGENT"] },
  { href: "/lead-sheet", label: "Leadsheet", icon: "table", roles: ["ADMIN", "HR", "MANAGER", "AGENT"] },
  { href: "/agent/earnings", label: "Earnings", icon: "wallet", roles: ["AGENT"] },
  { href: "/agent/profile", label: "Profile & KYC", icon: "id-card", roles: ["AGENT"] },
  { href: "/research", label: "Research and Assign to SYS", icon: "flask", roles: ["ADMIN", "HR", "MANAGER"] },
  { href: "/pipeline", label: "Lead Pipeline", icon: "kanban", roles: ["ADMIN", "HR", "MANAGER"] },
  { href: "/approvals", label: "Approvals Center", icon: "badge-check", roles: ["ADMIN", "HR", "MANAGER"], badge: "approvals" },
  { href: "/lead-submissions", label: "Lead Submissions", icon: "inbox", roles: ["ADMIN", "HR", "MANAGER"], badge: "submissions" },
  // One entry for the whole Team & Payouts hub. "Commission & Bonus",
  // "Agent Slabs & Quotas", "Org Hierarchy & Tree", "Platform Pages & Menu
  // Manager", "Niche Manager" and "Audit Trail" are all tabs inside /agents;
  // their old routes still work and redirect there.
  //
  // "Support & Requests" is deliberately NOT in the sidebar any more — the desk
  // lives in Lead Submissions -> Support and Request (/lead-submissions?tab=support)
  // and the standalone /tickets route remains reachable by URL.
  { href: "/agents", label: "Agents & HR", icon: "users", roles: ["ADMIN", "HR", "MANAGER"] },
  { href: "/broadcasts", label: "Banners & Popups", icon: "megaphone", roles: ["ADMIN", "HR", "MANAGER"] },
  { href: "/files", label: "File Manager", icon: "folder", roles: ["ADMIN", "HR", "MANAGER"] },
  { href: "/settings", label: "Admin Control Panel", icon: "settings", roles: ["ADMIN", "HR", "MANAGER"] },
  { href: "/automation", label: "Automation / Cron", icon: "timer", roles: ["ADMIN", "HR", "MANAGER"] },
];

/**
 * Can this role see the Niches filter bar (the "All niches" master row plus the
 * per-niche pills) on My Leads and the Leadsheet?
 *
 * Driven by the Admin Control Panel setting `niches_filter_allowed_roles`.
 * `undefined`/`null` means "setting unavailable" and falls back to the
 * Management/Admin default; an EMPTY array is an explicit Admin decision to hide
 * the bar from everyone and is honoured as such. When it returns false the UI
 * hides the bar AND both lead APIs ignore any ?niche= / ?nicheId= parameter, so
 * the user sees every lead assigned to them with no niche filtering — including
 * while an Admin is using Switch as User, because the check runs against the
 * ACTIVE session role.
 */
export const DEFAULT_NICHES_FILTER_ROLES: Role[] = ["ADMIN", "MANAGER"];

export function canSeeNichesFilter(role: Role | string, allowed?: string[] | null): boolean {
  const list = allowed === undefined || allowed === null ? DEFAULT_NICHES_FILTER_ROLES : allowed;
  return (list as string[]).includes(role as string);
}

/** Roles that see the session timer before an Admin changes anything. */
export const DEFAULT_TIMER_ROLES: Role[] = ["ADMIN", "MANAGER", "HR", "AGENT"];

/**
 * Can this role see the live working / session timer, and have their active
 * session time logged? Driven by `timer_enabled_roles`. `undefined`/`null` falls
 * back to the default (everyone); an EMPTY array is an explicit Admin decision to
 * hide it from all roles. Evaluated against the ACTIVE session role, so it also
 * applies while an Admin is using Switch as User.
 */
export function canSeeTimer(role: Role | string, allowed?: string[] | null): boolean {
  const list = allowed === undefined || allowed === null ? DEFAULT_TIMER_ROLES : allowed;
  return (list as string[]).includes(role as string);
}

export function navForRole(
  role: Role,
  opts?: { menuVisibility?: MenuVisibility | null },
) {
  const r = normalizeRole(role) as Role;
  return NAV_ITEMS.filter((item) => {
    // The static list is the outer maximum — a dynamic gate can only narrow it.
    if (!item.roles.includes(r)) return false;
    // Role Menu Visibility Matrix (Admin Control Panel) is the SINGLE source of
    // truth for every gated menu, Leadsheet included. ADMIN always passes.
    if (!canSeeMenu(item.href, r, opts?.menuVisibility)) return false;
    return true;
  });
}

export const DEFAULT_PAGESIZE = 500;
export const MAX_PAGESIZE = 500;

/**
 * Where a role lands after sign-in — and, just as importantly, where an Admin
 * lands after "Switch as User". Returning /dashboard for everyone meant an Admin
 * previewing an AGENT arrived on the staff dashboard instead of that agent's own
 * My Leads console, which is exactly what impersonation is supposed to show.
 */
export function landingRoute(role: Role | string) {
  return role === "AGENT" ? "/agent" : "/dashboard";
}
