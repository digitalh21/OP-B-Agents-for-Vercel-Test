"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Lock, X } from "lucide-react";
import { MediaBlock, type BroadcastPreviewInput } from "@/components/shared/broadcast-overlay";
import { fetchPerformanceSummary, hasPlaceholders, resolvePlaceholders, type PerformanceSummary } from "@/lib/broadcast-placeholders";
import { getThemeOption, LABEL_BADGE_OPTIONS } from "@/lib/broadcast-presets";

/**
 * "Admin Live Preview — Exact User View" modal.
 *
 * Pixel-for-pixel mirror of what agents see, wrapped in Admin-only chrome.
 * Rendered in a portal above any edit/template sheet (z-[100]).
 * Closing this modal ONLY clears the preview state — it must never close the
 * underlying editor/sheet.
 */

const TYPE_META: Record<string, { line: string; lock: boolean }> = {
  strict_lock: {
    line: "Strict Lock — agents must acknowledge to unlock the workspace",
    lock: true,
  },
  management_lock: {
    line: "Management Lock — lock + private agent comments",
    lock: true,
  },
  dismissible_popup: {
    line: "Dismissible Popup — modal with a Close button",
    lock: false,
  },
  site_banner: {
    line: "Site Banner — pinned above every page",
    lock: false,
  },
};

export type PreviewItem = BroadcastPreviewInput & {
  /** optional theme key for the announcement card header */
  theme?: string | null;
  /** top badge label shown on the card */
  labelBadge?: string | null;
};

export function resolveThemeKey(theme?: string | null): string {
  return getThemeOption(theme).value;
}

export function AdminLivePreviewModal({
  preview,
  onClose,
}: {
  preview: PreviewItem;
  onClose: () => void;
}) {
  const [summary, setSummary] = useState<PerformanceSummary | null>(null);
  const [period, setPeriod] = useState<"today" | "week" | "month">("today");
  const needsMetrics = hasPlaceholders(preview.title) || hasPlaceholders(preview.body);

  useEffect(() => {
    if (!needsMetrics) return;
    let alive = true;
    void fetchPerformanceSummary().then((d) => { if (alive) setSummary(d); });
    return () => { alive = false; };
  }, [needsMetrics]);

  // Close ONLY the preview on Escape (and stop it from reaching the underlying sheet).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        (e as unknown as { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const meta = TYPE_META[preview.broadcastType ?? "dismissible_popup"] ?? TYPE_META.dismissible_popup;
  const defaultLabel = preview.kind === "BANNER" || preview.broadcastType === "site_banner" ? "BANNER" : "ANNOUNCEMENT";
  const kindLabel = (preview.labelBadge && String(preview.labelBadge).trim()) ? String(preview.labelBadge).trim().toUpperCase() : defaultLabel;
  const theme = getThemeOption(preview.theme);
  const title = resolvePlaceholders(preview.title || "Broadcast title", summary, period);
  const body = resolvePlaceholders(preview.body || "Broadcast message", summary, period);

  const node = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Admin live preview"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        // Only close when the backdrop itself is the target.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ---- Admin chrome: heading + close ---- */}
        <div className="flex items-start justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[15px] font-extrabold text-slate-900">Admin Live Preview — Exact User View</p>
            <p className="mt-0.5 text-[12px] text-slate-500">Pixel-for-pixel what agents see, including theme and media.</p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close preview"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="h-px bg-slate-200" />

        {/* ---- body ---- */}
        <div className="thin-scroll space-y-3 overflow-y-auto bg-[#f3f4f6] p-5">
          {/* amber pill */}
          <div className="mx-auto w-fit rounded-xl bg-amber-50 px-5 py-2.5 text-center text-[12px] font-extrabold text-amber-800 shadow-sm ring-1 ring-amber-100">
            Admin Live Preview — Exact User View
          </div>

          {/* display-style line */}
          <p className="text-center font-mono text-[10px] leading-relaxed tracking-[0.14em] text-slate-500">{meta.line}</p>

          {needsMetrics ? (
            <div className="flex items-center justify-center gap-1">
              {([
                ["today", "Today"],
                ["week", "This Week"],
                ["month", "This Month"],
              ] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPeriod(k)}
                  className={`rounded-full px-3 py-1 text-[10px] font-semibold transition ${period === k ? "bg-blue-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          {/* lock warning */}
          {meta.lock ? (
            <div className="mx-auto flex w-fit max-w-full items-center justify-center gap-2 rounded-xl bg-rose-50 px-5 py-2.5 text-[12px] font-semibold text-rose-700 ring-1 ring-rose-100">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Agents must acknowledge to unlock the workspace</span>
            </div>
          ) : null}

          {/* ---- the exact agent-facing announcement card ---- */}
          <div className={`overflow-hidden rounded-2xl border ${theme.cardRing} bg-white shadow-sm`}>
            <div className={`${theme.header} px-5 py-4 text-white`}>
              <p className={`text-[10px] font-extrabold uppercase tracking-[0.22em] ${theme.eyebrow}`}>{kindLabel}</p>
              <p className="mt-1 text-[18px] font-extrabold leading-snug">{title}</p>
            </div>
            <div className="space-y-3 p-5">
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-700">
                {body}
              </p>
              <MediaBlock imageUrl={preview.imageUrl ?? null} audioUrl={preview.audioUrl ?? null} videoUrl={preview.videoUrl ?? null} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  // Portal so it always sits above Radix sheets/dialogs.
  if (typeof document === "undefined") return node;
  return createPortal(node, document.body);
}
