"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { SecureLink as Link } from "@/components/shared/secure-link";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { cn } from "@/lib/utils";
import { deviceKeyForWidth, type DeviceKey } from "@/lib/ui-config";
import {
  isRibbonLive,
  ribbonDismissKey,
  ribbonMatchesDevice,
  type RibbonRow,
} from "@/lib/ribbon-displays";

/**
 * Site-wide Top Ribbon.
 *
 * Two sources, newest first:
 *   1. the **Ribbon Display lifecycle manager** (`flags.ribbons` — running /
 *      scheduled rows that target this role; the client applies the schedule
 *      window and the device bucket),
 *   2. the legacy single `flags.ribbon` config (still honoured so an existing
 *      Admin choice keeps rendering).
 *
 * Rendered sticky at the VERY TOP of the viewport (z-50) in normal document
 * flow, so the header, sidebar and page content always start BELOW it.
 *   • `dismissible` → × hides it for the session
 *   • `sticky_peek` → collapses to a thin peek strip; clicking expands it
 */
type ActiveRibbon = {
  key: string;
  id: number | null;
  title: string;
  message: string;
  mode: "dismissible" | "sticky_peek";
  bg: string;
  color: string;
  linkLabel: string;
  linkUrl: string;
};

export function TopRibbon() {
  const { flags } = useFeatureFlags();
  const [device, setDevice] = useState<DeviceKey>("desktop");
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  /* device bucket (re-evaluated on resize) */
  useEffect(() => {
    const sync = () => setDevice(deviceKeyForWidth(window.innerWidth));
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  /* session dismissals (read once after mount — the ribbon still SSRs) */
  useEffect(() => {
    try {
      const next = new Set<string>();
      for (const r of flags.ribbons ?? []) {
        if (window.sessionStorage.getItem(ribbonDismissKey(r.id)) === "1") next.add(`life-${r.id}`);
      }
      if (window.sessionStorage.getItem("ags-ribbon-dismissed") === "1") next.add("legacy");
      setDismissed(next);
    } catch {
      /* storage blocked — ribbons simply stay visible */
    }
  }, [flags.ribbons]);

  /* keep the schedule check fresh while the page stays open */
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const active: ActiveRibbon | null = useMemo(() => {
    const current = new Date(now);
    // 1) lifecycle-managed displays — live in-window and targeted at this device
    const live = (flags.ribbons ?? []).filter(
      (r) => isRibbonLive(r as unknown as RibbonRow, current) && ribbonMatchesDevice(r, device),
    );
    if (live.length > 0) {
      const r = live[0]!;
      return {
        key: `life-${r.id}`,
        id: r.id,
        title: r.title,
        message: r.message,
        mode: r.mode === "sticky_peek" ? "sticky_peek" : "dismissible",
        bg: `linear-gradient(90deg, ${r.bgFrom}, ${r.bgTo})`,
        color: r.textColor || "#ffffff",
        linkLabel: r.linkLabel,
        linkUrl: r.linkUrl,
      };
    }
    // 2) legacy single-ribbon config
    const legacy = flags.ribbon;
    if (legacy?.enabled) {
      return {
        key: "legacy",
        id: null,
        title: "",
        message: legacy.text,
        mode: legacy.mode === "sticky_peek" ? "sticky_peek" : "dismissible",
        bg: legacy.bg_color,
        color: legacy.text_color,
        linkLabel: legacy.link_label,
        linkUrl: legacy.link_url,
      };
    }
    return null;
  }, [flags.ribbons, flags.ribbon, device, now]);

  if (!active || dismissed.has(active.key)) return null;

  const isPeek = active.mode === "sticky_peek";

  function dismiss() {
    if (!active) return;
    setDismissed((cur) => new Set(cur).add(active.key));
    try {
      if (active.id !== null) window.sessionStorage.setItem(ribbonDismissKey(active.id), "1");
      else window.sessionStorage.setItem("ags-ribbon-dismissed", "1");
    } catch {
      /* ignore */
    }
  }

  return (
    <div
      className="sticky top-0 z-50 w-full overflow-hidden transition-[max-height] duration-300 ease-out"
      style={{ maxHeight: collapsed ? 7 : 96, background: active.bg, color: active.color }}
    >
      {collapsed ? (
        /* ~10% peek strip — click to expand */
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Expand the announcement ribbon"
          title="Click to expand"
          className="flex h-[7px] w-full items-center justify-center opacity-80"
          style={{ background: active.bg }}
        >
          <span className="sr-only">Expand announcement</span>
        </button>
      ) : (
        <div
          className={cn(
            "flex w-full items-center gap-2 px-3 py-2 text-[12px] font-semibold sm:px-4",
            isPeek && "cursor-pointer select-none",
          )}
          onClick={isPeek ? () => setCollapsed(true) : undefined}
          role={isPeek ? "button" : undefined}
          tabIndex={isPeek ? 0 : undefined}
          onKeyDown={
            isPeek
              ? (e) => {
                  if (e.key === "Enter" || e.key === " ") setCollapsed(true);
                }
              : undefined
          }
          title={isPeek ? "Click to collapse the ribbon" : undefined}
        >
          <span className="min-w-0 flex-1 break-words">
            {active.title ? <strong className="mr-1">{active.title} —</strong> : null}
            {active.message}
          </span>
          {active.linkLabel && active.linkUrl ? (
            <Link
              href={active.linkUrl}
              onClick={(e) => {
                if (isPeek) e.stopPropagation();
              }}
              className="shrink-0 whitespace-nowrap underline underline-offset-2 opacity-95"
            >
              {active.linkLabel}
            </Link>
          ) : null}
          {isPeek ? (
            <span className="shrink-0 rounded bg-black/15 px-1.5 py-0.5 text-[10px] font-bold" aria-hidden>
              ⌃
            </span>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                dismiss();
              }}
              aria-label="Dismiss the announcement ribbon"
              title="Dismiss for this session"
              className="shrink-0 rounded-md p-1 hover:bg-black/15"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
