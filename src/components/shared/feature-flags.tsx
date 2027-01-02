"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PublicFlags } from "@/lib/settings";
import { defaultScheduler } from "@/lib/cache-scheduler";
import { defaultTree as defaultWidgetTree } from "@/lib/widget-tree";
import { AUTO_SYNC_DEFAULT } from "@/lib/auto-sync";
import { EMPTY_NAV_LAYOUT } from "@/lib/nav-layout";
import { DEFAULT_LEAD_FIELD_ORDER, DEFAULT_PROSPECT_INFO_ORDER } from "@/lib/my-leads-themes";
import { DEFAULT_NOTIFICATION_MATRIX } from "@/lib/notification-matrix";
import {
  DEFAULT_DIGITAL_ID_CONFIG,
  DEFAULT_PROGRESS_CONFIG,
  DEFAULT_RIBBON_CONFIG,
  DEFAULT_TOAST_CONFIG,
} from "@/lib/ui-config";
import { safeJson } from "@/lib/safe-json";
import { circuitState, startPoll } from "@/lib/client-guard";
import { parseScheduler, policyFor, scheduleMs, type SchedulerConfig } from "@/lib/cache-scheduler";
import { readCache, watermarkOf, writeCache } from "@/lib/local-cache";

/** Safe fallback used outside the provider (e.g. the login page). */
export const DEFAULT_FLAGS: PublicFlags = {
  clickQuota: true,
  dailyClickQuota: 50,
  secureLinks: false,
  securityGuard: false,
  liveActivity: true,
  leadStatusDisplayMode: "dropdown",
  agentLeadsLayoutStyle: "classic_split",
  agentOpenLeadTheme: "card_stacked",
  agentLeadFieldOrder: DEFAULT_LEAD_FIELD_ORDER,
  agentProspectInfoOrder: DEFAULT_PROSPECT_INFO_ORDER,
  appVersion: "v1.0.0",
  notificationMatrix: DEFAULT_NOTIFICATION_MATRIX,
  readOnly: false,
  publicIdVerification: true,
  digitalId: DEFAULT_DIGITAL_ID_CONFIG,
  ribbon: DEFAULT_RIBBON_CONFIG,
  ribbons: [],
  progressBar: DEFAULT_PROGRESS_CONFIG,
  toast: DEFAULT_TOAST_CONFIG,
  // No Admin layout override outside the provider -> built-in nav order/labels.
  navLayout: EMPTY_NAV_LAYOUT,
  popup: { enabled: false, type: "maintenance", title: "", message: "", theme: "amber" },
  // Fail CLOSED where it matters: outside the provider we cannot confirm the
  // Admin's choice, so credential self-service is locked until real flags arrive.
  allowEmailChange: false,
  allowPasswordChange: false,
  nichesFilterRoles: [],
  userSyncRefreshEnabled: true,
  leadsheetEditCallStatusEnabled: true,
  leadsheetEditPipelineStatusEnabled: true,
  leadsheetEditAssignedEnabled: true,
  leadsheetEditRoles: ["ADMIN", "HR", "MANAGER", "AGENT"],
  timerRoles: [],
  activeTimeTracker: true,
  menuVisibility: {},
  autoSyncConfig: AUTO_SYNC_DEFAULT,
  cacheScheduler: defaultScheduler(),
  widgetTree: defaultWidgetTree(),
};

type Ctx = { flags: PublicFlags; refresh: () => Promise<void> };

const FlagsContext = createContext<Ctx>({ flags: DEFAULT_FLAGS, refresh: async () => undefined });

export function useFeatureFlags() {
  return useContext(FlagsContext);
}

const POLL_MS = 20_000;

/**
 * Admin-controlled feature switches for the signed-in app.
 *
 * Seeded from the server render, then re-synced every 20s (and on tab focus)
 * so an admin toggling a switch — or the maintenance popup — takes effect for
 * everyone without a manual reload.
 */
export function FeatureFlagsProvider({ initial, children }: { initial: PublicFlags; children: ReactNode }) {
  const [flags, setFlags] = useState<PublicFlags>(initial);
  /* The policy itself is mirrored locally, so a cold refresh on a network that cannot
     reach the Node workers still knows what it is allowed to fetch. */
  const [scheduler, setScheduler] = useState<SchedulerConfig>(() => parseScheduler(null));

  const publish = useCallback((next: PublicFlags) => {
    setFlags(next);
    if (next?.cacheScheduler) setScheduler(next.cacheScheduler);
    void writeCache("featureFlags", "flags", next, watermarkOf(next, null));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/settings/public", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await safeJson(res)) as { flags?: PublicFlags };
      if (json.flags) publish(json.flags);
    } catch {
      /* offline — keep the last known flags */
    }
  }, [publish]);

  /* Serve the mirrored copy first: on a refresh the server seed and the cached copy are
     usually identical, and the cached one arrives without a round trip. */
  useEffect(() => {
    let alive = true;
    void (async () => {
      const cached = await readCache<PublicFlags>("featureFlags", "flags");
      if (alive && cached?.data && typeof cached.data === "object") {
        setFlags((current) => (JSON.stringify(current) === JSON.stringify(cached.data) ? current : (cached.data as PublicFlags)));
        if (cached.data.cacheScheduler) setScheduler(parseScheduler(JSON.stringify(cached.data.cacheScheduler)));
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    /*
     * Background revalidation is now policy driven instead of a hard 20s loop.
     * The shipped default is "Manual / On Action", which registers NO timer at all —
     * that alone removes the biggest constant in the per-refresh request count. An Admin
     * can still choose 5m/15m/1h/Daily per module in DATABASE & ENV → Cache & Load
     * Scheduler, and startPoll keeps it single-flight, hidden-tab aware and silent while
     * the auth circuit is open.
     */
    const policy = policyFor(scheduler, "featureFlags", {});
    const ms = scheduleMs(policy.schedule);
    if (!policy.cache || ms <= 1) return;
    const stop = startPoll(refresh, { everyMs: Math.max(ms, 30_000), immediate: false, label: "feature-flags" });
    return () => stop();
  }, [scheduler, refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || circuitState().open) return;
      const policy = policyFor(scheduler, "featureFlags", {});
      const ms = scheduleMs(policy.schedule);
      if (ms <= 1) return; // manual/on-action: a focus event is not a reason to refetch
      void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [scheduler, refresh]);

  const value = useMemo(() => ({ flags, refresh }), [flags, refresh]);
  return <FlagsContext.Provider value={value}>{children}</FlagsContext.Provider>;
}
