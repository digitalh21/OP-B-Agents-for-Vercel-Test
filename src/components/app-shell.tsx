"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { SecureLink as Link } from "@/components/shared/secure-link";
import { HeaderActivity } from "@/components/agent/header-activity";
import { DeleteNicheDialog } from "@/components/staff/delete-niche-dialog";
import { useNichesOpen } from "@/lib/use-niches-open";
import { circuitState, startPoll } from "@/lib/client-guard";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { useRequestCounts, type RequestCounts } from "@/components/shared/request-counts";
import { SidebarRequestBadges } from "@/components/shared/sidebar-request-badges";
import { autoSyncIntervalMs, enabledModulesFor, roleKeyFor } from "@/lib/auto-sync";
import { canSeeNichesFilter, canSeeTimer } from "@/lib/rbac";
import { canSeeMenu, normalizeRole } from "@/lib/menu-visibility";
import {
  ANNOUNCEMENT_HUB_HREF,
  canSeeAgentsHub,
  canSeeAnnouncementManagement,
  canSeeLeadManagement,
} from "@/lib/rbac";
import { usePathname, useRouter } from "next/navigation";
import {
  BadgeCheck,
  Bell,
  BellRing,
  ChevronDown,
  ChevronRight,
  Filter,
  Grid,
  IdCard,
  Kanban,
  Table2,
  LogOut,
  RefreshCw,
  Menu,
  Phone,
  Radio,
  FlaskConical,
  LayoutGrid,
  Megaphone,
  SlidersHorizontal,
  TriangleAlert,
  Ticket as TicketIcon,
  Award,
  Tags,
  ScrollText,
  FolderOpen,
  Map as MapIcon,
  BookOpen,
  Undo2,
  Settings,
  Timer,
  Trash2,
  Users,
  Wallet,
  X,
  Inbox,
  Info,
  Lock,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { NotificationCenter } from "@/components/shared/notification-center";
import { TopRibbon } from "@/components/shared/top-ribbon";
import { TopProgress } from "@/components/shared/top-progress";
import { TOAST_STYLE_EVENT } from "@/components/shared/app-toaster";
import { InstallAppButton } from "@/components/pwa/pwa-provider";
import { DecisionNoticeOverlay } from "@/components/shared/decision-notice-overlay";
import { BroadcastOverlay } from "@/components/shared/broadcast-overlay";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";
import { cn, hms, timeAgo } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/** Product brand used across the navbar, login and mobile headers. */
export const BRAND_NAME = "Auto Growth Systems";
export const BRAND_SHORT = "AGS";

export type AppUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  phone: string | null;
  /** short display ID (e.g. AGS-1003) — shown in the Switch Mode banner */
  customUserId?: string | null;
};
export type NicheOption = { id: number; name: string; slug: string; color: string; total?: number; unassigned?: number };

type Ctx = {
  user: AppUser;
  niches: NicheOption[];
  nicheId: number;
  setNicheId: (id: number) => void;
  /** the original staff user when Switch as User is active, else null */
  impersonator: { name: string } | null;
};

const AppContext = createContext<Ctx | null>(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppShell");
  return ctx;
}

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  phone: Phone,
  wallet: Wallet,
  "id-card": IdCard,
  kanban: Kanban,
  table: Table2,
  "badge-check": BadgeCheck,
  users: Users,
  bell: Bell,
  scroll: ScrollText,
  timer: Timer,
  radio: Radio,
  folder: FolderOpen,
  // Previously missing from this map, so these nav items silently fell back to
  // the Phone icon (ICONS[item.icon] ?? Phone).
  grid: LayoutGrid,
  alert: TriangleAlert,
  award: Award,
  sliders: SlidersHorizontal,
  tags: Tags,
  megaphone: Megaphone,
  settings: Settings,
  flask: FlaskConical,
  inbox: Inbox,
  map: MapIcon,
  roadmap: MapIcon,
  "book-open": BookOpen,
  sap: BookOpen,
  info: Info,
};

export function AppShell({
  user,
  niches,
  allTotal = 0,
  navItems,
  initialRequestCounts = null,
  impersonator = null,
  children,
}: {
  user: AppUser;
  niches: NicheOption[];
  /** every lead regardless of niche — the "All niches" count */
  allTotal?: number;
  navItems: Array<{ href: string; label: string; icon: string; badge?: "approvals" | "submissions" | "tickets" | "notifications" }>;
  /** server-rendered live counts so the sidebar badges paint on first frame */
  initialRequestCounts?: RequestCounts | null;
  /** set when management is previewing as this user ("Switch as User") */
  impersonator?: { name: string } | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);

  // Lock body scroll while the mobile drawer is open.
  useEffect(() => {
    document.body.style.overflow = drawer ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawer]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifications, setNotifications] = useState<Array<{ id: number; title: string; body: string; createdAt: string }>>([]);
  /**
   * Sidebar badges come from ONE live endpoint (/api/request-counts) so the
   * sidebar, the inner tab badges and the rows can never disagree. It polls,
   * refreshes on window focus, and updates instantly whenever a request is
   * created / approved / rejected (those actions ping `ags-requests-changed`).
   * Each menu renders ONE badge per tab with pending > 0, in that tab's colour.
   */
  const requestCounts = useRequestCounts(10_000, initialRequestCounts);
  const [nicheId, setNicheState] = useState(0);
  /**
   * Niches filter visibility is Admin-controlled per role
   * (`niches_filter_allowed_roles`). When the ACTIVE role is not enabled — which
   * includes an Admin using Switch as User, since the session role is the target's
   * — the whole picker is hidden and the effective niche is forced to 0
   * ("All niches"), so a niche saved in localStorage can never keep filtering the
   * list behind an invisible control.
   */
  const { flags, refresh } = useFeatureFlags();
  const effectiveNavItemsMemo = useMemo(
    () =>
      navItems.filter((i) => {
        // The three consolidated hubs stay in the sidebar when ANY of their tabs
        // is allowed for this role, mirroring navForRole() on the server so the
        // two can never disagree.
        if (i.href === "/lead-sheet") return canSeeLeadManagement(user.role, flags.menuVisibility);
        if (i.href === ANNOUNCEMENT_HUB_HREF) return canSeeAnnouncementManagement(user.role, flags.menuVisibility);
        if (i.href === "/agents") return canSeeAgentsHub(user.role, flags.menuVisibility);
        return canSeeMenu(i.href, normalizeRole(user.role), flags.menuVisibility);
      }),
    [navItems, user.role, flags.menuVisibility],
  );
  // client-side mirror of the server-computed list — menus react within ~20s
  // (flags poll) or instantly (Admin saves matrix / toggles a setting) for
  // every open session, without logout/login.
  const effectiveNavItems = effectiveNavItemsMemo;

  // Live toast / feedback style: the Admin's change arrives with the flag poll
  // and is pushed to <AppToaster> without a reload.
  useEffect(() => {
    try {
      window.dispatchEvent(new CustomEvent(TOAST_STYLE_EVENT, { detail: flags.toast }));
    } catch {
      /* non-fatal */
    }
  }, [flags.toast]);
  // Mirror the ACTIVE session role on <html data-role> so client widgets can
  // apply the Admin notification matrix for the right role (no prop drilling).
  useEffect(() => {
    document.documentElement.dataset.role = String(user.role || "AGENT").toUpperCase();
  }, [user.role]);
  const nichesFilterVisible = canSeeNichesFilter(user.role, flags.nichesFilterRoles);

  /**
   * Route guard for the Role Menu Visibility Matrix. Hiding a nav link is not
   * enough — typing the URL would still work — so a role that has lost access to
   * a menu is bounced to its landing route. ADMIN is never guarded, so an Admin
   * cannot be locked out of their own console.
   */
  useEffect(() => {
    if (user.role === "ADMIN") return;
    if (!pathname || pathname === "/") return;
    // Consolidated hubs are allowed when ANY of their tabs is permitted for the
    // active role (the per-tab gate is enforced again by the page itself).
    const allowed = pathname.startsWith("/lead-sheet")
      ? canSeeLeadManagement(user.role, flags.menuVisibility)
      : pathname.startsWith("/announcements")
        ? canSeeAnnouncementManagement(user.role, flags.menuVisibility)
        : pathname === "/agents"
          ? canSeeAgentsHub(user.role, flags.menuVisibility)
          : canSeeMenu(pathname, user.role, flags.menuVisibility);
    if (allowed) return;
    router.replace(user.role === "AGENT" ? "/agent" : "/dashboard");
  }, [pathname, user.role, flags.menuVisibility, router]);
  /**
   * Session & Activity Timer by Role. When the active role is disabled the header
   * widget is not rendered AND the periodic time-tracking flush is skipped, so no
   * active seconds are logged for that role either.
   */
  // Master switch first: when the Admin disables the Active Time Tracker
  // platform-wide, the widget is hidden and no session time is pinged for ANY
  // role, and the per-role setting is simply not consulted.
  const timerVisible = flags.activeTimeTracker && canSeeTimer(user.role, flags.timerRoles);
  // Read through a ref inside the interval below so a live flag change (the
  // provider re-polls every ~20s) takes effect without a stale closure.
  const timerVisibleRef = useRef(timerVisible);
  timerVisibleRef.current = timerVisible;
  const effectiveNicheId = nichesFilterVisible ? nicheId : 0;
  // "All niches" master toggle (display only) + niche deletion (ADMIN / HR)
  const { open: nichesOpen, toggle: toggleNiches } = useNichesOpen();
  const [deletingNiche, setDeletingNiche] = useState<NicheOption | null>(null);
  const canDeleteNiche = user.role === "ADMIN" || user.role === "HR";
  const [seconds, setSeconds] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [lastSync, setLastSync] = useState<string>("");
  const [syncing, setSyncing] = useState(false);

  /**
   * Header "Sync & Refresh" — visible to every signed-in role while the Admin
   * keeps `user_sync_refresh_enabled` ON. Purely internal: re-pulls the feature
   * flags (menu visibility, quotas, edit gates) and pulses the ags-autosync
   * event so every client view re-fetches quietly in the background. NO window
   * or page refresh — the user keeps their scroll, filters and form state.
   */
  const syncAndRefresh = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      await refresh();
      const roleKey = roleKeyFor(user.role);
      window.dispatchEvent(
        new CustomEvent("ags-autosync", { detail: { modules: enabledModulesFor(flags.autoSyncConfig, roleKey) } }),
      );
      setLastSync(new Date().toLocaleTimeString("en-GB", { hour12: false, fractionalSecondDigits: 3 } as Intl.DateTimeFormatOptions));
      toast.success("Synced with live data");
    } finally {
      setSyncing(false);
    }
  }, [refresh, router, syncing, flags.autoSyncConfig, user.role]);

  /* restore niche filter */
  useEffect(() => {
    setNicheState(Number(window.localStorage.getItem("tc_niche") ?? 0));
  }, []);

  /* a saved niche that no longer exists (deleted / hidden) must never leave the
     lead list empty — fall back to "All niches", which shows every lead */
  useEffect(() => {
    if (nicheId > 0 && !niches.some((n) => n.id === nicheId)) {
      setNicheState(0);
      window.localStorage.setItem("tc_niche", "0");
    }
  }, [nicheId, niches]);

  const leadsRoute = user.role === "AGENT" ? "/dashboard/agent" : "/dashboard/admin";

  /**
   * Selecting a niche always lands the user on their Leads page with that
   * category applied — leads, columns and counters all follow.
   */
  const setNicheId = useCallback(
    (id: number) => {
      setNicheState(id);
      window.localStorage.setItem("tc_niche", String(id));
      const name = id ? (niches.find((n) => n.id === id)?.name ?? "niche") : "all niches";
      toast.success(`Filtered to ${name}`);
      // Already on a leads view (canonical or /dashboard alias)? just refilter.
      // Otherwise navigate straight to the leads view for this role.
      const isAgent = user.role === "AGENT";
      const onLeads = isAgent
        ? pathname.startsWith("/agent") || pathname.startsWith("/dashboard/agent")
        : pathname.startsWith("/pipeline") || pathname.startsWith("/dashboard/admin");
      if (!onLeads) router.push(leadsRoute);
    },
    [niches, leadsRoute, pathname, router, user.role],
  );

  /* Global auto-sync pulse — driven by Admin Control Panel →
     Auto-Sync & Module Sync Matrix (system_settings.auto_sync_config).
     Internal-only (client views re-fetch silently); NO window refresh anywhere.
     Respects site_wide_enabled, the role master switch and every per-module/per-role cell. */
  const autoSyncCfg = flags.autoSyncConfig;
  const autoSyncRole = roleKeyFor(user.role);
  const autoSyncMs = autoSyncIntervalMs(autoSyncCfg);
  const autoSyncModules = enabledModulesFor(autoSyncCfg, autoSyncRole);
  useEffect(() => {
    if (!autoSyncCfg.site_wide_enabled) return;
    if (!autoSyncCfg.roles_enabled[autoSyncRole]) return;
    if (autoSyncModules.length === 0) return;
    const ms = Math.max(10_000, autoSyncMs);
    const modules = autoSyncModules;
    const beat = () => {
      if (circuitState().open) return; // never fan out while unauthenticated
      setLastSync(new Date().toLocaleTimeString("en-GB", { hour12: false, fractionalSecondDigits: 3 } as Intl.DateTimeFormatOptions));
      window.dispatchEvent(new CustomEvent("ags-autosync", { detail: { modules } }));
    };
    const t = setInterval(beat, ms);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSyncCfg.site_wide_enabled, autoSyncCfg.roles_enabled[autoSyncRole], autoSyncMs, autoSyncModules.join(",")]);

  /* notifications polling + browser push */
  useEffect(() => {
    let alive = true;
    async function load() {
      const res = await fetch("/api/notifications");
      if (!res.ok || !alive) return;
      const json = (await safeJson(res)) as {
        rows: Array<{ id: number; title: string; body: string; createdAt: string; readAt: string | null }>;
      };
      setNotifications(json.rows ?? []);
      if ("Notification" in window && Notification.permission === "granted") {
        const latest = json.rows?.[0];
        if (latest && !latest.readAt && Date.now() - new Date(latest.createdAt).getTime() < 20000) {
          new Notification(latest.title, { body: latest.body });
        }
      }
    }
    void load();
    // Single flight; pauses while hidden or while the auth circuit is open, so a
    // logged-out tab stops generating the 15s notification storm on Pages.
    const stop = startPoll(load, { everyMs: 15000, immediate: false, label: "notifications" });
    return () => {
      alive = false;
      stop();
    };
  }, []);

  /* Page Visibility API active-time tracker (feeds daily_activity).
     Skipped entirely for roles the Admin disabled in "Session & Activity Timer
     by Role" — no seconds counted, no flush, nothing logged. */
  useEffect(() => {
    let visibleSeconds = 0;
    const tick = setInterval(() => {
      if (timerVisibleRef.current && document.visibilityState === "visible") visibleSeconds += 1;
    }, 1000);

    const sync = setInterval(async () => {
      if (circuitState().open) {
        visibleSeconds = 0;
        return;
      }
      if (!timerVisibleRef.current) {
        visibleSeconds = 0;
        return;
      }
      const payload = visibleSeconds;
      if (payload <= 0) return;
      visibleSeconds = 0;
      setSeconds((s) => s + payload);
      await fetch("/api/agent/track-time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: payload, day: new Date().toISOString().slice(0, 10) }),
      }).catch(() => undefined);
    }, 5000);

    return () => {
      clearInterval(tick);
      clearInterval(sync);
      if (visibleSeconds > 0 && timerVisibleRef.current) {
        void fetch("/api/agent/track-time", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({ seconds: visibleSeconds, day: new Date().toISOString().slice(0, 10) }),
        });
      }
    };
  }, []);

  const ctx = useMemo<Ctx>(
    () => ({ user, niches, nicheId: effectiveNicheId, setNicheId, impersonator }),
    [user, niches, effectiveNicheId, setNicheId, impersonator],
  );

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  async function returnToManagement() {
    const res = await fetch("/api/auth/impersonate", { method: "DELETE" });
    if (res.ok) {
      const json = (await safeJson(res)) as { redirect?: string };
      toast.success("Reverted back to Admin");
      // Use the role-aware landing route rather than hardcoding /dashboard.
      router.replace(json.redirect ?? "/dashboard");
      router.refresh();
    } else {
      toast.error("Could not end the preview — reloading");
      router.refresh();
    }
  }

  const unread = notifications.length;
  const roleLabel = user.role === "AGENT" ? "Telecalling Agent" : user.role.charAt(0) + user.role.slice(1).toLowerCase();
  const isActive = (href: string) => pathname === href || (href !== "/agent" && pathname.startsWith(`${href}/`));

  const activeNiche = nichesFilterVisible ? (niches.find((n) => n.id === nicheId) ?? null) : null;

  const nichePicker = nichesFilterVisible ? (
    <>
      {/* master row: select "All niches" (every lead) + show/hide the niche list */}
      <div className="flex shrink-0 items-stretch gap-1 lg:w-full">
        <button
          onClick={() => setNicheId(0)}
          className={cn(
            "flex min-w-0 flex-1 shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold lg:justify-between lg:rounded-lg",
            nicheId === 0 ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600",
          )}
        >
          <span className="flex items-center gap-1.5">
            <Grid className="h-3.5 w-3.5" /> All niches
          </span>
          <span className="hidden shrink-0 text-[10px] font-normal text-muted-foreground lg:block">
            {allTotal.toLocaleString("en-IN")}
          </span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={nichesOpen}
          aria-label={nichesOpen ? "Hide niche list" : "Show niche list"}
          title={nichesOpen ? "Hide niche list" : "Show niche list"}
          onClick={toggleNiches}
          className={cn(
            "flex shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-bold lg:rounded-lg",
            nichesOpen ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500",
          )}
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !nichesOpen && "-rotate-90")} />
          <span className="hidden sm:inline">{nichesOpen ? "ON" : "OFF"}</span>
        </button>
      </div>

      {/* sub-niches — hidden/shown by the master toggle; filtering is unaffected */}
      {nichesOpen
        ? niches.map((n) => (
            <div key={n.id} className="flex shrink-0 items-stretch gap-1 lg:w-full">
              <button
                onClick={() => setNicheId(n.id)}
                className={cn(
                  "flex min-w-0 flex-1 shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold lg:justify-between lg:rounded-lg",
                  nicheId === n.id ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600",
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: n.color }} />
                  <span className="max-w-[140px] truncate lg:max-w-none">{n.name}</span>
                </span>
                <span className="hidden shrink-0 text-[10px] font-normal text-muted-foreground lg:block">
                  {(n.total ?? 0).toLocaleString("en-IN")}
                </span>
              </button>
              {canDeleteNiche ? (
                <button
                  type="button"
                  onClick={() => setDeletingNiche(n)}
                  aria-label={`Delete niche ${n.name}`}
                  title={`Delete “${n.name}”`}
                  className="flex w-8 shrink-0 items-center justify-center rounded-full border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 lg:rounded-lg"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ))
        : activeNiche ? (
            /* list is collapsed but a niche filter is still active — never leave it invisible */
            <button
              onClick={() => setNicheId(0)}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-blue-700 lg:w-full lg:rounded-lg"
              title="Clear niche filter — show all leads"
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: activeNiche.color }} />
              <span className="truncate">Filtered: {activeNiche.name}</span>
              <X className="ml-auto h-3 w-3 shrink-0" />
            </button>
          ) : null}
    </>
  ) : null;

  const navLinks = (
    <nav className="flex-1 space-y-1 overflow-y-auto p-3 pt-2 thin-scroll">
      {effectiveNavItems.map((item) => {
        const Icon = ICONS[item.icon] ?? Phone;
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => {
              setDrawer(false);
              setMoreOpen(false);
            }}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition",
              active ? "bg-blue-600 text-white shadow-sm" : "text-slate-700 hover:bg-slate-100",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.badge ? (
              <SidebarRequestBadges group={item.badge} counts={requestCounts} />
            ) : null}
            {/* Only shown while the very first read is genuinely in flight; useRequestCounts
                now always settles (live → cached → zero), so a failed sync shows 0 with a Retry
                affordance instead of freezing every item on "…". */}
            {item.badge && !requestCounts ? (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-slate-200 px-1 text-[10px] font-bold text-slate-500" aria-hidden="true">
                …
              </span>
            ) : null}
            {active ? <ChevronRight className="h-3.5 w-3.5" /> : null}
          </Link>
        );
      })}
    </nav>
  );

  const sidebarBody = (
    <div className="flex h-full flex-col overflow-y-auto pb-[env(safe-area-inset-bottom)] thin-scroll">
      <div className="flex items-center gap-2.5 border-b px-4 py-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-sm font-black text-white shadow-sm">
          AGS
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-extrabold leading-tight tracking-tight">Auto Growth Systems</p>
          <p className="truncate text-[10px] font-medium text-muted-foreground">Telecalling CRM &amp; HR</p>
        </div>
        <button className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg lg:hidden" onClick={() => setDrawer(false)} aria-label="Close menu">
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Hide the whole block, not just the pills — otherwise an empty "Niches"
          heading is left behind for roles the Admin has disabled. */}
      {nichesFilterVisible ? (
        <div className="border-b p-3">
          <p className="mb-2 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            <Filter className="h-3 w-3" /> Niches
          </p>
          <div className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 lg:mx-0 lg:flex-col lg:px-0">{nichePicker}</div>
        </div>
      ) : null}

      {navLinks}

      {/* logout pinned to the bottom of the sidebar */}
      <div className="mt-auto border-t p-3">
        {/* Active app version — mirrors the newest PUBLISHED release (Admin
            Control Panel -> User Features -> App Version & Release History). */}
        <Link
          href="/about"
          onClick={() => {
            setDrawer(false);
            setMoreOpen(false);
          }}
          className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-[10px] font-semibold text-slate-600 transition hover:border-blue-300 hover:bg-blue-50"
          title="App version & release history — open About"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Info className="h-3 w-3 shrink-0 text-blue-600" /> About &amp; Changelog
          </span>
          <span className="shrink-0 rounded-full border border-blue-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700">
            {flags.appVersion || "v1.0.0"}
          </span>
        </Link>
        <Button
          variant="outline"
          className="w-full justify-start border-rose-200 text-rose-700 hover:bg-rose-50"
          onClick={() => void logout()}
        >
          <LogOut className="h-4 w-4 shrink-0" /> Logout
        </Button>
        <button
          onClick={() => setProfileOpen(true)}
          className="mt-2 flex w-full items-center gap-2 rounded-lg p-1 text-left transition hover:bg-slate-50"
          aria-label="Open profile menu"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
            {user.name.slice(0, 2).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold">{user.name}</p>
            <p className="truncate text-[10px] text-muted-foreground">Tap for profile &amp; logout</p>
          </div>
        </button>

      </div>
    </div>
  );

  const bottomShown = effectiveNavItems.slice(0, 4);
  const bottomRest = effectiveNavItems.slice(4);

  return (
    <AppContext.Provider value={ctx}>
      {/* Top progress bar (fixed, z-60) and the site-wide Top Ribbon (sticky, z-50)
          — the ribbon sits ABOVE the page flow so the header/sidebar start below it. */}
      <TopProgress />
      <TopRibbon />
      <div className="flex min-h-dvh">
        <aside className="hidden w-60 shrink-0 border-r bg-white lg:block">
          <div className="sticky top-0 h-dvh">{sidebarBody}</div>
        </aside>

        {drawer ? (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-slate-950/50" onClick={() => setDrawer(false)} />
            <div className="pb-safe absolute inset-y-0 left-0 w-[85vw] max-w-[21rem] animate-sheet overflow-y-auto bg-white shadow-2xl">{sidebarBody}</div>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center gap-1.5 border-b bg-white/95 px-2 py-2 backdrop-blur sm:gap-2 sm:px-4 lg:px-6">
            <Button variant="ghost" size="icon" className="min-h-[44px] min-w-[44px] shrink-0 lg:hidden" onClick={() => setDrawer(true)} aria-label="Menu">
              <Menu className="h-5 w-5" />
            </Button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-extrabold leading-tight tracking-tight sm:text-sm">
                <span className="text-blue-700">Auto Growth</span> Systems
                <span className="mx-1.5 text-slate-300">/</span>
                <span className="font-semibold text-slate-700">
                  {pathname?.startsWith("/about")
                    ? "About & Changelog"
                    : (effectiveNavItems.find((i) => isActive(i.href))?.label ?? "Dashboard")}
                </span>
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {nicheId ? `Niche: ${niches.find((n) => n.id === nicheId)?.name}` : "All niches"} · {roleLabel}
              </p>
            </div>
            <span
              className="hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold text-slate-500 sm:flex"
              title="Auto-sync every 60 seconds — live views refresh on each pulse"
            >
              <RefreshCw className="h-3 w-3 text-emerald-600" />
              Last Sync <span className="font-mono tabular-nums text-slate-700">{lastSync || "—"}</span>
            </span>
            {flags.userSyncRefreshEnabled ? (
              <button
                type="button"
                onClick={() => void syncAndRefresh()}
                disabled={syncing}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-blue-700 shadow-sm transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0 sm:min-w-0 sm:h-8 sm:w-auto sm:gap-1.5 sm:px-3"
                title="Sync & refresh with live data"
                aria-label="Sync & refresh with live data"
              >
                <RefreshCw className={cn("h-4 w-4", syncing && "animate-spin")} aria-hidden="true" />
                <span className="hidden text-[10px] font-bold uppercase tracking-wide sm:inline">{syncing ? "Syncing…" : "Sync & Refresh"}</span>
              </button>
            ) : null}
            {timerVisible ? <HeaderActivity /> : null}
            {/* PWA: appears only when the browser fires beforeinstallprompt */}
            <InstallAppButton variant="icon" />
            <ThemeSwitcher />
            <NotificationCenter isStaff={user.role !== "AGENT"} />
          </header>

          {/* impersonation: persistent "Return to Management Role" bar */}
          {impersonator ? (
            <div className="sticky top-[52px] z-30 flex items-center gap-2 border-b border-amber-300 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 px-3 py-2 text-amber-950 shadow-sm sm:px-4 lg:px-6">
              <Undo2 className="h-4 w-4 shrink-0" />
              <p className="min-w-0 flex-1 truncate text-[11px] font-bold sm:text-xs">
                Switched as <span className="underline underline-offset-2">{user.name}</span>
                {user.customUserId ? <span className="font-mono opacity-90"> ({user.customUserId})</span> : null}
                <span className="font-semibold opacity-80"> · {user.role}</span>
                <span className="hidden font-semibold opacity-70 sm:inline"> — your {impersonator.name} session is intact</span>
              </p>
              <Button
                size="xs"
                className="shrink-0 border-amber-900 bg-amber-900 text-amber-50 hover:bg-amber-800"
                onClick={() => void returnToManagement()}
              >
                <Undo2 className="h-3 w-3" /> Revert Back to Admin
              </Button>
            </div>
          ) : null}

          {/* mobile workspace header: brand + role */}
          <div className="flex items-center gap-2 border-b bg-white px-3 py-2 lg:hidden">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-indigo-700 text-[9px] font-black text-white">
              AGS
            </span>
            <span className="min-w-0 flex-1 truncate text-[12px] font-extrabold tracking-tight">Auto Growth Systems</span>
            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{roleLabel}</span>
          </div>

          {/* horizontal niche strip on mobile for one-tap filtering */}
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto border-b bg-white px-2 py-2 lg:hidden">{nichePicker}</div>

          {/* Read-only mode ("Disable Actions"): a clear, subtle banner above every
              page. The API rejects each mutation with a structured 403 as well. */}
          {flags.readOnly ? (
            <div
              role="status"
              className="sticky top-[52px] z-20 flex items-center gap-2 border-b border-rose-300 bg-rose-50 px-3 py-2 text-rose-900 sm:px-4 lg:px-6"
            >
              <Lock className="h-4 w-4 shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 text-[11px] font-bold sm:text-xs">
                Read-only mode is active — you can view everything, but actions are disabled. Ask an Administrator to
                restore your access.
              </p>
            </div>
          ) : null}

          <main className="flex-1 pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-6">
            {/* site-wide persistent banner + popup layer (every tab/page) */}
            <BroadcastOverlay />
            {/* Read-only mode: EVERY interactive control inside the workspace is
                inert (pointer-events: none) — clicking does nothing. The API
                refuses each mutation with a structured 403 too. */}
            <div className={flags.readOnly ? "read-only-guard" : undefined} aria-disabled={flags.readOnly || undefined}>
              {children}
            </div>
          </main>
        </div>
      </div>

      <DeleteNicheDialog
        niche={deletingNiche ? { id: deletingNiche.id, name: deletingNiche.name, total: deletingNiche.total } : null}
        onClose={() => setDeletingNiche(null)}
        onDeleted={(deleted) => {
          if (nicheId === deleted.id) {
            setNicheState(0);
            window.localStorage.setItem("tc_niche", "0");
          }
          router.refresh();
        }}
      />

      {/* mobile bottom nav */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 flex border-t bg-white/95 backdrop-blur lg:hidden">
        {bottomShown.map((item) => {
          const Icon = ICONS[item.icon] ?? Phone;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium",
                active ? "text-blue-600" : "text-slate-500",
              )}
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span className="max-w-full truncate px-0.5">{item.label.split(" ")[0]}</span>
            </Link>
          );
        })}
        {bottomRest.length ? (
          <button
            onClick={() => setMoreOpen(true)}
            className="flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium text-slate-500"
          >
            <Grid className="h-5 w-5 shrink-0" />
            More
          </button>
        ) : null}
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen} title="All sections" description={`${roleLabel} navigation`}>
        <div className="grid gap-2">
          {effectiveNavItems.map((item) => {
            const Icon = ICONS[item.icon] ?? Phone;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMoreOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-xl border p-3 text-sm font-medium",
                  active ? "border-blue-300 bg-blue-50 text-blue-700" : "bg-white",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.badge ? <SidebarRequestBadges group={item.badge} counts={requestCounts} className="mr-1" /> : null}
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            );
          })}
        </div>
      </Sheet>

      {/* automated management decision popups (approve / reject) */}
      <DecisionNoticeOverlay />

      {/* ---------- profile avatar menu ---------- */}
      <Sheet
        open={profileOpen}
        onOpenChange={setProfileOpen}
        title={user.name}
        description={`${roleLabel} · ${user.email}`}
      >
        <div className="space-y-2">
          <div className="flex items-center gap-3 rounded-xl border p-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">
              {user.name.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{user.name}</p>
              <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
              <Badge variant="muted" className="mt-1">{roleLabel}</Badge>
            </div>
          </div>

          {user.role === "AGENT" ? (
            <Link href="/agent/profile" className="flex items-center gap-2 rounded-xl border p-3 text-sm font-medium hover:bg-slate-50">
              <IdCard className="h-4 w-4" /> My Profile, ID Card &amp; KYC
            </Link>
          ) : (
            <Link href="/agents" className="flex items-center gap-2 rounded-xl border p-3 text-sm font-medium hover:bg-slate-50">
              <Users className="h-4 w-4" /> Team &amp; Agents
            </Link>
          )}

          {/* PWA install / Add to Home Screen (opens the step-by-step guide when
              the browser has not offered a native prompt). */}
          <InstallAppButton variant="full" />

          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">Signed in to</p>
            <p className="text-sm font-extrabold tracking-tight">Auto Growth Systems</p>
          </div>

          <Button
            variant="destructive"
            size="lg"
            className="w-full"
            onClick={() => void logout()}
          >
            <LogOut className="h-4 w-4" /> Logout
          </Button>
        </div>
      </Sheet>
    </AppContext.Provider>
  );
}
