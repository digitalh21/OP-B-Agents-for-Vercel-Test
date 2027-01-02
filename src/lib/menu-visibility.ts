/**
 * Role Menu & Route Visibility Matrix.
 *
 * Dependency-free so the server (layout, per-page route guards) and the Admin
 * Control Panel matrix can both import it without pulling `@/db` into the
 * browser bundle.
 *
 * COVERAGE: every page that actually exists under src/app/(app) — the whole
 * sidebar plus the routes that are reachable by URL but not linked in the nav
 * (agent detail, the legacy /dashboard/* aliases). Enumerated from the real
 * filesystem rather than an aspirational list, so the matrix cannot promise to
 * gate a route that does not exist.
 *
 * STORAGE: `system_settings.role_menu_visibility` holds a JSON object mapping a
 * menu id to the roles allowed to see it, e.g.
 *   {"pipeline":["ADMIN","HR"],"audit-logs":["ADMIN"]}
 * A menu ABSENT from the object keeps its built-in default, so only deliberate
 * overrides are stored.
 *
 * ADMIN: toggleable for every menu EXCEPT the Admin Control Panel itself, which
 * is pinned visible for ADMIN. That single pin is what guarantees an Admin can
 * always get back in and undo a mistake — without it, hiding `/settings` from
 * ADMIN would be an unrecoverable lockout.
 */

import { APP_ROLES } from "@/lib/roles";

/** Normalize role aliases so role-name mismatches never cause fallback bugs.
 *  e.g. "telecaller_agent", "TELECALLER-AGENT", "Telecaller Agent" -> "AGENT". */
export function normalizeRole(role: string): string {
  const r = String(role ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s\-]+/g, "_")
    .replace(/__+/g, "_");
  if (r === "TELECALLER_AGENT" || r === "TELECALLERAGENT" || r === "TELE_AGENT" || r === "TELESALES_AGENT" || r === "SALES_AGENT" || r === "TELECALLER") return "AGENT";
  if (r === "SUPER_ADMIN" || r === "SUPERADMIN" || r === "SUPERUSER") return "ADMIN";
  if (r === "TEAM_LEAD" || r === "TEAMLEAD" || r === "SUPERVISOR" || r === "FLOOR_MANAGER") return "MANAGER";
  if (r === "HUMAN_RESOURCES" || r === "HR_MANAGER" || r === "TALENT_ACQUISITION") return "HR";
  return r;
}

/**
 * Canonical alias map for menu keys — Admins (and legacy exports) may reference
 * menus under snake_case names. Unknown keys are dropped, not renamed.
 */
export const MENU_KEY_ALIASES: Record<string, string> = {
  my_leads: "agent", my_lead: "agent", agent_console: "agent", agent_workspace: "agent", leads_queue: "agent",
  pool_leads: "lead-sheet", leadsheet: "lead-sheet", lead_sheet: "lead-sheet", pool: "lead-sheet", master_leads: "lead-sheet",
  "lead-management": "lead-management", lead_management: "lead-management", leadmanagement: "lead-management", lead_hub: "lead-management", leadman: "lead-management",
  wallet: "agent-earnings", my_wallet: "agent-earnings", earnings: "agent-earnings", my_earnings: "agent-earnings", payouts: "agent-earnings", bonus: "agent-earnings", commissions: "commission",
  profile: "agent-profile", my_profile: "agent-profile", id_card: "agent-profile", payout_details: "agent-profile", kyc: "agent-profile",
  my_quotas: "agent-slabs", slabs: "agent-slabs", quota: "agent-slabs", agent_slabs: "agent-slabs", slab: "agent-slabs",
  agents_hr: "agents", team: "agents", agent_directory: "agents", hr: "agents",
  agents_hub: "agents-hub", agents_hr_automation: "agents-hub", announcement_management: "announcements", banners_popups: "broadcasts",
  file_manager: "files",
  kanban: "pipeline", lead_pipeline: "pipeline", pipeline_board: "pipeline", board: "pipeline",
  research_and_assign: "research", research_assign: "research", research_sys: "research", find_leads: "research",
  error_reports: "lead-submissions", lead_errors: "lead-submissions", errors: "lead-submissions",
  lead_error_submissions: "lead-submissions", submissions: "lead-submissions", lead_submission: "lead-submissions", requests: "lead-submissions",
  audit_trail: "audit-logs", audit: "audit-logs", activity_log: "audit-logs", activity_trail: "audit-logs", audit_logs: "audit-logs",
  roadmap: "roadmap", road_map: "roadmap", product_roadmap: "roadmap", feature_requests: "roadmap",
  notifications_page: "notifications", notification_center: "notifications",
  sap: "sap", sops: "sap", rules: "sap", regulations: "sap", policy: "sap", policies: "sap",
  admin_control: "settings", control_panel: "settings", admin_settings: "settings", system_control: "settings", system_settings: "settings",
  banners: "broadcasts", popups: "broadcasts", push_notifications: "broadcasts",
  support: "tickets", support_tickets: "tickets", helpdesk: "tickets", complaints: "tickets",
  files_manager: "files", media: "videos", video: "videos",
  automation_cron: "automation", cron: "automation", system_automation: "automation",
  niche_manager: "niches", niches_admin: "niches", niche: "niches",
  dashboard_admin: "dashboard-admin", dashboard_agent: "dashboard-agent", dashboard_approvals: "dashboard-approvals",
  dashboard_broadcasts: "dashboard-broadcasts", dashboard_profile: "dashboard-profile", dashboard_tickets: "dashboard-tickets",
  chat: "dashboard", overview: "dashboard", home: "dashboard",
};

export function MENU_KEY_CANONICAL(key: string): string {
  const k = String(key ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return MENU_KEY_ALIASES[k] ?? k;
}

export type MenuGroup = "Overview" | "Agent workspace" | "Leads" | "Team & payouts" | "Operations" | "Administration";

export type MenuEntry = {
  id: string;
  label: string;
  /** real route; entries ending in /* match that prefix */
  href: string;
  group: MenuGroup;
  /** roles that see it before any Admin override */
  defaultRoles: string[];
  /** always visible for ADMIN regardless of the stored matrix */
  pinnedForAdmin?: boolean;
  hint?: string;
};

const STAFF = ["ADMIN", "HR", "MANAGER"];
const EVERYONE = ["ADMIN", "HR", "MANAGER", "AGENT"];
const AGENT_ONLY = ["AGENT"];

export const MENU_MATRIX: MenuEntry[] = [
  /* ---------------- Overview ---------------- */
  { id: "dashboard", label: "Dashboard", href: "/dashboard", group: "Overview", defaultRoles: EVERYONE },

  /* ---------------- Agent workspace ---------------- */
  {
    id: "agent",
    label: "My Leads",
    href: "/agent",
    group: "Agent workspace",
    defaultRoles: AGENT_ONLY,
    hint: "The agent's primary lead workspace and dialer.",
  },
  {
    id: "agent-earnings",
    label: "My Wallet & Earnings",
    href: "/agent/earnings",
    group: "Agent workspace",
    defaultRoles: AGENT_ONLY,
    hint: "Commissions, bonuses, slab ladder and withdrawal requests.",
  },
  {
    id: "agent-profile",
    label: "My Profile",
    href: "/agent/profile",
    group: "Agent workspace",
    defaultRoles: AGENT_ONLY,
    hint: "Personal details, Contact Numbers, KYC, Qualification, Bank & UPI payout details and the Digital ID Card all live on this one page.",
  },

  /* ---------------- Leads ---------------- */
  // ---- Lead Management: ONE hub row + one row per tab -------------------
  // The hub row (id `lead-management`) replaces "Lead Sheet" as the top-level
  // menu entry. Each tab keeps its own row so per-role access is preserved:
  //   /research   → Research & Assign to SYS
  //   /lead-sheet → Lead Sheet
  //   /pipeline   → Lead Pipeline
  {
    id: "lead-management",
    label: "Lead Management",
    href: "/lead-management",
    group: "Leads",
    defaultRoles: STAFF,
    hint: "Consolidated 3-tab hub (Research & Assign to SYS · Lead Sheet · Lead Pipeline). Shown when the role can open this row OR any of the three tab rows below; each tab is then gated by its own row.",
  },
  {
    id: "research",
    label: "Lead Management · Research & Assign to SYS",
    href: "/research",
    group: "Leads",
    defaultRoles: STAFF,
    hint: "Tab 1 of Lead Management: research staging and assignment to agents (staff only).",
  },
  {
    id: "lead-sheet",
    label: "Lead Management · Lead Sheet",
    href: "/lead-sheet",
    group: "Leads",
    defaultRoles: ["ADMIN", "MANAGER"],
    hint: "Tab 2 of Lead Management: the master lead spreadsheet. The Open Pool (unassigned) view is the “Pool” filter inside this tab. Also governed by “Leadsheet access by role”.",
  },
  {
    id: "pipeline",
    label: "Lead Management · Lead Pipeline",
    href: "/pipeline",
    group: "Leads",
    defaultRoles: STAFF,
    hint: "Tab 3 of Lead Management: the Kanban board / data-table pipeline (staff only).",
  },
  {
    id: "lead-submissions",
    label: "Lead Submissions",
    href: "/lead-submissions",
    group: "Leads",
    defaultRoles: STAFF,
    hint: "Six colour-coded request queues: Corrections, Lead Requests, Replace Leads, History Access, Lead Error Submissions and Support and Request. The old /lead-errors route redirects into its tab.",
  },

  /* ---------------- Team & payouts ---------------- */
  // ---- Agents & HR & Automation: ONE hub row + one row per tab -----------
  // The hub row (id `agents-hub`) replaces "Agents & HR" as the top-level menu
  // entry. Its href is `/agents-hub` (an alias route) so it can never shadow the
  // `agents` tab row below when a path is matched back to a menu.
  {
    id: "agents-hub",
    label: "Agents & HR & Automation",
    href: "/agents-hub",
    group: "Team & payouts",
    defaultRoles: STAFF,
    hint: "Consolidated 2-tab hub (Agents & HR · Automation / Cron). Shown when the role can open this row OR either tab row below; each tab is then gated by its own row.",
  },
  {
    id: "agents",
    label: "Agents & HR & Automation · Agents & HR",
    href: "/agents",
    group: "Team & payouts",
    defaultRoles: STAFF,
    hint: "Tab 1 of Agents & HR & Automation: team directory, Commission & Bonus, Org Hierarchy, Platform Pages, Niche Manager and Audit Trail.",
  },
  {
    id: "agent-detail",
    label: "Agent Full Profile (mirror view)",
    href: "/agents/*",
    group: "Team & payouts",
    defaultRoles: STAFF,
    hint: "The per-agent mirror profile opened from the directory.",
  },
  { id: "commission", label: "Commission & Bonus", href: "/commission", group: "Team & payouts", defaultRoles: STAFF },
  { id: "agent-slabs", label: "Agent Slabs & Quotas", href: "/agent-slabs", group: "Team & payouts", defaultRoles: STAFF },
  { id: "approvals", label: "Approvals & KYC", href: "/approvals", group: "Team & payouts", defaultRoles: STAFF },
  { id: "niches", label: "Niche Manager", href: "/niches", group: "Team & payouts", defaultRoles: STAFF },

  /* ---------------- Operations ---------------- */
  // ---- Announcement Management: ONE hub row + one row per tab ------------
  // The hub row replaces the three standalone menu entries (Banners & Popups,
  // Notifications, File Manager) with a 3-tab hub. Each tab keeps its own row so
  // per-role access is exactly what it was before the consolidation.
  {
    id: "announcements",
    label: "Announcement Management",
    href: "/announcements",
    group: "Operations",
    defaultRoles: STAFF,
    hint: "Consolidated 3-tab hub (Banners & Popups · Notifications · File Manager). Shown when the role can open this row OR any of the three tab rows below; each tab is then gated by its own row.",
  },
  { id: "broadcasts", label: "Announcement Management · Banners & Popups", href: "/broadcasts", group: "Operations", defaultRoles: STAFF, hint: "Tab 1 of Announcement Management: broadcasts, templates, scheduled & drip (staff only)." },
  { id: "notifications", label: "Announcement Management · Notifications", href: "/notifications", group: "Operations", defaultRoles: EVERYONE, hint: "Tab 2 of Announcement Management: all notifications with Seen / Not seen tracking, plus the personal Settings tab." },
  { id: "tickets", label: "Support Tickets", href: "/tickets", group: "Operations", defaultRoles: EVERYONE },
  { id: "files", label: "Announcement Management · File Manager", href: "/files", group: "Operations", defaultRoles: STAFF, hint: "Tab 3 of Announcement Management: uploaded proofs, screenshots and documents (staff only)." },
  { id: "videos", label: "Videos", href: "/videos", group: "Operations", defaultRoles: STAFF },
  { id: "audit-logs", label: "Activity & Audit Trail", href: "/audit-logs", group: "Operations", defaultRoles: STAFF },
  { id: "automation", label: "Agents & HR & Automation · Automation / Cron", href: "/automation", group: "Operations", defaultRoles: STAFF, hint: "Tab 2 of Agents & HR & Automation: scheduled cleanup, auto-assignment and sync runs." },
  { id: "roadmap", label: "Roadmap", href: "/roadmap", group: "Operations", defaultRoles: EVERYONE, hint: "Product roadmap and feature requests (Planned / Under Development / Completed)." },
  { id: "sap", label: "SAP", href: "/sap", group: "Operations", defaultRoles: EVERYONE, hint: "Standard operating procedures, role-based rules, acknowledgements and audit history." },
  {
    id: "about",
    label: "About",
    href: "/about",
    group: "Operations",
    defaultRoles: EVERYONE,
    hint: "Platform overview, mission, system info and the complete app version history / changelog.",
  },

  /* ---------------- Administration ---------------- */
  {
    id: "settings",
    label: "Admin Control Panel",
    href: "/settings",
    group: "Administration",
    defaultRoles: STAFF,
    // The one pin: ADMIN can never lose the control panel, so a bad matrix is
    // always reversible from inside the app.
    pinnedForAdmin: true,
    hint: "Pinned visible for Admin — this is the escape hatch that makes every other toggle safe.",
  },

  /* ---------------- Legacy /dashboard/* aliases ---------------- */
  { id: "dashboard-admin", label: "Dashboard · Admin console (alias)", href: "/dashboard/admin", group: "Overview", defaultRoles: STAFF },
  { id: "dashboard-agent", label: "Dashboard · Agent (alias)", href: "/dashboard/agent", group: "Overview", defaultRoles: AGENT_ONLY },
  { id: "dashboard-approvals", label: "Dashboard · Approvals (alias)", href: "/dashboard/approvals", group: "Overview", defaultRoles: STAFF },
  { id: "dashboard-broadcasts", label: "Dashboard · Broadcasts (alias)", href: "/dashboard/broadcasts", group: "Overview", defaultRoles: STAFF },
  { id: "dashboard-profile", label: "Dashboard · Profile (alias)", href: "/dashboard/profile", group: "Overview", defaultRoles: EVERYONE },
  { id: "dashboard-tickets", label: "Dashboard · Tickets (alias)", href: "/dashboard/tickets", group: "Overview", defaultRoles: EVERYONE },
];

export const MENU_GROUPS: MenuGroup[] = ["Overview", "Agent workspace", "Leads", "Team & payouts", "Operations", "Administration"];

export type MenuVisibility = Record<string, string[]>;

function knownRoles(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((r) => normalizeRole(String(r))).filter((r) => (APP_ROLES as readonly string[]).includes(r));
}

/** Parses the stored JSON, dropping unknown menu ids and unknown roles. */
export function parseMenuVisibility(raw: string | undefined | null): MenuVisibility {
  const text = (raw ?? "").trim();
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const known = new Set(MENU_MATRIX.map((m) => m.id));
  const out: MenuVisibility = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const id = MENU_KEY_CANONICAL(key);
    if (!known.has(id)) continue; // genuinely unknown menu — dropped, never guessed
    const roles = knownRoles(value);
    const entry = MENU_MATRIX.find((m) => m.id === id)!;
    // The pinned menu always keeps ADMIN, whatever was stored.
    out[id] = [...new Set(entry.pinnedForAdmin ? ["ADMIN", ...(out[id] ?? []), ...roles] : [...(out[id] ?? []), ...roles])];
  }
  return out;
}

/** Serializes back to the stored shape, re-asserting the ADMIN pin. */
export function serializeMenuVisibility(v: MenuVisibility): string {
  const clean: Record<string, string[]> = {};
  for (const m of MENU_MATRIX) {
    const roles = v[m.id];
    if (!roles) continue;
    const allowed = knownRoles(roles);
    clean[m.id] = [...new Set(m.pinnedForAdmin ? ["ADMIN", ...allowed] : allowed)];
  }
  return JSON.stringify(clean);
}

/** True when the stored value is a well-formed visibility object. */
export function isValidMenuVisibility(raw: string): boolean {
  const text = raw.trim();
  if (text === "") return true; // "no overrides" is legitimate
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const known = new Set(MENU_MATRIX.map((m) => m.id));
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    // Legacy keys (e.g. "lead-errors") are accepted through the alias map so a
    // stored matrix keeps validating after a menu is renamed.
    if (!known.has(key) && !known.has(MENU_KEY_CANONICAL(key))) return false;
    if (!Array.isArray(value)) return false;
    if (!value.every((r) => (APP_ROLES as readonly string[]).includes(String(r).trim().toUpperCase()))) return false;
  }
  return true;
}

/** Finds the matrix entry that governs a concrete pathname. */
export function menuForPath(pathname: string): MenuEntry | null {
  const path = (pathname || "/").split("?")[0].replace(/\/+$/, "") || "/";
  // Exact match wins, then the longest wildcard prefix.
  const exact = MENU_MATRIX.find((m) => m.href === path);
  if (exact) return exact;
  const wildcards = MENU_MATRIX.filter((m) => m.href.endsWith("/*")).map((m) => ({ m, prefix: m.href.slice(0, -1) }));
  wildcards.sort((a, b) => b.prefix.length - a.prefix.length);
  for (const { m, prefix } of wildcards) {
    if (path.startsWith(prefix) && path.length > prefix.length) return m;
  }
  return null;
}

/**
 * Can this role see this menu / route right now?
 *
 * A route with no matrix entry is left alone (not governed), so adding a page
 * never silently 403s it. Pinned menus are always visible to ADMIN.
 */
export function canSeeMenu(hrefOrId: string, role: string, visibility?: MenuVisibility | null): boolean {
  const entry = MENU_MATRIX.find((m) => m.id === hrefOrId) ?? menuForPath(hrefOrId);
  if (!entry) return true;
  const r = normalizeRole(role);
  if (r === "ADMIN" && entry.pinnedForAdmin) return true;
  const allowed = visibility?.[entry.id] ?? entry.defaultRoles;
  return (allowed as string[]).map((x) => normalizeRole(String(x))).includes(r);
}

/** Where to send a role whose target route is hidden. */
export function fallbackRoute(role: string, visibility?: MenuVisibility | null): string {
  // The control panel is pinned for ADMIN, so it is always a safe landing spot.
  if (normalizeRole(role) === "ADMIN") return "/settings";
  const r = normalizeRole(role);
  const ordered = r === "AGENT" ? ["/agent", "/dashboard", "/tickets"] : ["/dashboard", "/tickets", "/settings"];
  for (const href of ordered) {
    if (canSeeMenu(href, role, visibility)) return href;
  }
  return "/settings";
}

/** Menu ids a role can see — used by the "Preview as Role" bar. */
export function visibleMenuIds(role: string, visibility?: MenuVisibility | null): string[] {
  const r = normalizeRole(role);
  return MENU_MATRIX.filter((m) => canSeeMenu(m.id, r, visibility)).map((m) => m.id);
}
