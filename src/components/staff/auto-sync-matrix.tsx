"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, Loader2, RefreshCw, Save, X } from "lucide-react";
import { toast } from "sonner";
import { NativeSelect } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Badge, SectionCard } from "@/components/ui/field";
import {
  AUTO_SYNC_MODULES,
  INTERVAL_UNITS,
  INTERVAL_VALUES,
  ROLE_KEYS,
  ROLE_KEY_LABELS,
  autoSyncIntervalMs,
  autoSyncLabel,
  parseAutoSyncConfig,
  serializeAutoSyncConfig,
  type AutoSyncConfig,
  type ModuleKey,
  type RoleKey,
} from "@/lib/auto-sync";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";
import { startPoll } from "@/lib/client-guard";

function Switch({
  checked,
  disabled,
  busy,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled || busy}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "border-emerald-600 bg-emerald-600" : "border-slate-300 bg-slate-200",
      )}
    >
      <span
        className={cn(
          "inline-flex h-5 w-5 items-center justify-center rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-[22px]" : "translate-x-0.5",
        )}
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin text-slate-500" /> : null}
      </span>
    </button>
  );
}

/**
 * Auto-Sync & Module Sync Matrix — one JSONB row in system_settings
 * (`auto_sync_config`) drives BOTH the scheduler (interval + role gates) and
 * the per-module global / per-role toggles. The Admin Control Panel renders
 * this under "Supabase & Environment Sync Status"; the AppShell reads the same
 * flags client-side to run the timed refresh.
 *
 * Save behaviour: single PATCH to /api/settings/system { updates: { auto_sync_config: JSON } }.
 * The server re-validates (isAutoSyncConfig) before persisting — never trust
 * the client.
 */

export function AutoSyncMatrix({
  settings,
  canEdit,
  onPatch,
}: {
  settings: Record<string, string>;
  canEdit: boolean;
  onPatch: (updates: Record<string, string>) => Promise<void>;
}) {
  const stored = useMemo(() => parseAutoSyncConfig(settings["auto_sync_config"]), [settings]);
  const [draft, setDraft] = useState<AutoSyncConfig>(stored);
  const [busy, setBusy] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(settings["last_synced_at"] || null);

  const dirty = serializeAutoSyncConfig(draft) !== serializeAutoSyncConfig(stored);

  /* Ticking countdown to next auto-sync — purely visual, no network. */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => stop();
  }, []);

  /* Poll the stored last-synced stamp every 15s so the Admin sees the live value without reload. */
  const refreshStamp = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/sync-now", { cache: "no-store" });
      const json = (await safeJson(res)) as { lastSyncedAt?: string | null };
      if (res.ok) setLastSyncedAt(json.lastSyncedAt ?? null);
    } catch {
      /* non-fatal */
    }
  }, []);
  useEffect(() => {
    void refreshStamp();
    const stop = startPoll(refreshStamp, { everyMs: 15_000, immediate: false, label: "auto-sync-stamp" });
    return () => stop();
  }, [refreshStamp]);

  async function save() {
    setBusy(true);
    try {
      await onPatch({ auto_sync_config: serializeAutoSyncConfig(draft) });
      toast.success("Auto-sync matrix saved — applies to every open session within seconds");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  const setModuleGlobal = (key: ModuleKey, v: boolean) =>
    setDraft((d) => ({ ...d, modules: { ...d.modules, [key]: { ...d.modules[key], global: v } } }));
  const setModuleRole = (key: ModuleKey, role: RoleKey, v: boolean) =>
    setDraft((d) => ({ ...d, modules: { ...d.modules, [key]: { ...d.modules[key], [role]: v } } }));
  const setRole = (key: RoleKey, v: boolean) => setDraft((d) => ({ ...d, roles_enabled: { ...d.roles_enabled, [key]: v } }));

  const enabledModules = AUTO_SYNC_MODULES.filter((m) => draft.modules[m.key]).length;
  const roleEnabled = ROLE_KEYS.filter((r) => draft.roles_enabled[r]).length;

  const lastSyncLabel = lastSyncedAt && !Number.isNaN(new Date(lastSyncedAt).getTime())
    ? new Date(lastSyncedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "Never synced";

  return (
    <SectionCard
      title="Auto-Sync & Module Sync Matrix"
      icon={<RefreshCw className="h-3.5 w-3.5" />}
      action={
        <div className="flex items-center gap-2">
          {dirty ? <Badge variant="warn">Unsaved changes</Badge> : null}
          <Button size="xs" disabled={busy || !canEdit || !dirty} onClick={() => void save()}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />} Save matrix
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        Controls how often every signed-in user’s open Lead Sheet, counters, sidebar badges and admin views silently
        pull live Supabase state — and which modules sync. Stored as one JSONB row (<code className="font-mono">auto_sync_config</code>) in{" "}
        <code className="font-mono">system_settings</code>; applies to the active session role including while an Admin is using{" "}
        <strong>Switch as User</strong>. Nothing is fetched faster than every 10 seconds.
      </p>

      {/* ---- Master toggle + interval selector ---- */}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-center">
        <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold">
              Enable Site-Wide Auto-Sync
              <Badge variant={draft.site_wide_enabled ? "success" : "muted"}>{draft.site_wide_enabled ? "ON" : "OFF"}</Badge>
            </p>
            <p className="text-[10px] leading-snug text-muted-foreground">
              Master kill-switch. When OFF the background sync stops for every role and module, and the top-bar Sync &amp; Refresh button still works on demand.
            </p>
          </div>
          <Switch
            checked={draft.site_wide_enabled}
            disabled={!canEdit}
            label="Enable Site-Wide Auto-Sync"
            onChange={(v) => setDraft((d) => ({ ...d, site_wide_enabled: v }))}
          />
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2">
          <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Every</span>
          <NativeSelect
            aria-label="Sync interval value"
            value={String(draft.interval_value)}
            onChange={(e) => setDraft((d) => ({ ...d, interval_value: Number(e.target.value) }))}
            className="h-9 w-16 rounded-lg border-slate-300 bg-white px-2 text-xs font-semibold"
          >
            {INTERVAL_VALUES.map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Sync interval unit"
            value={draft.interval_unit}
            onChange={(e) => setDraft((d) => ({ ...d, interval_unit: e.target.value as AutoSyncConfig["interval_unit"] }))}
            className="h-9 w-24 rounded-lg border-slate-300 bg-white px-2 text-xs font-semibold"
          >
            {INTERVAL_UNITS.map((u) => (
              <option key={u} value={u}>{u === "seconds" ? "Seconds" : u === "minutes" ? "Minutes" : "Days"}</option>
            ))}
          </NativeSelect>
        </div>

        {/* live human-readable status */}
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-emerald-50/60 px-3 py-2 text-emerald-900">
          <CalendarClock className="h-4 w-4 shrink-0 text-emerald-600" />
          <div className="min-w-0 text-[10px] leading-tight">
            <p className="font-extrabold uppercase tracking-wide text-emerald-800">{autoSyncLabel(draft)}</p>
            <p className="text-[9px] text-emerald-700/90">Last synced: <span className="font-mono tabular-nums">{lastSyncLabel}</span></p>
          </div>
        </div>
      </div>

      {/* ---- Per-role master switches ---- */}
      <div className="mt-3 rounded-xl border border-slate-200">
        <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-1.5">
          <p className="text-[9px] font-extrabold uppercase tracking-widest text-slate-500">Auto-sync per role</p>
        </div>
        <div className="grid grid-cols-2 divide-x divide-slate-100 sm:grid-cols-4">
          {ROLE_KEYS.map((r) => {
            const on = draft.roles_enabled[r];
            return (
              <div key={r} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="text-[11px] font-bold text-slate-700">{ROLE_KEY_LABELS[r]}</span>
                <Switch checked={on} disabled={!canEdit} label={`${ROLE_KEY_LABELS[r]} auto-sync`} onChange={(v) => setRole(r, v)} />
              </div>
            );
          })}
        </div>
      </div>

      {/* ---- Module × Role matrix — per-module, per-role switches ---- */}
      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 thin-scroll">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Module</th>
              <th className="px-2 py-2 text-center">Global</th>
              {ROLE_KEYS.map((r) => (
                <th key={r} className="px-2 py-2 text-center">{ROLE_KEY_LABELS[r]}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {AUTO_SYNC_MODULES.map((m) => {
              const gate = draft.modules[m.key];
              const on = gate.global;
              return (
                <tr key={m.key} className="hover:bg-slate-50/60">
                  <td className="px-3 py-2.5">
                    <p className="text-[11px] font-bold leading-tight text-slate-800">{m.label}</p>
                    <p className="mt-0.5 text-[9px] leading-snug text-muted-foreground">{m.hint}</p>
                  </td>
                  <td className="px-2 py-2 text-center">
                    <Switch
                      checked={gate.global}
                      disabled={!canEdit}
                      label={`${m.label} global`}
                      onChange={(v) => setModuleGlobal(m.key, v)}
                    />
                  </td>
                  {ROLE_KEYS.map((r) => {
                    const enabled = on && draft.roles_enabled[r] && gate[r];
                    return (
                      <td key={r} className="px-2 py-2 text-center">
                        <button
                          type="button"
                          disabled={!canEdit || !on}
                          aria-pressed={enabled}
                          title={gate[r] ? `${m.label} syncs for ${ROLE_KEY_LABELS[r]}` : `${m.label} does NOT sync for ${ROLE_KEY_LABELS[r]}`}
                          onClick={() => setModuleRole(m.key, r, !gate[r])}
                          className={cn(
                            "inline-flex h-7 w-7 items-center justify-center rounded-lg border text-[10px] font-extrabold transition",
                            enabled
                              ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                              : "border-slate-200 bg-white text-slate-400 hover:border-slate-300",
                            (!on || !draft.roles_enabled[r]) && "cursor-not-allowed opacity-30",
                          )}
                        >
                          {gate[r] ? <CheckCircle2 className="h-4 w-4" /> : <X className="h-4 w-4" />}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* footer summary */}
      <p className="mt-2 flex flex-wrap items-center gap-2 text-[10px] font-semibold text-muted-foreground">
        <span>{enabledModules}/{AUTO_SYNC_MODULES.length} modules enabled</span>
        <span aria-hidden="true">·</span>
        <span>{roleEnabled}/{ROLE_KEYS.length} roles active</span>
        <span aria-hidden="true">·</span>
        <span>{autoSyncIntervalMs(draft) / 1000}s cadence (floor 10s)</span>
        <span aria-hidden="true">·</span>
        <span>{draft.site_wide_enabled ? "syncing" : "paused"}</span>
      </p>
    </SectionCard>
  );
}
