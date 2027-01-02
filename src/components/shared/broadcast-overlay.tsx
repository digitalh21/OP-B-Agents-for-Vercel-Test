"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Eye, Loader2, Lock, Megaphone, MessageSquareText, Send, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input } from "@/components/ui/field";
import { cn, dateTime, timeAgo } from "@/lib/utils";
import { fetchPerformanceSummary, hasPlaceholders, resolvePlaceholders, type PerformanceSummary } from "@/lib/broadcast-placeholders";
import { getThemeOption } from "@/lib/broadcast-presets";
import { safeJson } from "@/lib/safe-json";
import { startPoll } from "@/lib/client-guard";

type BroadcastType = "strict_lock" | "management_lock" | "dismissible_popup" | "site_banner";

type Broadcast = {
  id: number;
  title: string;
  body: string;
  imageUrl: string | null;
  audioUrl: string | null;
  videoUrl: string | null;
  kind: string;
  broadcastType: BroadcastType;
  requireAcknowledgment: boolean;
  createdAt: string;
  createdByName: string | null;
  acknowledgedAt: string | null;
  response: string | null;
  theme?: string | null;
  themeColor?: string | null;
  labelBadge?: string | null;
};

/**
 * Minimal shape needed to render an Admin "View" preview through the EXACT same
 * modal markup agents see. Anything omitted falls back to the same defaults the
 * live component would use.
 */
export type BroadcastPreviewInput = {
  id?: number;
  title: string;
  body: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
  videoUrl?: string | null;
  kind?: string;
  broadcastType?: BroadcastType;
  requireAcknowledgment?: boolean;
  createdAt?: string;
  createdByName?: string | null;
  theme?: string | null;
  themeColor?: string | null;
  labelBadge?: string | null;
};

type Comment = {
  id: number;
  broadcastId: number;
  userId: string;
  userName: string | null;
  body: string;
  createdAt: string;
};

const RESPONSES = ["ACKNOWLEDGED", "UNDERSTOOD", "NOTED"];
const LOCK_TYPES: BroadcastType[] = ["strict_lock", "management_lock"];

/**
 * Text + Image + Audio + Video display formats.
 *
 * Renders whichever media the broadcast carries alongside its text. Video accepts
 * a direct file URL (.mp4/.webm) or a YouTube link, which is converted to a
 * privacy-enhanced embed so no cookie is set until the agent presses play.
 */
export function youtubeEmbed(url: string): string | null {
  const m = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/i.exec(url);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}` : null;
}

export function MediaBlock({
  imageUrl,
  audioUrl,
  videoUrl,
  compact = false,
}: {
  imageUrl?: string | null;
  audioUrl?: string | null;
  videoUrl?: string | null;
  compact?: boolean;
}) {
  return (
    <>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt=""
          className={compact ? "h-12 w-16 shrink-0 rounded object-cover" : "w-full rounded-xl border object-cover"}
        />
      ) : null}
      {audioUrl ? (
        <div className={cn("flex items-center gap-2 rounded-lg border bg-slate-50 p-2", compact ? "w-full max-w-xs" : "")}>
          <Volume2 className="h-4 w-4 shrink-0 text-slate-500" />
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <audio controls src={audioUrl} className="h-8 w-full" />
        </div>
      ) : null}
      {videoUrl ? (
        youtubeEmbed(videoUrl) ? (
          <div className="overflow-hidden rounded-xl border bg-black">
            <iframe
              src={youtubeEmbed(videoUrl)!}
              title="Broadcast video"
              className={compact ? "h-24 w-full" : "aspect-video w-full"}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
        ) : (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video controls src={videoUrl} className={cn("w-full rounded-xl border bg-black", compact ? "max-h-24" : "max-h-72")} />
        )
      ) : null}
    </>
  );
}

/** Private comments thread (server filters: agents see ONLY their own). */
function Comments({ broadcastId }: { broadcastId: number }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/broadcasts/comments?broadcastId=${broadcastId}`);
    if (!res.ok) return;
    const json = (await safeJson(res)) as { rows: Comment[] };
    setComments(json.rows ?? []);
  }, [broadcastId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function post() {
    const text = draft.trim();
    if (!text) return;
    setBusy(true);
    const res = await fetch("/api/broadcasts/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ broadcastId, body: text }),
    });
    if (res.ok) {
      setDraft("");
      await load();
    } else {
      const json = (await safeJson(res)) as { error?: string };
      toast.error(json?.error ?? "Could not post comment");
    }
    setBusy(false);
  }

  return (
    <div className="rounded-xl border bg-slate-50 p-3">
      <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
        <MessageSquareText className="h-3.5 w-3.5" /> Private comments
        <span className="rounded-full bg-blue-100 px-1.5 py-0.5 text-[9px] font-semibold text-blue-700">
          only you + management
        </span>
      </p>
      <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto thin-scroll">
        {comments.length === 0 ? (
          <p className="text-[11px] text-slate-400">No comments yet — ask a question or leave a note for management.</p>
        ) : (
          comments.map((c) => (
            <div key={c.id} className="rounded-lg border bg-white p-2">
              <p className="text-[11px] text-slate-700">{c.body}</p>
              <p className="mt-0.5 text-[9px] text-slate-400">
                {c.userName ?? "You"} · {timeAgo(c.createdAt)}
              </p>
            </div>
          ))
        )}
      </div>
      <div className="mt-2 flex gap-1.5">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Write a private comment…"
          className="h-8 text-xs"
          onKeyDown={(e) => {
            if (e.key === "Enter") void post();
          }}
        />
        <Button size="sm" className="h-8 shrink-0 px-2.5" disabled={busy || !draft.trim()} onClick={() => void post()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </div>
  );
}

/**
 * Advanced broadcast layer, mounted site-wide in the AppShell so banners
 * persist across every tab/page:
 *   strict_lock       — blocking modal, must acknowledge (no close, no comments)
 *   management_lock   — blocking modal with private comments + acknowledge
 *   dismissible_popup — modal with a Close button (records DISMISSED)
 *   site_banner       — persistent strip; clicking it opens a dismissible modal
 */
export function BroadcastOverlay({
  onChanged,
  preview = null,
  onPreviewClose,
}: {
  onChanged?: () => void;
  /**
   * When set, the overlay renders THIS broadcast instead of fetching the live
   * ones — the Admin "View" button in the Scheduled & Drip Queue. It goes through
   * the identical renderModal() path, so the preview is the real agent popup,
   * banner, media block and acknowledgement buttons, not a look-alike.
   */
  preview?: BroadcastPreviewInput | null;
  onPreviewClose?: () => void;
}) {
  const [rows, setRows] = useState<Broadcast[]>([]);
  const [busy, setBusy] = useState(false);
  const [bannerDetail, setBannerDetail] = useState<Broadcast | null>(null);
  const [summary, setSummary] = useState<PerformanceSummary | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchPerformanceSummary().then((d) => { if (alive) setSummary(d); });
    return () => { alive = false; };
  }, []);

  const load = useCallback(async () => {
    if (preview) return;
    const res = await fetch("/api/broadcasts");
    if (!res.ok) return;
    const json = (await safeJson(res)) as { rows: Broadcast[]; lockScreen: boolean; pending: Broadcast[] };
    setRows(json.rows ?? []);
    // `preview` is read inside load() to short-circuit the fetch, so it belongs
    // in the dependency list — otherwise the closure goes stale.
  }, [preview]);

  useEffect(() => {
    void load();
    const stop = startPoll(load, { everyMs: 30000, immediate: false, label: "broadcasts" });
    return () => stop();
  }, [load]);

  async function respond(b: Broadcast, response: string) {
    if (preview) {
      toast.info("Admin preview — no acknowledgement is recorded");
      return;
    }
    setBusy(true);
    const res = await fetch("/api/broadcasts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: b.id, response }),
    });
    if (res.ok) {
      if (response !== "DISMISSED") toast.success(`Response recorded: ${response.toLowerCase()}`);
      await load();
      onChanged?.();
    } else toast.error("Could not record your response");
    setBusy(false);
  }

  const banners = rows.filter((r) => r.broadcastType === "site_banner");
  const popup =
    rows.find(
      (r) => r.kind === "POPUP" && r.broadcastType !== "site_banner" && !r.acknowledgedAt,
    ) ?? null;
  const popupIsLock = popup ? LOCK_TYPES.includes(popup.broadcastType) : false;

  const popupHeader = (b: Broadcast): { label: string; sub: string; tone: "danger" | "warn" | "default" } =>
    b.broadcastType === "strict_lock"
      ? { label: "Strict announcement", sub: "Acknowledge to continue working — this stays until you respond", tone: "danger" }
      : b.broadcastType === "management_lock"
        ? { label: "Management announcement", sub: "Comment privately or acknowledge to close", tone: "warn" }
        : { label: "Announcement", sub: "Stays active until management disables it", tone: "default" };

  const renderModal = (b: Broadcast, opts: { dismissible: boolean; comments: boolean; onClose?: () => void }) => {
    const head = popupHeader(b);
    const theme = getThemeOption((b as any).theme ?? (b as any).themeColor);
    const label = (b as any).labelBadge || (b.kind === "BANNER" || b.broadcastType === "site_banner" ? "BANNER" : "ANNOUNCEMENT");
    return (
      <div
        key={`modal-${b.id}`}
        className={cn(
          "fixed inset-0 z-[80] flex items-end justify-center backdrop-blur-sm sm:items-center",
          popupIsLock && b === popup ? "bg-slate-950/80" : "bg-slate-950/60",
        )}
      >
        <div className="max-h-[92dvh] w-full animate-sheet overflow-y-auto rounded-t-2xl border bg-white shadow-2xl thin-scroll sm:max-w-lg sm:rounded-2xl">
          <div className={cn("flex items-center gap-2 border-b px-4 py-3 text-white", theme.header)}>
            {b.broadcastType === "strict_lock" ? <Lock className="h-5 w-5 shrink-0" /> : <Megaphone className="h-5 w-5 shrink-0" />}
            <div className="flex-1">
              <p className={cn("text-xs font-bold uppercase tracking-wider", theme.eyebrow)}>{String(label).toUpperCase()}</p>
              <p className="text-[10px] text-white/80">{head.sub}</p>
            </div>
            {head.tone === "danger" ? <Badge variant="danger">strict lock</Badge> : null}
            {head.tone === "warn" ? <Badge variant="default">management lock</Badge> : null}
            {opts.dismissible ? (
              <button
                type="button"
                aria-label="Close announcement"
                disabled={busy}
                onClick={() => (opts.onClose ? opts.onClose() : void respond(b, "DISMISSED"))}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15 text-white transition hover:bg-white/25 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
              </button>
            ) : null}
          </div>

          <div className="space-y-3 p-4">
            <h2 className="text-lg font-bold leading-snug">{resolvePlaceholders(b.title, summary, "today")}</h2>
            <p className="whitespace-pre-wrap text-sm text-slate-700">{resolvePlaceholders(b.body, summary, "today")}</p>
            <MediaBlock imageUrl={b.imageUrl} audioUrl={b.audioUrl} videoUrl={b.videoUrl} />
            <p className="text-[10px] text-muted-foreground">
              Sent by {b.createdByName ?? "Management"} · {dateTime(b.createdAt)}
            </p>

            {LOCK_TYPES.includes(b.broadcastType) && b === popup ? (
              <div className="space-y-2 rounded-xl border bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-600">Respond to unlock the workspace:</p>
                <div className="flex flex-wrap gap-2">
                  {RESPONSES.map((r) => (
                    <Button key={r} size="sm" disabled={busy} onClick={() => void respond(b, r)}>
                      <CheckCircle2 className="h-4 w-4" /> {r.toLowerCase()}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            {opts.comments ? <Comments broadcastId={b.id} /> : null}
          </div>
        </div>
      </div>
    );
  };

  /* ---- Admin "View" preview: the exact agent-facing component ---- */
  if (preview) {
    const previewBroadcast: Broadcast = {
      id: preview.id ?? -1,
      title: preview.title,
      body: preview.body,
      imageUrl: preview.imageUrl ?? null,
      audioUrl: preview.audioUrl ?? null,
      videoUrl: preview.videoUrl ?? null,
      kind: preview.kind ?? "POPUP",
      broadcastType: preview.broadcastType ?? "dismissible_popup",
      requireAcknowledgment: preview.requireAcknowledgment ?? false,
      createdAt: preview.createdAt ?? new Date().toISOString(),
      createdByName: preview.createdByName ?? null,
      acknowledgedAt: null,
      response: null,
    };
    const isBanner = previewBroadcast.broadcastType === "site_banner";
    return (
      <>
        {/* Subtle marker so an Admin never mistakes this for a live broadcast. */}
        <div className="fixed inset-x-0 top-0 z-[10001] flex justify-center px-3 pt-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50/95 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-800 shadow-sm backdrop-blur">
            <Eye className="h-3 w-3" /> Live User Preview — exact agent view
          </span>
        </div>
        {isBanner ? (
          <div className="fixed inset-x-0 bottom-0 z-[10000] p-3">
            <span className="block w-full rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-left text-xs font-semibold text-blue-900">
              📢 {previewBroadcast.title} — site banner preview
            </span>
          </div>
        ) : null}
        {renderModal(previewBroadcast, {
          dismissible: true,
          comments: previewBroadcast.broadcastType === "management_lock",
          onClose: onPreviewClose,
        })}
      </>
    );
  }

  return (
    <>
      {/* ---------- persistent site banner (all pages) ---------- */}
      {banners.length ? (
        <div className="space-y-1.5 px-3 pt-3 sm:px-4 lg:px-6">
          {banners.slice(0, 3).map((b) => (
            <button
              type="button"
              key={b.id}
              onClick={() => setBannerDetail(b)}
              className="flex w-full items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 p-2.5 text-left transition hover:bg-blue-100/70"
              title="Tap to open details"
            >
              <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-blue-900">{b.title}</p>
                <p className="line-clamp-1 text-[11px] text-blue-800">{b.body}</p>
                <p className="mt-0.5 text-[10px] text-blue-600">
                  {b.createdByName ?? "Management"} · {timeAgo(b.createdAt)} · tap for details
                </p>
              </div>
              {b.imageUrl ? (
                <MediaBlock imageUrl={b.imageUrl} audioUrl={b.audioUrl} videoUrl={b.videoUrl} compact />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {/* ---------- rotating popup by broadcast type ---------- */}
      {popup
        ? renderModal(popup, {
            dismissible: popup.broadcastType === "dismissible_popup",
            comments: popup.broadcastType === "management_lock" || popup.broadcastType === "dismissible_popup",
          })
        : null}

      {/* ---------- site banner detail modal (dismissible) ---------- */}
      {bannerDetail
        ? renderModal(bannerDetail, {
            dismissible: true,
            comments: true,
            onClose: () => setBannerDetail(null),
          })
        : null}
    </>
  );
}
