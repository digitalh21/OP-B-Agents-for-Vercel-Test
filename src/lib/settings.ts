import { sql } from "drizzle-orm";
import { themeFor, type PopupTheme as PopupThemeKey } from "@/lib/popup-presets";
import { EMPTY_NAV_LAYOUT, parseNavLayout, type NavLayout } from "@/lib/nav-layout";
import { parseScheduler } from "@/lib/cache-scheduler";
import { normalizeTree as normalizeWidgetTree } from "@/lib/widget-tree";
import { db } from "@/db";
import { ensureTables } from "@/db/bootstrap";

export const SETTING_KEYS = {
  showHistoryToAgent: "show_history_to_agent",
  /** Click Quota restriction system master switch (off = unlimited clicks). */
  clickQuotaEnabled: "click_quota_enabled",
  /**
   * System-wide daily click quota (requested schema: daily_click_quota INT DEFAULT 50).
   * Fallback for agents without a per-user users.daily_click_quota. 0 = unlimited.
   */
  dailyClickQuota: "daily_click_quota",
  /** <SecureLink> router-based navigation (no URL preview on hover). */
  secureLinkEnabled: "secure_link_enabled",
  /** PhonePe-style banking security guard (right-click / devtools / selection). */
  securityGuardEnabled: "security_guard_enabled",
  /** Live click counter + session timer + quota indicator in the header. */
  liveActivityEnabled: "live_activity_enabled",
  /** Non-skippable maintenance / holiday / greeting popup. */
  popupEnabled: "popup_enabled",
  popupType: "popup_type",
  popupTitle: "popup_title",
  popupMessage: "popup_message",
  /** Visual theme of the popup header (amber / red / blue / indigo / gold / slate / emerald / purple). */
  popupTheme: "popup_theme",
  /** Lead status picker in the agent lead modal: 'buttons' (chip group) or 'dropdown'. */
  leadStatusDisplayMode: "lead_status_display_mode",
  /** Agent My Leads workspace layout style (25 designs). */
  agentLeadsLayoutStyle: "agent_leads_layout_style",
  /** Open Lead (lead detail) theme — 10 designs. */
  agentOpenLeadTheme: "agent_open_lead_theme",
  /** Ordered / grouped 15-field layout JSON for the Open Lead view. */
  agentLeadFieldOrder: "agent_lead_field_order",
  /** Ordered JSON of the 17 "Prospect info" fields in Open Lead. */
  agentProspectInfoOrder: "agent_prospect_info_order",
  /** Master switch: audit logs / helpdesk offload to Turso (off = paused). */
  tursoOffloadEnabled: "turso_offload_enabled",
  /** /about platform content (JSON, Draft / Published). */
  aboutContent: "about_content",
  /** Master notification / popup / banner role matrix (JSON). */
  notificationRoleMatrix: "notification_role_matrix",
  /** Public /verify-id Digital ID lookup switch. */
  publicIdVerificationEnabled: "public_id_verification_enabled",
  /** Digital ID Card & public verification config (JSON: fields/theme/…). */
  digitalIdConfig: "digital_id_config",
  /** Site-wide Top Ribbon (Announcement Management → Ribbon Display). */
  topRibbonConfig: "top_ribbon_config",
  /** Top browser progress bar theme/size (Admin → User Features). */
  progressBarConfig: "progress_bar_config",
  /** Toast / feedback presentation (Admin → User Features). */
  toastStyleConfig: "toast_style_config",
  /**
   * Credential self-service master switches (Admin Control Panel).
   * OFF locks the corresponding field for EVERY user — the profile UI disables
   * the input and the API rejects the change server-side (423).
   */
  allowEmailChange: "allow_email_change",
  allowPasswordChange: "allow_password_change",

  /**
   * Which roles see the Niches filter bar (the "All niches" master row plus the
   * per-niche pills with live counts) on My Leads and the Leadsheet. Default
   * "ADMIN,MANAGER" = Management/Admin only; AGENT is hidden so agents simply see
   * every lead assigned to them with no niche tabs.
   */
  nichesFilterAllowedRoles: "niches_filter_allowed_roles",
  /**
   * Which roles see the live working / session timer widget in the header and
   * have their active session time logged. Default is every role enabled, so
   * existing behaviour is preserved; an Admin can hide it per role.
   */
  timerEnabledRoles: "timer_enabled_roles",
  /** Lead Sheet inline-edit toggles (Admin Control Panel → Lead Sheet Editing Controls). */
  leadsheetEditCallStatusEnabled: "leadsheet_edit_call_status_enabled",
  leadsheetEditPipelineStatusEnabled: "leadsheet_edit_pipeline_status_enabled",
  leadsheetEditAssignedEnabled: "leadsheet_edit_assigned_enabled",
  leadsheetEditRoles: "leadsheet_edit_roles",
  /**
   * Master switch for the top-bar "Sync & Refresh" button shown to EVERY
   * signed-in role (Admin / HR / Manager / Agent). ON (default): visible.
   */
  userSyncRefreshEnabled: "user_sync_refresh_enabled",
  /**
   * Platform-wide master switch for the Active Time Tracker. When OFF the widget,
   * the session clock and the background activity ping are hidden and paused for
   * EVERY role, and the per-role controls below have no effect until it is back ON.
   */
  activeTimeTrackerEnabled: "active_time_tracker_enabled",
  /**
   * Role Menu & Navigation Visibility Matrix — JSON object mapping a menu id to
   * the roles allowed to see it. Absent menus use their built-in defaults, and
   * ADMIN is always permitted so an Admin can never lock themselves out.
   */
  roleMenuVisibility: "role_menu_visibility",
  /**
   * Sidebar order / labels / icons / global hide (Platform Pages & Menu Manager).
   * Canonical key is `platform_pages_layout`; `nav_layout` is still written and
   * read as a fallback so older readers keep working.
   */
  platformPagesLayout: "platform_pages_layout",
  navLayout: "nav_layout",
  /**
   * Which org levels are visible on an agent's own profile (Org Hierarchy tab).
   * Canonical key; the older `org_profile_visibility` is still read as a fallback.
   */
  profileHierarchyVisibility: "profile_hierarchy_visibility",
  orgProfileVisibility: "org_profile_visibility",
  /** JSONB auto-sync scheduler + module matrix (master switch, interval, roles, modules) */
  autoSyncConfig: "auto_sync_config",
  /** Local-first cache + load scheduler (Admin Control Panel -> DATABASE & ENV). */
  cacheLoadScheduler: "cache_load_scheduler",
  /** Admin Control Panel tab/widget tree ordering (Agents & HR -> Admin Panel Tree). */
  adminWidgetTree: "admin_widget_tree",
} as const;

/**
 * Requested-schema aliases: the wide system_settings spec names map onto the
 * canonical keys above, and companion tooling reads the maintenance_* keys.
 * Writing a canonical key also writes its aliases (in setSetting) so external
 * tools querying the wide shape (view: system_settings_singleton) stay in sync.
 */
export const SETTING_ALIASES: Record<string, string[]> = {
  [SETTING_KEYS.secureLinkEnabled]: ["hover_url_concealment_enabled"],
  [SETTING_KEYS.securityGuardEnabled]: ["banking_security_enabled"],
  [SETTING_KEYS.liveActivityEnabled]: ["live_activity_tracking_enabled"],
  [SETTING_KEYS.popupEnabled]: ["maintenance_popup_enabled"],
  [SETTING_KEYS.popupTitle]: ["maintenance_title"],
  [SETTING_KEYS.popupMessage]: ["maintenance_message"],
};

type Defaults = Record<string, string>;

const DEFAULTS: Defaults = {
  [SETTING_KEYS.showHistoryToAgent]: "true",
  [SETTING_KEYS.clickQuotaEnabled]: "true",
  [SETTING_KEYS.dailyClickQuota]: "50",
  [SETTING_KEYS.secureLinkEnabled]: "true",
  [SETTING_KEYS.securityGuardEnabled]: "true",
  [SETTING_KEYS.liveActivityEnabled]: "true",
  [SETTING_KEYS.popupEnabled]: "false",
  [SETTING_KEYS.popupType]: "maintenance",
  [SETTING_KEYS.popupTitle]: "System Maintenance",
  [SETTING_KEYS.popupMessage]: "Our CRM is undergoing scheduled maintenance.",
  [SETTING_KEYS.popupTheme]: "amber",
  [SETTING_KEYS.leadStatusDisplayMode]: "dropdown",
  [SETTING_KEYS.agentLeadsLayoutStyle]: "classic_split",
  [SETTING_KEYS.agentOpenLeadTheme]: "card_stacked",
  [SETTING_KEYS.agentLeadFieldOrder]: "",
  [SETTING_KEYS.agentProspectInfoOrder]: "",
  [SETTING_KEYS.tursoOffloadEnabled]: "true",
  [SETTING_KEYS.aboutContent]: "",
  [SETTING_KEYS.notificationRoleMatrix]: "",
  [SETTING_KEYS.publicIdVerificationEnabled]: "true",
  [SETTING_KEYS.digitalIdConfig]: "",
  [SETTING_KEYS.topRibbonConfig]: "",
  [SETTING_KEYS.progressBarConfig]: "",
  [SETTING_KEYS.toastStyleConfig]: "",
  [SETTING_KEYS.allowEmailChange]: "true",
  [SETTING_KEYS.allowPasswordChange]: "true",
  [SETTING_KEYS.nichesFilterAllowedRoles]: "ADMIN,MANAGER",
  [SETTING_KEYS.timerEnabledRoles]: "ADMIN,MANAGER,HR,AGENT",
  [SETTING_KEYS.activeTimeTrackerEnabled]: "true",
  [SETTING_KEYS.roleMenuVisibility]: "",
  [SETTING_KEYS.userSyncRefreshEnabled]: "true",
  [SETTING_KEYS.autoSyncConfig]: JSON.stringify({
    site_wide_enabled: true,
    interval_value: 30,
    interval_unit: "seconds",
    roles_enabled: { admin: true, hr: true, manager: true, agent: true },
    modules: { leads: true, research: true, menu_matrix: true, broadcasts: true, tickets: true, slabs: true, approvals: true, settings: true, audit: true },
  }),
  [SETTING_KEYS.leadsheetEditCallStatusEnabled]: "true",
  [SETTING_KEYS.leadsheetEditPipelineStatusEnabled]: "true",
  [SETTING_KEYS.leadsheetEditAssignedEnabled]: "true",
  [SETTING_KEYS.leadsheetEditRoles]: "ADMIN,HR,MANAGER,AGENT",
};

// Role vocabulary + parsing live in the dependency-free "@/lib/roles" module so
// client components can import them without pulling in the Node-only pg driver.
export { APP_ROLES, isValidRoleList, parseRoleList, type AppRole } from "@/lib/roles";
import { APP_ROLES, parseRoleList } from "@/lib/roles";
import { parseMenuVisibility, type MenuVisibility } from "@/lib/menu-visibility";
import { isAgentLeadsLayoutStyle, type AgentLeadsLayoutStyle } from "@/lib/my-leads";
import { parseNotificationMatrix, type NotificationRoleMatrix } from "@/lib/notification-matrix";
import { ribbonMatchesRole, type RibbonRow } from "@/lib/ribbon-displays";
import {
  parseDigitalIdConfig,
  parseProgressConfig,
  parseRibbonConfig,
  parseToastConfig,
  type DigitalIdConfig,
  type ProgressBarConfig,
  type TopRibbonConfig,
  type ToastStyleConfig,
} from "@/lib/ui-config";
import { compareVersions } from "@/lib/app-version";
import { activeRestrictionFor } from "@/lib/action-restrictions";
import {
  asOpenLeadTheme,
  parseLeadFieldOrder,
  parseProspectInfoOrder,
  type LeadFieldOrderItem,
  type OpenLeadThemeId,
  type ProspectFieldOrderItem,
} from "@/lib/my-leads-themes";
import { parseAutoSyncConfig, type AutoSyncConfig } from "@/lib/auto-sync";

let cache: { values: Defaults; at: number } | null = null;
const TTL_MS = 5_000;

export function invalidateSettings() {
  cache = null;
  versionCache = null;
  readOnlyCache.clear();
  ribbonCache.clear();
}

export async function getSettings(): Promise<Defaults> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.values;
  const values: Defaults = { ...DEFAULTS };
  try {
    const rows = await db.execute<{ key: string; value: string }>(
      sql`select key, value from system_settings where key <> 'last_sync_result'`,
    );
    for (const row of rows.rows) values[row.key] = row.value;
  } catch {
    // table not provisioned yet
  }
  cache = { values, at: Date.now() };
  return values;
}

export async function getSetting(key: string): Promise<string> {
  const all = await getSettings();
  return all[key] ?? DEFAULTS[key] ?? "";
}

export async function getBoolSetting(key: string): Promise<boolean> {
  return (await getSetting(key)) === "true";
}

/** Agents may see past-agent audit history only when this is enabled. */
export async function agentHistoryVisible(): Promise<boolean> {
  return getBoolSetting(SETTING_KEYS.showHistoryToAgent);
}

/** Admin switch: when false, the Click Quota is not enforced (unlimited). */
export async function clickQuotaEnabled(): Promise<boolean> {
  return getBoolSetting(SETTING_KEYS.clickQuotaEnabled);
}

/**
 * System-wide daily click quota fallback (requested schema default: 50).
 * Returns null (= unlimited) when the stored value is 0/invalid-by-design-off,
 * and 50 when unset/unparseable so a fresh install matches the spec.
 */
export async function getDailyClickQuotaDefault(): Promise<number | null> {
  const raw = Number.parseInt((await getSetting(SETTING_KEYS.dailyClickQuota)) || "50", 10);
  if (Number.isNaN(raw) || raw === 0) return null;
  return Math.max(1, Math.min(100000, raw));
}

export type LeadStatusDisplayMode = "buttons" | "dropdown";

export async function getLeadStatusDisplayMode(): Promise<LeadStatusDisplayMode> {
  return (await getSetting(SETTING_KEYS.leadStatusDisplayMode)) === "buttons" ? "buttons" : "dropdown";
}

export type { AgentLeadsLayoutStyle } from "@/lib/my-leads";
export { AGENT_LEADS_LAYOUT_STYLES, isAgentLeadsLayoutStyle } from "@/lib/my-leads";

export async function getAgentLeadsLayoutStyle(): Promise<AgentLeadsLayoutStyle> {
  const v = await getSetting(SETTING_KEYS.agentLeadsLayoutStyle);
  return (isAgentLeadsLayoutStyle(v) ? v : "classic_split");
}

export type PopupType = "maintenance" | "holiday" | "greeting";

export type PublicFlags = {
  clickQuota: boolean;
  /** system-wide daily click quota fallback (null = unlimited) */
  dailyClickQuota: number | null;
  secureLinks: boolean;
  securityGuard: boolean;
  liveActivity: boolean;
  leadStatusDisplayMode: LeadStatusDisplayMode;
  agentLeadsLayoutStyle: AgentLeadsLayoutStyle;
  /** Open Lead theme id (Admin Control Panel -> Open Lead Theme & Style). */
  agentOpenLeadTheme: OpenLeadThemeId;
  /** Ordered + grouped 15-field layout resolved from agent_lead_field_order. */
  agentLeadFieldOrder: LeadFieldOrderItem[];
  /** Ordered 17-field "Prospect info" layout resolved from agent_prospect_info_order. */
  agentProspectInfoOrder: ProspectFieldOrderItem[];
  /** Active published app version (e.g. "v2.4.0") — sidebar badge + /about. */
  appVersion: string;
  /** Master notification / popup / banner role matrix (Admin Control Panel). */
  notificationMatrix: NotificationRoleMatrix;
  /** true when a read-only ("Disable Actions") rule currently targets this user/role. */
  readOnly: boolean;
  /** Admin switch: public /verify-id lookup. */
  publicIdVerification: boolean;
  /** Digital ID Card & public verification config (fields / theme / …). */
  digitalId: DigitalIdConfig;
  /** Site-wide Top Ribbon config (rendered above the page flow). */
  ribbon: TopRibbonConfig;
  /** Lifecycle-managed ribbon displays that may be live for this role. */
  ribbons: PublicRibbon[];
  /** Top browser load / progress bar. */
  progressBar: ProgressBarConfig;
  /** Toast / feedback presentation. */
  toast: ToastStyleConfig;
  popup: { enabled: boolean; type: PopupType; title: string; message: string; theme: PopupThemeKey };
  /** false => users may not change their own Login ID (email) */
  allowEmailChange: boolean;
  /** false => users may not change their own password */
  allowPasswordChange: boolean;
  /** roles permitted to see the Niches filter bar (Admin Control Panel) */
  nichesFilterRoles: string[];
  /** top-bar "Sync & Refresh" button visible to every signed-in role */
  userSyncRefreshEnabled: boolean;
  /** Lead Sheet inline editing master switches */
  leadsheetEditCallStatusEnabled: boolean;
  leadsheetEditPipelineStatusEnabled: boolean;
  leadsheetEditAssignedEnabled: boolean;
  /** roles allowed to use inline editing (CSV of APP_ROLES) */
  leadsheetEditRoles: string[];
  /** roles that see the session/activity timer and have session time logged */
  timerRoles: string[];
  /** platform-wide master switch — false hides and pauses the tracker for everyone */
  activeTimeTracker: boolean;
  /** per-role sidebar/menu visibility overrides */
  menuVisibility: MenuVisibility;
  /** Global auto-sync scheduler + module matrix (jsonb in system_settings) */
  autoSyncConfig: AutoSyncConfig;
  /** Local-first caching policy (per module / role / user) for this viewer. */
  cacheScheduler: import("@/lib/cache-scheduler").SchedulerConfig;
  /** Admin Control Panel tab + widget ordering. */
  widgetTree: import("@/lib/widget-tree").WidgetTree;
  /** Admin-controlled sidebar order / labels / icons / hidden menus */
  navLayout: NavLayout;
};

/* ------------------------------------------------------------------ */
/* Read-only mode ("Disable Actions")                                  */
/* ------------------------------------------------------------------ */

/**
 * True when a read-only rule currently targets this viewer (role or user).
 * Super Admin is always exempt. Implemented with a direct, fail-open query so
 * this module keeps no dependency on the route helpers.
 */
/** Slim ribbon shape sent to the client (no author / audit metadata). */
export type PublicRibbon = Pick<
  RibbonRow,
  | "id"
  | "title"
  | "message"
  | "mode"
  | "status"
  | "scheduleMode"
  | "startAt"
  | "endAt"
  | "dates"
  | "drip"
  | "roles"
  | "devices"
  | "bgFrom"
  | "bgTo"
  | "textColor"
  | "linkLabel"
  | "linkUrl"
>;

/**
 * Ribbons that COULD be live for this role (running or scheduled, role
 * targeted). The client applies the final schedule + device check with
 * `isRibbonLive()` / `ribbonMatchesDevice()` because both depend on the
 * viewer's local clock and viewport. Cached for 8 s per role so a page load
 * does not re-query on every navigation.
 */
const ribbonCache = new Map<string, { rows: PublicRibbon[]; at: number }>();
const RIBBON_TTL_MS = 8_000;

export async function loadPublicRibbons(role: string | null | undefined, orgLevel?: string | null): Promise<PublicRibbon[]> {
  const key = `${String(role ?? "").toUpperCase()}|${String(orgLevel ?? "").toUpperCase()}`;
  const hit = ribbonCache.get(key);
  if (hit && Date.now() - hit.at < RIBBON_TTL_MS) return hit.rows;
  let rows: PublicRibbon[] = [];
  try {
    const result = await db.execute<{
      id: number;
      title: string | null;
      message: string | null;
      mode: string | null;
      status: string | null;
      schedule_mode: string | null;
      start_at: string | null;
      end_at: string | null;
      dates: unknown;
      drip: unknown;
      roles: unknown;
      devices: unknown;
      bg_from: string | null;
      bg_to: string | null;
      text_color: string | null;
      link_label: string | null;
      link_url: string | null;
    }>(
      sql`select id, title, message, mode, status, schedule_mode, start_at, end_at, dates, drip, roles, devices,
                 bg_from, bg_to, text_color, link_label, link_url
            from ribbon_displays
           where status in ('running', 'scheduled')
           order by id desc
           limit 20`,
    );
    const list: PublicRibbon[] = result.rows.map((r) => ({
      id: Number(r.id),
      title: r.title ?? "",
      message: r.message ?? "",
      mode: r.mode === "sticky_peek" ? "sticky_peek" : "dismissible",
      status: r.status === "scheduled" ? "scheduled" : "running",
      scheduleMode: (["immediate", "range", "multi_date", "drip"].includes(String(r.schedule_mode))
        ? r.schedule_mode
        : "immediate") as PublicRibbon["scheduleMode"],
      startAt: r.start_at ? new Date(r.start_at).toISOString() : null,
      endAt: r.end_at ? new Date(r.end_at).toISOString() : null,
      dates: Array.isArray(r.dates) ? (r.dates as string[]) : [],
      drip: (r.drip ?? {}) as PublicRibbon["drip"],
      roles: Array.isArray(r.roles) && r.roles.length ? (r.roles as string[]) : ["ALL"],
      devices: Array.isArray(r.devices) && r.devices.length ? (r.devices as string[]) : ["all"],
      bgFrom: r.bg_from ?? "#1d4ed8",
      bgTo: r.bg_to ?? "#4338ca",
      textColor: r.text_color ?? "#ffffff",
      linkLabel: r.link_label ?? "",
      linkUrl: r.link_url ?? "",
    }));
    rows = list.filter((r) => ribbonMatchesRole(r, role, orgLevel));
  } catch {
    // Table not provisioned yet (fresh DB) — the legacy config still renders.
    rows = [];
  }
  ribbonCache.set(key, { rows, at: Date.now() });
  if (ribbonCache.size > 100) ribbonCache.clear();
  return rows;
}

/**
 * Short-lived cache for the read-only probe. `getPublicFlags()` runs on every
 * page load AND on every 20 s poll, so this avoids a `action_restrictions`
 * query per request while still reacting to a new rule within ~3 seconds.
 */
const readOnlyCache = new Map<string, { value: boolean; at: number }>();
const READ_ONLY_TTL_MS = 3_000;

async function readOnlyFor(viewer: { id?: string | null; role?: string | null }): Promise<boolean> {
  const cacheKey = `${viewer.id ?? ""}|${viewer.role ?? ""}`;
  const hit = readOnlyCache.get(cacheKey);
  if (hit && Date.now() - hit.at < READ_ONLY_TTL_MS) return hit.value;
  const value = await readOnlyForUncached(viewer);
  readOnlyCache.set(cacheKey, { value, at: Date.now() });
  if (readOnlyCache.size > 200) readOnlyCache.clear();
  return value;
}

async function readOnlyForUncached(viewer: { id?: string | null; role?: string | null }): Promise<boolean> {
  const role = String(viewer.role ?? "").toUpperCase();
  if (role === "ADMIN") return false;
  const rows = await db.execute<{ scope: string; role: string | null; user_id: string | null; status: string; start_at: string | null; end_at: string | null }>(
    sql`select scope, role, user_id, status, start_at, end_at from action_restrictions where status <> 'COMPLETED' limit 200`,
  );
  const rules = rows.rows.map((r) => ({
    scope: (r.scope === "USER" ? "USER" : "ROLE") as "USER" | "ROLE",
    role: r.role,
    userId: r.user_id,
    status: r.status as "ACTIVE" | "SCHEDULED" | "COMPLETED",
    startAt: r.start_at ? new Date(r.start_at).toISOString() : null,
    endAt: r.end_at ? new Date(r.end_at).toISOString() : null,
  }));
  return Boolean(activeRestrictionFor(rules, viewer));
}

/* ------------------------------------------------------------------ */
/* Active app version (published) — sidebar badge + /about            */
/* ------------------------------------------------------------------ */

let versionCache: { label: string; at: number } | null = null;
const VERSION_TTL_MS = 30_000;

/**
 * Newest PUBLISHED app version. Cached for 30s (the sidebar renders on every
 * request) and fail-open: a missing table or query error simply falls back to
 * the last known / default label so the shell never breaks.
 */
async function activeVersionLabel(): Promise<string> {
  if (versionCache && Date.now() - versionCache.at < VERSION_TTL_MS) return versionCache.label;
  let label = versionCache?.label ?? "v1.0.0";
  try {
    const rows = await db.execute<{ version_number: string }>(
      sql`select version_number from app_versions where status = 'published' order by release_date desc, id desc limit 12`,
    );
    const numbers = rows.rows.map((r) => r.version_number).filter(Boolean);
    if (numbers.length > 0) {
      numbers.sort((a, b) => compareVersions(b, a));
      label = numbers[0]!;
    }
  } catch {
    /* table not provisioned yet — keep the previous label */
  }
  versionCache = { label, at: Date.now() };
  return label;
}

/** Non-sensitive flags every signed-in browser needs (client feature toggles). */
export async function getPublicFlags(viewer?: {
  id?: string | null;
  role?: string | null;
  orgLevel?: string | null;
}): Promise<PublicFlags> {
  const [s, activeVersionCache, readOnly, ribbons] = await Promise.all([
    getSettings(),
    activeVersionLabel().then((label) => ({ label })).catch(() => ({ label: "v1.0.0" })),
    viewer?.role ? readOnlyFor(viewer).catch(() => false) : Promise.resolve(false),
    viewer?.role ? loadPublicRibbons(viewer.role, viewer.orgLevel ?? null).catch(() => []) : Promise.resolve([]),
  ]);
  const on = (k: string) => s[k] === "true";
  const type = (["maintenance", "holiday", "greeting"].includes(s[SETTING_KEYS.popupType] ?? "")
    ? s[SETTING_KEYS.popupType]
    : "maintenance") as PopupType;
  const quotaRaw = Number.parseInt(s[SETTING_KEYS.dailyClickQuota] ?? "50", 10);
  return {
    clickQuota: on(SETTING_KEYS.clickQuotaEnabled),
    dailyClickQuota: Number.isNaN(quotaRaw) || quotaRaw === 0 ? null : Math.max(1, Math.min(100000, quotaRaw)),
    secureLinks: on(SETTING_KEYS.secureLinkEnabled),
    securityGuard: on(SETTING_KEYS.securityGuardEnabled),
    liveActivity: on(SETTING_KEYS.liveActivityEnabled),
    leadStatusDisplayMode: s[SETTING_KEYS.leadStatusDisplayMode] === "buttons" ? "buttons" : "dropdown",
    agentLeadsLayoutStyle: (isAgentLeadsLayoutStyle(s[SETTING_KEYS.agentLeadsLayoutStyle] ?? "") ? (s[SETTING_KEYS.agentLeadsLayoutStyle] as AgentLeadsLayoutStyle) : "classic_split"),
    agentOpenLeadTheme: asOpenLeadTheme(s[SETTING_KEYS.agentOpenLeadTheme]),
    agentLeadFieldOrder: parseLeadFieldOrder(s[SETTING_KEYS.agentLeadFieldOrder]),
    agentProspectInfoOrder: parseProspectInfoOrder(s[SETTING_KEYS.agentProspectInfoOrder]),
    appVersion: activeVersionCache.label,
    notificationMatrix: parseNotificationMatrix(s[SETTING_KEYS.notificationRoleMatrix]),
    readOnly,
    publicIdVerification: s[SETTING_KEYS.publicIdVerificationEnabled] !== "false",
    digitalId: parseDigitalIdConfig(s[SETTING_KEYS.digitalIdConfig]),
    ribbon: parseRibbonConfig(s[SETTING_KEYS.topRibbonConfig]),
    ribbons,
    progressBar: parseProgressConfig(s[SETTING_KEYS.progressBarConfig]),
    toast: parseToastConfig(s[SETTING_KEYS.toastStyleConfig]),
    allowEmailChange: on(SETTING_KEYS.allowEmailChange),
    allowPasswordChange: on(SETTING_KEYS.allowPasswordChange),
    nichesFilterRoles: parseRoleList(s[SETTING_KEYS.nichesFilterAllowedRoles]),
    userSyncRefreshEnabled: on(SETTING_KEYS.userSyncRefreshEnabled),
    leadsheetEditCallStatusEnabled: on(SETTING_KEYS.leadsheetEditCallStatusEnabled),
    leadsheetEditPipelineStatusEnabled: on(SETTING_KEYS.leadsheetEditPipelineStatusEnabled),
    leadsheetEditAssignedEnabled: on(SETTING_KEYS.leadsheetEditAssignedEnabled),
    leadsheetEditRoles: parseRoleList(s[SETTING_KEYS.leadsheetEditRoles]),
    timerRoles: parseRoleList(s[SETTING_KEYS.timerEnabledRoles]),
    activeTimeTracker: on(SETTING_KEYS.activeTimeTrackerEnabled),
    menuVisibility: parseMenuVisibility(s[SETTING_KEYS.roleMenuVisibility]),
    cacheScheduler: parseScheduler(s[SETTING_KEYS.cacheLoadScheduler]),
    widgetTree: normalizeWidgetTree(s[SETTING_KEYS.adminWidgetTree]),
    // Canonical first, legacy key as the fallback.
    navLayout: parseNavLayout(s[SETTING_KEYS.platformPagesLayout] || s[SETTING_KEYS.navLayout]) ?? EMPTY_NAV_LAYOUT,
    autoSyncConfig: parseAutoSyncConfig(s[SETTING_KEYS.autoSyncConfig]),
    popup: {
      enabled: on(SETTING_KEYS.popupEnabled),
      type,
      title: s[SETTING_KEYS.popupTitle] ?? "",
      message: s[SETTING_KEYS.popupMessage] ?? "",
      theme: themeFor(s[SETTING_KEYS.popupTheme], s[SETTING_KEYS.popupType]),
    },
  };
}

export async function setSetting(key: string, value: string, updatedBy: string) {
  await ensureTables();
  // Canonical key + requested-schema aliases (maintenance_*, etc.) stay in sync.
  const keys = [key, ...(SETTING_ALIASES[key] ?? [])];
  for (const k of keys) {
    await db.execute(sql`
      insert into system_settings (key, value, updated_by, updated_at)
      values (${k}, ${value}, ${updatedBy}, now())
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()
    `);
  }
  invalidateSettings();
}
