"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DatabaseZap, Save, Trash2 } from "lucide-react";
import { AgsLoaderInline } from "@/components/ui/ags-loader";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { safeJson } from "@/lib/safe-json";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { isPrivilegedFresh } from "@/lib/cache-scheduler";
import { cn } from "@/lib/utils";
import {
  MODULES,
  ROLES,
  SCHEDULE_MODES,
  parseScheduler,
  policyFor,
  serializeScheduler,
  viewerCacheRules,
  type CacheModule,
  type ScheduleMode,
  type SchedulerConfig,
} from "@/lib/cache-scheduler";
import { cacheInventory, deltaSync, invalidateCache, readCache, watermarkOf, writeCache } from "@/lib/local-cache";

export const CACHE_CONFIG_SAVED_EVENT = "ags-cache-config-saved";

/**
 * Cache & Load Scheduler (Admin Control Panel → DATABASE & ENV, directly below
 * "Loaded environment variables").
 *
 * Controls what the browser is allowed to serve locally instead of asking Cloudflare for
 * it again — the fix for 20-50 requests per refresh. Three layers, most specific wins:
 * per-user override > per-role > per-module > global default.
 *
 *   • "Cache" checkbox per module  → mirrored in IndexedDB / localStorage at all
 *   • "Delta" checkbox per module  → revalidate asks for `updatedSince=<watermark>` so
 *                                     only rows with `updated_at > last_synced_at` travel
 *   • "Schedule for Load"          → Manual / On Action (never any background traffic),
 *                                     5m, 15m, 1h or Daily
 *   • "Sync New Changes Only"      → runs one delta pass now, for every cached module
 *
 * Everything persists to `system_settings.cache_load_scheduler` through the existing
 * /api/settings/system route, so the policy follows the user across devices and is
 * delivered to the app with the other public flags (no extra request).
 */
export function CacheSchedulerPanel({
  compact = false,
  viewerRole = null,
  userId = null,
}: {
  compact?: boolean;
  /**
   * Role of the person using the panel. ADMIN reads everything fresh and may run a full
   * sync; every other role is cache-first and only the modules ticked below will refresh.
   * Falls back to the viewerRole carried on the public flags.
   */
  viewerRole?: string | null;
  userId?: string | null;
}) {
  const { flags, refresh } = useFeatureFlags();
  const effectiveRole = viewerRole ?? ((flags as { viewerRole?: string } | undefined)?.viewerRole ?? null);
  const [cfg, setCfg] = useState<SchedulerConfig>(() => parseScheduler(null));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [inventory, setInventory] = useState<Awaited<ReturnType<typeof cacheInventory>>>([]);
  const [users, setUsers] = useState<Array<{ id: string; name: string; email: string; role: string }>>([]);
  const [pickedUser, setPickedUser] = useState<string>("");

  useEffect(() => {
    if (flags?.cacheScheduler) setCfg(parseScheduler(JSON.stringify(flags.cacheScheduler)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(flags?.cacheScheduler ?? null)]);

  const loadInventory = useCallback(async () => {
    setInventory(await cacheInventory());
  }, []);

  useEffect(() => {
    void loadInventory();
    const onFocus = () => void loadInventory();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadInventory]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/agents", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await safeJson(res)) as { rows?: Array<{ id: string; name: string; email: string; role: string }> };
        if (alive && Array.isArray(json?.rows)) setUsers(json.rows.slice(0, 200));
      } catch {
        /* the user-override list is optional */
      }
    })();
    return () => { alive = false; };
  }, []);

  const update = useCallback((next: Partial<SchedulerConfig> | ((c: SchedulerConfig) => SchedulerConfig)) => {
    setCfg((current) => {
      const merged = typeof next === "function" ? next(current) : { ...current, ...next };
      return parseScheduler(JSON.stringify(merged));
    });
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates: { cache_load_scheduler: serializeScheduler(cfg) } }),
        cache: "no-store",
      });
      const json = (await safeJson(res)) as { ok?: boolean; error?: string };
      if (!res.ok) {
        toast.error(json?.error ?? `Could not save the cache policy (HTTP ${res.status})`);
        return;
      }
      window.dispatchEvent(new CustomEvent(CACHE_CONFIG_SAVED_EVENT, { detail: cfg }));
      setDirty(false);
      void refresh?.();
      toast.success("Cache policy saved — this tab is using it now");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }, [cfg, refresh]);

  /** Delta pass: for every cached module ask only for rows newer than its watermark. */
  /*
   * "Sync New Changes Only": one delta pass per cached module through /api/sync/delta,
   * which filters on updated_at > last_synced_at in Supabase itself. Admins additionally
   * get a full fresh read (their rules say cache: off), everyone else only the modules the
   * policy selects - so a refresh never bulk-downloads data they are not using.
   */
  const syncChangesOnly = useCallback(async () => {
    setSyncing(true);
    let modules = 0;
    let rows = 0;
    const nextWatermarks: Record<string, string> = { ...cfg.lastSyncedAt };
    try {
      for (const m of MODULES) {
        const policy = policyFor(cfg, m.key, { role: effectiveRole, userId });
        if (!policy.cache && !isPrivilegedFresh(effectiveRole)) continue;
        const out = await deltaSync(m.key as never, { bucket: "default", since: cfg.lastSyncedAt[m.key] ?? null });
        if (!out) continue;
        modules += 1;
        rows += out.count;
        if (out.watermark) nextWatermarks[m.key] = out.watermark;
      }
      update({ lastSyncedAt: nextWatermarks });
      await loadInventory();
      toast.success(
        rows === 0
          ? `No new changes - ${modules} module(s) checked against their last_synced_at`
          : `Delta sync complete - ${modules} module(s), ${rows} newly changed row(s) downloaded`,
      );
    } finally {
      setSyncing(false);
    }
  }, [cfg, loadInventory, update, effectiveRole, userId]);


  const roleRows = useMemo(() => ROLES.map((r) => ({ role: r, cfg: cfg.roles[r] ?? { enabled: true, modules: [] } })), [cfg.roles]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">
          Serve refreshes from the browser. Workers and Postgres are contacted only on a click, a
          manual sync, or a schedule you enable here.
        </p>
        <div className="flex items-center gap-2">
          {dirty ? <span className="rounded-md bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-800">unsaved</span> : null}
          <Button type="button" variant="outline" size="sm" onClick={() => void syncChangesOnly()} disabled={syncing}>
            {syncing ? <AgsLoaderInline label="Syncing changes…" className="mr-1.5" /> : null}
            {syncing ? "" : "Sync New Changes Only"}
          </Button>
          <Button type="button" size="sm" onClick={() => void save()} disabled={saving || !dirty}>
            <Save className="mr-1.5 h-3.5 w-3.5" /> {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>

      <label className="flex items-center gap-2 rounded-lg border bg-slate-50 px-3 py-2">
        <input
          type="checkbox"
          className="h-4 w-4 accent-indigo-600"
          checked={cfg.enabled}
          onChange={(e) => update({ enabled: e.target.checked })}
        />
        <span className="text-[12px] font-bold text-slate-800">Local-first caching (master switch)</span>
        <span className="ml-auto text-[10px] text-muted-foreground">off = every read goes live, as before</span>
      </label>

      <div className="flex items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Schedule for Load</span>
        <select
          className="rounded-lg border bg-white px-2 py-1 text-[12px]"
          value={cfg.globalSchedule}
          onChange={(e) => update({ globalSchedule: e.target.value as ScheduleMode })}
        >
          {SCHEDULE_MODES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <span className="text-[10px] text-muted-foreground">default for modules without their own schedule</span>
      </div>

      {/* module grid */}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Module</th>
              <th className="px-3 py-2 text-center">Cache locally</th>
              <th className="px-3 py-2 text-center">Delta only</th>
              <th className="px-3 py-2">Schedule for Load</th>
              <th className="px-3 py-2 text-right">Last synced</th>
            </tr>
          </thead>
          <tbody>
            {MODULES.map((m) => {
              const p = cfg.modules[m.key] ?? { cache: true, schedule: "manual" as ScheduleMode, delta: m.delta, ttlMs: 600_000 };
              return (
                <tr key={m.key} className="border-t">
                  <td className="px-3 py-1.5">
                    <span className="font-bold text-slate-800">{m.label}</span>
                    {!m.delta ? <span className="ml-1 text-[10px] text-muted-foreground">(no delta support)</span> : null}
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-indigo-600"
                      checked={p.cache}
                      onChange={(e) => update((c) => ({ ...c, modules: { ...c.modules, [m.key]: { ...p, cache: e.target.checked } } }))}
                    />
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-indigo-600 disabled:opacity-30"
                      disabled={!m.delta}
                      checked={p.delta && m.delta}
                      onChange={(e) => update((c) => ({ ...c, modules: { ...c.modules, [m.key]: { ...p, delta: e.target.checked } } }))}
                    />
                  </td>
                  <td className="px-3 py-1.5">
                    <select
                      className="rounded border bg-white px-1.5 py-1 text-[11px]"
                      value={p.schedule}
                      onChange={(e) => update((c) => ({ ...c, modules: { ...c.modules, [m.key]: { ...p, schedule: e.target.value as ScheduleMode } } }))}
                    >
                      {SCHEDULE_MODES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono text-[10px] text-slate-500">
                    {cfg.lastSyncedAt[m.key] ? new Date(cfg.lastSyncedAt[m.key]).toLocaleString("en-GB", { hour12: false }) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* role matrix */}
      {!compact ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2 text-center">Local cache</th>
                {MODULES.map((m) => <th key={m.key} className="px-1 py-2 text-center" title={m.label}>{abbr(m.label)}</th>)}
              </tr>
            </thead>
            <tbody>
              {roleRows.map(({ role, cfg: rc }) => (
                <tr key={role} className="border-t">
                  <td className="px-3 py-1.5 font-bold text-slate-800">{role}</td>
                  <td className="px-3 py-1.5 text-center">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-indigo-600"
                      checked={rc.enabled}
                      onChange={(e) => update((c) => ({ ...c, roles: { ...c.roles, [role]: { ...rc, enabled: e.target.checked } } }))}
                    />
                  </td>
                  {MODULES.map((m) => {
                    const on = rc.modules.includes(m.key);
                    return (
                      <td key={m.key} className="px-1 py-1.5 text-center">
                        <input
                          type="checkbox"
                          className="h-3 w-3 accent-indigo-600"
                          checked={on}
                          disabled={!rc.enabled}
                          onChange={(e) =>
                            update((c) => ({
                              ...c,
                              roles: { ...c.roles, [role]: { ...rc, modules: e.target.checked ? [...rc.modules, m.key] : rc.modules.filter((x) => x !== m.key) } },
                            }))
                          }
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t bg-slate-50 px-3 py-1.5 text-[10px] text-muted-foreground">
            Tick a role + module to cache that module for that role only. Unticked rows fall back to the module policy above.
          </p>
        </div>
      ) : null}

      {/* per-user override */}
      {!compact ? (
        <div className="rounded-lg border p-3">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Per-user override</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="min-w-[220px] rounded-lg border bg-white px-2 py-1.5 text-[12px]"
              value={pickedUser}
              onChange={(e) => setPickedUser(e.target.value)}
            >
              <option value="">Select a user…</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name || u.email} · {u.role}</option>)}
            </select>
            {pickedUser ? (
              <>
                <label className="flex items-center gap-1.5 text-[11px] font-bold">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-indigo-600"
                    checked={cfg.users[pickedUser]?.enabled !== false}
                    onChange={(e) =>
                      update((c) => ({ ...c, users: { ...c.users, [pickedUser]: { enabled: e.target.checked, modules: c.users[pickedUser]?.modules ?? [] } } }))
                    }
                />
                enabled
              </label>
              {MODULES.slice(0, 8).map((m) => (
                <label key={m.key} className="flex items-center gap-1 rounded border px-1.5 py-1 text-[10px]" title={m.label}>
                  <input
                    type="checkbox"
                    className="h-3 w-3 accent-indigo-600"
                    checked={(cfg.users[pickedUser]?.modules ?? []).includes(m.key)}
                    onChange={(e) =>
                      update((c) => {
                        const cur = c.users[pickedUser] ?? { enabled: true, modules: [] };
                        return { ...c, users: { ...c.users, [pickedUser]: { ...cur, modules: e.target.checked ? [...cur.modules, m.key] : cur.modules.filter((x) => x !== m.key) } } };
                      })
                    }
                  />
                  {abbr(m.label)}
                </label>
              ))}
            </>
            ) : <span className="text-[11px] text-muted-foreground">{users.length ? "Pick a user to pin their cache policy." : "No users loaded."}</span>}
          </div>
        </div>
      ) : null}

      {/* what is actually mirrored in this browser */}
      <div className="rounded-lg border">
        <div className="flex items-center justify-between border-b bg-slate-50 px-3 py-2">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            <DatabaseZap className="h-3.5 w-3.5" /> Mirrored in this browser ({inventory.length})
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void loadInventory()}>Refresh</Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => { await invalidateCache(); await loadInventory(); toast.success("Local cache cleared — next load refetches once"); }}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" /> Clear
            </Button>
          </div>
        </div>
        {inventory.length === 0 ? (
          <p className="px-3 py-3 text-[11px] text-muted-foreground">Nothing cached yet. Load a page, then come back here.</p>
        ) : (
          <table className="w-full text-left text-[11px]">
            <tbody>
              {inventory.slice(0, 14).map((row) => (
                <tr key={`${row.module}-${row.bucket}`} className="border-t">
                  <td className="px-3 py-1.5 font-bold text-slate-700">{row.module}</td>
                  <td className="px-3 py-1.5 text-slate-500">{row.bucket}</td>
                  <td className="px-3 py-1.5 text-slate-500">{row.rows ?? "-"} rows</td>
                  <td className="px-3 py-1.5 text-right font-mono text-[10px] text-slate-500">{Math.round((Date.now() - row.at) / 1000)}s ago</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/** Endpoints that support `updatedSince` — one entry per cached module. */
function endpointFor(module: CacheModule, since: string | null): string | null {
  const map: Partial<Record<CacheModule, string>> = {
    settings: "/api/settings/system",
    featureFlags: "/api/settings/public",
    requests: "/api/request-counts",
    notifications: "/api/notifications",
    decisionNotices: "/api/decision-notices",
    myLeads: "/api/my-leads",
    leads: "/api/leads",
    agents: "/api/agents",
    commission: "/api/commission",
    tickets: "/api/support/tickets",
    broadcasts: "/api/broadcasts",
    audit: "/api/audit-logs?limit=200",
    ribbon: "/api/ribbon-displays",
    profile: "/api/agent/profile",
    research: "/api/research-leads",
  };
  const base = map[module];
  if (!base) return null;
  if (!since) return base;
  return base + (base.includes("?") ? "&" : "?") + `updatedSince=${encodeURIComponent(since)}`;
}

function abbr(label: string): string {
  return label
    .split(/[\s/]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}
