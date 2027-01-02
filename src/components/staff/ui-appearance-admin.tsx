"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, CreditCard, Eye, EyeOff, Loader2, Save , Search} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import {
  DEVICE_KEYS,
  DEVICE_META,
  GRADIENT_PRESETS,
  TOAST_SIZES,
  DIGITAL_ID_FIELDS,
  DIGITAL_ID_THEMES,
  PROGRESS_GROUPS,
  PROGRESS_SIZES,
  PROGRESS_THEMES,
  TOAST_GROUPS,
  TOAST_POSITIONS,
  TOAST_THEMES,
  parseDigitalIdConfig,
  parseProgressConfig,
  parseToastConfig,
  progressBarVisuals,
  toastThemeStyle,
  type DigitalIdConfig,
  type DigitalIdFieldKey,
  type DigitalIdTheme,
  type ProgressBarConfig,
  type ProgressTheme,
  type DeviceKey,
  type ToastDeviceOverride,
  type ToastPosition,
  type ToastSize,
  type ToastStyleConfig,
  type ToastTheme,
} from "@/lib/ui-config";

import { safeJson } from "@/lib/safe-json";
/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

function Toggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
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
      />
    </button>
  );
}

function Segmented<T extends string>({
  value,
  options,
  disabled,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled?: boolean;
  onChange: (next: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={ariaLabel}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors disabled:opacity-50",
              active ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

async function patchSettings(updates: Record<string, string>): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetch("/api/settings/system", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ updates }),
      signal: controller.signal,
    });
    const json = (await safeJson(res)) as { error?: string };
    if (!res.ok) throw new Error(json?.error ?? "Could not save the setting");
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new Error("The server did not answer within 6 seconds");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* 1. Digital ID Card & Verification settings                          */
/* ------------------------------------------------------------------ */

export function DigitalIdSettingsPanel({
  configRaw,
  publicEnabled,
  canEdit,
  onChanged,
}: {
  configRaw: string;
  publicEnabled: boolean;
  canEdit: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const saved = useMemo(() => parseDigitalIdConfig(configRaw), [configRaw]);
  const [cfg, setCfg] = useState<DigitalIdConfig>(saved);
  const [master, setMaster] = useState(publicEnabled);
  const [busy, setBusy] = useState(false);

  useEffect(() => setCfg(saved), [saved]);
  useEffect(() => setMaster(publicEnabled), [publicEnabled]);

  const dirtyCfg = JSON.stringify(cfg) !== JSON.stringify(saved);
  const dirty = dirtyCfg || master !== publicEnabled;

  function setRule(key: DigitalIdFieldKey, patch: Partial<{ visible: boolean; masked: boolean }>) {
    setCfg((cur) => ({ ...cur, fields: { ...cur.fields, [key]: { ...cur.fields[key], ...patch } } }));
  }

  async function save() {
    setBusy(true);
    try {
      const updates: Record<string, string> = { digital_id_config: JSON.stringify(cfg) };
      if (master !== publicEnabled) updates.public_id_verification_enabled = String(master);
      await patchSettings(updates);
      toast.success("Digital ID settings saved");
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the Digital ID settings");
    } finally {
      setBusy(false);
    }
  }

  const visibleCount = DIGITAL_ID_FIELDS.filter((f) => cfg.fields[f.key]?.visible !== false).length;

  return (
    <SectionCard
      title="Digital ID Card & Verification Settings"
      icon={<CreditCard className="h-3.5 w-3.5" />}
      action={<Badge variant={master ? "success" : "warn"}>{master ? "Public lookup ON" : "Public lookup OFF"}</Badge>}
    >
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        Controls the <strong>Digital ID Card</strong> (profile popup, <code className="rounded bg-slate-100 px-1">/digital-id/…</code>)
        and the public <code className="rounded bg-slate-100 px-1">/verify-id</code> lookup. Visibility and masking are
        applied <strong>server-side</strong> — hidden fields are never sent, masked fields keep only the first 2
        characters + <code>*</code>. Saved in Supabase{" "}
        <code className="rounded bg-slate-100 px-1">system_settings.digital_id_config</code>.
      </p>

      {/* master switch */}
      <div className="mb-3 flex items-start gap-3 rounded-xl border bg-slate-50/70 p-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
          <CreditCard className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
            Public Digital ID Card Verification (<code className="font-mono text-[11px]">/verify-id</code>)
            <Badge variant={master ? "success" : "muted"}>{master ? "Enabled" : "Disabled"}</Badge>
          </p>
          <p className="text-[11px] leading-snug text-muted-foreground">
            ON: anyone — no login — can look up a Digital ID Card by email or User ID (masked). OFF: the page shows
            “Verification is currently disabled” and the API refuses the lookup.
          </p>
        </div>
        <Toggle checked={master} disabled={!canEdit} onChange={setMaster} label="Public Digital ID verification" />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {/* field visibility + masking matrix */}
        <div className="rounded-xl border bg-white">
          <p className="border-b px-2.5 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
            Field visibility &amp; masking ({visibleCount}/{DIGITAL_ID_FIELDS.length} visible)
          </p>
          <ul className="divide-y">
            {DIGITAL_ID_FIELDS.map((f) => {
              const rule = cfg.fields[f.key] ?? { visible: true, masked: false };
              return (
                <li key={f.key} className="flex flex-wrap items-center gap-2 px-2.5 py-2">
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800">{f.label}</span>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setRule(f.key, { visible: rule.visible === false })}
                    aria-pressed={rule.visible !== false}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-bold disabled:opacity-50",
                      rule.visible !== false
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-slate-50 text-slate-500",
                    )}
                  >
                    {rule.visible !== false ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                    {rule.visible !== false ? "Visible" : "Hidden"}
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit || rule.visible === false}
                    onClick={() => setRule(f.key, { masked: !rule.masked })}
                    aria-pressed={rule.masked}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-bold disabled:opacity-40",
                      rule.masked
                        ? "border-amber-200 bg-amber-50 text-amber-700"
                        : "border-slate-200 bg-slate-50 text-slate-600",
                    )}
                    title="Masked = first 2 characters + *"
                  >
                    {rule.masked ? "Masked" : "Plain"}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* card customisation */}
        <div className="space-y-3 rounded-xl border bg-white p-2.5">
          <div>
            <Label>Card theme</Label>
            <div className="mt-1">
              <Segmented<DigitalIdTheme>
                value={cfg.theme}
                disabled={!canEdit}
                ariaLabel="Digital ID card theme"
                options={DIGITAL_ID_THEMES.map((t) => ({ value: t.value as DigitalIdTheme, label: t.label }))}
                onChange={(theme) => setCfg({ ...cfg, theme })}
              />
            </div>
          </div>
          <div>
            <Label>Default lookup mode</Label>
            <NativeSelect
              className="mt-1"
              value={cfg.lookupMode}
              disabled={!canEdit}
              onChange={(e) => setCfg({ ...cfg, lookupMode: e.target.value as DigitalIdConfig["lookupMode"] })}
            >
              <option value="email_or_user_id">Email or User ID</option>
              <option value="email_only">Email only</option>
              <option value="user_id_only">User ID only</option>
            </NativeSelect>
          </div>
          <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-800">Show “Visit User Profile” slug button</p>
              <p className="text-[10px] text-muted-foreground">Inside the Digital ID Card popup (links to /profiles/&lt;slug&gt;).</p>
            </div>
            <Toggle
              checked={cfg.showVisitProfile}
              disabled={!canEdit}
              onChange={(showVisitProfile) => setCfg({ ...cfg, showVisitProfile })}
              label="Show Visit User Profile button"
            />
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!canEdit || busy || !dirty} onClick={() => void save()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save Digital ID settings
        </Button>
        {dirty && canEdit ? (
          <Button size="sm" variant="ghost" onClick={() => { setCfg(saved); setMaster(publicEnabled); }}>
            Discard
          </Button>
        ) : null}
        <span className="text-[11px] text-muted-foreground">
          {dirty ? "Unsaved changes" : "Saved"} · applied immediately to /verify-id and the profile popup
        </span>
      </div>
    </SectionCard>
  );
}

/* ------------------------------------------------------------------ */
/* Searchable / grouped theme picker                                   */
/* ------------------------------------------------------------------ */

function ThemeGrid<T extends { value: string; label: string; group: string }>({
  themes,
  groups,
  value,
  disabled,
  onChange,
  renderSwatch,
  ariaLabel,
}: {
  themes: T[];
  groups: string[];
  value: string;
  disabled?: boolean;
  onChange: (next: string) => void;
  renderSwatch: (theme: T) => React.ReactNode;
  ariaLabel: string;
}) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<string>("ALL");
  const visible = themes.filter((t) => {
    const matchGroup = group === "ALL" || t.group === group;
    const matchQ = !q.trim() || `${t.label} ${t.group}`.toLowerCase().includes(q.trim().toLowerCase());
    return matchGroup && matchQ;
  });

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-[160px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`Search ${themes.length} themes…`}
            aria-label={ariaLabel}
            className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-[11px] outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
        <button
          type="button"
          onClick={() => setGroup("ALL")}
          aria-pressed={group === "ALL"}
          className={cn(
            "rounded-full border px-2 py-1 text-[10px] font-bold",
            group === "ALL" ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
          )}
        >
          All ({themes.length})
        </button>
        {groups.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGroup(g)}
            aria-pressed={group === g}
            className={cn(
              "rounded-full border px-2 py-1 text-[10px] font-bold",
              group === g ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
            )}
          >
            {g} ({themes.filter((t) => t.group === g).length})
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-[11px] text-muted-foreground">
          No theme matches “{q}”.
        </p>
      ) : (
        <div className="grid max-h-[300px] gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((t) => {
            const active = t.value === value;
            return (
              <button
                key={t.value}
                type="button"
                aria-pressed={active}
                disabled={disabled}
                title={`${t.label} · ${t.group}`}
                onClick={() => onChange(t.value)}
                className={cn(
                  "rounded-lg border p-1.5 text-left transition disabled:opacity-50",
                  active ? "border-blue-600 bg-blue-50 ring-2 ring-blue-500/25" : "border-slate-200 bg-white hover:border-blue-300",
                )}
              >
                {renderSwatch(t)}
                <p className="mt-1 flex items-center gap-1 truncate text-[10px] font-bold text-slate-800">
                  {t.label}
                  {active ? <span className="ml-auto text-[9px] text-blue-600">selected</span> : null}
                </p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** A colour field with a native picker + hex input. */
function ColorField({
  id,
  label,
  value,
  disabled,
  onChange,
  fallback,
}: {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (next: string) => void;
  /** colour shown in the picker when the field is empty */
  fallback: string;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-[10px]">
        {label}
      </Label>
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          aria-label={`${label} colour picker`}
          value={value || fallback}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-9 shrink-0 cursor-pointer rounded-md border border-slate-200"
        />
        <Input
          id={id}
          value={value}
          disabled={disabled}
          placeholder="theme default"
          onChange={(e) => onChange(e.target.value.trim())}
          className="h-8 font-mono text-[11px]"
        />
        {value ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange("")}
            title="Clear custom colour"
            className="shrink-0 rounded-md border border-slate-200 px-1.5 py-1 text-[10px] font-bold text-slate-500 disabled:opacity-40"
          >
            ×
          </button>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Top progress bar — 36 themes + custom colours                    */
/* ------------------------------------------------------------------ */

export function ProgressBarPanel({
  configRaw,
  canEdit,
  onChanged,
}: {
  configRaw: string;
  canEdit: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const saved = useMemo(() => parseProgressConfig(configRaw), [configRaw]);
  const [cfg, setCfg] = useState<ProgressBarConfig>(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setCfg(saved), [saved]);
  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved);
  const visuals = progressBarVisuals(cfg);

  async function save() {
    setBusy(true);
    try {
      await patchSettings({ progress_bar_config: JSON.stringify(cfg) });
      toast.success("Progress bar style saved");
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the progress bar style");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard
      title={`Top Browser Load / Progress Bar (${PROGRESS_THEMES.length} themes)`}
      icon={<Loader2 className="h-3.5 w-3.5" />}
      action={<Badge variant={cfg.enabled ? "success" : "muted"}>{cfg.enabled ? "Enabled" : "Disabled"}</Badge>}
    >
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        Animates <strong>0% → 88%</strong> during internal refreshes, then snaps to <strong>100%</strong> and{" "}
        <strong>stays visible</strong> as a slim “Synced” confirmation until the next action.{" "}
        {PROGRESS_THEMES.length} themes in {PROGRESS_GROUPS.length} groups + custom colours. Saved in{" "}
        <code className="rounded bg-slate-100 px-1">system_settings.progress_bar_config</code>.
      </p>

      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        <div className="flex items-center gap-3 rounded-xl border bg-slate-50/70 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">Enable the top progress bar</p>
            <p className="text-[11px] text-muted-foreground">Applies to every signed-in user within ~20 seconds.</p>
          </div>
          <Toggle checked={cfg.enabled} disabled={!canEdit} onChange={(enabled) => setCfg({ ...cfg, enabled })} label="Enable progress bar" />
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-slate-50/70 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">Hold completed bar at 100%</p>
            <p className="text-[11px] text-muted-foreground">Keeps the “Synced” confirmation visible after a refresh.</p>
          </div>
          <Toggle
            checked={cfg.holdCompleted}
            disabled={!canEdit}
            onChange={(holdCompleted) => setCfg({ ...cfg, holdCompleted })}
            label="Hold completed bar"
          />
        </div>
      </div>

      {/* theme catalogue */}
      <ThemeGrid
        themes={PROGRESS_THEMES}
        groups={PROGRESS_GROUPS}
        value={cfg.theme}
        disabled={!canEdit}
        ariaLabel="Progress bar theme"
        onChange={(theme) => setCfg({ ...cfg, theme })}
        renderSwatch={(t) => (
          <span className="block h-3 w-full overflow-hidden rounded-full" style={{ background: t.track ?? "transparent" }}>
            <span
              className={cn("relative block h-full w-2/3 rounded-full", t.effect === "striped" ? "ags-prog-striped" : t.effect === "pulse" ? "ags-prog-pulse" : t.effect === "segmented" ? "ags-prog-segmented" : t.effect ? "ags-prog-shimmer" : "")}
              style={{ background: t.fill, filter: t.glow ? `drop-shadow(0 0 4px ${t.glow})` : undefined }}
            />
          </span>
        )}
      />

      {/* custom colours + size */}
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <ColorField
          id="prog-primary"
          label="Primary colour"
          value={cfg.primary}
          fallback={/^#/.test(cfg.primary) ? cfg.primary : "#2563eb"}
          disabled={!canEdit}
          onChange={(primary) => setCfg({ ...cfg, primary })}
        />
        <ColorField
          id="prog-secondary"
          label="Secondary / gradient end"
          value={cfg.secondary}
          fallback={/^#/.test(cfg.secondary) ? cfg.secondary : "#6366f1"}
          disabled={!canEdit}
          onChange={(secondary) => setCfg({ ...cfg, secondary })}
        />
        <ColorField
          id="prog-track"
          label="Track / background"
          value={cfg.track}
          fallback={/^#/.test(cfg.track) ? cfg.track : "#e2e8f0"}
          disabled={!canEdit}
          onChange={(track) => setCfg({ ...cfg, track })}
        />
        <div className="space-y-2">
          <div>
            <Label htmlFor="prog-glow" className="text-[10px]">
              Glow intensity — {cfg.glow}%
            </Label>
            <input
              id="prog-glow"
              type="range"
              min={0}
              max={100}
              step={5}
              value={cfg.glow}
              disabled={!canEdit}
              onChange={(e) => setCfg({ ...cfg, glow: Number(e.target.value) })}
              className="w-full accent-blue-600"
            />
          </div>
          <div>
            <Label htmlFor="prog-height" className="text-[10px]">
              Height / thickness
            </Label>
            <NativeSelect
              id="prog-height"
              value={cfg.height}
              disabled={!canEdit}
              onChange={(e) => setCfg({ ...cfg, height: Number(e.target.value) })}
              className="h-8 text-[11px]"
            >
              {PROGRESS_SIZES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
      </div>

      {/* live preview */}
      <div className="mt-3 rounded-xl border bg-slate-50 p-3">
        <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
          Live preview · {PROGRESS_THEMES.find((t) => t.value === cfg.theme)?.label ?? cfg.theme}
        </p>
        <div className="relative overflow-hidden rounded-lg border bg-white" style={{ height: Math.max(22, visuals.height + 16) }}>
          <div className="absolute inset-x-0 top-0 w-full" style={{ height: visuals.height, background: visuals.track }}>
            <div
              className={cn("relative h-full w-[88%] overflow-hidden", visuals.effectClass)}
              style={{ background: visuals.fill, filter: visuals.filter, opacity: visuals.opacity }}
            />
          </div>
          <span className="absolute bottom-1 left-2 text-[10px] text-slate-500">
            {cfg.height}px · glow {cfg.glow}%
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!canEdit || busy || !dirty} onClick={() => void save()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save progress bar
        </Button>
        {dirty && canEdit ? (
          <Button size="sm" variant="ghost" onClick={() => setCfg(saved)}>
            Discard
          </Button>
        ) : null}
        <span className="text-[11px] text-muted-foreground">{dirty ? "Unsaved changes" : "Saved"}</span>
      </div>
    </SectionCard>
  );
}

/* ------------------------------------------------------------------ */
/* 5. Toast / feedback style — 40 themes + custom colours              */
/* ------------------------------------------------------------------ */

export function ToastStylePanel({
  configRaw,
  canEdit,
  onChanged,
}: {
  configRaw: string;
  canEdit: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const saved = useMemo(() => parseToastConfig(configRaw), [configRaw]);
  const [cfg, setCfg] = useState<ToastStyleConfig>(saved);
  const [busy, setBusy] = useState(false);
  /** "global" edits the defaults; a DeviceKey edits that device's override. */
  const [scope, setScope] = useState<"global" | DeviceKey>("global");

  useEffect(() => setCfg(saved), [saved]);
  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved);

  const device: ToastDeviceOverride | null = scope === "global" ? null : cfg.devices[scope];
  const effTheme = device ? device.theme || cfg.theme : cfg.theme;
  const effPosition = (device ? device.position || cfg.position : cfg.position) as ToastPosition;
  const effBackground = device ? device.background || cfg.background : cfg.background;
  const effText = device ? device.text || cfg.text : cfg.text;
  const effAccent = device ? device.accent || cfg.accent : cfg.accent;
  const effSize = device ? device.size || cfg.size : cfg.size;
  const effDuration = device && device.duration > 0 ? device.duration : cfg.duration;

  /** Writes one field to either the global config or the selected device. */
  function setField<K extends keyof ToastStyleConfig>(key: K, value: ToastStyleConfig[K]) {
    if (!device || scope === "global") {
      setCfg((cur) => ({ ...cur, [key]: value }));
      return;
    }
    const devKey = scope as DeviceKey;
    setCfg((cur) => ({
      ...cur,
      devices: { ...cur.devices, [devKey]: { ...cur.devices[devKey], [key]: value } },
    }));
  }

  function copyDesktopToAll() {
    const desktop = cfg.devices.desktop;
    setCfg((cur) => ({
      ...cur,
      devices: {
        mobile: { ...desktop },
        tablet: { ...desktop },
        laptop: { ...desktop },
        desktop: { ...desktop },
      },
    }));
    toast.success("Desktop settings copied to every device");
  }

  function resetDevice() {
    if (scope === "global") return;
    const devKey = scope as DeviceKey;
    setCfg((cur) => ({
      ...cur,
      devices: {
        ...cur.devices,
        [devKey]: { theme: "", position: "", background: "", text: "", accent: "", duration: 0, size: "md" },
      },
    }));
    toast.success(`${DEVICE_META[devKey].label} now inherits the global style`);
  }

  async function save() {
    setBusy(true);
    try {
      await patchSettings({ toast_style_config: JSON.stringify(cfg) });
      toast.success("Changes saved");
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the feedback style");
    } finally {
      setBusy(false);
    }
  }

  /** Preview the current (possibly unsaved) selection in the real toaster. */
  function testToast(label: string) {
    let payload: ToastStyleConfig = cfg;
    if (scope !== "global") {
      const dev = cfg.devices[scope];
      payload = {
        ...cfg,
        theme: dev.theme || cfg.theme,
        position: (dev.position || cfg.position) as ToastPosition,
        background: dev.background || cfg.background,
        text: dev.text || cfg.text,
        accent: dev.accent || cfg.accent,
        duration: dev.duration > 0 ? dev.duration : cfg.duration,
        size: dev.size || cfg.size,
      };
    }
    try {
      window.dispatchEvent(new CustomEvent("ags-toast-style", { detail: payload }));
    } catch {
      /* ignore */
    }
    toast.success("Changes saved");
    window.setTimeout(() => toast.info(`${label} preview`), 380);
  }

  // Effective style for the inline preview.
  const preview = toastThemeStyle({
    theme: effTheme,
    background: effBackground,
    text: effText,
    accent: effAccent,
    iconTint: cfg.iconTint,
    size: effSize,
  });

  const previewBlock = (tone: "ok" | "err", title: string, desc: string) => (
    <div
      className={cn(
        "relative flex items-start gap-2",
        preview.bar === "left" ? "ags-toast-accent-left" : preview.bar === "top" ? "ags-toast-accent-top" : "",
      )}
      style={{ ...preview.toast, ["--ags-toast-accent" as string]: preview.accent ?? "transparent" } as React.CSSProperties}
    >
      <span className="mt-0.5 shrink-0" style={preview.icon}>
        {tone === "ok" ? "✓" : "✕"}
      </span>
      <div className="min-w-0">
        <p style={preview.title}>{title}</p>
        <p className="mt-0.5 text-[11px]" style={preview.description}>
          {desc}
        </p>
        {cfg.showSourceTags ? (
          <span className="mt-1 inline-block rounded bg-black/10 px-1.5 py-0.5 text-[9px] font-bold uppercase">api</span>
        ) : null}
      </div>
    </div>
  );

  return (
    <SectionCard
      title={`Feedback & Toast Notification Style (${TOAST_THEMES.length} themes)`}
      icon={<Bell className="h-3.5 w-3.5" />}
      action={<Badge variant="muted">{TOAST_THEMES.find((t) => t.value === effTheme)?.label ?? effTheme}</Badge>}
    >
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        {TOAST_THEMES.length} themes in {TOAST_GROUPS.length} groups (incl. {GRADIENT_PRESETS.length} gradient spectrums), a
        full <strong>3 × 3 position grid</strong> with the <strong>Middle</strong> row, custom colours and{" "}
        <strong>per-device overrides</strong>. Saved in{" "}
        <code className="rounded bg-slate-100 px-1">system_settings.toast_style_config</code> — updates live for every user
        within ~20 seconds.
      </p>

      {/* scope selector: global or one device */}
      <div className="mb-3">
        <Label>Configuration scope</Label>
        <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Toast configuration scope">
          <button
            type="button"
            aria-pressed={scope === "global"}
            onClick={() => setScope("global")}
            className={cn(
              "rounded-lg border px-2.5 py-1.5 text-[11px] font-bold",
              scope === "global" ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
            )}
          >
            All devices (default)
          </button>
          {DEVICE_KEYS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={scope === k}
              onClick={() => setScope(k)}
              title={`${DEVICE_META[k].range} — ${DEVICE_META[k].hint}`}
              className={cn(
                "rounded-lg border px-2.5 py-1.5 text-[11px] font-bold",
                scope === k ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
              )}
            >
              {DEVICE_META[k].label}
              <span className="ml-1 font-normal opacity-70">{DEVICE_META[k].range}</span>
            </button>
          ))}
        </div>
        {scope !== "global" ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px] text-slate-600">
            <span className="font-semibold">{DEVICE_META[scope].label}</span>
            <span className="opacity-70">{DEVICE_META[scope].hint}</span>
            <button type="button" disabled={!canEdit} onClick={copyDesktopToAll} className="ml-auto rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-700 disabled:opacity-50">
              Copy Desktop to All
            </button>
            <button type="button" disabled={!canEdit} onClick={resetDevice} className="rounded-md border border-slate-200 px-2 py-1 text-[10px] font-bold text-slate-600 disabled:opacity-50">
              Inherit global
            </button>
          </div>
        ) : null}
      </div>

      <ThemeGrid
        themes={TOAST_THEMES}
        groups={TOAST_GROUPS}
        value={effTheme}
        disabled={!canEdit}
        ariaLabel="Toast theme"
        onChange={(theme) => setField("theme", theme)}
        renderSwatch={(t) => (
          <span
            className="flex h-8 w-full items-center gap-1.5 overflow-hidden px-2"
            style={{
              background: t.background,
              border: `1px solid ${t.accent && t.bar === "left" ? t.accent : t.border}`,
              borderRadius: t.radius === "999px" ? "999px" : "8px",
              color: t.color,
              backdropFilter: t.blur,
              WebkitBackdropFilter: t.blur,
            }}
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.accent ?? t.color, opacity: 0.9 }} />
            <span className="truncate text-[9px] font-bold" style={{ fontFamily: t.mono ? "ui-monospace, monospace" : undefined }}>
              {t.label}
            </span>
          </span>
        )}
      />

      {/* custom colours */}
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <ColorField id="toast-bg" label="Background / start" value={effBackground} fallback={/^#/.test(effBackground) ? effBackground : "#ffffff"} disabled={!canEdit} onChange={(v) => setField("background", v)} />
        <ColorField id="toast-text" label="Text" value={effText} fallback={/^#/.test(effText) ? effText : "#0f172a"} disabled={!canEdit} onChange={(v) => setField("text", v)} />
        <ColorField id="toast-accent" label="Accent / border" value={effAccent} fallback={/^#/.test(effAccent) ? effAccent : "#2563eb"} disabled={!canEdit} onChange={(v) => setField("accent", v)} />
        <ColorField id="toast-icon" label="Icon tint" value={cfg.iconTint} fallback={/^#/.test(cfg.iconTint) ? cfg.iconTint : "#2563eb"} disabled={!canEdit} onChange={(v) => setField("iconTint", v)} />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div className="space-y-3">
          {/* 3×3 position grid including the Middle row */}
          <div>
            <Label>Position — full 3 × 3 grid</Label>
            <div className="mt-1 grid w-max grid-cols-3 gap-1" role="group" aria-label="Toast position">
              {TOAST_POSITIONS.map((p) => {
                const active = effPosition === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    aria-pressed={active}
                    disabled={!canEdit}
                    title={p.label}
                    onClick={() => setField("position", p.value as ToastPosition)}
                    className={cn(
                      "h-9 min-w-[92px] rounded-md border px-1.5 text-[10px] font-bold transition disabled:opacity-50",
                      active ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300",
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <Label>Size</Label>
              <div className="mt-1">
                <Segmented<ToastSize>
                  value={effSize}
                  disabled={!canEdit}
                  ariaLabel="Toast size"
                  options={TOAST_SIZES.map((sz) => ({ value: sz.value, label: sz.label }))}
                  onChange={(size) => setField("size", size)}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="toast-duration" className="text-[10px]">
                Auto-dismiss duration — {(effDuration / 1000).toFixed(1)}s
              </Label>
              <input
                id="toast-duration"
                type="range"
                min={1500}
                max={12000}
                step={100}
                value={effDuration}
                disabled={!canEdit}
                onChange={(e) => setField("duration", Number(e.target.value))}
                className="mt-2 w-full accent-blue-600"
              />
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-800">Show technical source tags</p>
              <p className="text-[10px] text-muted-foreground">Adds a small tag (supabase · login · api) to each toast.</p>
            </div>
            <Toggle checked={cfg.showSourceTags} disabled={!canEdit} onChange={(showSourceTags) => setField("showSourceTags", showSourceTags)} label="Show technical source tags" />
          </div>
        </div>

        {/* live preview */}
        <div className="rounded-xl border bg-slate-50 p-3">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
            Live preview · {TOAST_THEMES.find((t) => t.value === effTheme)?.label ?? effTheme} · {effPosition}
          </p>
          <div className="space-y-2">
            {previewBlock("ok", "Lead status updated", "In Process · call notes saved")}
            {previewBlock("err", "Something went wrong", "Please try again")}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!canEdit || busy || !dirty} onClick={() => void save()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save feedback style
        </Button>
        {dirty && canEdit ? (
          <Button size="sm" variant="ghost" onClick={() => setCfg(saved)}>
            Discard
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => testToast(scope === "global" ? "All devices" : DEVICE_META[scope].label)}>
          Test toast
        </Button>
        {scope !== "global" ? (
          <Button size="sm" variant="outline" onClick={() => testToast(DEVICE_META[scope].label)}>
            Test {DEVICE_META[scope].label}
          </Button>
        ) : null}
        <span className="text-[11px] text-muted-foreground">
          {dirty ? "Unsaved changes" : "Saved"} · editing {scope === "global" ? "all devices" : DEVICE_META[scope].label}
        </span>
      </div>
    </SectionCard>
  );
}
