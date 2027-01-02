"use client";

import { useCallback, useEffect, useState } from "react";
import type { QueueCount } from "@/lib/request-queues";
import { safeJson } from "@/lib/safe-json";
import { readCache, writeCache, deltaSync } from "@/lib/local-cache";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { isPrivilegedFresh } from "@/lib/cache-scheduler";
import { startPoll } from "@/lib/client-guard";

/**
 * Live request counts for the sidebar badges and the colour-coded tab badges.
 *
 * One endpoint (`/api/request-counts`) aggregates every queue in Supabase (and
 * Turso for support tickets), so a tab badge, a row and the sidebar badge can
 * never disagree. Counts refresh on a short poll and immediately whenever any
 * module calls `pingRequestCounts()` after a decision.
 */

export type RequestCounts = {
  staff: boolean;
  approvals: { deals: QueueCount; payouts: QueueCount; total: number };
  submissions: {
    corrections: QueueCount;
    leadRequests: QueueCount;
    replaces: QueueCount;
    historyAccess: QueueCount;
    leadErrors: QueueCount;
    support: QueueCount;
    total: number;
  };
  support: { open: number; inProgress: number; waiting: number; resolved: number; rejected: number; completed: number; total: number };
  notifications?: { unread: number; total: number };
  checkedAt: string;
};

export const REQUESTS_CHANGED_EVENT = "ags-requests-changed";

/** Call after any approve / reject / submit so every badge re-reads immediately. */
export function pingRequestCounts() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REQUESTS_CHANGED_EVENT));
}

/** All-zero counts — the fallback that keeps badges showing 0 instead of "…" forever. */
export const ZERO_COUNTS: RequestCounts = {
  staff: true,
  approvals: { deals: { pending: 0, total: 0 }, payouts: { pending: 0, total: 0 }, total: 0 },
  submissions: { total: 0 },
  support: { total: 0 },
  checkedAt: "",
} as unknown as RequestCounts;

export type CountsSyncState = "idle" | "loading" | "live" | "cached" | "failed";

const SYNC_EVENT = "ags-requests-sync-state";

/**
 * Sidebar badge counts, cache-first and ALWAYS settling.
 *
 * This hook used to leave `counts` at null whenever the request failed or answered not-ok
 * (the guard bug handed back empty bodies, and a parked worker answers 404 on Pages), and
 * app-shell renders "…" for null - so every sidebar item froze on "…" with counters stuck at
 * 0. Now: (1) the browser mirror paints immediately, (2) any settled result - success, partial
 * or failure - produces a real object (live → cached → zero), never a hanging null,
 * (3) the request itself is bounded and single-flight, (4) the sync state is published so the
 * UI can show "Sync Failed (Retry)" instead of a silent spinner.
 */
export function useRequestCounts(pollMs = 15_000, initial: RequestCounts | null = null): RequestCounts | null {
  const { flags } = useFeatureFlags();
  const [counts, setCounts] = useState<RequestCounts | null>(initial);
  const [syncState, setSyncState] = useState<CountsSyncState>(initial ? "cached" : "loading");

  const publish = useCallback((next: CountsSyncState) => {
    setSyncState(next);
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: { state: next } }));
  }, []);

  const apply = useCallback(
    (value: RequestCounts, state: CountsSyncState) => {
      setCounts(value);
      publish(state);
      if (state === "live") void writeCache("requests", "counts", value, null);
    },
    [publish],
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/request-counts", { cache: "no-store" });
      const json = (await safeJson(res)) as RequestCounts | null;
      // safeJson never returns null, but a paused/failed call has no counts: keep the last
      // known numbers rather than blanking the sidebar.
      if (res.ok && json && typeof json === "object" && (json.approvals || json.support || json.staff !== undefined)) {
        apply(json, "live");
        return;
      }
      setCounts((cur) => cur ?? ZERO_COUNTS);
      publish("failed");
    } catch {
      setCounts((cur) => cur ?? ZERO_COUNTS);
      publish("failed");
    }
  }, [apply, publish]);

  /* mirror first: a refresh must paint real numbers with zero network */
  useEffect(() => {
    if (initial) return;
    let alive = true;
    void (async () => {
      const cached = await readCache<RequestCounts>("requests", "counts");
      if (alive && cached?.data) {
        setCounts(cached.data);
        setSyncState("cached");
      }
    })();
    return () => { alive = false; };
  }, [initial]);

  useEffect(() => {
    void load();
    // Admins read live on their schedule; other roles only refresh here if the Cache & Load
    // Scheduler selected the module, otherwise the mirror above is the source and the badges
    // still settled so nothing hangs.
    const stop = startPoll(load, { everyMs: pollMs, immediate: false, label: "request-counts" });
    const onChange = () => void load();
    // Coming back to the tab should never show a stale badge.
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener(REQUESTS_CHANGED_EVENT, onChange);
    window.addEventListener("ags-autosync", onChange);
    window.addEventListener("ags-tickets-changed", onChange);
    window.addEventListener("focus", onChange);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop();
      window.removeEventListener(REQUESTS_CHANGED_EVENT, onChange);
      window.removeEventListener("ags-autosync", onChange);
      window.removeEventListener("ags-tickets-changed", onChange);
      window.removeEventListener("focus", onChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, pollMs]);

  return counts;
}

/** Current sync state of the sidebar counters, for "Sync Failed (Retry)" UI. */
export function useRequestCountsSyncState(): CountsSyncState {
  const [state, setState] = useState<CountsSyncState>("idle");
  useEffect(() => {
    const on = (e: Event) => setState((e as CustomEvent<{ state: CountsSyncState }>).detail.state);
    window.addEventListener(SYNC_EVENT, on as EventListener);
    return () => window.removeEventListener(SYNC_EVENT, on as EventListener);
  }, []);
  return state;
}

/**
 * Reconcile the mirrored counts with the server using the delta watermark, honouring the
 * role rules: Admin = full refresh, everyone else = only when their policy allows it.
 */
export async function reconcileRequestCounts(role: string | null | undefined): Promise<void> {
  if (isPrivilegedFresh(role)) {
    window.dispatchEvent(new CustomEvent(REQUESTS_CHANGED_EVENT));
    return;
  }
  const out = await deltaSync("requests", { bucket: "counts" });
  if (out && out.count > 0) window.dispatchEvent(new CustomEvent(REQUESTS_CHANGED_EVENT));
}
