"use client";

import { useRef, useState } from "react";
import { Film, Image as ImageIcon, Loader2, Music, Type, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label } from "@/components/ui/field";
import { youtubeEmbed } from "@/components/shared/broadcast-overlay";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * Unified "Display Format & Media Attachments" control.
 *
 * One component reused by the broadcast scheduler, the template editor and the
 * "Use in Broadcast" popup, so every broadcast mode (Single, Multi-Date, Drip,
 * Weekly) gets identical media handling:
 *
 *   TEXT   title + message only
 *   IMAGE  + Attach Image -> uploads straight to Backblaze B2 via /api/upload and
 *          stores the resulting reference, with a live thumbnail preview
 *   AUDIO  + an audio URL field and an inline <audio> player preview
 *   VIDEO  + a video URL field (direct .mp4/.webm or YouTube) with an inline
 *          player preview — YouTube links are converted to a privacy-enhanced
 *          embed so nothing loads until the user presses play
 *
 * The selected format is what gets persisted as `display_format`; the URLs go to
 * `image_url` / `audio_url` / `video_url`. Bytes are never stored in Postgres.
 */

export const DISPLAY_FORMATS = ["TEXT", "IMAGE", "AUDIO", "VIDEO"] as const;

/** Pill labels — TEXT is presented as "TEXT ONLY" per the design spec. */
export const DISPLAY_FORMAT_LABEL: Record<DisplayFormatLike, string> = {
  TEXT: "TEXT ONLY",
  IMAGE: "IMAGE",
  AUDIO: "AUDIO",
  VIDEO: "VIDEO",
};
type DisplayFormatLike = "TEXT" | "IMAGE" | "AUDIO" | "VIDEO";

/** Accepts "TEXT ONLY" / "TEXTONLY" / any casing and normalizes to the stored value. */
export function normalizeDisplayFormat(v: unknown): DisplayFormat {
  const raw = String(v ?? "").trim().toUpperCase().replace(/[\s_-]+/g, "");
  if (raw === "TEXTONLY" || raw === "TEXT") return "TEXT";
  if (raw === "IMAGE") return "IMAGE";
  if (raw === "AUDIO") return "AUDIO";
  if (raw === "VIDEO") return "VIDEO";
  return "TEXT";
}
export type DisplayFormat = (typeof DISPLAY_FORMATS)[number];

export type MediaValue = {
  displayFormat: string;
  imageUrl: string;
  audioUrl: string;
  videoUrl: string;
};

export const EMPTY_MEDIA: MediaValue = { displayFormat: "TEXT", imageUrl: "", audioUrl: "", videoUrl: "" };

const FORMAT_ICON: Record<DisplayFormat, typeof Type> = { TEXT: Type, IMAGE: ImageIcon, AUDIO: Music, VIDEO: Film };

export function isDisplayFormat(v: unknown): v is DisplayFormat {
  return typeof v === "string" && (DISPLAY_FORMATS as readonly string[]).includes(v.trim().toUpperCase());
}

export function MediaFields({
  value,
  onChange,
  disabled = false,
  uploadKind = "BROADCAST",
}: {
  value: MediaValue;
  onChange: (next: MediaValue) => void;
  disabled?: boolean;
  /** label recorded against the B2 upload row */
  uploadKind?: string;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const format = normalizeDisplayFormat(value.displayFormat);

  async function attachImage(file: File) {
    if (file.size > 25 * 1024 * 1024) {
      toast.error("Image too large (max 25MB)");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", uploadKind);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const json = (await safeJson(res)) as { error?: string; url?: string; previewUrl?: string; driver?: string };
      if (!res.ok || !json.url) throw new Error(json?.error ?? `Upload failed (${res.status})`);
      // Prefer the access-controlled proxy URL: it renders even when the B2 bucket
      // is private, which is the production configuration here.
      onChange({ ...value, displayFormat: "IMAGE", imageUrl: json.previewUrl ?? json.url });
      toast.success(`Image uploaded to Backblaze B2 (${json.driver ?? "b2"})`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-2 rounded-xl border bg-slate-50/50 p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Display format</span>
        {DISPLAY_FORMATS.map((f) => {
          const Icon = FORMAT_ICON[f];
          const active = format === f;
          return (
            <button
              key={f}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ ...value, displayFormat: f })}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition disabled:opacity-50",
                active ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50",
              )}
            >
              <Icon className="h-3 w-3" /> {DISPLAY_FORMAT_LABEL[f]}
            </button>
          );
        })}
        <Badge variant="muted" className="ml-auto">
          {format === "TEXT" ? "clean text-only — media inputs hidden" : `${format.toLowerCase()} + text`}
        </Badge>
      </div>

      {format === "IMAGE" ? (
        <div className="space-y-1.5">
          <Label>Image (optional)</Label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              disabled={disabled || uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void attachImage(f);
              }}
            />
            <Button size="xs" variant="outline" disabled={disabled || uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
              {value.imageUrl ? "Replace image" : "Attach Image"}
            </Button>
            {value.imageUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={value.imageUrl} alt="Broadcast preview" className="h-12 w-16 rounded border object-cover" />
                <Button size="xs" variant="ghost" className="text-rose-600" disabled={disabled} onClick={() => onChange({ ...value, imageUrl: "" })}>
                  Remove
                </Button>
              </>
            ) : (
              <span className="text-[10px] text-muted-foreground">Uploads go straight to Backblaze B2 — never stored in Postgres.</span>
            )}
          </div>
          <Input
            value={value.imageUrl}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, imageUrl: e.target.value })}
            placeholder="…or paste an image URL"
            className="font-mono text-[11px]"
          />
        </div>
      ) : null}

      {format === "AUDIO" ? (
        <div className="space-y-1.5">
          <Label>Audio URL (optional)</Label>
          <Input
            value={value.audioUrl}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, audioUrl: e.target.value })}
            placeholder="https://…/announcement.mp3"
            className="font-mono text-[11px]"
          />
          {value.audioUrl ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <audio controls src={value.audioUrl} className="h-8 w-full" />
          ) : (
            <p className="text-[10px] text-muted-foreground">Agents get an inline player next to the message.</p>
          )}
        </div>
      ) : null}

      {format === "VIDEO" ? (
        <div className="space-y-1.5">
          <Label>Video URL (optional)</Label>
          <Input
            value={value.videoUrl}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, videoUrl: e.target.value })}
            placeholder="https://…/promo.mp4  or a YouTube link"
            className="font-mono text-[11px]"
          />
          {value.videoUrl ? (
            youtubeEmbed(value.videoUrl) ? (
              <div className="overflow-hidden rounded-lg border bg-black">
                <iframe
                  src={youtubeEmbed(value.videoUrl)!}
                  title="Video preview"
                  className="aspect-video w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              </div>
            ) : (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video controls src={value.videoUrl} className="max-h-40 w-full rounded-lg border bg-black" />
            )
          ) : (
            <p className="text-[10px] text-muted-foreground">
              Direct .mp4/.webm or YouTube — YouTube links are embedded privacy-enhanced, so nothing loads until play.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
