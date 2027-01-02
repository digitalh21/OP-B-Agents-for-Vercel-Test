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
  badge?: "approvals" | "submissions" | "tickets" | "notifications";
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "grid", roles: ["ADMIN", "HR", "MANAGER", "AGENT"] },
  { href: "/agent", label: "My Leads", icon: "phone", roles: ["AGENT"] },
  // Consolidated 3-tab hub (Research & Assign to SYS · Lead Sheet · Lead Pipeline).
  // The old standalone /research and /pipeline links are tabs inside this page now.
  { href: "/lead-sheet", label: "Lead Management", icon: "table", roles: ["ADMIN", "HR", "MANAGER", "AGENT"] },
  { href: "/agent/earnings", label: "Earnings", icon: "wallet", roles: ["AGENT"] },
  { href: "/agent/profile", label: "Profile & KYC", icon: "id-card", roles: ["AGENT"] },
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
  // ---- Announcement Management (3-tab hub): Banners & Popups · Notifications ·
  // File Manager. Sits exactly where the old "Agents & HR" item lived; the three
  // standalone sidebar links are gone. Agents keep it when their role can open
  // the Notifications tab (the other two tabs stay staff-only, as before).
  { href: "/announcements", label: "Announcement Management", icon: "megaphone", roles: ["ADMIN", "HR", "MANAGER", "AGENT"], badge: "notifications" },
  // ---- Agents & HR & Automation (2-tab hub): Agents & HR · Automation / Cron.
  // Takes the exact slot of the former "Agents & HR" entry.
  { href: "/agents", label: "Agents & HR & Automation", icon: "users", roles: ["ADMIN", "HR", "MANAGER"] },
  { href: "/settings", label: "Admin Control Panel", icon: "settings", roles: ["ADMIN", "HR", "MANAGER"] },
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

/**
 * The Lead Management hub aggregates three routes, each with its OWN row in the
 * Role Menu & Route Visibility Matrix:
 *   /research   → Research & Assign to SYS tab
 *   /lead-sheet → Lead Sheet tab (also the hub's own route)
 *   /pipeline   → Lead Pipeline tab
 *
 * A role may therefore be granted the hub through ANY of the three rows. This
 * helper is the single check used by the sidebar, the page guard and the client
 * route guard so nothing can disagree.
 */
export const LEAD_MANAGEMENT_TABS = [
  { key: "research", href: "/research", label: "Research & Assign to SYS" },
  { key: "sheet", href: "/lead-sheet", label: "Lead Sheet" },
  { key: "pipeline", href: "/pipeline", label: "Lead Pipeline" },
] as const;

/** The hub's own matrix row (replaces the old top-level "Lead Sheet" row). */
export const LEAD_MANAGEMENT_HUB_HREF = "/lead-management";

/**
 * Can this role open the Lead Management hub?
 *
 * True when the role may open the hub row itself OR any of the three tab rows,
 * so a role granted only "Research & Assign to SYS" still gets the menu item
 * (with just that tab) — and a role granted nothing gets neither the menu item
 * nor the page.
 */
export function canSeeLeadManagement(role: Role | string, visibility?: MenuVisibility | null): boolean {
  const r = String(role);
  // At least ONE tab must be open — that is what makes the menu item useful
  // (a hub with zero tabs would be a dead click).
  return LEAD_MANAGEMENT_TABS.some((t) => canSeeMenu(t.href, r, visibility));
}

/**
 * Is the hub itself reachable (for the page guard)? True when a tab is open OR
 * the dedicated `lead-management` matrix row is granted — in which case the page
 * renders an explanatory "no tabs enabled" panel instead of a redirect.
 */
export function canSeeLeadManagementHub(role: Role | string, visibility?: MenuVisibility | null): boolean {
  const r = String(role);
  if (canSeeLeadManagement(r, visibility)) return true;
  return canSeeMenu(LEAD_MANAGEMENT_HUB_HREF, r, visibility);
}

/**
 * Announcement Management — a 3-tab hub (Banners & Popups · Notifications ·
 * File Manager). Each tab keeps its OWN row in the Role Menu Visibility Matrix,
 * so per-role access is preserved exactly as it was when they were standalone
 * menus: `broadcasts` and `files` are staff-only, `notifications` is everyone.
 */
export const ANNOUNCEMENT_TABS = [
  { key: "banners", href: "/broadcasts", label: "Banners & Popups", staffOnly: true },
  { key: "notifications", href: "/notifications", label: "Notifications", staffOnly: false },
  { key: "files", href: "/files", label: "File Manager", staffOnly: true },
  { key: "ribbon", href: "/broadcasts", label: "Ribbon Display", staffOnly: true },
] as const;

/** The hub's own matrix row / route. */
export const ANNOUNCEMENT_HUB_HREF = "/announcements";

/** Visible when ANY of the three tab rows is open for the role. */
export function canSeeAnnouncementManagement(role: Role | string, visibility?: MenuVisibility | null): boolean {
  const r = String(role);
  return ANNOUNCEMENT_TABS.some((t) => canSeeMenu(t.href, r, visibility));
}

/** Page guard: a tab is open OR the hub row itself was granted. */
export function canSeeAnnouncementHub(role: Role | string, visibility?: MenuVisibility | null): boolean {
  const r = String(role);
  return canSeeAnnouncementManagement(r, visibility) || canSeeMenu(ANNOUNCEMENT_HUB_HREF, r, visibility);
}

/**
 * Agents & HR & Automation — a 2-tab hub (Agents & HR · Automation / Cron).
 * `/agents` stays the hub's route so every existing `/agents?tab=…` link and the
 * /commission, /agent-slabs, /audit-logs and /niches redirects keep working: the
 * inner Team-hub tabs are recognised as "Agents & HR tab + inner tab".
 * The hub's own matrix row uses the separate `/agents-hub` href so it can never
 * shadow the `agents` tab row in path→menu matching.
 */
export const AGENTS_HUB_TABS = [
  { key: "agents-hr", href: "/agents", label: "Agents & HR" },
  { key: "automation", href: "/automation", label: "Automation / Cron" },
] as const;

export const AGENTS_HUB_HREF = "/agents-hub";

/** Visible when either tab row (agents · automation) is open for the role. */
export function canSeeAgentsHub(role: Role | string, visibility?: MenuVisibility | null): boolean {
  const r = String(role);
  return AGENTS_HUB_TABS.some((t) => canSeeMenu(t.href, r, visibility));
}

/** Page guard: a tab is open OR the hub row itself was granted. */
export function canSeeAgentsHubPage(role: Role | string, visibility?: MenuVisibility | null): boolean {
  const r = String(role);
  return canSeeAgentsHub(r, visibility) || canSeeMenu(AGENTS_HUB_HREF, r, visibility);
}

export function navForRole(
  role: Role,
  opts?: { menuVisibility?: MenuVisibility | null },
) {
  const r = normalizeRole(role) as Role;
  const vis = opts?.menuVisibility;
  return NAV_ITEMS.filter((item) => {
    // The static list is the outer maximum — a dynamic gate can only narrow it.
    if (!item.roles.includes(r)) return false;
    // Consolidated hubs: visible when ANY of their tabs is allowed.
    if (item.href === "/lead-sheet") return canSeeLeadManagement(r, vis);
    if (item.href === ANNOUNCEMENT_HUB_HREF) return canSeeAnnouncementManagement(r, vis);
    if (item.href === "/agents") return canSeeAgentsHub(r, vis);
    // Role Menu Visibility Matrix (Admin Control Panel) is the SINGLE source of
    // truth for every gated menu. ADMIN always passes.
    if (!canSeeMenu(item.href, r, vis)) return false;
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
