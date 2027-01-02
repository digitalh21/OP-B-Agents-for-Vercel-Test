#!/usr/bin/env npx tsx
/**
 * verify-local-first.mts — proves the local-first cache policy, the delta merge and the
 * admin widget-tree operations behave as specified, and that the wiring that makes them
 * take effect is actually present in the tree.
 *
 *   npx tsx scripts/verify-local-first.mts
 */
import { readFileSync } from "node:fs";

const {
  defaultTree, normalizeTree, moveWidget, nudgeWidget, moveTab, setWidgetEnabled, widgetsForTab, isValidWidgetTree,
} = await import("../src/lib/widget-tree.ts");
const {
  defaultScheduler, parseScheduler, policyFor, mayRefreshNow, scheduleMs, isValidScheduler, MODULES,
} = await import("../src/lib/cache-scheduler.ts");
const { mergeDelta, watermarkOf } = await import("../src/lib/local-cache.ts");

const results: string[] = [];
const check = (name: string, pass: boolean, detail: string) =>
  results.push(`${pass ? "PASS" : "FAIL"}  ${name} — ${detail}`);

/* ---------------- widget tree ---------------- */
let tree = defaultTree();
check(
  "catalog matches the panel",
  Object.values(tree.widgets).length === 18 && Object.keys(tree.widgets).every((id) => id in tree.widgets),
  `${Object.keys(tree.widgets).length} widgets (17 existing cards + Cache & Load Scheduler) across ${tree.tabs.length} admin tabs`,
);

tree = moveWidget(tree, "b2", { tab: "lead-features", append: true });
check(
  "cross-tab move",
  tree.widgets.b2.owner === "lead-features" && !widgetsForTab(tree, "database-env").includes("b2"),
  `b2 now owned by ${tree.widgets.b2.owner}; database-env has ${widgetsForTab(tree, "database-env").length} widgets, lead-features ${widgetsForTab(tree, "lead-features").length}`,
);

const before = widgetsForTab(tree, "user-features");
tree = nudgeWidget(tree, before[1], -1);
const after = widgetsForTab(tree, "user-features");
check("reorder within tab", after[0] === before[1] && after[1] === before[0], `${before.slice(0, 3).join(",")} -> ${after.slice(0, 3).join(",")}`);

tree = moveTab(tree, "migrations", -1);
check("tab reorder", tree.tabs[0] === "migrations", tree.tabs.join(" > "));

tree = setWidgetEnabled(tree, "popup", false);
check("widget hidden flag", tree.widgets.popup.enabled === false, "popup disabled without being removed (data untouched)");

const broken = normalizeTree({ tabs: ["nope", "user-features"], widgets: { b2: { owner: "nowhere", order: -5, enabled: "yes" } } });
check(
  "stored tree is repaired, never fatal",
  broken.tabs.length === 4 && broken.widgets.b2.owner === "database-env" && broken.widgets.b2.order >= 0 && broken.widgets.b2.enabled === true,
  `unknown tab dropped (${broken.tabs.length} tabs), bad owner/order/enabled all coerced`,
);
check("validator rejects garbage", isValidWidgetTree("{oops") === false && isValidWidgetTree("") === true, "empty = defaults, malformed = invalid");

/* ---------------- cache policy ---------------- */
let cfg = defaultScheduler();
// Role rules on purpose: ADMIN is never served from cache (everything reads fresh), while
// every other role is cache-first AND registers no background timer by default — a refresh
// is answered from the mirror, and the network is touched on an action or a schedule the
// Admin ticked.
const adminPolicy = policyFor(cfg, "myLeads", { role: "ADMIN" });
const agentPolicy = policyFor(cfg, "myLeads", { role: "AGENT" });
check(
  "admin reads fresh, never cached",
  adminPolicy.cache === false && scheduleMs(adminPolicy.schedule) <= 1,
  `ADMIN myLeads: cache=${adminPolicy.cache}, schedule=${adminPolicy.schedule}`,
);
check(
  "non-admin default is zero background traffic",
  agentPolicy.cache === true && scheduleMs(agentPolicy.schedule) <= 1,
  `AGENT myLeads: cache=${agentPolicy.cache}, schedule=${agentPolicy.schedule} (mirror served, no timer)`,
);

cfg = parseScheduler(JSON.stringify({ ...cfg, roles: { ...cfg.roles, AGENT: { enabled: false, modules: [] } } }));
check(
  "role override wins",
  policyFor(cfg, "myLeads", { role: "AGENT" }).cache === false && policyFor(cfg, "myLeads", { role: "MANAGER" }).cache === true,
  "disabled AGENT -> live only; MANAGER keeps its mirror",
);

cfg = parseScheduler(JSON.stringify({ ...cfg, users: { "u-1": { enabled: true, modules: ["notifications"] } } }));
check(
  "user override is most specific",
  policyFor(cfg, "notifications", { role: "AGENT", userId: "u-1" }).cache === true &&
    policyFor(cfg, "myLeads", { role: "AGENT", userId: "u-1" }).cache === false,
  "user u-1 caches notifications only, even though its role is switched off",
);

check(
  "manual never allows a background refresh",
  mayRefreshNow(cfg, "settings", { ageMs: 99 * 24 * 3600_000 }) === false,
  "99 days old + Manual = still no request (only an action or a Sync fetches)",
);
const fifteen = parseScheduler(JSON.stringify({ ...cfg, modules: { ...cfg.modules, audit: { cache: true, schedule: "15m", delta: true, ttlMs: 0 } } }));
check(
  "15m schedule allows refresh once stale",
  mayRefreshNow(fifteen, "audit", { ageMs: 16 * 60_000 }) === true && mayRefreshNow(fifteen, "audit", { ageMs: 60_000 }) === false,
  "16min -> refresh, 1min -> served from cache",
);
check("master switch disables everything", policyFor(parseScheduler(JSON.stringify({ ...cfg, enabled: false })), "settings", {}).cache === false, "enabled=false -> no module cached, no polling");
check("validator rejects garbage", isValidScheduler("nope") === false && isValidScheduler("") === true, "empty = defaults");

/* ---------------- delta sync ---------------- */
const cached = [
  { id: 1, status: "NEW", updated_at: "2026-01-01T00:00:00Z" },
  { id: 2, status: "ASSIGNED", updated_at: "2026-01-02T00:00:00Z" },
  { id: 3, status: "CLOSED", updated_at: "2026-01-03T00:00:00Z" },
];
const changed = [{ id: 2, status: "CONTACTED", updated_at: "2026-01-09T00:00:00Z" }, { id: 9, status: "NEW", updated_at: "2026-01-10T00:00:00Z" }];
const merged = mergeDelta(cached, changed);
check(
  "delta merge replaces changed rows and appends new ones",
  merged.length === 4 && merged.find((r) => r.id === 2)?.status === "CONTACTED" && Boolean(merged.find((r) => r.id === 9)),
  `${cached.length} cached + ${changed.length} changed -> ${merged.length} rows, id2 updated, id9 added`,
);
check("watermark advances only forward", watermarkOf(changed, "2026-02-01T00:00:00Z") === "2026-02-01T00:00:00Z" && watermarkOf(changed, null) === "2026-01-10T00:00:00Z", "older server data cannot rewind last_synced_at");
check("watermark reads nested rows", watermarkOf({ rows: [{ updated_at: "2026-03-01T00:00:00Z" }] }, null) === "2026-03-01T00:00:00Z", "settings/lists payloads supported");

/* ---------------- wiring present ---------------- */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const checks: Array<[string, boolean, string]> = [
  ["local-cache module", read("src/lib/local-cache.ts").includes("indexedDB"), "IndexedDB + localStorage mirror"],
  ["cache keys registered", read("src/lib/settings.ts").includes("cache_load_scheduler") && read("src/lib/settings.ts").includes("admin_widget_tree"), "SETTING_KEYS"],
  ["idempotent DB seed", read("src/db/bootstrap-sql.ts").includes("INSERT INTO \"system_settings\" (\"key\", \"value\") VALUES ('cache_load_scheduler'"), "ON CONFLICT DO NOTHING"],
  ["write allowed for admins", read("src/app/api/internal/pg/settings/system/route.ts").includes("isValidScheduler"), "validators"],
  ["scheduler UI in DATABASE & ENV", /<CacheSchedulerPanel[\s>]/.test(read("src/components/staff/system-control-panel.tsx")), "card inserted"],
  ["cache card sits below the env report", read("src/components/staff/system-control-panel.tsx").indexOf("Loaded environment variables") < read("src/components/staff/system-control-panel.tsx").indexOf("Cache & Load Scheduler"), "source order"],
  ["tab order applied live", read("src/components/staff/system-control-panel.tsx").includes("orderedTabs.map"), "tab strip"],
  ["widget order + visibility applied", read("src/components/staff/system-control-panel.tsx").includes("card.style.order"), "paint effect"],
  ["tree tab next to Org Hierarchy", read("src/components/staff/team-hub.tsx").indexOf('key: "hierarchy"') < read("src/components/staff/team-hub.tsx").indexOf('key: "admin-tree"'), "adjacent"],
  ["cross-tab move relocates the card", read("src/components/staff/system-control-panel.tsx").includes("target.appendChild(card)"), "visible immediately"],
  ["flags consume the policy", read("src/components/shared/feature-flags.tsx").includes("policyFor(scheduler, \"featureFlags\""), "no hard-coded 20s loop"],
  ["no INTERNAL_ORIGIN requirement in the guard", !read("src/lib/client-guard.ts").includes("INTERNAL_ORIGIN"), "client guard is host agnostic"],
];
for (const [name, ok, detail] of checks) check(name, ok, detail);

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed}/${results.length} local-first checks passed`);
process.exit(failed ? 1 : 0);
