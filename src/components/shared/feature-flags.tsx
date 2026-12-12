"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PublicFlags } from "@/lib/settings";
import { AUTO_SYNC_DEFAULT } from "@/lib/auto-sync";
import { EMPTY_NAV_LAYOUT } from "@/lib/nav-layout";

/** Safe fallback used outside the provider (e.g. the login page). */
export const DEFAULT_FLAGS: PublicFlags = {
  clickQuota: true,
  dailyClickQuota: 50,
  secureLinks: false,
  securityGuard: false,
  liveActivity: true,
  leadStatusDisplayMode: "dropdown",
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

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/settings/public", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { flags?: PublicFlags };
      if (json.flags) setFlags(json.flags);
    } catch {
      /* offline — keep the last known flags */
    }
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const value = useMemo(() => ({ flags, refresh }), [flags, refresh]);
  return <FlagsContext.Provider value={value}>{children}</FlagsContext.Provider>;
}
