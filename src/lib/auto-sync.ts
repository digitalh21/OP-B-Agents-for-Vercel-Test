/**
 * Auto-Sync & Module Sync Matrix — dependency-free (safe for client bundles).
 *
 * Stored as ONE JSONB row in `system_settings.auto_sync_config`:
 *   {
 *     site_wide_enabled: true,                    // master kill switch
 *     interval_value: 30, interval_unit: "seconds", // sync cadence
 *     roles_enabled: { admin:true, hr:true, manager:true, agent:true },
 *     modules: { leads:true, research:true, menu_matrix:true, broadcasts:true,
 *                tickets:true, slabs:true, approvals:true, settings:true, audit:true },
 *   }
 *
 * Runtime behaviour lives in FeatureFlags (client polls /api/settings/public)
 * + the AppShell auto-sync hook, which refreshes enabled modules on the
 * configured cadence for the ACTIVE session role.
 */

export const INTERVAL_VALUES: readonly number[] = [1, 2, 3, 5, 6, 10, 12, 15, 20, 24, 30, 45];
export const INTERVAL_UNITS = ["seconds", "minutes", "days"] as const;
export type IntervalUnit = (typeof INTERVAL_UNITS)[number];

export const ROLE_KEYS = ["admin", "hr", "manager", "agent"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];
export const ROLE_KEY_LABELS: Record<RoleKey, string> = {
  admin: "Admin",
  hr: "HR",
  manager: "Manager",
  agent: "Telecaller Agent",
};

export const AUTO_SYNC_MODULES = [
  { key: "leads", label: "Leads & Lead Sheet", hint: "Pipeline statuses, call statuses, assignments and counters" },
  { key: "research", label: "Open Pool & Research Leads", hint: "Staging queue, promote-to-SYS and pool health" },
  { key: "menu_matrix", label: "Role Menu & Route Visibility Matrix", hint: "All 27 routes × 4 roles" },
  { key: "broadcasts", label: "Broadcasts, Banners & Drip Schedules", hint: "Templates, drip sequences, schedule dispatch" },
  { key: "tickets", label: "Support & Requests", hint: "Open-tickets badge and the help-desk inbox" },
  { key: "slabs", label: "Agent Slabs, Quotas & Wallet Balances", hint: "Commission slabs, daily quotas, payouts" },
  { key: "approvals", label: "Approvals & KYC / Bank Locks", hint: "KYC submissions, deals, corrections, withdrawals" },
  { key: "settings", label: "System Settings & Feature Toggles", hint: "Admin Control Panel switches, maintenance popup, quota" },
  { key: "audit", label: "Audit Trail & Activity Logs", hint: "Immutable admin & system logs" },
] as const;
export type ModuleKey = (typeof AUTO_SYNC_MODULES)[number]["key"];

export type ModuleGate = { global: boolean; admin: boolean; hr: boolean; manager: boolean; agent: boolean };
export type AutoSyncConfig = {
  site_wide_enabled: boolean;
  interval_value: number;
  interval_unit: IntervalUnit;
  roles_enabled: Record<RoleKey, boolean>;
  modules: Record<ModuleKey, ModuleGate>;
};

const ALL_ON: ModuleGate = { global: true, admin: true, hr: true, manager: true, agent: true };
export const AUTO_SYNC_DEFAULT: AutoSyncConfig = {
  site_wide_enabled: true,
  interval_value: 30,
  interval_unit: "seconds",
  roles_enabled: { admin: true, hr: true, manager: true, agent: true },
  modules: {
    leads: { ...ALL_ON },
    research: { ...ALL_ON },
    menu_matrix: { ...ALL_ON },
    broadcasts: { ...ALL_ON },
    tickets: { ...ALL_ON },
    slabs: { ...ALL_ON },
    approvals: { ...ALL_ON },
    settings: { ...ALL_ON },
    audit: { ...ALL_ON },
  },
};

const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const asBool = (v: unknown, fallback: boolean): boolean => (isBool(v) ? v : fallback);
const clampInt = (v: unknown, allowed: readonly number[], fallback: number): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return allowed.includes(n) ? n : fallback;
};

export function roleKeyFor(role: string): RoleKey {
  const r = (role ?? "").trim().toUpperCase().replace(/[-\s]+/g, "_");
  if (r === "ADMIN" || r === "SUPER_ADMIN" || r === "SUPERADMIN") return "admin";
  if (r === "HR" || r === "HUMAN_RESOURCES" || r === "HR_MANAGER") return "hr";
  if (r === "MANAGER" || r === "TEAM_LEAD" || r === "SUPERVISOR") return "manager";
  return "agent"; // AGENT (telecaller_agent normalised upstream)
}

/** Parse + normalise an auto_sync_config string. Never throws — falls back to defaults. */
export function parseAutoSyncConfig(raw: string | undefined | null): AutoSyncConfig {
  const text = (raw ?? "").trim();
  if (!text) return AUTO_SYNC_DEFAULT;
  try {
    const j = JSON.parse(text) as Partial<AutoSyncConfig> & Record<string, unknown>;
    if (!j || typeof j !== "object" || Array.isArray(j)) return AUTO_SYNC_DEFAULT;
    const unit = String(j.interval_unit ?? "seconds").toLowerCase();
    const modules = { ...AUTO_SYNC_DEFAULT.modules };
    const rawModules = (j.modules ?? {}) as Record<string, unknown>;
    for (const m of AUTO_SYNC_MODULES) {
      const raw = rawModules[m.key];
      if (typeof raw === "boolean") {
        // legacy flat shape: one boolean per module -> all roles follow it
        modules[m.key] = { global: raw, admin: raw, hr: raw, manager: raw, agent: raw };
      } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const g = raw as Record<string, unknown>;
        modules[m.key] = {
          global: asBool(g.global, true),
          admin: asBool(g.admin, true),
          hr: asBool(g.hr, true),
          manager: asBool(g.manager, true),
          agent: asBool(g.agent, true),
        };
      } else {
        modules[m.key] = { ...ALL_ON };
      }
    }
    const roles = { ...AUTO_SYNC_DEFAULT.roles_enabled };
    for (const k of ROLE_KEYS) roles[k] = asBool((j.roles_enabled as Record<string, unknown> | undefined)?.[k], true);
    return {
      site_wide_enabled: asBool(j.site_wide_enabled, true),
      interval_value: clampInt(j.interval_value, INTERVAL_VALUES, 30),
      interval_unit: (INTERVAL_UNITS as readonly string[]).includes(unit) ? (unit as IntervalUnit) : "seconds",
      roles_enabled: roles,
      modules,
    };
  } catch {
    return AUTO_SYNC_DEFAULT;
  }
}

export function serializeAutoSyncConfig(cfg: AutoSyncConfig): string {
  return JSON.stringify(cfg);
}

/** Hard floor: never fire faster than every 10 seconds, no matter what was configured. */
export function autoSyncIntervalMs(cfg: AutoSyncConfig): number {
  const value = clampInt(cfg.interval_value, INTERVAL_VALUES, 30);
  const unitMs = cfg.interval_unit === "days" ? 86_400_000 : cfg.interval_unit === "minutes" ? 60_000 : 1_000;
  return Math.max(10_000, value * unitMs);
}

/** True when that module may sync for that role (master + role + module-global + module-role). */
export function moduleEnabledFor(cfg: AutoSyncConfig, module: ModuleKey, role: RoleKey): boolean {
  const m = cfg.modules[module];
  if (!m) return false;
  if (!cfg.site_wide_enabled) return false;
  if (!cfg.roles_enabled[role]) return false;
  return m.global && m[role];
}

/** List of module keys enabled for the active role — the client hook syncs only these. */
export function enabledModulesFor(cfg: AutoSyncConfig, role: RoleKey): ModuleKey[] {
  return AUTO_SYNC_MODULES.filter((m) => moduleEnabledFor(cfg, m.key, role)).map((m) => m.key);
}

export function isAutoSyncConfig(v: string): boolean {
  try {
    const j = JSON.parse(v) as Partial<AutoSyncConfig> & Record<string, unknown>;
    if (!j || typeof j !== "object" || Array.isArray(j)) return false;
    if (typeof j.site_wide_enabled !== "boolean") return false;
    if (!INTERVAL_VALUES.includes(Number(j.interval_value))) return false;
    if (!(INTERVAL_UNITS as readonly string[]).includes(String(j.interval_unit))) return false;
    if (!j.roles_enabled || typeof j.roles_enabled !== "object") return false;
    if (!j.modules || typeof j.modules !== "object") return false;
    for (const k of ROLE_KEYS) if (typeof (j.roles_enabled as Record<string, unknown>)[k] !== "boolean") return false;
    const rawModules = j.modules as Record<string, unknown>;
    for (const m of AUTO_SYNC_MODULES) {
      const raw = rawModules[m.key];
      if (typeof raw === "boolean") continue;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
      for (const k of ["global", ...ROLE_KEYS]) if (typeof (raw as Record<string, unknown>)[k] !== "boolean") return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** "Active: Syncing every 30 Seconds" — the live human-readable label. */
export function autoSyncLabel(cfg: AutoSyncConfig): string {
  const unit = cfg.interval_unit === "minutes" ? (cfg.interval_value === 1 ? "Minute" : "Minutes") : cfg.interval_unit === "days" ? (cfg.interval_value === 1 ? "Day" : "Days") : cfg.interval_value === 1 ? "Second" : "Seconds";
  return `Active: Syncing every ${cfg.interval_value} ${unit}`;
}
