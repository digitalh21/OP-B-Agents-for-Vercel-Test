/**
 * Admin Control Panel widget tree — ONE shared, dependency-free module.
 *
 * Server components (the /agents page validates ?tab=) and client components both
 * import from here, so the catalog cannot import React, `@/db` or `next/*`.
 *
 * The tree describes every tab of the Admin Control Panel and the widget (SectionCard)
 * inside it. Admins drag widgets between tabs or reorder them; the shape is persisted to
 * `system_settings.admin_widget_tree` and applied when the panel renders:
 *   • tab order           → the tab strip
 *   • widget order        → CSS `order` inside the tab's flex column
 *   • widget ownership    → a widget moved to another tab renders there instead
 *   • enabled/disabled    → a disabled widget is not rendered at all
 */

export type AdminTabKey = "database-env" | "migrations" | "user-features" | "lead-features";

export type WidgetDef = { id: string; title: string; hint?: string };

export const ADMIN_TABS: Array<{ key: AdminTabKey; label: string; hint: string }> = [
  { key: "database-env", label: "DATABASE & ENV", hint: "Live connections, sync & schema health" },
  { key: "migrations", label: "Databases & Migrations", hint: "Multi-database registry & table-level copy" },
  { key: "user-features", label: "User Features", hint: "Roles, switches, access & site-wide controls" },
  { key: "lead-features", label: "Lead Features", hint: "Workspace layouts, themes, field order & visibility" },
];

/** Every SectionCard that exists in the panel today, in its shipped tab. */
export const WIDGET_CATALOG: Record<AdminTabKey, WidgetDef[]> = {
  "database-env": [
    { id: "turso-offload", title: "Turso Storage Offload & Migration", hint: "audit/support offload, schema check, migrate" },
    { id: "active-connection", title: "Active database connection", hint: "host, pool, driver, TLS" },
    { id: "connection-issues", title: "Connection issues", hint: "environment problems detected by /api/health" },
    { id: "supabase-live", title: "Live Supabase connection", hint: "latency, tables, pooler" },
    { id: "b2", title: "Backblaze B2 storage", hint: "bucket, region, authorize probe" },
    { id: "table-verify", title: "Live table verification", hint: "row counts per table" },
    { id: "env-vars", title: "Loaded environment variables", hint: "masked presence report" },
    { id: "cache-scheduler", title: "Cache & Load Scheduler", hint: "local-first caching + delta sync" },
  ],
  migrations: [
    { id: "db-registry", title: "Databases & Migrations", hint: "registry + table-level copy" },
  ],
  "user-features": [
    { id: "feature-switches", title: "Feature switches", hint: "quota, secure links, guard, live activity" },
    { id: "niches-roles", title: "Niches filter visibility by role", hint: "which roles see the niches filter" },
    { id: "leadsheet-edit", title: "Lead Sheet Editing Controls", hint: "call status / pipeline / assign editing" },
    { id: "timer-roles", title: "Session & Activity Timer by Role", hint: "who is timed and flushed" },
    { id: "quota-leadstatus", title: "Daily click quota & lead status display", hint: "quota + picker mode" },
    { id: "popup", title: "Site popup · maintenance / holiday / greeting", hint: "non-skippable notice" },
  ],
  "lead-features": [
    { id: "my-leads-layout", title: "My Leads Layout & Theme", hint: "25 workspace designs" },
    { id: "open-lead-theme", title: "Open Lead Theme & Style", hint: "lead detail theme" },
    { id: "field-order", title: "Lead Field Order & Prospect Info Builder", hint: "15 fields + 17 prospect rows" },
  ],
};

export const ALL_WIDGET_IDS: string[] = Object.values(WIDGET_CATALOG).flatMap((w) => w.map((x) => x.id));

export type WidgetState = { owner: AdminTabKey; order: number; enabled: boolean };
export type WidgetTree = { version: 1; tabs: AdminTabKey[]; widgets: Record<string, WidgetState> };

export function defaultTree(): WidgetTree {
  const widgets: Record<string, WidgetState> = {};
  for (const tab of ADMIN_TABS) {
    WIDGET_CATALOG[tab.key].forEach((w, i) => {
      widgets[w.id] = { owner: tab.key, order: i, enabled: true };
    });
  }
  return { version: 1, tabs: ADMIN_TABS.map((t) => t.key), widgets };
}

export function widgetTitle(id: string): string {
  for (const tab of Object.keys(WIDGET_CATALOG) as AdminTabKey[]) {
    const hit = WIDGET_CATALOG[tab].find((w) => w.id === id);
    if (hit) return hit.title;
  }
  return id;
}

/** Repair any stored tree: unknown ids dropped, new ids appended, orders compacted. */
export function normalizeTree(input: unknown): WidgetTree {
  const base = defaultTree();
  const out: WidgetTree = { version: 1, tabs: [...base.tabs], widgets: {} };
  const src = (input && typeof input === "object" ? input : {}) as Partial<WidgetTree>;
  if (Array.isArray(src.tabs)) {
    const seen = new Set<AdminTabKey>();
    for (const t of src.tabs) if (ADMIN_TABS.some((x) => x.key === t) && !seen.has(t as AdminTabKey)) { seen.add(t as AdminTabKey); out.tabs.push(t as AdminTabKey); }
    for (const t of base.tabs) if (!seen.has(t)) out.tabs.push(t);
    out.tabs = out.tabs.filter((t, i, a) => a.indexOf(t) === i);
  }
  const provided = src.widgets && typeof src.widgets === "object" ? src.widgets : {};
  for (const id of ALL_WIDGET_IDS) {
    const w = (provided as Record<string, Partial<WidgetState>>)[id];
    const fallback = base.widgets[id];
    out.widgets[id] = {
      owner: w && ADMIN_TABS.some((t) => t.key === w.owner) ? (w.owner as AdminTabKey) : fallback.owner,
      enabled: typeof w?.enabled === "boolean" ? w.enabled : true,
      order: typeof w?.order === "number" && Number.isFinite(w.order) ? w.order : fallback.order,
    };
  }
  for (const tab of out.tabs) {
    const list = widgetsForTab(out, tab);
    list.forEach((id, i) => { out.widgets[id] = { ...out.widgets[id], order: i }; });
  }
  return out;
}

/** Widget ids of a tab, in stored order. */
export function widgetsForTab(tree: WidgetTree, tab: AdminTabKey): string[] {
  return Object.keys(tree.widgets)
    .filter((id) => tree.widgets[id]?.owner === tab)
    .sort((a, b) => (tree.widgets[a].order - tree.widgets[b].order) || a.localeCompare(b));
}

/** Move + reorder in one step. Pure — returns a new tree. */
export function moveWidget(
  tree: WidgetTree,
  widgetId: string,
  target: { tab?: AdminTabKey; before?: string; append?: boolean },
): WidgetTree {
  const next: WidgetTree = { version: 1, tabs: [...tree.tabs], widgets: { ...tree.widgets } };
  const current = next.widgets[widgetId];
  if (!current) return tree;
  const destTab = target.tab ?? current.owner;
  if (!ADMIN_TABS.some((t) => t.key === destTab)) return tree;

  const list = widgetsForTab(next, destTab).filter((id) => id !== widgetId);
  let index = list.length;
  if (target.before && list.includes(target.before)) index = list.indexOf(target.before);
  else if (target.append || !target.before) index = list.length;
  list.splice(index, 0, widgetId);

  for (const [id, st] of Object.entries(next.widgets)) {
    if (id === widgetId) next.widgets[id] = { ...st, owner: destTab };
  }
  list.forEach((id, i) => { next.widgets[id] = { ...next.widgets[id], order: i }; });
  return next;
}

/** Shift a widget up/down inside its own tab. */
export function nudgeWidget(tree: WidgetTree, widgetId: string, direction: -1 | 1): WidgetTree {
  const st = tree.widgets[widgetId];
  if (!st) return tree;
  const list = widgetsForTab(tree, st.owner);
  const i = list.indexOf(widgetId);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= list.length) return tree;
  const swapped = [...list];
  [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
  const next: WidgetTree = { version: 1, tabs: [...tree.tabs], widgets: { ...tree.widgets } };
  swapped.forEach((id, k) => { next.widgets[id] = { ...next.widgets[id], order: k }; });
  return next;
}

export function setWidgetEnabled(tree: WidgetTree, widgetId: string, enabled: boolean): WidgetTree {
  if (!tree.widgets[widgetId]) return tree;
  return { ...tree, widgets: { ...tree.widgets, [widgetId]: { ...tree.widgets[widgetId], enabled } } };
}

export function moveTab(tree: WidgetTree, tabKey: AdminTabKey, direction: -1 | 1): WidgetTree {
  const i = tree.tabs.indexOf(tabKey);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= tree.tabs.length) return tree;
  const tabs = [...tree.tabs];
  [tabs[i], tabs[j]] = [tabs[j], tabs[i]];
  return { ...tree, tabs };
}

export function isValidWidgetTree(raw: string): boolean {
  if (!raw) return true; // empty means "defaults"
  try {
    const parsed = JSON.parse(raw) as WidgetTree;
    return Boolean(parsed && typeof parsed === "object" && parsed.widgets && typeof parsed.widgets === "object");
  } catch {
    return false;
  }
}
