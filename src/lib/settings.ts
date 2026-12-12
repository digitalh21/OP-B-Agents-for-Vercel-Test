import { sql } from "drizzle-orm";
import { themeFor, type PopupTheme as PopupThemeKey } from "@/lib/popup-presets";
import { EMPTY_NAV_LAYOUT, parseNavLayout, type NavLayout } from "@/lib/nav-layout";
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
import { parseAutoSyncConfig, type AutoSyncConfig } from "@/lib/auto-sync";

let cache: { values: Defaults; at: number } | null = null;
const TTL_MS = 5_000;

export function invalidateSettings() {
  cache = null;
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

export type PopupType = "maintenance" | "holiday" | "greeting";

export type PublicFlags = {
  clickQuota: boolean;
  /** system-wide daily click quota fallback (null = unlimited) */
  dailyClickQuota: number | null;
  secureLinks: boolean;
  securityGuard: boolean;
  liveActivity: boolean;
  leadStatusDisplayMode: LeadStatusDisplayMode;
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
  /** Admin-controlled sidebar order / labels / icons / hidden menus */
  navLayout: NavLayout;
};

/** Non-sensitive flags every signed-in browser needs (client feature toggles). */
export async function getPublicFlags(): Promise<PublicFlags> {
  const s = await getSettings();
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
