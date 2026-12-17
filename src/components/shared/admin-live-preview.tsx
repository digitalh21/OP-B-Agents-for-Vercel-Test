"use client";

import { Lock, X } from "lucide-react";
import { MediaBlock, type BroadcastPreviewInput } from "@/components/shared/broadcast-overlay";

/**
 * "Admin Live Preview — Exact User View" modal.
 *
 * Pixel-for-pixel mirror of what agents see, wrapped in Admin-only chrome.
 * Nothing here records an acknowledgement — it is a read-only preview.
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

export function AdminLivePreviewModal({
  preview,
  onClose,
}: {
  preview: BroadcastPreviewInput;
  onClose: () => void;
}) {
  const meta = TYPE_META[preview.broadcastType ?? "dismissible_popup"] ?? TYPE_META.dismissible_popup;
  const kindLabel = preview.kind === "BANNER" || preview.broadcastType === "site_banner" ? "BANNER" : "ANNOUNCEMENT";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Admin live preview"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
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
            onClick={onClose}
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

          {/* lock warning */}
          {meta.lock ? (
            <div className="mx-auto flex w-fit max-w-full items-center justify-center gap-2 rounded-xl bg-rose-50 px-5 py-2.5 text-[12px] font-semibold text-rose-700 ring-1 ring-rose-100">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Agents must acknowledge to unlock the workspace</span>
            </div>
          ) : null}

          {/* ---- the exact agent-facing announcement card ---- */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="bg-[#1d4ed8] px-5 py-4 text-white">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-blue-200">{kindLabel}</p>
              <p className="mt-1 text-[18px] font-extrabold leading-snug">{preview.title || "Broadcast title"}</p>
            </div>
            <div className="space-y-3 p-5">
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-700">
                {preview.body || "Broadcast message"}
              </p>
              <MediaBlock imageUrl={preview.imageUrl ?? null} audioUrl={preview.audioUrl ?? null} videoUrl={preview.videoUrl ?? null} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
