/**
 * Cache & Load Scheduler — the policy model behind local-first loading.
 *
 * Shared by the Admin UI, the browser cache (src/lib/local-cache.ts) and the server
 * (settings validation), so it must stay dependency-free: no React, no `@/db`, no next/*.
 *
 * Every module (settings, feature flags, request counts, lists…) resolves a policy from
 * three layers, most specific wins:
 *   user override  >  role override  >  module policy  >  global default
 * and the policy says whether the module is cached locally at all, when it may go to the
 * network (Manual/On Action or a schedule), and whether it may use a delta fetch
 * (`updated_at > last_synced_at`) instead of refetching the whole list.
 */

export type ScheduleMode = "manual" | "action" | "5m" | "15m" | "1h" | "daily";
export const SCHEDULE_MODES: Array<{ value: ScheduleMode; label: string; ms: number }> = [
  { value: "manual", label: "Manual / On Action", ms: 0 },
  { value: "action", label: "On Action only", ms: 1 },
  { value: "5m", label: "Every 5 minutes", ms: 5 * 60_000 },
  { value: "15m", label: "Every 15 minutes", ms: 15 * 60_000 },
  { value: "1h", label: "Every hour", ms: 60 * 60_000 },
  { value: "daily", label: "Daily", ms: 24 * 60 * 60_000 },
];

export const ROLES = ["ADMIN", "HR", "MANAGER", "AGENT"] as const;

export type CacheModule =
  | "settings" | "featureFlags" | "requests" | "notifications" | "decisionNotices"
  | "myLeads" | "leads" | "pipeline" | "agents" | "commission" | "tickets"
  | "broadcasts" | "audit" | "ribbon" | "profile" | "research";

export const MODULES: Array<{ key: CacheModule; label: string; delta: boolean }> = [
  { key: "settings", label: "Settings & system flags", delta: true },
  { key: "featureFlags", label: "Feature flags / public config", delta: true },
  { key: "requests", label: "Request counts (badges)", delta: false },
  { key: "notifications", label: "Notifications", delta: true },
  { key: "decisionNotices", label: "Decision notices", delta: true },
  { key: "myLeads", label: "My Leads list", delta: true },
  { key: "leads", label: "Lead sheet list", delta: true },
  { key: "pipeline", label: "Pipeline board", delta: true },
  { key: "research", label: "Research workspace", delta: true },
  { key: "agents", label: "Agents directory", delta: true },
  { key: "commission", label: "Commission & slabs", delta: true },
  { key: "tickets", label: "Tickets & thread", delta: true },
  { key: "broadcasts", label: "Broadcasts & overlays", delta: true },
  { key: "audit", label: "Audit trail", delta: true },
  { key: "ribbon", label: "Top ribbon config", delta: false },
  { key: "profile", label: "Profile & digital ID", delta: true },
];

export type ModulePolicy = {
  /** cached in IndexedDB/localStorage at all */
  cache: boolean;
  /** how often the network may be touched without an explicit user action */
  schedule: ScheduleMode;
  /** fetch only rows with updated_at > last_synced_at */
  delta: boolean;
  /** ms an already cached copy is considered fresh regardless of schedule */
  ttlMs: number;
};

export type RoleOverride = { enabled: boolean; modules: CacheModule[] };

export type SchedulerConfig = {
  version: 1;
  enabled: boolean;
  globalSchedule: ScheduleMode;
  modules: Partial<Record<CacheModule, ModulePolicy>>;
  roles: Partial<Record<(typeof ROLES)[number], RoleOverride>>;
  users: Record<string, RoleOverride>;
  /** per-module watermark used by delta sync */
  lastSyncedAt: Record<string, string>;
};

const basePolicy = (over: Partial<ModulePolicy> = {}): ModulePolicy => ({
  cache: true,
  schedule: "manual",
  delta: true,
  ttlMs: 10 * 60_000,
  ...over,
});

export function defaultScheduler(): SchedulerConfig {
  const modules = {} as Record<CacheModule, ModulePolicy>;
  for (const m of MODULES) {
    modules[m.key] = basePolicy({
      // Volatile badge counters stay live; lists and config are cached locally.
      schedule: m.key === "requests" || m.key === "notifications" ? "15m" : "manual",
      delta: m.delta,
      ttlMs: m.key === "settings" || m.key === "featureFlags" ? 30 * 60_000 : 10 * 60_000,
    });
  }
  return {
    version: 1,
    enabled: true,
    globalSchedule: "manual",
    modules,
    roles: {
      ADMIN: { enabled: true, modules: [] },
      HR: { enabled: true, modules: [] },
      MANAGER: { enabled: true, modules: [] },
      AGENT: { enabled: true, modules: ["myLeads", "notifications", "requests", "commission", "profile", "tickets"] },
    },
    users: {},
    lastSyncedAt: {},
  };
}

export function scheduleMs(mode: ScheduleMode): number {
  return SCHEDULE_MODES.find((s) => s.value === mode)?.ms ?? 0;
}

export function parseScheduler(raw: string | null | undefined): SchedulerConfig {
  const base = defaultScheduler();
  if (!raw) return base;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return base; }
  if (!parsed || typeof parsed !== "object") return base;
  const p = parsed as Partial<SchedulerConfig>;
  const out: SchedulerConfig = {
    version: 1,
    enabled: p.enabled !== false,
    globalSchedule: SCHEDULE_MODES.some((s) => s.value === p.globalSchedule) ? (p.globalSchedule as ScheduleMode) : base.globalSchedule,
    modules: { ...base.modules },
    roles: { ...base.roles, ...(p.roles ?? {}) },
    users: { ...(p.users ?? {}) },
    lastSyncedAt: { ...(p.lastSyncedAt ?? {}) },
  };
  for (const m of MODULES) {
    const mine = p.modules?.[m.key];
    if (!mine) continue;
    out.modules[m.key] = {
      cache: mine.cache !== false,
      schedule: SCHEDULE_MODES.some((s) => s.value === mine.schedule) ? mine.schedule : base.modules[m.key]!.schedule,
      delta: mine.delta !== false && m.delta,
      ttlMs: Number.isFinite(mine.ttlMs) ? Math.min(Math.max(Math.floor(mine.ttlMs as number), 0), 7 * 24 * 3600_000) : base.modules[m.key]!.ttlMs,
    };
  }
  return out;
}

export function serializeScheduler(v: SchedulerConfig): string {
  return JSON.stringify(v);
}

/**
 * Role semantics the Admin Control Panel enforces:
 *
 *   • ADMIN — never served from cache. Every module reads fresh, live stats stay live, and a
 *     FULL sync across all modules is allowed.
 *   • everyone else (AGENT / MANAGER / HR) — cache-first: a refresh is answered from
 *     IndexedDB / localStorage, and only the modules ticked in the Cache & Load Scheduler may
 *     refresh, on an action, a click/submit, or the "Sync New Changes Only" delta pass.
 *
 * One function so the UI, the cache and the delta route cannot disagree.
 */
export function isPrivilegedFresh(role: string | null | undefined): boolean {
  return String(role ?? "").toUpperCase() === "ADMIN";
}

export function canFullSync(role: string | null | undefined): boolean {
  return isPrivilegedFresh(role);
}

export function viewerCacheRules(role: string | null | undefined): { mode: "fresh" | "cache-first"; fullSync: boolean } {
  return isPrivilegedFresh(role)
    ? { mode: "fresh", fullSync: true }
    : { mode: "cache-first", fullSync: false };
}

/** The effective policy for a viewer: admin rule > user > role > module > global. */
export function policyFor(
  config: SchedulerConfig,
  module: CacheModule,
  ctx: { role?: string | null; userId?: string | null } = {},
): ModulePolicy {
  // Admins read everything live: no cache, no TTL, no background timer (they press Sync).
  if (isPrivilegedFresh(ctx.role)) return { cache: false, schedule: "action", delta: true, ttlMs: 0 };
  const mod = config.modules[module] ?? basePolicy();
  const role = (ctx.role ?? "").toUpperCase();
  const roleCfg = config.roles[role as (typeof ROLES)[number]];
  const userCfg = ctx.userId ? config.users[ctx.userId] : undefined;
  const override = userCfg ?? roleCfg;
  if (!config.enabled) return { ...mod, cache: false, schedule: "action", ttlMs: 0 };
  if (override && override.enabled === false) return { ...mod, cache: false, schedule: "action", ttlMs: 0 };
  if (override && Array.isArray(override.modules) && override.modules.length > 0 && !override.modules.includes(module)) {
    // this role/user opted into a specific module set only
    return { ...mod, cache: false, schedule: "action", ttlMs: 0 };
  }
  const schedule = config.globalSchedule === "manual" && mod.schedule === "manual" ? mod.schedule : mod.schedule;
  return { ...mod, schedule };
}

/** Should a background refresh be allowed right now for this module? */
export function mayRefreshNow(
  config: SchedulerConfig,
  module: CacheModule,
  ctx: { role?: string | null; userId?: string | null; ageMs: number },
): boolean {
  const p = policyFor(config, module, ctx);
  if (!p.cache) return false;
  if (p.ttlMs > 0 && ctx.ageMs < p.ttlMs) return false;
  const ms = scheduleMs(p.schedule);
  if (p.schedule === "manual" || p.schedule === "action" || ms <= 1) return false;
  return ctx.ageMs >= ms;
}

export function isValidScheduler(raw: string): boolean {
  if (!raw) return true;
  try { const v = JSON.parse(raw); return Boolean(v && typeof v === "object" && v.modules); } catch { return false; }
}
