"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Cloud,
  Database,
  DatabaseZap,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Link2Off,
  ListTree,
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
  RefreshCcw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard, Textarea } from "@/components/ui/field";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import type { Diagnostics } from "@/lib/diagnostics";
import type { FieldPolicy as Policy } from "@/lib/field-visibility";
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
import { LeadFieldOrderBuilder, MyLeadsStylePicker, OpenLeadThemePicker, ProspectInfoOrderBuilder } from "@/components/staff/my-leads-style-admin";
import { DatabaseMigrationStudio } from "@/components/staff/database-migration-studio";
import { keepAliveStyle, useKeepAlive } from "@/lib/use-keep-alive";
import { RolePreviewCard } from "@/components/staff/role-preview-card";
import { AppVersionManager } from "@/components/staff/app-version-manager";
import { ActionRestrictionsPanel } from "@/components/staff/action-restrictions-panel";
import { DigitalIdSettingsPanel, ProgressBarPanel, ToastStylePanel } from "@/components/staff/ui-appearance-admin";
import { NotificationMatrixPanel } from "@/components/staff/notification-matrix-panel";
import { FieldPermissionsPanel } from "@/components/staff/field-permissions-panel";
import { MY_LEADS_STYLES, myLeadsStyle } from "@/lib/my-leads-themes";
import { safeJson } from "@/lib/safe-json";
import { CacheSchedulerPanel } from "@/components/staff/cache-scheduler-panel";
import { TursoSyncButton } from "@/components/staff/turso-sync-button";
import { DbStatusBadges } from "@/components/staff/db-status-badges";
import { WIDGET_TREE_SAVED_EVENT } from "@/components/staff/admin-widget-tree";
import {
  ADMIN_TABS,
  WIDGET_CATALOG,
  normalizeTree,
  widgetTitle,
  widgetsForTab,
  type AdminTabKey,
  type WidgetTree,
} from "@/lib/widget-tree";

type Settings = Record<string, string>;

type TabKey = "database-env" | "migrations" | "user-features" | "lead-features";

const TABS: Array<{ key: TabKey; label: string; hint: string }> = [
  { key: "database-env", label: "DATABASE & ENV", hint: "Live connections, sync & schema health" },
  { key: "migrations", label: "Databases & Migrations", hint: "Multi-database registry & table-level copy" },
  { key: "user-features", label: "User Features", hint: "Roles, switches, access & site-wide controls" },
  { key: "lead-features", label: "Lead Features", hint: "Workspace layouts, themes, field order & visibility" },
];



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
  initialPolicy,
  viewerRole = "ADMIN",
  initialTab = "database-env",
}: {
  initialSettings: Settings;
  initialDiagnostics: Diagnostics | null;
  canEdit: boolean;
  isAdmin: boolean;
  /** Tab resolved from ?tab=… on the server so a refresh stays on the same tab. */
  initialTab?: TabKey;
  /** Field-visibility policy — rendered inside the Lead Features tab. */
  initialPolicy?: Policy;
  /** Role used by the field-visibility matrix preview. */
  viewerRole?: string;
}) {
  const { refresh } = useFeatureFlags();

  /* ---- Tabs: state lives in ?tab=… so a page refresh stays on the same tab ---- */
  const [tab, setTab] = useState<TabKey>(initialTab);

  /* ------------------------------------------------------------------ */
  /* Admin Panel Tree (Agents & HR → "Admin Panel Tree")                 */
  /*                                                                    */
  /* The saved layout lives in system_settings.admin_widget_tree. Tab     */
  /* order is applied declaratively (orderedTabs below); widget order and */
  /* visibility are applied to the rendered cards after each paint, so    */
  /* no card in this file had to be restructured and React keeps owning   */
  /* the elements (only inline style is touched).                        */
  /* ------------------------------------------------------------------ */
  const [widgetTree, setWidgetTree] = useState<WidgetTree>(() => normalizeTree(null));
  const [treeLoaded, setTreeLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    const apply = (raw: unknown) => {
      if (!alive) return;
      try {
        setWidgetTree(normalizeTree(typeof raw === "string" && raw ? JSON.parse(raw) : raw));
      } catch {
        setWidgetTree(normalizeTree(null));
      }
      setTreeLoaded(true);
    };
    void (async () => {
      try {
        const res = await fetch("/api/settings/system", { cache: "no-store" });
        if (!res.ok) return apply(null);
        const json = (await safeJson(res)) as { settings?: Record<string, string> };
        apply(json?.settings?.["admin_widget_tree"] ?? null);
      } catch {
        apply(null);
      }
    })();
    const onSaved = (e: Event) => apply((e as CustomEvent<unknown>).detail);
    window.addEventListener(WIDGET_TREE_SAVED_EVENT, onSaved as EventListener);
    return () => {
      alive = false;
      window.removeEventListener(WIDGET_TREE_SAVED_EVENT, onSaved as EventListener);
    };
  }, []);

  /** Tab strip order from the stored tree, falling back to the shipped order. */
  const orderedTabs = useMemo(() => {
    if (!treeLoaded) return TABS;
    const rank = new Map(widgetTree.tabs.map((t, i) => [t, i] as const));
    return [...TABS].sort((a, b) => (rank.get(a.key) ?? 99) - (rank.get(b.key) ?? 99));
  }, [treeLoaded, widgetTree]);

  /**
   * Apply widget order + enabled/disabled inside the visible panel by matching each
   * SectionCard heading against the catalog titles. Runs after paint and whenever the
   * tab, the tree or the settings change.
   */
  useEffect(() => {
    if (!treeLoaded) return;
    const panel = document.getElementById(`admin-tabpanel-${tab}`);
    if (!panel) return;
    const list = widgetsForTab(widgetTree, tab as AdminTabKey);
    const titles = new Map(WIDGET_CATALOG[tab as AdminTabKey].map((w) => [w.title, w.id] as const));
    const cards: HTMLElement[] = [];
    panel.querySelectorAll("h2, h3").forEach((heading) => {
      const text = (heading.textContent ?? "").replace(/\s+/g, " ").trim();
      const id = [...titles.keys()].find((t) => text.startsWith(t));
      if (!id) return;
      const card = heading.closest("section") ?? (heading.parentElement?.parentElement ?? null);
      if (card && card.parentElement === panel && !cards.includes(card as HTMLElement)) cards.push(card as HTMLElement);
    });
    if (cards.length === 0) return;
    const parent = cards[0].parentElement;
    if (!parent) return;
    parent.style.display = "flex";
    parent.style.flexDirection = "column";
    const idFor = (text: string) =>
      WIDGET_CATALOG[tab as AdminTabKey].find((w) => text.startsWith(w.title))?.id;
    for (const card of cards) {
      const text = (card.querySelector("h2, h3")?.textContent ?? "").replace(/\s+/g, " ").trim();
      const id = idFor(text);
      const state = id ? widgetTree.widgets[id] : undefined;
      const orderIndex = id ? list.indexOf(id) : -1;
      card.style.order = orderIndex >= 0 ? String(orderIndex) : String(50 + cards.indexOf(card));
      card.style.display = state && state.enabled === false ? "none" : "";

      /*
       * Cross-tab move. React holds a direct reference to each node, not to its position,
       * so re-parenting the element keeps every card working (state, refs, unmount) while
       * making the Admin's drag visible immediately. All four tab panels stay mounted
       * (keep-alive), so the destination exists even when it is not the active tab.
       */
      if (state && state.owner !== (tab as AdminTabKey)) {
        try {
          const target = document.getElementById(`admin-tabpanel-${state.owner}`);
          if (target && card.parentElement !== target) {
            target.style.display = "flex";
            target.style.flexDirection = "column";
            target.appendChild(card);
            const targetList = widgetsForTab(widgetTree, state.owner);
            card.style.order = String(Math.max(0, targetList.indexOf(id ?? "")) + 1);
          }
        } catch {
          /* relocation is cosmetic — never let it break the panel */
        }
      }
    }
  }, [treeLoaded, widgetTree, tab, canEdit]);
  // Keep-alive: a visited tab stays mounted (hidden when inactive) so switching
  // back is instant — these panels are heavy (25 theme previews, builders, DB
  // studio) and used to refetch + recompute on every switch.
  const { isVisited, markVisited } = useKeepAlive<TabKey>(tab);
  useEffect(() => {
    markVisited(tab);
  }, [tab, markVisited]);
  useEffect(() => {
    // Deep-link support when navigating client-side (e.g. /settings?tab=migrations).
    const fromUrl = new URLSearchParams(window.location.search).get("tab");
    if (fromUrl && TABS.some((t) => t.key === fromUrl)) setTab(fromUrl as TabKey);
  }, []);
  const changeTab = useCallback((next: TabKey) => {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* history unavailable — the tab still switches in memory */
    }
  }, []);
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
      const json = (await safeJson(res)) as { settings?: Settings; error?: string };
      if (!res.ok || !json.settings) throw new Error(json?.error ?? "Could not save setting");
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
      const json = (await safeJson(res)) as { diagnostics?: Diagnostics | null };
      if (json.diagnostics) setDiag(json.diagnostics);
    } finally {
      setLoadingDiag(false);
    }
  }

  const popupLive = settings["popup_enabled"] === "true";
  const offloadOn = settings["turso_offload_enabled"] !== "false";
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

      {/* ── Tab bar — the active tab lives in the URL (?tab=…) so a refresh stays put ── */}
      <div
        role="tablist"
        aria-label="Admin Control Panel sections"
        className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:grid sm:grid-cols-2 sm:gap-2 sm:overflow-visible lg:grid-cols-4"
      >
        {orderedTabs.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`admin-tab-${t.key}`}
              aria-selected={active}
              aria-controls={`admin-tabpanel-${t.key}`}
              onClick={() => changeTab(t.key)}
              className={cn(
                "shrink-0 rounded-xl border px-3 py-2 text-left transition-colors sm:shrink",
                active
                  ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                  : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50",
              )}
            >
              <span className="block whitespace-nowrap text-xs font-extrabold uppercase tracking-wide sm:whitespace-normal">{t.label}</span>
              <span className={cn("mt-0.5 hidden text-[10px] font-medium sm:block", active ? "text-blue-100" : "text-muted-foreground")}>
                {t.hint}
              </span>
            </button>
          );
        })}
      </div>

      {/* ───────────────────────── Tab 1 · DATABASE & ENV ───────────────────────── */}
      {isVisited("database-env") ? (
        <div
          role="tabpanel"
          id="admin-tabpanel-database-env"
          aria-labelledby="admin-tab-database-env"
          className="space-y-4"
          style={keepAliveStyle(tab === "database-env")}
        >
      {/* First section: live Supabase + environment sync status with Sync Now. */}
      <SyncStatusCard canEdit={canEdit} />

        {/* Turso Storage Offload & Migration — explicit Enable / Disable switch */}
        <SectionCard
          title="Turso Storage Offload & Migration"
          icon={<Database className="h-3.5 w-3.5" />}
          action={
            <Badge variant={offloadOn ? "success" : "warn"}>{offloadOn ? "Offload ON" : "Paused"}</Badge>
          }
        >
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
              <Database className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                Offload audit logs &amp; helpdesk to Turso
                <Badge variant={offloadOn ? "success" : "muted"}>{offloadOn ? "Enabled" : "Disabled"}</Badge>
              </p>
              <p className="text-[11px] leading-snug text-muted-foreground">
                Saved as <code className="rounded bg-slate-100 px-1">system_settings.turso_offload_enabled</code>. When{" "}
                <strong>Enabled</strong>, every audit event, profile activity row and admin action is appended straight to
                Turso <code className="rounded bg-slate-100 px-1">turso_audit_logs</code> through{" "}
                <code className="rounded bg-slate-100 px-1">@libsql/client/web</code>. When <strong>Disabled</strong> the
                offload pauses cleanly: writers return without touching Turso and without throwing, so Supabase saves are
                never blocked. Supabase remains the system of record either way.
              </p>
            </div>
            <Switch
              checked={offloadOn}
              disabled={!canEdit}
              busy={busyKey === "turso_offload_enabled"}
              label="Turso offload (audit logs & helpdesk)"
              onChange={(next) => void toggle("turso_offload_enabled", next)}
            />
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Historical rows already in Turso stay untouched. Use the dedicated{" "}
            <strong>Databases &amp; Migrations</strong> tab to copy whole tables between registered databases.
          </p>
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

          {/*
            * Cache & Load Scheduler — sits directly under the environment report at the
            * bottom of DATABASE & ENV. It owns the local-first policy (which modules may be
            * served from IndexedDB / localStorage, per role and per user, on which schedule,
            * and whether a refresh may use delta sync), persisted to
            * system_settings.cache_load_scheduler so it follows the user across devices.
            */}
          <SectionCard
            title="Cache & Load Scheduler"
            icon={<DatabaseZap className="h-3.5 w-3.5" />}
          >
            <CacheSchedulerPanel viewerRole={viewerRole} />
          </SectionCard>

          {/*
            * Turso is the primary ledger for helpdesk tickets, ticket messages, audit,
            * admin-audit and profile-activity events; Supabase keeps the same rows so the Admin
            * stats, SQL reports and backups see one history. Writes are dual (the mirrors in
            * src/lib/mirror.ts are fire-and-forget), and this action backfills rows that
            * pre-date that using idempotent upserts on turso_id - safe to press repeatedly.
            */}
          <SectionCard title="Turso to Supabase ledger sync" icon={<RefreshCcw className="h-3.5 w-3.5" />}>
            <p className="mb-2 text-[11px] text-muted-foreground">
              Backfills tickets, ticket_messages, audit_logs, admin_audit_logs and
              profile_activity_logs from Turso into Supabase (ON CONFLICT DO UPDATE).
              Every table is reported separately, so one failure never blocks the rest.
            </p>
            <TursoSyncButton />
          </SectionCard>

          {/*
            * Per-table health read across BOTH databases on load, polled non-blockingly.
            * A missing table, a denied role, an unsupported function or an unreachable host shows
            * as a grey/amber badge here - never as a "Failed query" popup, and never as a broken
            * dashboard, because every probe is dialect-aware and resolves to a safe default.
            */}
          <SectionCard title="Database status by table" icon={<Activity className="h-3.5 w-3.5" />}>
            <DbStatusBadges />
          </SectionCard>
        </>
      ) : null}
        </div>
      ) : null}

      {/* ──────────────────────── Tab 2 · Databases & Migrations ──────────────────────── */}
      {isVisited("migrations") ? (
        <div
          role="tabpanel"
          id="admin-tabpanel-migrations"
          aria-labelledby="admin-tab-migrations"
          className="space-y-4"
          style={keepAliveStyle(tab === "migrations")}
        >
          {isAdmin ? (
            <DatabaseMigrationStudio canEdit={canEdit} />
          ) : (
            <SectionCard title="Databases &amp; Migrations" icon={<Database className="h-3.5 w-3.5" />}>
              <p className="text-xs text-muted-foreground">
                The migration studio is restricted to Administrators — it can read and write other databases. Ask an Admin
                for access.
              </p>
            </SectionCard>
          )}
        </div>
      ) : null}

      {/* ─────────────────────────── Tab 3 · User Features ─────────────────────────── */}
      {isVisited("user-features") ? (
        <div
          role="tabpanel"
          id="admin-tabpanel-user-features"
          aria-labelledby="admin-tab-user-features"
          className="space-y-4"
          style={keepAliveStyle(tab === "user-features")}
        >
      {/* ── App Version & Release History (sidebar badge + /about changelog) ── */}
      <AppVersionManager canEdit={canEdit && isAdmin} />

      {/* ── Role & User-Based Read-Only Mode (Disable Actions) — directly below the App Version manager ── */}
      <ActionRestrictionsPanel />

      {/* ── Master Notifications, Popups & Banners Control Center ── */}
      <NotificationMatrixPanel
        value={settings["notification_role_matrix"] ?? ""}
        canEdit={canEdit}
        busy={busyKey === "notification_role_matrix"}
        onSave={async (next) => {
          setBusyKey("notification_role_matrix");
          try {
            await patch({ notification_role_matrix: next });
            toast.success("Notification & popup matrix saved");
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Could not save the notification matrix");
          } finally {
            setBusyKey(null);
          }
        }}
      />

      {/* ── Digital ID Card & Verification Settings (master switch + field/masking matrix + card theme) ── */}
      <DigitalIdSettingsPanel
        configRaw={settings["digital_id_config"] ?? ""}
        publicEnabled={settings["public_id_verification_enabled"] !== "false"}
        canEdit={canEdit}
        onChanged={refresh}
      />

      {/* ── Top browser load / progress bar ── */}
      <ProgressBarPanel configRaw={settings["progress_bar_config"] ?? ""} canEdit={canEdit} onChanged={refresh} />

      {/* ── Feedback & toast notification style ── */}
      <ToastStylePanel configRaw={settings["toast_style_config"] ?? ""} canEdit={canEdit} onChanged={refresh} />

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

        </div>
      ) : null}

      {/* ─────────────────────────── Tab 4 · Lead Features ─────────────────────────── */}
      {isVisited("lead-features") ? (
        <div
          role="tabpanel"
          id="admin-tabpanel-lead-features"
          aria-labelledby="admin-tab-lead-features"
          className="space-y-4"
          style={keepAliveStyle(tab === "lead-features")}
        >
      {/* ── My Leads Layout & Theme — 25 designs, live preview, one global choice ── */}
      <SectionCard
        title="My Leads Layout & Theme"
        icon={<Table2 className="h-3.5 w-3.5" />}
        action={<Badge variant="muted">25 styles · {myLeadsStyle(settings["agent_leads_layout_style"]).label}</Badge>}
      >
        <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
          Pick the design every telecalling agent sees on <strong>My Leads</strong>. The choice is saved to Supabase{" "}
          <code className="rounded bg-slate-100 px-1">system_settings.agent_leads_layout_style</code> and applied globally.
          The preview below the grid renders the <strong>real</strong> workspace component with sample leads, so what you see
          is exactly what agents get. All 25 designs show the same 15 lead fields, status pills, call notes and Lead Close
          Amount input, and are fully responsive.
        </p>
        <MyLeadsStylePicker
          value={settings["agent_leads_layout_style"] ?? "classic_split"}
          canEdit={canEdit}
          busy={busyKey === "agent_leads_layout_style"}
          onSave={async (next) => {
            setBusyKey("agent_leads_layout_style");
            try {
              await patch({ agent_leads_layout_style: next });
              toast.success(`My Leads layout saved: ${MY_LEADS_STYLES.find((s) => s.value === next)?.label ?? next}`);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not save the layout");
            } finally {
              setBusyKey(null);
            }
          }}
        />
      </SectionCard>

      {/* ── Open Lead Theme & Style — 10 designs, applied whenever a lead is opened ── */}
      <SectionCard
        title="Open Lead Theme & Style"
        icon={<Eye className="h-3.5 w-3.5" />}
        action={<Badge variant="muted">10 themes</Badge>}
      >
        <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
          The opened-lead workspace (click any lead in <strong>My Leads</strong>) uses this theme: layout variant, surface,
          borders, density and — where the theme calls for it — a sticky Call / WhatsApp / Submit bar or a tab-like section
          nav. Saved to Supabase <code className="rounded bg-slate-100 px-1">system_settings.agent_open_lead_theme</code>.
        </p>
        <OpenLeadThemePicker
          value={settings["agent_open_lead_theme"] ?? "card_stacked"}
          canEdit={canEdit}
          busy={busyKey === "agent_open_lead_theme"}
          onSave={async (next) => {
            setBusyKey("agent_open_lead_theme");
            try {
              await patch({ agent_open_lead_theme: next });
              toast.success("Open Lead theme saved for all agents");
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not save the Open Lead theme");
            } finally {
              setBusyKey(null);
            }
          }}
        />
      </SectionCard>

      {/* ── Lead Field Order & Grouping Builder (tree / hierarchy) ── */}
      <SectionCard
        title="Lead Field Order & Prospect Info Builder"
        icon={<ListTree className="h-3.5 w-3.5" />}
        action={<Badge variant="muted">15 lead fields + 17 Prospect info fields</Badge>}
      >
        <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
          Drag a field (or use ↑ / ↓) to set the exact order agents see in <strong>Open Lead</strong>, toggle each field
          Visible / Hidden, and move it between the collapsible groups (Core Info, Contact &amp; Links, Business &amp; Rating,
          Status &amp; Deal). Saved as an ordered JSON array in Supabase{" "}
          <code className="rounded bg-slate-100 px-1">system_settings.agent_lead_field_order</code>.
        </p>
        <LeadFieldOrderBuilder
          value={settings["agent_lead_field_order"] ?? ""}
          canEdit={canEdit}
          busy={busyKey === "agent_lead_field_order"}
          onSave={async (next) => {
            setBusyKey("agent_lead_field_order");
            try {
              await patch({ agent_lead_field_order: next });
              toast.success("Open Lead field order & grouping saved");
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not save the field order");
            } finally {
              setBusyKey(null);
            }
          }}
        />

        <div className="mt-5 border-t pt-4">
          <p className="mb-2 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-800">
            <ListTree className="h-3.5 w-3.5" aria-hidden /> Prospect info (17 fields)
            <Badge variant="muted">drag-and-drop · ↑ / ↓ · Visible / Hidden</Badge>
          </p>
          <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
            The same tree/hierarchy editor for the <strong>Prospect info</strong> panel at the top of{" "}
            <strong>Open Lead</strong>. Drag a row (or use ↑ / ↓) to set the render order, toggle each field Visible /
            Hidden, and the panel updates for every agent. Saved as an ordered JSON array in Supabase{" "}
            <code className="rounded bg-slate-100 px-1">system_settings.agent_prospect_info_order</code>.
          </p>
          <ProspectInfoOrderBuilder
            value={settings["agent_prospect_info_order"] ?? ""}
            canEdit={canEdit}
            busy={busyKey === "agent_prospect_info_order"}
            onSave={async (next) => {
              setBusyKey("agent_prospect_info_order");
              try {
                await patch({ agent_prospect_info_order: next });
                toast.success("Prospect info order saved");
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Could not save the Prospect info order");
              } finally {
                setBusyKey(null);
              }
            }}
          />
        </div>
      </SectionCard>

          {/* Agent Audit History + Role Field Visibility Matrix */}
          <FieldPermissionsPanel initialPolicy={initialPolicy} viewerRole={viewerRole} canEdit={canEdit} />

          {/* Preview as Role — read-only route visibility preview */}
          <RolePreviewCard settings={settings} />
        </div>
      ) : null}
    </div>
  );
}
