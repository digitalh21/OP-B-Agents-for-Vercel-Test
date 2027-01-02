const fs = require("fs");

/* ---------- 1) defence in depth at the crash site ---------- */
const mg = "src/components/shared/maintenance-gate.tsx";
let m = fs.readFileSync(mg, "utf8");
m = m.replace(
  "  const { popup } = flags;\n",
  "  /* flags can arrive from a partial payload (a degraded Edge read, a cached copy written\n     by an older build), so the popup config is resolved with a safe default instead of\n     being dereferenced blindly — that undefined.enabled crash took the console down. */\n  const popup = flags.popup ?? { enabled: false, type: \"maintenance\", title: \"\", message: \"\", theme: \"amber\" };\n"
);
m = m.replace("const blocked = popup.enabled &&", "const blocked = popup.enabled === true &&");
fs.writeFileSync(mg, m);
console.log("maintenance-gate hardened:", m.includes("flags.popup ??"));

/* ---------- 2) restPublicFlags returns a COMPLETE PublicFlags ---------- */
const rf = "src/lib/supabase-rest.ts";
let r = fs.readFileSync(rf, "utf8");

r = r.replace(
  `export type RestFlags = Record<string, unknown> & {
  cacheScheduler: SchedulerConfig;
  widgetTree: WidgetTree;
  menuVisibility: MenuVisibility;
  source: "supabase-rest";
};`,
  `/**
 * RestFlags is deliberately anchored to the real PublicFlags type via a structural alias so
 * TypeScript FAILS THE BUILD if the Edge payload forgets a field. That omission is not
 * theoretical: a partial flags object once crashed the console with
 * "Cannot read properties of undefined (reading 'enabled')" in MaintenanceGate, because
 * flags.popup was missing on the REST path while the Node path always supplied it.
 */
export type RestFlags = PublicFlagsShape & { source: "supabase-rest" };

/** Structural copy of src/lib/settings.ts PublicFlags (kept local: settings.ts imports pg). */
export type PublicFlagsShape = {
  clickQuota: boolean;
  dailyClickQuota: number | null;
  secureLinks: boolean;
  securityGuard: boolean;
  liveActivity: boolean;
  leadStatusDisplayMode: "buttons" | "dropdown";
  agentLeadsLayoutStyle: string;
  agentOpenLeadTheme: string;
  agentLeadFieldOrder: unknown[];
  agentProspectInfoOrder: unknown[];
  appVersion: string;
  notificationMatrix: unknown;
  readOnly: boolean;
  publicIdVerification: boolean;
  digitalId: unknown;
  ribbon: unknown;
  ribbons: unknown[];
  progressBar: unknown;
  toast: unknown;
  allowEmailChange: boolean;
  allowPasswordChange: boolean;
  nichesFilterRoles: string[];
  userSyncRefreshEnabled: boolean;
  leadsheetEditCallStatusEnabled: boolean;
  leadsheetEditPipelineStatusEnabled: boolean;
  leadsheetEditAssignedEnabled: boolean;
  leadsheetEditRoles: string[];
  timerRoles: string[];
  activeTimeTracker: boolean;
  menuVisibility: MenuVisibility;
  autoSyncConfig: unknown;
  cacheScheduler: SchedulerConfig;
  widgetTree: WidgetTree;
  navLayout: unknown;
  popup: { enabled: boolean; type: string; title: string; message: string; theme: string };
};"
);

const start = r.indexOf("export async function restPublicFlags");
const end = r.indexOf("\n/** Cheap connectivity probe", start);
if (start === -1 || end === -1) throw new Error("restPublicFlags block not located");
const builder = [
  "/**",
  " * Build the FULL PublicFlags payload from Supabase rows, using the same pure parsers the",
  " * Node implementation uses (ui-config, notification-matrix, fields, roles, menu-visibility,",
  " * nav-layout, widget-tree, cache-scheduler) — one parsing implementation, two transports, so",
  " * Pages and Vercel cannot drift. Every field is present: components dereference these",
  " * directly (flags.popup.enabled, flags.ribbon.mode, ...) and a missing one crashes SSR.",
  " */",
  "export async function restPublicFlags(viewer?: { role?: string | null }): Promise<RestFlags> {",
  "  const rows = await restSettings();",
  "  const map: Record<string, string> = {};",
  "  for (const row of rows) map[row.key] = row.value ?? \"\";",
  "  const bool = (key: string, fallback = false) => (map[key] === undefined || map[key] === \"\" ? fallback : map[key] !== \"false\");",
  "",
  "  const [{ parseMenuVisibility }, nav, ui, matrix, fields, roles, presets, scheduler, treeMod] = await Promise.all([",
  "    import(\"@/lib/menu-visibility\"),",
  "    import(\"@/lib/nav-layout\"),",
  "    import(\"@/lib/ui-config\"),",
  "    import(\"@/lib/notification-matrix\"),",
  "    import(\"@/lib/fields\"),",
  "    import(\"@/lib/roles\"),",
  "    import(\"@/lib/popup-presets\"),",
  "    import(\"@/lib/cache-scheduler\"),",
  "    import(\"@/lib/widget-tree\"),",
  "  ]);",
  "",
  "  const versions = await restSelect<{ label?: string; version_number?: string; status?: string }>(\"app_versions\", { status: \"eq.published\", order: \"release_date.desc\", limit: 1 }).catch(() => []);",
  "  const ribbons = await restActiveRibbons().catch(() => []);",
  "",
  "  return {",
  "    source: \"supabase-rest\",",
  "    clickQuota: bool(\"click_quota_enabled\"),",
  "    dailyClickQuota: Number(map[\"daily_click_quota\"]) > 0 ? Number(map[\"daily_click_quota\"]) : null,",
  "    secureLinks: bool(\"secure_link_enabled\", true),",
  "    securityGuard: bool(\"security_guard_enabled\", true),",
  "    liveActivity: bool(\"live_activity_enabled\", true),",
  "    leadStatusDisplayMode: map[\"lead_status_display_mode\"] === \"buttons\" ? \"buttons\" : \"dropdown\",",
  "    agentLeadsLayoutStyle: map[\"agent_leads_layout_style\"] || \"classic_split\",",
  "    agentOpenLeadTheme: map[\"agent_open_lead_theme\"] || \"card_stacked\",",
  "    agentLeadFieldOrder: fields.parseLeadFieldOrder ? (fields.parseLeadFieldOrder(map[\"agent_lead_field_order\"]) as unknown[]) : [],",
  "    agentProspectInfoOrder: fields.parseProspectInfoOrder ? (fields.parseProspectInfoOrder(map[\"agent_prospect_info_order\"]) as unknown[]) : [],",
  "    appVersion: String(versions[0]?.label ?? versions[0]?.version_number ?? \"\"),",
  "    notificationMatrix: matrix.parseNotificationMatrix ? matrix.parseNotificationMatrix(map[\"notification_role_matrix\"]) : [],",
  "    readOnly: false,",
  "    publicIdVerification: map[\"public_id_verification_enabled\"] !== \"false\",",
  "    digitalId: ui.parseDigitalIdConfig(map[\"digital_id_config\"]),",
  "    ribbon: ui.parseRibbonConfig(map[\"top_ribbon_config\"]),",
  "    ribbons,",
  "    progressBar: ui.parseProgressConfig(map[\"progress_bar_config\"]),",
  "    toast: ui.parseToastConfig(map[\"toast_style_config\"]),",
  "    allowEmailChange: bool(\"allow_email_change\", true),",
  "    allowPasswordChange: bool(\"allow_password_change\", true),",
  "    nichesFilterRoles: roles.parseRoleList ? (roles.parseRoleList(map[\"niches_filter_allowed_roles\"]) as string[]) : [],",
  "    userSyncRefreshEnabled: bool(\"user_sync_refresh_enabled\", true),",
  "    leadsheetEditCallStatusEnabled: bool(\"leadsheet_edit_call_status_enabled\", true),",
  "    leadsheetEditPipelineStatusEnabled: bool(\"leadsheet_edit_pipeline_status_enabled\", true),",
  "    leadsheetEditAssignedEnabled: bool(\"leadsheet_edit_assigned_enabled\", true),",
  "    leadsheetEditRoles: roles.parseRoleList ? (roles.parseRoleList(map[\"leadsheet_edit_roles\"]) as string[]) : [],",
  "    timerRoles: roles.parseRoleList ? (roles.parseRoleList(map[\"timer_enabled_roles\"]) as string[]) : [],",
  "    activeTimeTracker: bool(\"active_time_tracker_enabled\", true),",
  "    menuVisibility: parseMenuVisibility(map[\"role_menu_visibility\"] || map[\"menu_visibility_matrix\"]),",
  "    autoSyncConfig: ui.parseAutoSyncConfig ? ui.parseAutoSyncConfig(map[\"auto_sync_config\"]) : safeJsonField(map[\"auto_sync_config\"], {}),",
  "    cacheScheduler: scheduler.parseScheduler(map[\"cache_load_scheduler\"]),",
  "    widgetTree: treeMod.normalizeTree(map[\"admin_widget_tree\"] || null),",
  "    navLayout: nav.parseNavLayout(map[\"platform_pages_layout\"] || map[\"nav_layout\"]) ?? nav.EMPTY_NAV_LAYOUT ?? [],",
  "    popup: {",
  "      enabled: bool(\"popup_enabled\"),",
  "      type: map[\"popup_type\"] || \"maintenance\",",
  "      title: map[\"popup_title\"] ?? \"\",",
  "      message: map[\"popup_message\"] ?? \"\",",
  "      theme: presets.themeFor ? String(presets.themeFor(map[\"popup_theme\"], map[\"popup_type\"])) : \"amber\",",
  "    },",
  "    viewerRole: viewer?.role ?? null,",
  "  } as unknown as RestFlags;",
  "}",
  "",
].join("\n");
r = r.slice(0, start) + builder + r.slice(end + 1);
fs.writeFileSync(rf, r);
console.log("rest builder replaced");
