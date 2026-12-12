"use client";

import { CheckCircle2, Lock, Megaphone, X } from "lucide-react";
import { MediaBlock, type BroadcastPreviewInput } from "@/components/shared/broadcast-overlay";
import { cn, dateTime } from "@/lib/utils";

/**
 * "Admin Live Preview — Exact User View" modal.
 *
 * A pixel-faithful render of what agents see, wrapped in an Admin-only chrome:
 * a header explaining what it is, the display-style line for the chosen type,
 * and the lock/ack banner for management/strict announcements. Nothing here
 * records an acknowledgement — it is a read-only mirror of the agent overlay.
 */

const TYPE_META: Record<string, { line: string; lock: boolean; gate: string }> = {
  strict_lock: {
    line: "Strict Lock — agents must acknowledge to unlock the workspace",
    lock: true,
    gate: "Agents must acknowledge to unlock the workspace",
  },
  management_lock: {
    line: "Management Lock — lock + private agent comments",
    lock: true,
    gate: "Agents must acknowledge to unlock the workspace",
  },
  dismissible_popup: {
    line: "Dismissible Popup — modal with a Close button",
    lock: false,
    gate: "Agents can close this popup at any time",
  },
  site_banner: {
    line: "Site Banner — pinned above every page",
    lock: false,
    gate: "Shown at the top of every page until disabled",
  },
};

export function AdminLivePreviewModal({ preview, onClose }: { preview: BroadcastPreviewInput; onClose: () => void }) {
  const meta = TYPE_META[preview.broadcastType ?? "dismissible_popup"] ?? TYPE_META.dismissible_popup;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Admin live preview"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ---- Admin chrome: heading + close ---- */}
        <div className="flex items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-slate-900">Admin Live Preview — Exact User View</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">Pixel-for-pixel what agents see, including theme and media.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="h-px bg-slate-200" />

        {/* ---- body ---- */}
        <div className="thin-scroll space-y-3 overflow-y-auto bg-slate-100/70 p-4">
          {/* cream banner */}
          <div className="rounded-xl bg-amber-50 px-4 py-2.5 text-center text-[11px] font-extrabold text-amber-800">
            Admin Live Preview — Exact User View
          </div>

          {/* display-style line */}
          <p className="text-center font-mono text-[9px] uppercase leading-relaxed tracking-[0.18em] text-slate-500">{meta.line}</p>

          {/* gate banner (lock = rose, otherwise informational blue) */}
          {meta.lock ? (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-rose-50 px-4 py-2.5 text-[11px] font-bold text-rose-700">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              {meta.gate}
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-blue-50 px-4 py-2.5 text-[11px] font-bold text-blue-800">
              <Megaphone className="h-3.5 w-3.5 shrink-0" />
              {meta.gate}
            </div>
          )}

          {/* ---- the exact agent-facing announcement card ---- */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="bg-blue-700 px-4 py-3 text-white">
              <p className="text-[9px] font-extrabold uppercase tracking-[0.22em] text-blue-200">Announcement</p>
              <p className="mt-0.5 text-base font-extrabold leading-snug">{preview.title}</p>
            </div>
            <div className="space-y-3 p-4">
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{preview.body}</p>
              <MediaBlock imageUrl={preview.imageUrl ?? null} audioUrl={preview.audioUrl ?? null} videoUrl={preview.videoUrl ?? null} />
              <p className="text-[10px] text-muted-foreground">
                Sent by {preview.createdByName ?? "Management"}
                {preview.createdAt ? ` · ${dateTime(preview.createdAt)}` : ""}
              </p>

              {meta.lock ? (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-600">
                    Respond to unlock the workspace{" "}
                    <span className="font-normal text-muted-foreground">— preview, no response is recorded</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {["Acknowledge", "Understood", "Noted"].map((r) => (
                      <button
                        key={r}
                        type="button"
                        disabled
                        className="inline-flex h-9 cursor-not-allowed items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-400"
                      >
                        <CheckCircle2 className="h-4 w-4" /> {r}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {preview.broadcastType === "management_lock" ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-600">Private agent comments</p>
                  <input
                    disabled
                    placeholder="Preview — comments are read-only"
                    className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-400"
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
