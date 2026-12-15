"use client";

import { useCallback, useState } from "react";
import {
  Activity,
  Cloud,
  Database,
  EyeOff,
  HardDrive,
  KeyRound,
  Link2Off,
  Loader2,
  Mail,
  MegaphoneOff,
  MousePointerClick,
  RefreshCw,
  Save,
  ShieldCheck,
  Table2,
  Tags,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard, Textarea } from "@/components/ui/field";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import type { Diagnostics } from "@/lib/diagnostics";
import { SyncStatusCard } from "@/components/staff/sync-status-card";
import { MenuVisibilityMatrix } from "@/components/staff/menu-visibility-matrix";
import { AutoSyncMatrix } from "@/components/staff/auto-sync-matrix";
import { parseRoleList } from "@/lib/roles";
import {
  POPUP_PRESETS,
  POPUP_PRESET_GROUPS,
  POPUP_THEMES,
  themeFor,
  type PopupTheme,
} from "@/lib/popup-presets";
import { cn } from "@/lib/utils";

type Settings = Record<string, string>;

const TOGGLES: Array<{
  key: string;
  title: string;
  description: string;
  icon: typeof Activity;
}> = [
  {
    key: "click_quota_enabled",
    title: "Click Quota restriction",
    description:
      "ON: agents are limited by their daily click quota. OFF: agents get unlimited clicks / lead views, no daily limit.",
    icon: MousePointerClick,
  },
  {
    key: "secure_link_enabled",
    title: "Secure Links (hide URL on hover)",
    description:
      "ON: links navigate with router.push() and show no URL in the browser status bar. OFF: normal links.",
    icon: Link2Off,
  },
  {
    key: "security_guard_enabled",
    title: "Banking Security Guard",
    description:
      "ON: right-click, F12 / Ctrl+Shift+I/J/U are blocked and text selection is disabled. OFF: browser behaves normally.",
    icon: ShieldCheck,
  },
  {
    key: "live_activity_enabled",
    title: "Live activity & quota tracker",
    description:
      "ON: agents see a live click counter, active session timer and quota status in the header. OFF: hidden.",
    icon: Activity,
  },
  {
    key: "allow_email_change",
    title: "Allow users to change their Login ID (email)",
    description:
      "ON: users may update their own Login ID from their profile after confirming their current password. OFF: the field is disabled for every user and the API rejects the change — a message explains that updates are locked by Administration. Admin/HR can still reset a Login ID from an agent's profile.",
    icon: Mail,
  },
  {
    key: "allow_password_change",
    title: "Allow users to change their Password",
    description:
      "ON: users may set a new password from their profile after confirming the current one. OFF: the field is disabled for every user and the API rejects the change. Only an Administrator can reset another user's password.",
    icon: KeyRound,
  },
  {
    key: "user_sync_refresh_enabled",
    title: "Top-Bar Sync & Refresh Button (All Users)",
    description:
      "ON: every signed-in role (Admin, HR, Manager, Agent) sees a Sync & Refresh button in the top header next to Last Sync. One click re-pulls settings, flags and live page data. OFF: the button is hidden for everyone.",
    icon: RefreshCw,
  },
];

const CANONICAL_ROLES = ["ADMIN", "MANAGER", "HR", "AGENT"];

/** Roles that can be granted the live session / activity timer. */
const TIMER_ROLE_OPTIONS = [
  { role: "ADMIN", label: "Admin", hint: "Show the working-session timer in the Admin header and log active time." },
  { role: "MANAGER", label: "Management", hint: "Show the timer for Management and include their hours in daily activity." },
  { role: "HR", label: "HR", hint: "Show the timer for HR and log active session time." },
  { role: "AGENT", label: "Agent / User", hint: "Show the live working-session timer in the agent header and feed daily_activity. Enabled by default." },
] as const;

/**
 * Roles that can be granted the Niches filter bar. Defaults mirror the requested
 * behaviour: ADMIN and MANAGER on, HR configurable, AGENT hidden so agents see
 * every lead assigned to them with no niche tabs.
 */
const LEADSHEET_EDIT_TOGGLES: Array<{
  key: string;
  title: string;
  description: string;
}> = [
  {
    key: "leadsheet_edit_call_status_enabled",
    title: "Leadsheet: Allow Call Status Change",
    description: "ON: inline Call Status dropdown in the Lead Sheet (optimistic UI, audit trail, lead history). OFF: read-only pill.",
  },
  {
    key: "leadsheet_edit_pipeline_status_enabled",
    title: "Leadsheet: Allow Pipeline Status Change",
    description: "ON: inline Pipeline Status dropdown (New / Pending / In Process / Callback / … / Lost Lead). Lost Lead routes the lead to Research → Lost Leads tab and clears the assignee. OFF: read-only pill.",
  },
  {
    key: "leadsheet_edit_assigned_enabled",
    title: "Leadsheet: Allow Assigned Agent Change",
    description: "ON: inline assignee dropdown (POOL + active agents). OFF: read-only POOL/agent pill. Agents can never change the assignee regardless of this switch.",
  },
];

const NICHE_ROLE_OPTIONS = [
  { role: "ADMIN", label: "Admin", hint: "Full control of Niches & filtering. Enabled by default." },
  { role: "MANAGER", label: "Management", hint: "Pipeline, approvals and niche filtering. Enabled by default." },
  { role: "HR", label: "HR", hint: "Configurable — show or hide the Niches filter bar for HR." },
  {
    role: "AGENT",
    label: "Agent / User",
    hint: "Hidden by default — agents see all their assigned leads directly, with no niche filter tabs, unless you explicitly enable it here.",
  },
] as const;

/** Shared parser — accepts CSV and JSON-array forms of a role list. */
const parseRoleCsv = parseRoleList;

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

export function SystemControlPanel({
  initialSettings,
  initialDiagnostics,
  canEdit,
  isAdmin,
}: {
  initialSettings: Settings;
  initialDiagnostics: Diagnostics | null;
  canEdit: boolean;
  isAdmin: boolean;
}) {
  const { refresh } = useFeatureFlags();
  const [settings, setSettings] = useState<Settings>(initialSettings);
  const [diag, setDiag] = useState<Diagnostics | null>(initialDiagnostics);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [savingPopup, setSavingPopup] = useState(false);
  const [loadingDiag, setLoadingDiag] = useState(false);

  const [popup, setPopup] = useState({
    type: settings["popup_type"] ?? "maintenance",
    title: settings["popup_title"] ?? "",
    message: settings["popup_message"] ?? "",
    theme: themeFor(settings["popup_theme"], settings["popup_type"]) as PopupTheme,
  });
  /** Which preset is currently loaded, purely for the dropdown label. */
  const [presetId, setPresetId] = useState("");
  const [quota, setQuota] = useState(settings["daily_click_quota"] ?? "50");
  const [savingQuota, setSavingQuota] = useState(false);
  const [savingTracker, setSavingTracker] = useState(false);

  const patch = useCallback(
    async (updates: Record<string, string>) => {
      const res = await fetch("/api/settings/system", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      const json = (await res.json()) as { settings?: Settings; error?: string };
      if (!res.ok || !json.settings) throw new Error(json.error ?? "Could not save setting");
      setSettings(json.settings);
      await refresh();
    },
    [refresh],
  );

  async function toggle(key: string, next: boolean) {
    setBusyKey(key);
    try {
      await patch({ [key]: String(next) });
      toast.success(`${next ? "Enabled" : "Disabled"} successfully`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusyKey(null);
    }
  }

  /**
   * Grants/revokes the Niches filter bar for one role. Same mechanism as the
   * Leadsheet control: one comma-separated setting read by the sidebar picker,
   * My Leads, the Leadsheet and both lead APIs, so hiding it in the UI cannot be
   * bypassed by sending ?niche= directly.
   */
  async function toggleNichesFilterRole(role: string, next: boolean) {
    const current = parseRoleCsv(settings["niches_filter_allowed_roles"]);
    const updated = next ? [...current, role] : current.filter((r) => r !== role);
    const ordered = CANONICAL_ROLES.filter((r) => updated.includes(r));
    setBusyKey(`niches:${role}`);
    try {
      await patch({ niches_filter_allowed_roles: ordered.join(",") });
      toast.success(
        ordered.length === 0
          ? "Niches filter is now hidden from every role"
          : `Niches filter ${next ? "shown to" : "hidden from"} ${role}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusyKey(null);
    }
  }

  /** Adds/removes a role from the inline Lead Sheet editing gate (leadsheet_edit_roles). */
  async function toggleLeadsheetEditRole(role: string, next: boolean) {
    const current = parseRoleCsv(settings["leadsheet_edit_roles"]);
    const updated = next ? [...current, role] : current.filter((r) => r !== role);
    const ordered = CANONICAL_ROLES.filter((r) => updated.includes(r));
    setBusyKey(`leadsheet-edit:${role}`);
    try {
      await patch({ leadsheet_edit_roles: ordered.join(",") });
      toast.success(
        ordered.length === 0
          ? "Inline Lead Sheet editing is now allowed for no role"
          : `Inline Lead Sheet editing ${next ? "allowed for" : "blocked for"} ${role}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusyKey(null);
    }
  }

  /** Platform-wide Active Time Tracker master switch. */
  async function toggleActiveTimeTracker(next: boolean) {
    setSavingTracker(true);
    try {
      await patch({ active_time_tracker_enabled: String(next) });
      toast.success(
        next
          ? "Active Time Tracker enabled platform-wide — role controls apply again"
          : "Active Time Tracker disabled platform-wide — hidden and paused for every role",
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setSavingTracker(false);
    }
  }

  /** Grants/revokes the session timer for one role (`timer_enabled_roles`). */
  async function toggleTimerRole(role: string, next: boolean) {
    const current = parseRoleCsv(settings["timer_enabled_roles"]);
    const updated = next ? [...current, role] : current.filter((r) => r !== role);
    const ordered = CANONICAL_ROLES.filter((r) => updated.includes(r));
    setBusyKey(`timer:${role}`);
    try {
      await patch({ timer_enabled_roles: ordered.join(",") });
      toast.success(
        ordered.length === 0
          ? "Session timer is now hidden from every role"
          : `Session timer ${next ? "shown to" : "hidden from"} ${role}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusyKey(null);
    }
  }

  async function savePopup(enable?: boolean) {
    setSavingPopup(true);
    try {
      const updates: Record<string, string> = {
        popup_type: popup.type,
        popup_title: popup.title.trim(),
        popup_message: popup.message.trim(),
        popup_theme: popup.theme,
      };
      if (enable !== undefined) updates["popup_enabled"] = String(enable);
      await patch(updates);
      toast.success(enable === true ? "Popup is now live for site users" : enable === false ? "Popup disabled" : "Popup saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setSavingPopup(false);
    }
  }

  async function saveQuota() {
    const v = quota.trim();
    if (!/^\d+$/.test(v) || Number(v) > 100000) {
      toast.error("Daily click quota must be a whole number (0 = unlimited, max 100000)");
      return;
    }
    setSavingQuota(true);
    try {
      await patch({ daily_click_quota: v });
      toast.success(Number(v) === 0 ? "System daily click quota: unlimited" : `System daily click quota set to ${v}/day`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setSavingQuota(false);
    }
  }

  async function reloadDiag() {
    setLoadingDiag(true);
    try {
      const res = await fetch("/api/settings/system", { cache: "no-store" });
      const json = (await res.json()) as { diagnostics?: Diagnostics | null };
      if (json.diagnostics) setDiag(json.diagnostics);
    } finally {
      setLoadingDiag(false);
    }
  }

  const popupLive = settings["popup_enabled"] === "true";
  const trackerOn = settings["active_time_tracker_enabled"] !== "false";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-extrabold tracking-tight sm:text-xl">Admin Control Panel</h1>
        <p className="text-xs text-muted-foreground">
          System-wide switches. Changes apply to every signed-in user within ~20 seconds.
          {!canEdit ? " You have read-only access." : ""}
        </p>
      </div>

      {/* First section: live Supabase + environment sync status with Sync Now. */}
      <SyncStatusCard canEdit={canEdit} />
      <AutoSyncMatrix settings={settings} canEdit={canEdit} onPatch={patch} />

      <SectionCard title="Feature switches" icon={<ShieldCheck className="h-3.5 w-3.5" />}>
        <div className="divide-y">
          {TOGGLES.map((t) => {
            const on = settings[t.key] === "true";
            return (
              <div key={t.key} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <t.icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                    {t.title}
                    <Badge variant={on ? "success" : "muted"}>{on ? "Enabled" : "Disabled"}</Badge>
                  </p>
                  <p className="text-[11px] leading-snug text-muted-foreground">{t.description}</p>
                </div>
                <Switch
                  checked={on}
                  disabled={!canEdit}
                  busy={busyKey === t.key}
                  label={t.title}
                  onChange={(next) => void toggle(t.key, next)}
                />
              </div>
            );
          })}
        </div>
      </SectionCard>

      <SectionCard
        title="Niches filter visibility by role"
        icon={<Tags className="h-3.5 w-3.5" />}
        action={
          <Badge variant={parseRoleCsv(settings["niches_filter_allowed_roles"]).length === 0 ? "danger" : "muted"}>
            {parseRoleCsv(settings["niches_filter_allowed_roles"]).join(", ") || "hidden from all"}
          </Badge>
        }
      >
        <p className="mb-2 text-[11px] leading-snug text-muted-foreground">
          Default is <strong>Management / Admin only</strong>. Enabling a role here displays the Niches filter bar on My
          Leads and Leadsheet views for that role. When a role is not enabled the bar is hidden entirely and that user
          automatically sees all leads assigned to them with no niche filtering — enforced in the sidebar picker, both
          views, and <code className="font-mono">GET /api/my-leads</code> /{" "}
          <code className="font-mono">GET /api/agent/leads</code>, so it also applies while an Admin is using Switch as
          User.
        </p>
        <div className="divide-y">
          {NICHE_ROLE_OPTIONS.map((opt) => {
            const on = parseRoleCsv(settings["niches_filter_allowed_roles"]).includes(opt.role);
            return (
              <div key={opt.role} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                    {opt.label}
                    <span className="font-mono text-[10px] font-semibold text-muted-foreground">{opt.role}</span>
                    <Badge variant={on ? "success" : "muted"}>{on ? "Visible" : "Hidden"}</Badge>
                  </p>
                  <p className="text-[11px] leading-snug text-muted-foreground">{opt.hint}</p>
                </div>
                <Switch
                  checked={on}
                  disabled={!canEdit}
                  busy={busyKey === `niches:${opt.role}`}
                  label={`Niches filter visibility for ${opt.label}`}
                  onChange={(next) => void toggleNichesFilterRole(opt.role, next)}
                />
              </div>
            );
          })}
        </div>
      </SectionCard>

      <SectionCard
        title="Lead Sheet Editing Controls"
        icon={<Table2 className="h-3.5 w-3.5" />}
        action={
          <Badge variant="muted">
            {parseRoleCsv(settings["leadsheet_edit_roles"]).length === 0 ? "none" : parseRoleCsv(settings["leadsheet_edit_roles"]).join(", ")}
          </Badge>
        }
      >
        <p className="mb-2 text-[11px] leading-snug text-muted-foreground">
          Hard switches for inline editing in <strong>Lead Sheet</strong> (Call, Pipeline Status and Assigned columns).
          Turning one off makes the column a read-only pill <strong>and</strong> the API refuses matching writes for that
          role — no bypass via direct API calls. Agents can never change the assigned agent, regardless of these switches.
        </p>
        <div className="divide-y">
          {LEADSHEET_EDIT_TOGGLES.map((t) => {
            const on = settings[t.key] === "true";
            return (
              <div key={t.key} className="flex items-start gap-3 py-3 first:pt-0">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                    {t.title}
                    <Badge variant={on ? "success" : "muted"}>{on ? "Enabled" : "Disabled"}</Badge>
                  </p>
                  <p className="text-[11px] leading-snug text-muted-foreground">{t.description}</p>
                </div>
                <Switch
                  checked={on}
                  disabled={!canEdit}
                  busy={busyKey === t.key}
                  label={t.title}
                  onChange={(next) => void toggle(t.key, next)}
                />
              </div>
            );
          })}
        </div>
        <div className="mt-3 border-t border-slate-100 pt-3">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Roles allowed to edit inline (all three switches)
          </p>
          <div className="flex flex-wrap gap-2">
            {CANONICAL_ROLES.map((role) => {
              const on = parseRoleCsv(settings["leadsheet_edit_roles"]).includes(role);
              return (
                <button
                  key={role}
                  type="button"
                  disabled={!canEdit || busyKey === `leadsheet-edit:${role}`}
                  onClick={() => void toggleLeadsheetEditRole(role, !on)}
                  aria-pressed={on}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide transition disabled:opacity-50",
                    on
                      ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                      : "border-slate-200 bg-white text-slate-500 hover:border-slate-300",
                  )}
                >
                  {role === "AGENT" ? "TELECALLER AGENT" : role}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
            Applies on top of the three master switches above — a role must be in this list <em>and</em> the matching
            switch must be ON. Disabling a role here turns its columns into read-only pills immediately.
          </p>
        </div>
      </SectionCard>

      <SectionCard
        title="Session & Activity Timer by Role"
        icon={<Activity className="h-3.5 w-3.5" />}
        action={
          <Badge variant={parseRoleCsv(settings["timer_enabled_roles"]).length === 0 ? "danger" : "muted"}>
            {parseRoleCsv(settings["timer_enabled_roles"]).join(", ") || "hidden from all"}
          </Badge>
        }
      >
        {/* ---- platform-wide master switch ---- */}
        <div
          className={cn(
            "mb-3 flex items-start gap-3 rounded-xl border p-3",
            trackerOn ? "border-emerald-300 bg-emerald-50/60" : "border-rose-300 bg-rose-50/60",
          )}
        >
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold">
              Active Time Tracker (Platform-Wide)
              <Badge variant={trackerOn ? "success" : "danger"}>{trackerOn ? "Enabled" : "Disabled"}</Badge>
            </p>
            <p className="text-[11px] leading-snug text-muted-foreground">
              Master kill-switch. When <strong>Disabled</strong>, the tracker widget, the session clock and the
              background activity ping are hidden and paused for <strong>every</strong> user on the platform, and the
              per-role switches below have no effect until it is re-enabled.
            </p>
          </div>
          <Switch
            checked={trackerOn}
            disabled={!canEdit}
            busy={savingTracker}
            label="Active Time Tracker (Platform-Wide)"
            onChange={(next) => void toggleActiveTimeTracker(next)}
          />
        </div>

        <p className="mb-2 text-[11px] leading-snug text-muted-foreground">
          When enabled for a role, that user sees the live working / session timer in their header and their active
          seconds are logged to <code className="font-mono">daily_activity</code>. When disabled, the widget is hidden
          entirely and <strong>no session time is recorded</strong> for that role. Applies to the active session role, so
          it also holds while an Admin is using Switch as User.
          {!trackerOn ? " Currently overridden — the platform-wide switch above is OFF." : ""}
        </p>
        <div className="divide-y">
          {TIMER_ROLE_OPTIONS.map((opt) => {
            const on = parseRoleCsv(settings["timer_enabled_roles"]).includes(opt.role);
            return (
              <div key={opt.role} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                    {opt.label}
                    <span className="font-mono text-[10px] font-semibold text-muted-foreground">{opt.role}</span>
                    <Badge variant={on ? "success" : "muted"}>{on ? "Timer visible" : "Hidden"}</Badge>
                  </p>
                  <p className="text-[11px] leading-snug text-muted-foreground">{opt.hint}</p>
                </div>
                <Switch
                  checked={on && trackerOn}
                  disabled={!canEdit || !trackerOn}
                  busy={busyKey === `timer:${opt.role}`}
                  label={`Session timer for ${opt.label}`}
                  onChange={(next) => void toggleTimerRole(opt.role, next)}
                />
              </div>
            );
          })}
        </div>
      </SectionCard>

      {/* Role Menu & Navigation Visibility Matrix + Preview as Role */}
      <MenuVisibilityMatrix settings={settings} canEdit={canEdit} onPatch={patch} />

      <SectionCard title="Daily click quota & lead status display" icon={<MousePointerClick className="h-3.5 w-3.5" />}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>System daily click quota (default 50)</Label>
            <div className="flex gap-2">
              <Input
                value={quota}
                inputMode="numeric"
                disabled={!canEdit}
                onChange={(e) => setQuota(e.target.value.replace(/[^\d]/g, ""))}
                placeholder="50"
              />
              <Button size="sm" variant="outline" disabled={!canEdit || savingQuota} onClick={() => void saveQuota()}>
                {savingQuota ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
              </Button>
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              Applies to agents without a per-agent quota (Agents panel overrides this). 0 = unlimited. Only counts
              when “Click Quota restriction” above is ON.
            </p>
          </div>
          <div className="space-y-1">
            <Label>Lead status display — My Leads</Label>
            {/* Explicit toggle: Buttons/Pills vs Dropdown. Saved instantly via
                the same patch() used by every Admin switch, and agents pick it
                up dynamically (feature-flag poll, ~20s, no reload needed). */}
            <div className="flex overflow-hidden rounded-lg border" role="group" aria-label="Lead status display mode">
              {(
                [
                  { value: "buttons", label: "Buttons / Pills" },
                  { value: "dropdown", label: "Dropdown" },
                ] as const
              ).map((opt) => {
                const active = (settings["lead_status_display_mode"] === "buttons" ? "buttons" : "dropdown") === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={!canEdit || busyKey === "lead_status_display_mode"}
                    aria-pressed={active}
                    onClick={() => {
                      if (active) return;
                      setBusyKey("lead_status_display_mode");
                      void patch({ lead_status_display_mode: opt.value })
                        .then(() => toast.success(`My Leads statuses now show as ${opt.label}`))
                        .catch((e) => toast.error(e instanceof Error ? e.message : "Failed"))
                        .finally(() => setBusyKey(null));
                    }}
                    className={cn(
                      "flex-1 px-3 py-2 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      active ? "bg-blue-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {/* Live preview of exactly what agents will see in My Leads */}
            <div className="rounded-lg bg-slate-50 p-2">
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Agent preview</p>
              {settings["lead_status_display_mode"] === "dropdown" ? (
                <NativeSelect disabled className="w-auto min-w-44 bg-white" aria-hidden>
                  <option>All statuses</option>
                  <option>In Process</option>
                  <option>Call back</option>
                </NativeSelect>
              ) : (
                <div className="flex flex-wrap gap-1.5" aria-hidden>
                  {["All", "In Process", "Call back", "No Response"].map((l, i) => (
                    <span
                      key={l}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[10px] font-semibold",
                        i === 0 ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600",
                      )}
                    >
                      {l}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              Controls the status filter on the agent <strong>My Leads</strong> view (and the status picker in the
              lead popup): Buttons = inline pills with counts, Dropdown = one clean select. The old fixed pill tabs
              at the top of My Leads are gone — this toggle decides the style, and agents update automatically
              within ~20 seconds.
            </p>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Site popup · maintenance / holiday / greeting"
        icon={<MegaphoneOff className="h-3.5 w-3.5" />}
        action={<Badge variant={popupLive ? "danger" : "muted"}>{popupLive ? "LIVE — blocking users" : "Off"}</Badge>}
      >
        <p className="mb-3 text-[11px] text-muted-foreground">
          When live, every agent sees a popup after login that cannot be closed until you disable it. ADMIN, HR and
          MANAGER roles are never blocked.
        </p>
        {/* ---- preset template selector ---- */}
        <div className="mb-3 space-y-1 rounded-xl border bg-slate-50/60 p-3">
          <Label htmlFor="popup-preset">Load Preset Template</Label>
          <NativeSelect
            id="popup-preset"
            value={presetId}
            disabled={!canEdit}
            onChange={(e) => {
              const id = e.target.value;
              setPresetId(id);
              const preset = POPUP_PRESETS.find((p) => p.id === id);
              if (!preset) return;
              // Populate every field at once; the Admin can still edit any word.
              setPopup({
                type: preset.type,
                title: preset.title,
                message: preset.message,
                theme: preset.theme,
              });
              toast.success(`Loaded “${preset.name}” — edit freely, nothing is saved yet`);
            }}
          >
            <option value="">Choose a template…</option>
            {POPUP_PRESET_GROUPS.map((group) => (
              <optgroup key={group} label={group}>
                {POPUP_PRESETS.filter((p) => p.group === group).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {POPUP_THEMES[p.theme].label}
                  </option>
                ))}
              </optgroup>
            ))}
          </NativeSelect>
          <p className="text-[10px] leading-snug text-muted-foreground">
            Fills the title, message, type and visual theme below. Nothing is written to Supabase until you press Save.
          </p>
        </div>

        {/* ---- live mini preview: exactly what agents will see ---- */}
        <div className="mb-3 space-y-1">
          <Label>Live preview</Label>
          <div className="rounded-xl border bg-slate-100/70 p-3">
            <div className="mx-auto w-full max-w-sm overflow-hidden rounded-2xl border bg-white shadow-lg">
              <div className={`bg-gradient-to-r ${POPUP_THEMES[themeFor(popup.theme, popup.type)].tone} px-4 py-3 text-white`}>
                <p className="text-[9px] font-bold uppercase tracking-widest text-white/80">
                  {POPUP_THEMES[themeFor(popup.theme, popup.type)].eyebrow}
                </p>
                <p className="text-sm font-extrabold leading-tight">
                  {popup.title.trim() || POPUP_THEMES[themeFor(popup.theme, popup.type)].eyebrow}
                </p>
              </div>
              <div className="space-y-2 px-4 py-3">
                <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-slate-700">
                  {popup.message.trim() || "Your message will appear here."}
                </p>
                <div className="flex items-center justify-between gap-2">
                  <Badge variant={POPUP_THEMES[themeFor(popup.theme, popup.type)].badge}>
                    {POPUP_THEMES[themeFor(popup.theme, popup.type)].label}
                  </Badge>
                  <span className="text-[9px] text-slate-400">type: {popup.type}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label>Theme</Label>
            <NativeSelect
              value={popup.theme}
              disabled={!canEdit}
              onChange={(e) => {
                setPopup({ ...popup, theme: e.target.value as PopupTheme });
                setPresetId("");
              }}
            >
              {(Object.keys(POPUP_THEMES) as PopupTheme[]).map((t) => (
                <option key={t} value={t}>
                  {POPUP_THEMES[t].label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label>Type</Label>
            <NativeSelect
              value={popup.type}
              disabled={!canEdit}
              onChange={(e) => { setPopup({ ...popup, type: e.target.value }); setPresetId(""); }}
            >
              <option value="maintenance">🛠 Maintenance</option>
              <option value="holiday">🎉 Holiday notice</option>
              <option value="greeting">👋 Greeting</option>
            </NativeSelect>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Title</Label>
            <Input
              value={popup.title}
              maxLength={120}
              disabled={!canEdit}
              onChange={(e) => { setPopup({ ...popup, title: e.target.value }); setPresetId(""); }}
              placeholder="Scheduled maintenance"
            />
          </div>
          <div className="space-y-1 sm:col-span-3">
            <Label>Message</Label>
            <Textarea
              rows={3}
              value={popup.message}
              maxLength={1000}
              disabled={!canEdit}
              onChange={(e) => { setPopup({ ...popup, message: e.target.value }); setPresetId(""); }}
              placeholder="We'll be back at 6 PM IST."
            />
          </div>
        </div>
        {canEdit ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={savingPopup} onClick={() => void savePopup()}>
              {savingPopup ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
              text
            </Button>
            {popupLive ? (
              <Button size="sm" variant="destructive" disabled={savingPopup} onClick={() => void savePopup(false)}>
                <EyeOff className="h-3.5 w-3.5" /> Disable popup
              </Button>
            ) : (
              <Button size="sm" disabled={savingPopup} onClick={() => void savePopup(true)}>
                Save &amp; show to site users
              </Button>
            )}
          </div>
        ) : null}
      </SectionCard>

      {isAdmin && diag ? (
        <>
          <SectionCard
            title="Active database connection"
            icon={<Database className="h-3.5 w-3.5" />}
            action={
              <Button size="xs" variant="outline" onClick={() => void reloadDiag()} disabled={loadingDiag}>
                <RefreshCw className={cn("h-3 w-3", loadingDiag && "animate-spin")} /> Re-test
              </Button>
            }
          >
            <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
              {[
                ["Status", null],
                ["Driver", diag.database.driver],
                ["Host", diag.database.host],
                ["Database", diag.database.database],
                ["User", diag.database.user ?? "—"],
                ["Latency", diag.database.latencyMs !== null ? `${diag.database.latencyMs} ms` : "—"],
                ["Client pool max", String(diag.database.poolMax)],
                ["Server", diag.database.version ?? "—"],
                ["Server time", diag.database.serverTime ?? "—"],
              ].map(([k, v]) => (
                <div key={k as string} className="flex items-center justify-between gap-3 border-b py-1.5">
                  <dt className="font-semibold text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 truncate text-right font-mono">
                    {k === "Status" ? (
                      <Badge variant={diag.database.status === "up" ? "success" : "danger"}>
                        {diag.database.status === "up" ? "Connected" : "Down"}
                      </Badge>
                    ) : (
                      v
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 break-all rounded-lg bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-600">
              {diag.database.connection}
            </p>
            {diag.database.error ? <p className="mt-2 text-xs text-rose-600">{diag.database.error}</p> : null}
          </SectionCard>

          {diag.issues.length > 0 ? (
            <SectionCard
              title={`Connection issues (${diag.issues.length})`}
              icon={<TriangleAlert className="h-3.5 w-3.5" />}
            >
              <ul className="space-y-1.5 text-xs text-amber-700">
                {diag.issues.map((issue) => (
                  <li key={issue} className="flex gap-2">
                    <span aria-hidden="true">•</span>
                    <span className="min-w-0 break-words">{issue}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Mis-pasted values marked above are auto-corrected at connection time; fixing the variable itself is still
                recommended.
              </p>
            </SectionCard>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" /> Supabase and Backblaze B2 are live — no configuration issues
              detected.
            </div>
          )}

          <SectionCard
            title="Live Supabase connection"
            icon={<Cloud className="h-3.5 w-3.5" />}
            action={
              <Button size="xs" variant="outline" onClick={() => void reloadDiag()} disabled={loadingDiag}>
                <RefreshCw className={cn("h-3 w-3", loadingDiag && "animate-spin")} /> Re-test
              </Button>
            }
          >
            <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
              {[
                ["REST API", null],
                ["Project URL", diag.supabase.projectUrl ?? "—"],
                ["Project ref", diag.supabase.projectRef ?? "—"],
                [
                  "URL source",
                  diag.supabase.urlSource === "env"
                    ? "NEXT_PUBLIC_SUPABASE_URL"
                    : diag.supabase.urlSource === "derived-from-database-url"
                      ? "derived from DATABASE_URL"
                      : "unknown",
                ],
                ["REST latency", diag.supabase.rest.latencyMs !== null ? `${diag.supabase.rest.latencyMs} ms` : "—"],
                ["Postgres routing", diag.database.viaPooler ? "IPv4 session pooler" : "direct host"],
                [
                  "Pooler tenant",
                  `${diag.supabase.poolerPrefixRaw ?? "unset"} → ${diag.supabase.poolerPrefixEffective}`,
                ],
                ["Pooler region", diag.supabase.poolerRegion ?? "—"],
                ["Anon key", diag.supabase.anonKeySet ? "loaded" : "missing"],
                ["Service role key", diag.supabase.serviceRoleKeySet ? "loaded" : "missing"],
                ["Ref matches database", diag.supabase.matchesDatabase ? "yes" : "no"],
              ].map(([k, v]) => (
                <div key={k as string} className="flex items-center justify-between gap-3 border-b py-1.5">
                  <dt className="font-semibold text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 truncate text-right font-mono">
                    {k === "REST API" ? (
                      <Badge variant={diag.supabase.rest.reachable ? "success" : "danger"}>
                        {diag.supabase.rest.reachable
                          ? `Reachable${diag.supabase.rest.status ? ` · ${diag.supabase.rest.status}` : ""}`
                          : "Unreachable"}
                      </Badge>
                    ) : (
                      v
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {diag.supabase.rest.error ? (
              <p className="mt-2 text-xs text-rose-600">{diag.supabase.rest.error}</p>
            ) : null}
          </SectionCard>

          <SectionCard title="Backblaze B2 storage" icon={<HardDrive className="h-3.5 w-3.5" />}>
            <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
              {[
                ["Authorize", null],
                ["Driver", diag.storage.driver === "backblaze-b2" ? "Backblaze B2" : "Postgres fallback"],
                ["Bucket", diag.storage.bucket ?? "—"],
                ["Region", `${diag.storage.regionRaw ?? "unset"} → ${diag.storage.regionEffective ?? "—"}`],
                ["S3 host", diag.storage.s3Host ?? "—"],
                ["Download host", diag.storage.downloadUrl ?? "—"],
                ["Authorize latency", diag.storage.latencyMs !== null ? `${diag.storage.latencyMs} ms` : "—"],
                ["B2_PUBLIC_URL", diag.storage.publicUrlRaw ?? "unset"],
                ["Effective base", diag.storage.publicUrlEffective ?? "canonical B2 URL"],
              ].map(([k, v]) => (
                <div key={k as string} className="flex items-center justify-between gap-3 border-b py-1.5">
                  <dt className="font-semibold text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 truncate text-right font-mono">
                    {k === "Authorize" ? (
                      <Badge variant={diag.storage.authorizeOk ? "success" : diag.storage.configured ? "danger" : "warn"}>
                        {diag.storage.authorizeOk ? "Credentials valid" : diag.storage.configured ? "Rejected" : "Not configured"}
                      </Badge>
                    ) : (
                      v
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {diag.storage.sampleUrl ? (
              <p className="mt-2 break-all rounded-lg bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-600">
                stored URL shape → {diag.storage.sampleUrl}
              </p>
            ) : null}
            {diag.storage.error ? <p className="mt-2 text-xs text-rose-600">{diag.storage.error}</p> : null}
          </SectionCard>

          <SectionCard title={`Live table verification (${diag.tables.length})`} icon={<Table2 className="h-3.5 w-3.5" />}>
            <p className="mb-2 text-[11px] text-muted-foreground">
              Each table is queried on the live database — proof that reads and writes hit Supabase, not mock data.
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {diag.tables.map((t) => (
                <div key={t.table} className="rounded-lg border px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px] font-semibold">{t.table}</span>
                    <Badge variant={t.readable ? "success" : "danger"}>{t.readable ? "live" : "error"}</Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {t.rows !== null ? `${t.rows.toLocaleString()} rows` : t.error ?? "unreadable"}
                  </p>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard title={`Loaded environment variables (${diag.env.length})`} icon={<KeyRound className="h-3.5 w-3.5" />}>
            <p className="mb-2 text-[11px] text-muted-foreground">
              Secrets are masked on the server — full values are never sent to the browser.
            </p>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Variable</th>
                    <th className="px-3 py-2">Value</th>
                    <th className="px-3 py-2 text-right">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {diag.env.map((e) => (
                    <tr key={e.key}>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono font-semibold">{e.key}</td>
                      <td className="max-w-[18rem] truncate px-3 py-1.5 font-mono text-slate-600">
                        {e.set ? e.value : "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Badge
                          variant={e.status === "ok" ? "success" : e.status === "invalid" ? "warn" : "danger"}
                        >
                          {e.status === "ok"
                            ? e.secret
                              ? "active · masked"
                              : "active"
                            : e.status === "invalid"
                              ? "invalid"
                              : "missing"}
                        </Badge>
                        {e.note ? (
                          <p className="mt-1 max-w-[18rem] text-left text-[10px] leading-snug text-amber-700">
                            {e.note}
                          </p>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
