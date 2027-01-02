"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Keep-alive tab helper.
 *
 * Hub panels fetch their data on mount. Re-mounting them on every tab switch
 * meant a fresh network round-trip each time the user flicked between tabs —
 * the single biggest source of perceived slowness across the hubs.
 *
 * `useKeepAlive(initial)` tracks which tabs have been VISITED; the host renders
 * only those panels and hides the inactive ones with `display: none`, so:
 *   • the first paint is unchanged (only the initial tab is mounted),
 *   • switching back to a visited tab is instant (no refetch),
 *   • hidden panels do not poll (none of the hub modules run intervals).
 */
export function useKeepAlive<T extends string>(initial: T) {
  const [visited, setVisited] = useState<Set<T>>(() => new Set<T>([initial]));

  const markVisited = useCallback((key: T) => {
    setVisited((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  }, []);

  // Keep the visited set in sync when the active tab changes (including deep
  // links handled by the host component).
  const track = useCallback((key: T) => markVisited(key), [markVisited]);

  useEffect(() => {
    markVisited(initial);
  }, [initial, markVisited]);

  const isVisited = useCallback((key: T) => visited.has(key), [visited]);

  return { visited, isVisited, markVisited, track };
}

/** Style for a kept-alive panel: `undefined` when active, `display:none` otherwise. */
export function keepAliveStyle(active: boolean): React.CSSProperties {
  return active ? {} : { display: "none" };
}
