"use client";

import { useCallback, useEffect, useState } from "react";
import type { QueueCount } from "@/lib/request-queues";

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
  checkedAt: string;
};

export const REQUESTS_CHANGED_EVENT = "ags-requests-changed";

/** Call after any approve / reject / submit so every badge re-reads immediately. */
export function pingRequestCounts() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REQUESTS_CHANGED_EVENT));
}

export function useRequestCounts(pollMs = 15_000, initial: RequestCounts | null = null): RequestCounts | null {
  // Seeded from the server layout so the badges paint on the first frame, then
  // kept live by the poll + events below.
  const [counts, setCounts] = useState<RequestCounts | null>(initial);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/request-counts", { cache: "no-store" });
      if (res.ok) setCounts((await res.json()) as RequestCounts);
    } catch {
      /* a failed poll keeps the last known counts */
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), pollMs);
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
      clearInterval(timer);
      window.removeEventListener(REQUESTS_CHANGED_EVENT, onChange);
      window.removeEventListener("ags-autosync", onChange);
      window.removeEventListener("ags-tickets-changed", onChange);
      window.removeEventListener("focus", onChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, pollMs]);

  return counts;
}
