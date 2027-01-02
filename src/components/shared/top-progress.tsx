"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { cn } from "@/lib/utils";
import { progressBarVisuals } from "@/lib/ui-config";

/**
 * Top browser load / progress bar (Admin → User Features).
 *
 * Behaviour (per the spec):
 *   • starts at 0% and eases to **88%** while the internal refresh / fetch runs
 *   • on completion snaps to **100%** and STAYS visible as a slim completed bar
 *     with a subtle "Synced" confirmation — it never vanishes mid-refresh
 *   • the hold resets automatically when the next action starts (or after the
 *     hold window), and can be turned off with `holdCompleted`
 *
 * Triggers: route changes, clicks on links/buttons/tabs, form submits and the
 * `ags-busy` custom event (`{ active: boolean }`) for long-running work.
 */
const HOLD_RESET_MS = 9000;

export function TopProgress() {
  const { flags } = useFeatureFlags();
  const cfg = flags.progressBar;
  const pathname = usePathname();
  const [pct, setPct] = useState(0);
  const [completed, setCompleted] = useState(false);
  const timers = useRef<number[]>([]);
  const cycle = useRef(0);

  const visuals = useMemo(() => progressBarVisuals(cfg), [cfg]);

  const clearTimers = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);

  /** Begin a new cycle: 0 → 20 → 50 → 72 → 88 (never reaches 100 by itself). */
  const start = useCallback(
    (opts?: { fromZero?: boolean }) => {
      if (!cfg?.enabled) return;
      cycle.current += 1;
      const id = cycle.current;
      clearTimers();
      setCompleted(false);
      if (opts?.fromZero) setPct(0);
      const push = (value: number, delay: number) => {
        timers.current.push(
          window.setTimeout(() => {
            if (cycle.current === id) setPct(value);
          }, delay),
        );
      };
      push(2, 0);
      push(18, 60);
      push(42, 180);
      push(64, 360);
      push(80, 620);
      push(88, 950);
    },
    [cfg?.enabled, clearTimers],
  );

  /** Complete the current cycle: snap to 100% and hold (or fade if disabled). */
  const done = useCallback(() => {
    if (!cfg?.enabled) return;
    const id = cycle.current;
    clearTimers();
    setPct(100);
    setCompleted(true);
    if (!cfg?.holdCompleted) {
      timers.current.push(
        window.setTimeout(() => {
          if (cycle.current === id) {
            setCompleted(false);
            setPct(0);
          }
        }, 420),
      );
      return;
    }
    // Hold the completed bar, then quietly reset for the next action.
    timers.current.push(
      window.setTimeout(() => {
        if (cycle.current === id) {
          setCompleted(false);
          setPct(0);
        }
      }, HOLD_RESET_MS),
    );
  }, [cfg?.enabled, cfg?.holdCompleted, clearTimers]);

  /* ---------- route changes ---------- */
  useEffect(() => {
    if (!cfg?.enabled) return;
    start({ fromZero: true });
    const t = window.setTimeout(done, 520);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, cfg?.enabled]);

  /* ---------- clicks / tabs / submits ---------- */
  useEffect(() => {
    if (!cfg?.enabled) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const hit = target.closest("a[href], button, [role='tab'], [role='button'], input[type='submit'], summary");
      if (!hit) return;
      if ((hit as HTMLButtonElement).disabled) return;
      start();
      window.setTimeout(done, 620);
    };
    const onSubmit = () => {
      start({ fromZero: true });
      window.setTimeout(done, 900);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter") return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
        // Avoid interfering with every keystroke — only Enter inside a form field.
        start();
        window.setTimeout(done, 700);
      }
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [cfg?.enabled, start, done]);

  /* ---------- custom busy events (long-running work) ---------- */
  useEffect(() => {
    const onBusy = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      if (detail?.active === false) done();
      else start({ fromZero: true });
    };
    window.addEventListener("ags-busy", onBusy as EventListener);
    return () => window.removeEventListener("ags-busy", onBusy as EventListener);
  }, [start, done]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  if (!cfg?.enabled) return null;

  const visible = pct > 0;
  const isComplete = completed && pct >= 100;

  return (
    <div
      aria-hidden={isComplete ? undefined : true}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={isComplete ? "Synced" : "Loading"}
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] w-full"
      style={{ height: visuals.height, background: visuals.track }}
    >
      <div
        className={cn(
          "relative h-full overflow-hidden",
          isComplete ? "transition-[width] duration-200 ease-out" : "transition-[width] duration-300 ease-out",
          visuals.effectClass,
          visible ? "opacity-100" : "opacity-0",
          isComplete && "rounded-r-full",
        )}
        style={{
          width: `${pct}%`,
          background: visuals.fill,
          filter: visuals.filter,
          opacity: visible ? visuals.opacity : 0,
        }}
      />
      {/* Completed confirmation — a subtle "Synced" pill at the right edge. */}
      {isComplete ? (
        <span
          className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full bg-white/90 px-1.5 text-[9px] font-bold uppercase tracking-wide text-emerald-700 shadow-sm ring-1 ring-emerald-200"
          style={{ lineHeight: 1.6 }}
        >
          Synced
        </span>
      ) : null}
    </div>
  );
}
