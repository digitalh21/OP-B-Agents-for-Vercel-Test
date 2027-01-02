"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  Eye,
  FileText,
  ImagePlus,
  Loader2,
  Megaphone,
  MessageSquareText,
  Pencil,
  Plus,
  Power,
  RefreshCcw,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { MediaFields, type MediaValue } from "@/components/shared/media-fields";
import { type BroadcastPreviewInput } from "@/components/shared/broadcast-overlay";
import { AdminLivePreviewModal } from "@/components/shared/admin-live-preview";
import { BroadcastScheduler } from "@/components/staff/broadcast-scheduler";
import { BROADCAST_DISPLAY_STYLES } from "@/lib/popup-presets";
import { BROADCAST_PRESETS, THEME_OPTIONS, TYPE_OPTIONS, resolveThemeValue, resolveTypeOption } from "@/lib/broadcast-presets";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Input, Label, NativeSelect, Stat, Textarea } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { useApp } from "@/components/app-shell";
import { cn, dateTime, num, timeAgo } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

type Broadcast = {
  id: number;
  title: string;
  body: string;
  imageUrl: string | null;
  audioUrl: string | null;
  kind: string;
  broadcastType: "strict_lock" | "management_lock" | "dismissible_popup" | "site_banner" | string;
  audienceRole: string;
  targetUserId: string | null;
  requireAcknowledgment: boolean;
  isActive: boolean;
  createdAt: string;
  expiresAt: string | null;
  videoUrl: string | null;
  displayFormat: string | null;
  scheduledAt?: string | null;
  theme?: string | null;
  type?: string | null;
  status?: string | null;
  completedAt?: string | null;
  createdByName: string | null;
  audienceCount: number;
  ackCount: number;
};

type Ack = {
  broadcastId: number;
  userId: string;
  userName: string;
  userRole: string;
  response: string;
  acknowledgedAt: string;
};

type Agent = { id: string; name: string; role: string };

type TemplateStep = {
  title?: string;
  body?: string;
  dayOffset?: number;
  timeOfDay?: string;
  weekdays?: string;
  displayFormat?: string | null;
  imageUrl?: string | null;
  audioUrl?: string | null;
  videoUrl?: string | null;
};

type Template = {
  id: number;
  title: string;
  body: string;
  imageUrl: string | null;
  audioUrl: string | null;
  kind: string;
  createdAt: string;
  /** SINGLE | MULTI_DATE | DRIP | WEEKLY — decides which tab it appears in */
  mode?: string | null;
  /** ready-made slots for the multi-step modes */
  steps?: TemplateStep[] | null;
  displayFormat?: string | null;
  videoUrl?: string | null;
  theme?: string | null;
  type?: string | null;
};

/** The 4 template tabs, mirroring the scheduler's broadcast modes. */
const TEMPLATE_MODES = [
  { key: "SINGLE", label: "Single Broadcast", hint: "One message. Use in Broadcast asks for a Start Date & Time and optional Expiry." },
  { key: "MULTI_DATE", label: "Multi-Date Schedule", hint: "Several calendar slots inside ONE campaign — loaded straight into the scheduler." },
  { key: "DRIP", label: "Drip Sequence", hint: "Day-offset steps triggered from the campaign start date or each user's join date." },
  { key: "WEEKLY", label: "Recurring Weekly", hint: "Repeats on fixed weekdays at a set time." },
] as const;
type TemplateMode = (typeof TEMPLATE_MODES)[number]["key"];

function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

type Comment = {
  id: number;
  broadcastId: number;
  userId: string;
  userName: string | null;
  body: string;
  createdAt: string;
};

/** Which display formats a broadcast/template carries. */
function formatsOf(m: { imageUrl: string | null; audioUrl: string | null }): string[] {
  const out = ["TEXT"];
  if (m.imageUrl) out.push("IMAGE");
  if (m.audioUrl) out.push("AUDIO");
  return out;
}

function FormatChips({ item }: { item: { imageUrl: string | null; audioUrl: string | null } }) {
  return (
    <span className="inline-flex gap-1">
      {formatsOf(item).map((f) => (
        <span key={f} className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-slate-500">
          {f}
        </span>
      ))}
    </span>
  );
}


/** Soft pill used across the redesigned Broadcasts cards. */
function SoftPill({ tone, children }: { tone: "amber" | "green" | "rose" | "slate" | "blue"; children: React.ReactNode }) {
  const tones: Record<string, string> = {
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    green: "border-emerald-200 bg-emerald-50 text-emerald-700",
    rose: "border-rose-200 bg-rose-50 text-rose-700",
    slate: "border-slate-200 bg-slate-100 text-slate-600",
    blue: "border-blue-200 bg-blue-50 text-blue-700",
  };
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide", tones[tone])}>
      {children}
    </span>
  );
}

/** Map a broadcast to its lock/banner pill. */
function typePill(t: Broadcast["broadcastType"]): { tone: "amber" | "green" | "rose" | "slate" | "blue"; label: string } {
  switch (t) {
    case "strict_lock":
      return { tone: "rose", label: "Strict lock" };
    case "management_lock":
      return { tone: "amber", label: "Management lock" };
    case "site_banner":
      return { tone: "green", label: "Site banner" };
    default:
      return { tone: "blue", label: "Popup" };
  }
}

export function BroadcastsPanel() {
  const { user } = useApp();
  const [tab, setTab] = useState<"broadcasts" | "templates" | "scheduled">("broadcasts");
  const [broadcastTab, setBroadcastTab] = useState<"scheduled" | "running" | "paused" | "completed">("running");
  const [rows, setRows] = useState<Broadcast[]>([]);
  const [acks, setAcks] = useState<Ack[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  /** which of the 4 template tabs is open */
  const [tplMode, setTplMode] = useState<TemplateMode>("SINGLE");
  /** Template handed to the Scheduled & Drip tab via "Use in broadcast". */
  const [prefillTpl, setPrefillTpl] = useState<Template | null>(null);
  const [prefillNonce, setPrefillNonce] = useState(0);
  /** "Use in Broadcast" modal state */
  const [useTpl, setUseTpl] = useState<Template | null>(null);
  const [useStart, setUseStart] = useState("");
  const [useExpiry, setUseExpiry] = useState("");
  const [useBusy, setUseBusy] = useState(false);
  /** rich media for the Use-in-Broadcast popup (pre-filled from the template) */
  const [useMedia, setUseMedia] = useState<MediaValue>({ displayFormat: "TEXT", imageUrl: "", audioUrl: "", videoUrl: "" });
  /** Editable copies of the template's title/message + the chosen display style. */
  const [useTitle, setUseTitle] = useState("");
  const [useBody, setUseBody] = useState("");
  const [useType, setUseType] = useState("dismissible_popup");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<Broadcast | null>(null);
  const [commentsFor, setCommentsFor] = useState<Broadcast | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  /** "View" — renders the exact agent-facing popup/banner for a saved broadcast. */
  const [livePreview, setLivePreview] = useState<BroadcastPreviewInput | null>(null);
  /** Start / Expiry date & time on the New Broadcast form. */
  const [schedAt, setSchedAt] = useState("");
  const [expiryAt, setExpiryAt] = useState("");
  const [tplOpen, setTplOpen] = useState(false);
  const [tplEditId, setTplEditId] = useState<number | null>(null);

  const emptyForm = {
    title: "",
    body: "",
    broadcastType: "dismissible_popup",
    type: "dismissible_popup",
    theme: "royal_blue",
    labelBadge: "ANNOUNCEMENT",
    audienceRole: "AGENT",
    targetUserId: "",
    requireAcknowledgment: true,
    expiresInHours: "",
    audioUrl: "",
    videoUrl: "",
    displayFormat: "TEXT",
  };
  const [form, setForm] = useState(emptyForm);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  /** One editable step inside a multi-date / drip / weekly template. */
  type TplStep = {
    key: string;
    title: string;
    body: string;
    dayOffset: string;
    timeOfDay: string;
    weekdays: number[];
    media: MediaValue;
  };
  const emptyTplStep = (dayOffset = 0): TplStep => ({
    key: Math.random().toString(36).slice(2, 9),
    title: "",
    body: "",
    dayOffset: String(dayOffset),
    timeOfDay: "10:00",
    weekdays: [1],
    media: { displayFormat: "TEXT", imageUrl: "", audioUrl: "", videoUrl: "" },
  });
  const emptyTpl = {
    title: "",
    body: "",
    kind: "POPUP",
    imageUrl: "",
    audioUrl: "",
    videoUrl: "",
    displayFormat: "TEXT",
    /** SINGLE | MULTI_DATE | DRIP | WEEKLY — decides which tab it lands in */
    mode: "SINGLE",
    theme: "royal_blue",
    type: "dismissible_popup",
  };
  const [tplForm, setTplForm] = useState(emptyTpl);
  const [tplSteps, setTplSteps] = useState<TplStep[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    const [b, a, t] = await Promise.all([
      fetch("/api/broadcasts?mode=manage").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
      fetch("/api/agents").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
      fetch("/api/broadcasts/templates").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
    ]);
    if (b) {
      setRows(b.rows ?? []);
      setAcks(b.acknowledgments ?? []);
    }
    if (a) setAgents((a.rows ?? []).filter((x: Agent & { role: string }) => x.role === "AGENT"));
    if (t) setTemplates(t.rows ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function loadComments(b: Broadcast) {
    setCommentsFor(b);
    setCommentsLoading(true);
    const res = await fetch(`/api/broadcasts/comments?broadcastId=${b.id}`);
    if (res.ok) {
      const json = (await safeJson(res)) as { rows: Comment[] };
      setComments(json.rows ?? []);
    }
    setCommentsLoading(false);
  }

  async function upload(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", "BROADCAST");
    const res = await fetch("/api/upload", { method: "POST", body: fd });
    const json = (await safeJson(res)) as { url?: string; error?: string };
    if (res.ok && json.url) {
      setImageUrl(json.url);
      toast.success("Image attached");
    } else toast.error(json?.error ?? "Upload failed");
  }

  function openCreate(prefill?: Partial<typeof emptyForm>) {
    setEditId(null);
    setSchedAt("");
    setExpiryAt("");
    setForm({ ...emptyForm, ...prefill });
    setImageUrl(prefill && "imageUrl" in prefill ? ((prefill as { imageUrl?: string | null }).imageUrl ?? null) : null);
    setOpen(true);
  }

  /** Opens the create form pre-filled from an existing broadcast — nothing is
   *  published or written until the Admin reviews and presses the save button. */
  function duplicate(b: Broadcast) {
    setEditId(null);
    setForm({
      ...emptyForm,
      title: `${b.title} (copy)`,
      body: b.body,
      broadcastType: b.broadcastType ?? "dismissible_popup",
      type: (b.type as string) ?? b.broadcastType ?? "dismissible_popup",
      theme: (b.theme as string) ?? "royal_blue",
      labelBadge: ((b as any).labelBadge as string) ?? "ANNOUNCEMENT",
      audienceRole: b.audienceRole,
      targetUserId: b.targetUserId ?? "",
      requireAcknowledgment: b.requireAcknowledgment,
      audioUrl: b.audioUrl ?? "",
      videoUrl: b.videoUrl ?? "",
      displayFormat: b.displayFormat ?? "TEXT",
    });
    setImageUrl(b.imageUrl ?? null);
    setOpen(true);
  }

  function openEdit(b: Broadcast) {
    setEditId(b.id);
    setForm({
      ...emptyForm,
      title: b.title,
      body: b.body,
      broadcastType: b.broadcastType ?? "dismissible_popup",
      type: (b.type as string) ?? b.broadcastType ?? "dismissible_popup",
      theme: (b.theme as string) ?? "royal_blue",
      labelBadge: ((b as any).labelBadge as string) ?? "ANNOUNCEMENT",
      audienceRole: b.audienceRole,
      targetUserId: b.targetUserId ?? "",
      requireAcknowledgment: b.requireAcknowledgment,
      expiresInHours: "",
      audioUrl: b.audioUrl ?? "",
      videoUrl: b.videoUrl ?? "",
      displayFormat: b.displayFormat ?? "TEXT",
    });
    setImageUrl(b.imageUrl);
    setOpen(true);
  }

  async function save() {
    setBusy(true);
    const payload: Record<string, unknown> = {
      title: form.title,
      body: form.body,
      broadcastType: form.broadcastType,
      type: form.type,
      theme: form.theme,
      themeColor: form.theme,
      labelBadge: form.labelBadge,
      requireAcknowledgment: form.broadcastType === "strict_lock" || form.broadcastType === "management_lock",
      imageUrl,
      audioUrl: form.audioUrl || undefined,
      videoUrl: form.videoUrl || undefined,
      displayFormat: form.displayFormat,
      // Empty start = publish now; a future start stores the broadcast inactive
      // and the dispatcher flips it on at that moment.
      scheduledAt: schedAt ? new Date(schedAt).toISOString() : null,
      expiresAt: expiryAt ? new Date(expiryAt).toISOString() : null,
    };
    if (schedAt && expiryAt && new Date(expiryAt).getTime() <= new Date(schedAt).getTime()) {
      toast.error("Expiry must be later than the start date & time");
      setBusy(false);
      return;
    }
    const res = editId
      ? await fetch("/api/broadcasts", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: editId, ...payload }),
        })
      : await fetch("/api/broadcasts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            audienceRole: form.audienceRole,
            targetUserId: form.targetUserId || undefined,
            expiresInHours: form.expiresInHours ? Number(form.expiresInHours) : undefined,
          }),
        });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success(editId ? "Broadcast updated" : "Broadcast sent");
      setOpen(false);
      setForm(emptyForm);
      setImageUrl(null);
      setEditId(null);
      await load();
    } else toast.error(json?.error ?? "Could not save");
    setBusy(false);
  }

  async function toggle(id: number, isActive: boolean) {
    const res = await fetch("/api/broadcasts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, isActive }),
    });
    if (res.ok) {
      toast.success(isActive ? "Broadcast activated" : "Broadcast disabled — no longer shown to agents");
      await load();
    } else toast.error("Update failed");
  }

  async function remove(id: number) {
    const res = await fetch(`/api/broadcasts?id=${id}`, { method: "DELETE" });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success("Broadcast deleted");
      await load();
    } else toast.error(json?.error ?? "Delete failed");
  }

  async function markBroadcastCompleted(id: number) {
    await changeBroadcastStatus(id, "completed");
  }

  async function changeBroadcastStatus(id: number, status: "scheduled" | "running" | "paused" | "completed") {
    const res = await fetch("/api/broadcasts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success(`Status updated to ${status}`);
      await load();
    } else toast.error(json?.error ?? "Could not update status");
  }

  /* ---------------- templates ---------------- */

  const TEMPLATE_MODE_OPTIONS = [
    { key: "SINGLE", label: "Single Broadcast", hint: "One message, sent or scheduled as-is." },
    { key: "MULTI_DATE", label: "Multi-Date Schedule", hint: "Several calendar slots inside one template." },
    { key: "DRIP", label: "Drip Sequence", hint: "Day-offset steps from a trigger date or join date." },
    { key: "WEEKLY", label: "Recurring Weekly", hint: "Repeats on chosen weekdays at a set time." },
  ] as const;

  function openTplCreate() {
    setTplEditId(null);
    setTplForm(emptyTpl);
    setTplSteps([]);
    setTplOpen(true);
  }

  function openTplEdit(t: Template) {
    setTplEditId(t.id);
    setTplForm({
      title: t.title,
      body: t.body,
      kind: t.kind,
      imageUrl: t.imageUrl ?? "",
      audioUrl: t.audioUrl ?? "",
      videoUrl: t.videoUrl ?? "",
      displayFormat: t.displayFormat ?? "TEXT",
      mode: t.mode ?? "SINGLE",
      theme: (t as any).theme ?? "royal_blue",
      type: (t as any).type ?? (t.kind === "BANNER" ? "site_banner" : "dismissible_popup"),
    } as any);
    // Load the saved jsonb steps back into the builder.
    setTplSteps(
      (Array.isArray(t.steps) ? t.steps : []).map((st) => ({
        ...emptyTplStep(Number(st.dayOffset ?? 0)),
        title: st.title ?? "",
        body: st.body ?? "",
        dayOffset: String(st.dayOffset ?? 0),
        timeOfDay: st.timeOfDay ?? "10:00",
        weekdays: String(st.weekdays ?? "1")
          .split(",")
          .map((d) => Number(d.trim()))
          .filter((d) => d >= 1 && d <= 7),
        media: {
          displayFormat: st.displayFormat ?? "TEXT",
          imageUrl: st.imageUrl ?? "",
          audioUrl: st.audioUrl ?? "",
          videoUrl: st.videoUrl ?? "",
        },
      })),
    );
    setTplOpen(true);
  }

  /** Builder rows -> the jsonb shape the API validates and stores. */
  function serializeTplSteps() {
    if (tplForm.mode === "SINGLE") return [];
    return tplSteps
      .filter((st) => st.title.trim() && st.body.trim())
      .map((st) => ({
        title: st.title.trim(),
        body: st.body.trim(),
        dayOffset: Number(st.dayOffset) || 0,
        timeOfDay: st.timeOfDay || "10:00",
        weekdays: tplForm.mode === "WEEKLY" ? st.weekdays.join(",") : null,
        displayFormat: st.media.displayFormat,
        imageUrl: st.media.imageUrl || null,
        audioUrl: st.media.audioUrl || null,
        videoUrl: st.media.videoUrl || null,
      }));
  }

  async function saveTemplate() {
    if (tplForm.mode !== "SINGLE" && serializeTplSteps().length === 0) {
      toast.error("Add at least one step with a title and message, or switch the mode to Single Broadcast");
      return;
    }
    setBusy(true);
    const res = tplEditId
      ? await fetch("/api/broadcasts/templates", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: tplEditId, ...tplForm, steps: serializeTplSteps() }),
        })
      : await fetch("/api/broadcasts/templates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...tplForm, steps: serializeTplSteps() }),
        });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success(tplEditId ? "Template updated" : "Template saved");
      setTplOpen(false);
      setTplForm(emptyTpl);
      setTplEditId(null);
      await load();
    } else toast.error(json?.error ?? "Could not save template");
    setBusy(false);
  }

  async function removeTemplate(id: number) {
    const res = await fetch(`/api/broadcasts/templates?id=${id}`, { method: "DELETE" });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success("Template deleted");
      await load();
    } else toast.error(json?.error ?? "Delete failed (Admin only)");
  }

  /**
   * "Use in Broadcast" — opens the Start Date & Time popup instead of silently
   * prefilling the other tab, so the Admin always chooses when it goes live.
   * Single templates publish straight into `broadcasts`; multi-step templates are
   * handed to the scheduler with their ready-made slots.
   */
  /** Templates for the open tab. Anything saved before `mode` existed is SINGLE. */
  const visibleTemplates = templates.filter((t) => (t.mode ?? "SINGLE") === tplMode);

  /** "Use in broadcast" → switch to Scheduled & Drip and pre-fill the form. */
  function useInBroadcast(t: Template) {
    setPrefillTpl(t);
    setPrefillNonce((n) => n + 1);
    setTab("scheduled");
  }


  function templateSteps(t: Template): TemplateStep[] {
    return Array.isArray(t.steps) ? t.steps : [];
  }

  async function submitUse() {
    if (!useTpl) return;
    if (!useTitle.trim()) return toast.error("Title is required");
    if (!useBody.trim()) return toast.error("Message is required");
    if (!useStart) return toast.error("Choose a Start Date & Time");
    const start = new Date(useStart);
    if (Number.isNaN(start.getTime())) return toast.error("Start Date & Time is not valid");
    const expiry = useExpiry ? new Date(useExpiry) : null;
    if (expiry && Number.isNaN(expiry.getTime())) return toast.error("Expiry Date & Time is not valid");
    if (expiry && expiry.getTime() <= start.getTime()) return toast.error("Expiry must be later than the start time");

    setUseBusy(true);
    try {
      const steps = templateSteps(useTpl);
      const multi = steps.length > 0;
      const res = multi
        ? await fetch("/api/broadcasts/schedule", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: useTpl.mode === "WEEKLY" ? "recurring" : useTpl.mode === "DRIP" ? "drip" : "scheduled",
              name: useTitle.trim() || useTpl.title,
              audienceRole: "AGENT",
              broadcastType: useType,
              trigger: "campaign_start",
              startDate: start.toISOString(),
              displayFormat: useMedia.displayFormat,
              imageUrl: useMedia.imageUrl || null,
              audioUrl: useMedia.audioUrl || null,
              videoUrl: useMedia.videoUrl || null,
              // Weekly templates carry their own weekdays; date/drip modes derive
              // each slot from the chosen start time plus its day offset.
              ...(useTpl.mode === "WEEKLY"
                ? {
                    steps: steps.map((st) => ({
                      title: st.title ?? useTpl.title,
                      body: st.body ?? useTpl.body,
                      weekdays: st.weekdays ?? "1",
                      timeOfDay: st.timeOfDay ?? "10:00",
                      displayFormat: st.displayFormat ?? useMedia.displayFormat,
                      imageUrl: st.imageUrl ?? null,
                      audioUrl: st.audioUrl ?? null,
                      videoUrl: st.videoUrl ?? null,
                    })),
                  }
                : {
                    slots: steps.map((st) => {
                      const d = new Date(start.getTime() + (Number(st.dayOffset) || 0) * 86_400_000);
                      const [hh, mm] = (st.timeOfDay ?? "10:00").split(":").map((n) => Number(n) || 0);
                      d.setHours(hh ?? 10, mm ?? 0, 0, 0);
                      return {
                        title: st.title ?? useTpl.title,
                        body: st.body ?? useTpl.body,
                        runAt: d.toISOString(),
                        displayFormat: st.displayFormat ?? useMedia.displayFormat,
                        imageUrl: st.imageUrl ?? null,
                        audioUrl: st.audioUrl ?? null,
                        videoUrl: st.videoUrl ?? null,
                      };
                    }),
                  }),
            }),
          })
        : await fetch("/api/broadcasts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: useTitle.trim() || useTpl.title,
              body: useBody.trim() || useTpl.body,
              kind: useType === "site_banner" ? "BANNER" : "POPUP",
              broadcastType: useType,
              audienceRole: "AGENT",
              // Media comes from useMedia, which is pre-filled from the template
              // when the popup opens, so the Admin can override it here.
              scheduledAt: start.toISOString(),
              expiresAt: expiry ? expiry.toISOString() : null,
              displayFormat: useMedia.displayFormat,
              imageUrl: useMedia.imageUrl || null,
              audioUrl: useMedia.audioUrl || null,
              videoUrl: useMedia.videoUrl || null,
            }),
          });
      const json = (await safeJson(res)) as { error?: string; broadcast?: { id: number }; steps?: number };
      if (!res.ok) throw new Error(json?.error ?? `Publish failed (${res.status})`);
      toast.success(
        multi
          ? `Scheduled "${useTpl.title}" with ${json.steps ?? steps.length} step(s) — see the Scheduled & Drip Queue`
          : `Scheduled "${useTpl.title}" for ${start.toLocaleString("en-IN")}`,
      );
      setUseTpl(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Publish failed");
    } finally {
      setUseBusy(false);
    }
  }

  const acksFor = (id: number) => acks.filter((a) => a.broadcastId === id);
  const mandatoryCount = rows.filter((r) => r.requireAcknowledgment && r.isActive).length;
  const activeCount = rows.filter((r) => r.isActive).length;

  return (
    <div className="space-y-3 p-3 sm:p-4 lg:p-6">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat label="Total broadcasts" value={num(rows.length)} hint="all time" className="p-4" />
        <Stat label="Active now" value={num(activeCount)} tone="success" hint="stay live until disabled" className="p-4" />
        <Stat label="Mandatory popups live" value={num(mandatoryCount)} tone="warn" hint="lock the agent screen" className="p-4" />
        <Stat label="Templates" value={num(templates.length)} tone="info" hint="pre-made + custom" className="p-4" />
      </div>

      {/* ---------- segmented tabs ---------- */}
      <div role="tablist" aria-label="Banners and popups views" className="rounded-2xl bg-slate-100 p-1.5">
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-3">
          {(
            [
              { key: "broadcasts", label: "Broadcasts", icon: Megaphone },
              { key: "templates", label: "Templates", icon: FileText },
              { key: "scheduled", label: "Scheduled & Drip", icon: CalendarClock },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                "flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition",
                tab === t.key ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-900",
              )}
            >
              <t.icon className="h-4 w-4" /> {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "broadcasts" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <Megaphone className="h-3.5 w-3.5" /> Banners &amp; Popups
            </p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void load()} className="h-9 rounded-xl border-slate-300" aria-label="Refresh">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
              </Button>
              <Button size="sm" onClick={() => openCreate()} className="h-9 gap-1.5 rounded-xl bg-blue-700 text-white shadow-sm hover:bg-blue-800">
                <Plus className="h-4 w-4" /> New broadcast
              </Button>
            </div>
          </div>
          <div className="p-3 sm:p-4">
          {(() => {
            const nowMs = Date.now();
            const norm = (b: Broadcast) => String((b as any).status ?? (b.isActive ? "active" : "scheduled")).toLowerCase();
            const isExpired = (b: Broadcast) => Boolean(b.expiresAt && new Date(b.expiresAt).getTime() <= nowMs);
            const isCompletedB = (b: Broadcast) => { const st = norm(b); return st === "completed" || st === "expired" || st === "sent" || isExpired(b); };
            const isPausedB = (b: Broadcast) => !isCompletedB(b) && norm(b) === "paused";
            const isRunningB = (b: Broadcast) => { const st = norm(b); return !isCompletedB(b) && !isPausedB(b) && (st === "running" || st === "active" || st === "sending" || (b.isActive === true && !["paused","completed","expired","draft","scheduled"].includes(st))); };
            const isScheduledB = (b: Broadcast) => { const st = norm(b); return !isCompletedB(b) && !isPausedB(b) && !isRunningB(b) && (st === "scheduled" || (!b.isActive && st !== "draft")); };
            const scheduledRows = rows.filter(isScheduledB);
            const runningRows = rows.filter(isRunningB);
            const pausedRows = rows.filter(isPausedB);
            const completedRows = rows.filter(isCompletedB);
            const visibleRows = broadcastTab === "scheduled" ? scheduledRows : broadcastTab === "running" ? runningRows : broadcastTab === "paused" ? pausedRows : completedRows;
            return (
              <>
                <div className="mb-4 flex overflow-x-auto no-scrollbar">
                  <div className="inline-flex min-w-max items-center gap-1 rounded-xl bg-slate-100 p-1">
                    {([
                      ["scheduled", `Scheduled (${scheduledRows.length})`],
                      ["running", `Running Broadcasts (${runningRows.length})`],
                      ["paused", `Paused (${pausedRows.length})`],
                      ["completed", `Completed Broadcasts (${completedRows.length})`],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setBroadcastTab(key)}
                        className={cn(
                          "min-h-[40px] whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition",
                          broadcastTab === key ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-900",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {visibleRows.length === 0 && !loading ? (
                  <EmptyState
                    title={broadcastTab === "scheduled" ? "No scheduled broadcasts" : broadcastTab === "running" ? "No running broadcasts" : broadcastTab === "paused" ? "No paused broadcasts" : "No completed broadcasts"}
                    hint={broadcastTab === "completed" ? "Expired or completed broadcasts will appear here." : broadcastTab === "paused" ? "Paused broadcasts will appear here." : "Create or schedule a broadcast to see it here."}
                    icon="📢"
                  />
                ) : null}

                <div className="space-y-2">
                  {visibleRows.map((b) => {
              const acksN = acksFor(b.id).length;
              const pct = b.audienceCount ? Math.round((acksN / b.audienceCount) * 100) : 0;
              return (
                <div key={b.id} className={cn("rounded-2xl border border-slate-200 bg-white p-4 shadow-sm", !b.isActive && "opacity-60")}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-extrabold text-slate-900">
                        <span className="truncate">{b.title}</span>
                        {(() => {
                          const t = typePill(b.broadcastType);
                          return <SoftPill tone={t.tone}>{t.label}</SoftPill>;
                        })()}
                        {!b.isActive ? <SoftPill tone="slate">Disabled</SoftPill> : <SoftPill tone="green">Active</SoftPill>}
                        {b.requireAcknowledgment ? <SoftPill tone="amber">ACK required</SoftPill> : null}
                        <FormatChips item={b} />
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{b.body}</p>
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        {b.createdByName ?? "Management"} · {timeAgo(b.createdAt)} · to{" "}
                        <strong>
                          {b.audienceRole === "ALL" ? "everyone" : b.audienceRole}
                          {b.targetUserId ? " (targeted agent)" : ""}
                        </strong>
                      </p>
                      {b.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={b.imageUrl} alt="" className="mt-1.5 h-16 w-24 rounded-lg border object-cover" />
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <div className="text-right">
                        <p className="text-[10px] text-muted-foreground">
                          <Eye className="mr-1 inline h-3 w-3" />
                          {acksN}/{b.audienceCount} acknowledged
                        </p>
                        <div className="mt-0.5 h-1.5 w-24 overflow-hidden rounded-full bg-slate-200">
                          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="mt-0.5 text-[10px] font-bold text-emerald-700">{pct}%</p>
                      </div>
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <select
                          className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700"
                          value={(() => { const st = String((b as any).status ?? (b.isActive ? "running" : "scheduled")).toLowerCase(); if (st === "active" || st === "sending") return "running"; if (st === "expired" || st === "sent") return "completed"; if (st === "paused") return "paused"; if (st === "scheduled") return "scheduled"; if (st === "completed") return "completed"; return b.isActive ? "running" : "scheduled"; })()}
                          onChange={(e) => void changeBroadcastStatus(b.id, e.target.value as any)}
                          aria-label="Change status"
                        >
                          <option value="scheduled">Scheduled</option>
                          <option value="running">Running</option>
                          <option value="paused">Paused</option>
                          <option value="completed">Completed</option>
                        </select>
                        <Button
                          size="xs"
                          variant="outline"
                          className="h-8 gap-1.5 rounded-lg border-slate-300"
                          title="Preview exactly what agents see"
                          onClick={() =>
                            setLivePreview({
                              id: b.id,
                              title: b.title,
                              body: b.body,
                              imageUrl: b.imageUrl,
                              audioUrl: b.audioUrl,
                              videoUrl: b.videoUrl,
                              kind: b.kind,
                              broadcastType: b.broadcastType as never,
                              requireAcknowledgment: b.requireAcknowledgment,
                              createdAt: b.createdAt,
                              theme: (b as any).theme,
                            } as any)
                          }
                        >
                          <Eye className="h-3.5 w-3.5" /> View
                        </Button>
                        <Button size="xs" variant="outline" className="h-8 gap-1.5 rounded-lg border-slate-300" onClick={() => void loadComments(b)}>
                          <MessageSquareText className="h-3.5 w-3.5" /> Comments
                        </Button>
                        <Button size="xs" variant="outline" className="h-8 gap-1.5 rounded-lg border-slate-300" onClick={() => setDetail(b)}>
                          History
                        </Button>
                        <Button size="xs" variant="outline" className="h-8 w-8 rounded-lg border-slate-300 p-0" aria-label="Edit broadcast" onClick={() => openEdit(b)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="xs" variant="outline" className="h-8 gap-1.5 rounded-lg border-slate-300 px-2" aria-label="Clone / Reschedule" title="Clone / Reschedule" onClick={() => duplicate(b)}>
                          <Copy className="h-3.5 w-3.5" /> {b.expiresAt && new Date(b.expiresAt).getTime() <= Date.now() ? "Clone/Reschedule" : "Clone"}
                        </Button>
                        {b.isActive && !(b.expiresAt && new Date(b.expiresAt).getTime() <= Date.now()) ? (
                          <Button size="xs" variant="outline" className="h-8 gap-1.5 rounded-lg border-emerald-300 px-2 text-emerald-700 hover:bg-emerald-50" title="Mark as Completed" onClick={() => void markBroadcastCompleted(b.id)}>
                            <CheckCircle2 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Completed</span>
                          </Button>
                        ) : null}
                        <Button size="xs" variant="outline" className="h-8 w-8 rounded-lg border-slate-300 p-0" aria-label={b.isActive ? "Disable broadcast" : "Enable broadcast"} title={b.isActive ? "Disable" : "Enable"} onClick={() => void toggle(b.id, !b.isActive)}>
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="xs" variant="ghost" className="h-8 w-8 rounded-lg p-0 text-rose-600" aria-label="Delete broadcast" onClick={() => void remove(b.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
                </div>
              </>
            );
          })()}
          </div>
        </div>
      ) : tab === "templates" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
            <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700">
              <FileText className="h-4 w-4 text-slate-500" /> BROADCAST TEMPLATES
            </p>
            <Button size="sm" onClick={openTplCreate} className="h-10 gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">
              <Plus className="h-4 w-4" /> New template
            </Button>
          </div>
          <div className="p-3 sm:p-4">
          {/* ---- 4 mode pills ---- */}
          <div className="mb-4 flex overflow-x-auto no-scrollbar">
            <div className="inline-flex min-w-max items-center gap-1 rounded-xl bg-slate-100 p-1">
              {TEMPLATE_MODES.map((m) => {
                const n = templates.filter((t) => (t.mode ?? "SINGLE") === m.key).length;
                const active = tplMode === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTplMode(m.key)}
                    className={cn(
                      "whitespace-nowrap rounded-lg px-5 py-2.5 text-sm font-semibold transition",
                      active ? "bg-blue-600 text-white shadow-sm" : "text-slate-700 hover:bg-white/70 hover:text-slate-900",
                    )}
                  >
                    {m.label} ({n})
                  </button>
                );
              })}
            </div>
          </div>

          {visibleTemplates.length === 0 && !loading ? (
            <EmptyState
              title={`No ${TEMPLATE_MODES.find((m) => m.key === tplMode)?.label} templates`}
              hint="Switch tab, or save the current broadcast as a new template."
              icon="🗂️"
            />
          ) : null}
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {visibleTemplates.map((t) => (
              <div key={t.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-extrabold leading-snug text-slate-900">
                  <span className="flex-1">{tplEditId === t.id ? "(editing) " : ""}{t.title}</span>
                  <SoftPill tone={t.kind === "POPUP" ? "rose" : "blue"}>{t.kind}</SoftPill>
                  {Array.isArray(t.steps) && t.steps.length > 0 ? (
                    <SoftPill tone="slate">{t.steps.length} steps</SoftPill>
                  ) : (
                    <SoftPill tone="slate">1 step</SoftPill>
                  )}
                  <FormatChips item={t} />
                </p>
                <p className="mt-1.5 line-clamp-3 flex-1 whitespace-pre-wrap text-[11px] leading-snug text-muted-foreground">{t.body}</p>
                <p className="mt-1.5 text-[10px] text-muted-foreground">Updated {timeAgo(t.createdAt)}</p>
                <div className="mt-2.5 flex items-center gap-1.5">
                  <Button size="sm" className="h-9 flex-1 gap-1.5 rounded-xl bg-blue-700 text-white shadow-sm hover:bg-blue-800" onClick={() => useInBroadcast(t)}>
                    <CalendarClock className="h-4 w-4" /> Use in broadcast
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 gap-1.5 rounded-xl border-slate-300"
                    onClick={() =>
                      setLivePreview({
                        title: t.title,
                        body: t.body,
                        imageUrl: t.imageUrl,
                        audioUrl: t.audioUrl,
                        videoUrl: t.videoUrl ?? null,
                        kind: t.kind,
                        broadcastType: (t.kind === "BANNER" ? "site_banner" : "dismissible_popup") as never,
                        requireAcknowledgment: false,
                        createdAt: t.createdAt,
                        createdByName: "Template",
                        theme: (t as any).theme,
                      } as any)
                    }
                  >
                    <Eye className="h-4 w-4" /> View
                  </Button>
                  <Button size="sm" variant="outline" className="h-9 gap-1.5 rounded-xl border-slate-300" onClick={() => openTplEdit(t)}>
                    <Pencil className="h-4 w-4" /> Edit
                  </Button>
                  {user.role === "ADMIN" ? (
                    <Button size="sm" variant="ghost" className="h-9 w-9 rounded-xl p-0 text-rose-600" aria-label="Delete template" onClick={() => void removeTemplate(t.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          </div>
        </div>
      ) : (
        <BroadcastScheduler prefillTemplate={prefillTpl} prefillNonce={prefillNonce} />
      )}

      {/* ---------- Admin Live Preview: the exact agent-facing view, wrapped in Admin chrome ---------- */}
      {livePreview ? <AdminLivePreviewModal preview={livePreview} onClose={() => setLivePreview(null)} /> : null}

      {/* ---------- Use in Broadcast: Start Date & Time ---------- */}
      <Sheet
        open={Boolean(useTpl)}
        onOpenChange={(v) => !useBusy && !v && setUseTpl(null)}
        title="Use in Broadcast"
        description={useTpl ? `${useTpl.title} · ${TEMPLATE_MODES.find((m) => m.key === (useTpl.mode ?? "SINGLE"))?.label ?? "Single Broadcast"}` : ""}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[10px] text-muted-foreground">
              {useTpl && templateSteps(useTpl).length > 0
                ? `${templateSteps(useTpl).length} slot(s) will be created in the scheduler`
                : "Publishes straight into live broadcasts"}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" disabled={useBusy} onClick={() => setUseTpl(null)}>
                Cancel
              </Button>
              <Button size="sm" disabled={useBusy || !useStart || !useTitle.trim() || !useBody.trim()} onClick={() => void submitUse()}>
                {useBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Megaphone className="h-3.5 w-3.5" />}
                Schedule broadcast
              </Button>
            </div>
          </div>
        }
      >
        {useTpl ? (
          <div className="space-y-3 p-4">
            {/* ---- Type * (Display Style) ---- */}
            <div className="space-y-1">
              <Label htmlFor="use-type">
                Type <span className="text-rose-600">*</span> (Display Style)
              </Label>
              <NativeSelect id="use-type" value={useType} disabled={useBusy} onChange={(e) => setUseType(e.target.value)}>
                {BROADCAST_DISPLAY_STYLES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </div>

            {/* ---- editable title / message, pre-filled from the template ---- */}
            <div className="space-y-1">
              <Label htmlFor="use-title">Title *</Label>
              <Input id="use-title" value={useTitle} disabled={useBusy} onChange={(e) => setUseTitle(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="use-body">Message *</Label>
              <Textarea id="use-body" rows={3} value={useBody} disabled={useBusy} onChange={(e) => setUseBody(e.target.value)} />
            </div>

            {/* live preview of exactly what agents will see */}
            <div className="overflow-hidden rounded-xl border">
              <div className="bg-gradient-to-r from-blue-600 to-violet-600 px-3 py-2 text-white">
                <p className="text-[9px] font-bold uppercase tracking-widest text-white/80">
                  Preview · {BROADCAST_DISPLAY_STYLES.find((o) => o.value === useType)?.label.split(" — ")[0]}
                </p>
                <p className="text-sm font-extrabold leading-tight">{useTitle.trim() || useTpl.title}</p>
              </div>
              <p className="max-h-28 overflow-y-auto whitespace-pre-wrap px-3 py-2 text-[11px] leading-relaxed text-slate-700 thin-scroll">
                {useBody.trim() || useTpl.body}
              </p>
            </div>

            {templateSteps(useTpl).length > 0 ? (
              <div className="space-y-1 rounded-lg border bg-slate-50 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Ready-made {useTpl.mode === "WEEKLY" ? "weekly" : "day-offset"} slots
                </p>
                {templateSteps(useTpl).map((st, i) => (
                  <p key={i} className="text-[11px] text-slate-700">
                    <strong>
                      {useTpl.mode === "WEEKLY"
                        ? `Weekday${st.weekdays ? `s ${st.weekdays}` : ""} @ ${st.timeOfDay ?? "10:00"}`
                        : `Day ${st.dayOffset ?? 0} @ ${st.timeOfDay ?? "10:00"}`}
                    </strong>{" "}
                    — {st.title}
                  </p>
                ))}
              </div>
            ) : null}

            <MediaFields value={useMedia} onChange={setUseMedia} uploadKind="BROADCAST_TEMPLATE" />

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="use-start">
                  Start Date &amp; Time <span className="text-[9px] text-muted-foreground">IST</span> *
                </Label>
                <Input id="use-start" type="datetime-local" value={useStart} disabled={useBusy} onChange={(e) => setUseStart(e.target.value)} />
                <p className="text-[10px] leading-snug text-muted-foreground">
                  {templateSteps(useTpl).length > 0
                    ? "Campaign start — each slot is offset from this moment."
                    : "The broadcast stays inactive until this time, then goes live automatically."}
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="use-expiry">
                  Expiry / End Date &amp; Time <span className="text-[9px] text-muted-foreground">IST · optional</span>
                </Label>
                <Input id="use-expiry" type="datetime-local" value={useExpiry} disabled={useBusy} onChange={(e) => setUseExpiry(e.target.value)} />
                <p className="text-[10px] leading-snug text-muted-foreground">Single broadcasts stop showing after this.</p>
              </div>
            </div>
          </div>
        ) : null}
      </Sheet>

      {/* ---------- create / edit broadcast sheet ---------- */}
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title={editId ? "Edit Broadcast" : "New Broadcast"}
        description="Strict lock forces acknowledgement; management lock also opens private comments; dismissible popups include a Close button; site banners persist on every page. All stay active until you disable them."
        footer={
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" className="min-w-[96px] flex-1" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              className="min-w-[96px] flex-1 gap-1.5"
              onClick={() =>
                setLivePreview({
                  title: form.title || "Broadcast title",
                  body: form.body || "Broadcast message",
                  imageUrl: imageUrl,
                  audioUrl: form.audioUrl || null,
                  videoUrl: form.videoUrl || null,
                  kind: form.broadcastType === "site_banner" ? "BANNER" : "POPUP",
                  broadcastType: form.broadcastType as never,
                  requireAcknowledgment: form.broadcastType === "strict_lock" || form.broadcastType === "management_lock",
                  createdAt: new Date().toISOString(),
                  createdByName: "Management",
                  theme: form.theme,
                } as any)
              }
            >
              <Eye className="h-4 w-4" /> View
            </Button>
            <Button className="min-w-[140px] flex-1" disabled={busy || form.title.trim().length < 3 || form.body.trim().length < 3} onClick={() => void save()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Megaphone className="h-4 w-4" />}
              {editId ? "Save changes" : "Send broadcast"}
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          <div className="space-y-1">
            <Label>Load / Choose Template</Label>
            <NativeSelect
              defaultValue=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (v.startsWith("preset:")) {
                  const p = BROADCAST_PRESETS.find((x) => x.key === v.slice("preset:".length));
                  if (!p) return;
                  const typeOpt = resolveTypeOption(p.type);
                  setForm((f) => ({
                    ...f,
                    title: p.title,
                    body: p.body,
                    theme: resolveThemeValue(p.theme),
                    type: typeOpt.value,
                    broadcastType: typeOpt.broadcastType,
                    displayFormat: p.displayFormat,
                  }));
                  return;
                }
                const t = templates.find((x) => String(x.id) === v);
                if (!t) return;
                const typeOpt = resolveTypeOption((t as any).type || (t.kind === "BANNER" ? "site_banner" : "dismissible_popup"));
                setForm((f) => ({
                  ...f,
                  title: t.title,
                  body: t.body,
                  theme: resolveThemeValue((t as any).theme),
                  type: typeOpt.value,
                  broadcastType: typeOpt.broadcastType,
                  displayFormat: t.displayFormat ?? "TEXT",
                  audioUrl: t.audioUrl ?? "",
                  videoUrl: t.videoUrl ?? "",
                }));
                setImageUrl(t.imageUrl ?? null);
              }}
            >
              <option value="">— Choose a template to auto-fill —</option>
              {templates.length > 0 ? (
                <optgroup label="Saved Templates">
                  {templates.map((t) => (
                    <option key={t.id} value={String(t.id)}>{t.title}</option>
                  ))}
                </optgroup>
              ) : null}
              {["Maintenance","Holiday","Greeting","Target & Slab Push","KYC & Compliance","Speed-to-Lead","QA & Call Hygiene","Payout & Commission","Weekend Prep","Urgent Policy","Performance & Earnings"].map((cat) => {
                const items = BROADCAST_PRESETS.filter((p) => p.category === cat);
                if (items.length === 0) return null;
                return (
                  <optgroup key={cat} label={`Preset · ${cat}`}>
                    {items.map((p) => (
                      <option key={p.key} value={`preset:${p.key}`}>{p.title}</option>
                    ))}
                  </optgroup>
                );
              })}
            </NativeSelect>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Theme / Color</Label>
              <div className="flex items-center gap-2">
                <span className="h-8 w-8 shrink-0 rounded-lg border shadow-sm" style={{ background: (THEME_OPTIONS.find((t)=>t.value===form.theme)?.swatch ?? "#1d4ed8") }} />
                <NativeSelect value={form.theme} onChange={(e) => setForm({ ...form, theme: e.target.value })}>
                  {THEME_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className="space-y-1">
              <Label>Label / Badge</Label>
              <NativeSelect value={form.labelBadge} onChange={(e) => setForm({ ...form, labelBadge: e.target.value })}>
                {["ANNOUNCEMENT","UPDATE","NEW FEATURE","IMPORTANT ALERT","URGENT ACTION","REMINDER","MAINTENANCE","HOLIDAY NOTICE","GREETING","POLICY CHANGE","COMPLIANCE & KYC","TARGET & SLAB PUSH","CONTEST & BONUS","PAYOUT NOTICE","TRAINING SESSION","SPEED-TO-LEAD","QA & HYGIENE","WEEKEND PREP","CELEBRATION","SYSTEM NOTICE"].map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>Type * (Display Style)</Label>
              <NativeSelect
                value={form.type}
                onChange={(e) => {
                  const opt = resolveTypeOption(e.target.value);
                  setForm({ ...form, type: opt.value, broadcastType: opt.broadcastType });
                }}
              >
                {TYPE_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div className="space-y-1">
            <Label>Title *</Label>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Mandatory training at 4 PM" />
          </div>
          <div className="space-y-1">
            <Label>Message *</Label>
            <Textarea
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="All agents must join the compliance session. Acknowledge once you have read this."
            />
          </div>
          {!editId ? (
            <>
              <div className="space-y-1 sm:col-span-2">
                <Label>Publish</Label>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="xs"
                    variant={schedAt ? "outline" : "secondary"}
                    onClick={() => {
                      setSchedAt("");
                      setExpiryAt("");
                    }}
                  >
                    Now (publish immediately)
                  </Button>
                  <span className="self-center text-[10px] text-muted-foreground">or pick a date &amp; time below</span>
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="bc-start">
                  Start Date &amp; Time <span className="text-[9px] text-muted-foreground">IST</span>
                </Label>
                <Input id="bc-start" type="datetime-local" value={schedAt} onChange={(e) => setSchedAt(e.target.value)} />
                <p className="text-[10px] leading-snug text-muted-foreground">
                  {schedAt ? "Stored as scheduled_at — inactive until this moment, then goes live automatically." : "Blank = publish now."}
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="bc-expiry">
                  End / Expiry Date &amp; Time <span className="text-[9px] text-muted-foreground">IST · optional</span>
                </Label>
                <Input id="bc-expiry" type="datetime-local" value={expiryAt} onChange={(e) => setExpiryAt(e.target.value)} />
                <p className="text-[10px] leading-snug text-muted-foreground">Stored as expires_at — stops showing after this.</p>
              </div>
              <div className="space-y-1">
                <Label>Audience *</Label>
                <NativeSelect value={form.audienceRole} onChange={(e) => setForm({ ...form, audienceRole: e.target.value, targetUserId: "" })}>
                  <option value="AGENT">All Agents</option>
                  <option value="ALL">Everyone</option>
                  <option value="MANAGER">Managers</option>
                  <option value="HR">HR</option>
                </NativeSelect>
              </div>
              {form.audienceRole !== "ALL" ? (
                <div className="space-y-1">
                  <Label>…or target a single agent</Label>
                  <NativeSelect value={form.targetUserId} onChange={(e) => setForm({ ...form, targetUserId: e.target.value })}>
                    <option value="">Entire {form.audienceRole.toLowerCase()} audience</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              ) : null}
            </>
          ) : null}

          {/* display formats */}
          <div className="rounded-xl border bg-slate-50 p-2.5">
            <p className="flex items-center justify-between text-[11px] font-bold text-slate-600">
              Display formats
              <FormatChips item={{ imageUrl, audioUrl: form.audioUrl || null }} />
            </p>
            <div className="mt-2 space-y-2">
              <div className="space-y-1">
                <Label>Image (optional)</Label>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void upload(f);
                  }}
                />
                <Button variant="outline" className="w-full" onClick={() => fileRef.current?.click()}>
                  <ImagePlus className="h-4 w-4" /> {imageUrl ? "Attached — replace" : "Attach image"}
                </Button>
                {imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imageUrl} alt="" className="h-24 w-full rounded-lg border object-cover" />
                ) : null}
              </div>
              <div className="space-y-1">
                <Label>Audio URL (optional)</Label>
                <Input
                  value={form.audioUrl}
                  onChange={(e) => setForm({ ...form, audioUrl: e.target.value })}
                  placeholder="https://…/announcement.mp3"
                />
              </div>
            </div>
          </div>

          {!editId ? (
            <div className="space-y-1">
              <Label>Expires after (hours, optional)</Label>
              <Input
                inputMode="numeric"
                value={form.expiresInHours}
                onChange={(e) => setForm({ ...form, expiresInHours: e.target.value.replace(/[^0-9]/g, "") })}
                placeholder="24"
              />
            </div>
          ) : null}
          <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-[10px] font-medium text-amber-800">
            Agents see active broadcasts in a popup with a Close button. Their comments stay private — visible only to
            them and management.
          </p>
        </div>
      </Sheet>

      {/* ---------- template create / edit ---------- */}
      <Sheet
        open={tplOpen}
        onOpenChange={setTplOpen}
        title={tplEditId ? "Edit Template" : "New Template"}
        description="Pre-made templates are editable too. Saved templates can be sent from the Broadcasts tab with one tap."
        footer={
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" className="min-w-[96px] flex-1" onClick={() => setTplOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              className="min-w-[96px] flex-1 gap-1.5"
              onClick={() =>
                setLivePreview({
                  title: tplForm.title || "Template title",
                  body: tplForm.body || "Template message",
                  imageUrl: tplForm.imageUrl || null,
                  audioUrl: tplForm.audioUrl || null,
                  videoUrl: tplForm.videoUrl || null,
                  kind: tplForm.kind,
                  broadcastType: (tplForm.kind === "BANNER" ? "site_banner" : "dismissible_popup") as never,
                  requireAcknowledgment: false,
                  createdAt: new Date().toISOString(),
                  createdByName: "Template preview",
                  theme: (tplForm as any).theme,
                } as any)
              }
            >
              <Eye className="h-4 w-4" /> View
            </Button>
            <Button className="min-w-[140px] flex-1" disabled={busy || tplForm.title.trim().length < 3 || tplForm.body.trim().length < 3} onClick={() => void saveTemplate()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              {tplEditId ? "Save changes" : "Save template"}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 p-4">
          <div className="space-y-1">
            <Label>Load / Choose Template</Label>
            <NativeSelect
              defaultValue=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (v.startsWith("preset:")) {
                  const p = BROADCAST_PRESETS.find((x) => x.key === v.slice("preset:".length));
                  if (!p) return;
                  const typeOpt = resolveTypeOption(p.type);
                  setTplForm((f) => ({
                    ...f,
                    title: p.title,
                    body: p.body,
                    kind: typeOpt.kind,
                    displayFormat: p.displayFormat,
                    mode: p.mode,
                    ...( { theme: resolveThemeValue(p.theme), type: typeOpt.value } as any ),
                  }));
                  return;
                }
                const t = templates.find((x) => String(x.id) === v);
                if (!t) return;
                setTplForm({
                  title: t.title,
                  body: t.body,
                  kind: t.kind,
                  imageUrl: t.imageUrl ?? "",
                  audioUrl: t.audioUrl ?? "",
                  videoUrl: t.videoUrl ?? "",
                  displayFormat: t.displayFormat ?? "TEXT",
                  mode: t.mode ?? "SINGLE",
                  theme: (t as any).theme ?? "royal_blue",
                  type: (t as any).type ?? (t.kind === "BANNER" ? "site_banner" : "dismissible_popup"),
                } as any);
              }}
            >
              <option value="">— Choose a template to auto-fill —</option>
              {templates.length > 0 ? (
                <optgroup label="Saved Templates">
                  {templates.map((t) => (
                    <option key={t.id} value={String(t.id)}>{t.title}</option>
                  ))}
                </optgroup>
              ) : null}
              {["Maintenance","Holiday","Greeting","Target & Slab Push","KYC & Compliance","Speed-to-Lead","QA & Call Hygiene","Payout & Commission","Weekend Prep","Urgent Policy","Performance & Earnings"].map((cat) => {
                const items = BROADCAST_PRESETS.filter((p) => p.category === cat);
                if (items.length === 0) return null;
                return (
                  <optgroup key={cat} label={`Preset · ${cat}`}>
                    {items.map((p) => (
                      <option key={p.key} value={`preset:${p.key}`}>{p.title}</option>
                    ))}
                  </optgroup>
                );
              })}
            </NativeSelect>
          </div>

          {/* ---- which tab this template belongs to ---- */}
          <div className="space-y-1">
            <Label>Template mode *</Label>
            <div className="flex flex-wrap gap-1">
              {TEMPLATE_MODE_OPTIONS.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => {
                    setTplForm({ ...tplForm, mode: m.key });
                    if (m.key !== "SINGLE" && tplSteps.length === 0) {
                      setTplSteps(m.key === "DRIP" ? [emptyTplStep(0), emptyTplStep(3), emptyTplStep(7)] : [emptyTplStep(0)]);
                    }
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    tplForm.mode === m.key ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-[10px] leading-snug text-muted-foreground">
              {TEMPLATE_MODE_OPTIONS.find((m) => m.key === tplForm.mode)?.hint}
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Theme</Label>
              <NativeSelect value={(tplForm as any).theme ?? "royal_blue"} onChange={(e) => setTplForm({ ...tplForm, ...( { theme: e.target.value } as any) })}>
                {THEME_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>Type * (Display Style)</Label>
              <NativeSelect
                value={(tplForm as any).type ?? (tplForm.kind === "BANNER" ? "site_banner" : "dismissible_popup")}
                onChange={(e) => {
                  const opt = resolveTypeOption(e.target.value);
                  setTplForm({ ...tplForm, kind: opt.kind, ...( { type: opt.value } as any) });
                }}
              >
                {TYPE_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </NativeSelect>
            </div>
          </div>

          <div className="space-y-1">
            <Label>Title *</Label>
            <Input value={tplForm.title} onChange={(e) => setTplForm({ ...tplForm, title: e.target.value })} placeholder="Weekly target kickoff" />
          </div>

          <div className="space-y-1">
            <Label>Message *</Label>
            <Textarea rows={3} value={tplForm.body} onChange={(e) => setTplForm({ ...tplForm, body: e.target.value })} />
          </div>

          {/* ---- standardized Display Format + media, replacing the raw URL boxes ---- */}
          <MediaFields
            value={{
              displayFormat: tplForm.displayFormat,
              imageUrl: tplForm.imageUrl,
              audioUrl: tplForm.audioUrl,
              videoUrl: tplForm.videoUrl,
            }}
            onChange={(media) => setTplForm({ ...tplForm, ...media })}
            uploadKind="BROADCAST_TEMPLATE"
          />

          {/* ---- multi-step builder ---- */}
          {tplForm.mode !== "SINGLE" ? (
            <div className="space-y-2 rounded-xl border bg-slate-50/60 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-700">
                  Steps ({tplSteps.length})
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setTplSteps((prev) => [
                      ...prev,
                      emptyTplStep(tplForm.mode === "DRIP" ? (Number(prev[prev.length - 1]?.dayOffset) || 0) + 3 : 0),
                    ])
                  }
                >
                  <Plus className="h-3 w-3" /> Add Step / Day
                </Button>
              </div>

              {tplSteps.length === 0 ? (
                <p className="py-2 text-center text-[11px] text-muted-foreground">
                  No steps yet — add the first one. A multi-step template loads into the scheduler as a whole campaign.
                </p>
              ) : null}

              {tplSteps.map((st, i) => (
                <div key={st.key} className="space-y-2 rounded-lg border bg-white p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold">
                      Step {i + 1}
                      {tplForm.mode === "DRIP" ? ` · Day ${st.dayOffset || 0}` : ""}
                    </p>
                    <div className="flex items-center gap-1">
                      <Button
                        size="xs"
                        variant="outline"
                        className="h-7 gap-1 rounded-lg border-slate-300 px-2 text-[11px]"
                        onClick={() =>
                          setLivePreview({
                            title: st.title || `Step ${i + 1}`,
                            body: st.body || tplForm.body || "Broadcast message",
                            imageUrl: st.media.imageUrl || null,
                            audioUrl: st.media.audioUrl || null,
                            videoUrl: st.media.videoUrl || null,
                            kind: tplForm.kind,
                            broadcastType: (tplForm.kind === "BANNER" ? "site_banner" : "dismissible_popup") as never,
                            requireAcknowledgment: false,
                            createdAt: new Date().toISOString(),
                            createdByName: "Template preview",
                            theme: (tplForm as any).theme,
                          } as any)
                        }
                      >
                        <Eye className="h-3 w-3" /> View
                      </Button>
                      <Button size="xs" variant="ghost" className="text-rose-600" onClick={() => setTplSteps((prev) => prev.filter((x) => x.key !== st.key))}>
                        <Trash2 className="h-3 w-3" /> Remove
                      </Button>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label>Step title *</Label>
                      <Input
                        value={st.title}
                        onChange={(e) => setTplSteps((prev) => prev.map((x) => (x.key === st.key ? { ...x, title: e.target.value } : x)))}
                        placeholder={tplForm.mode === "DRIP" ? "Day 0 — Welcome" : "Slot 1 — Teaser"}
                      />
                    </div>
                    {tplForm.mode === "DRIP" || tplForm.mode === "MULTI_DATE" ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label>{tplForm.mode === "DRIP" ? "Day offset" : "Day offset"}</Label>
                          <Input
                            inputMode="numeric"
                            value={st.dayOffset}
                            onChange={(e) =>
                              setTplSteps((prev) =>
                                prev.map((x) => (x.key === st.key ? { ...x, dayOffset: e.target.value.replace(/[^\d]/g, "") } : x)),
                              )
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Time (IST)</Label>
                          <Input
                            type="time"
                            value={st.timeOfDay}
                            onChange={(e) => setTplSteps((prev) => prev.map((x) => (x.key === st.key ? { ...x, timeOfDay: e.target.value } : x)))}
                          />
                        </div>
                      </div>
                    ) : null}
                    {tplForm.mode === "WEEKLY" ? (
                      <div className="space-y-1 sm:col-span-2">
                        <Label>Repeats on</Label>
                        <div className="flex flex-wrap items-center gap-1">
                          {[
                            { iso: 1, label: "Mon" },
                            { iso: 2, label: "Tue" },
                            { iso: 3, label: "Wed" },
                            { iso: 4, label: "Thu" },
                            { iso: 5, label: "Fri" },
                            { iso: 6, label: "Sat" },
                            { iso: 7, label: "Sun" },
                          ].map((d) => (
                            <button
                              key={d.iso}
                              type="button"
                              onClick={() =>
                                setTplSteps((prev) =>
                                  prev.map((x) =>
                                    x.key === st.key
                                      ? { ...x, weekdays: x.weekdays.includes(d.iso) ? x.weekdays.filter((w) => w !== d.iso) : [...x.weekdays, d.iso].sort() }
                                      : x,
                                  ),
                                )
                              }
                              className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${
                                st.weekdays.includes(d.iso) ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-500"
                              }`}
                            >
                              {d.label}
                            </button>
                          ))}
                          <Input
                            type="time"
                            className="ml-1 w-auto"
                            value={st.timeOfDay}
                            onChange={(e) => setTplSteps((prev) => prev.map((x) => (x.key === st.key ? { ...x, timeOfDay: e.target.value } : x)))}
                          />
                        </div>
                      </div>
                    ) : null}
                    <div className="space-y-1 sm:col-span-2">
                      <Label>Step message *</Label>
                      <Textarea
                        rows={2}
                        value={st.body}
                        onChange={(e) => setTplSteps((prev) => prev.map((x) => (x.key === st.key ? { ...x, body: e.target.value } : x)))}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <MediaFields
                        value={st.media}
                        onChange={(media) => setTplSteps((prev) => prev.map((x) => (x.key === st.key ? { ...x, media } : x)))}
                        uploadKind={`TEMPLATE_${tplForm.mode}`}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </Sheet>

      {/* ---------- private comments (management sees all) ---------- */}
      <Sheet
        open={Boolean(commentsFor)}
        onOpenChange={(v) => !v && setCommentsFor(null)}
        title={commentsFor ? `Comments · ${commentsFor.title}` : "Comments"}
        description="Private agent comments — only the authoring agent and management can see each comment."
      >
        {commentLoadingOrEmpty()}
      </Sheet>

      {/* ---------- acknowledgment history ---------- */}
      <Sheet
        open={Boolean(detail)}
        onOpenChange={(v) => !v && setDetail(null)}
        title={detail ? `Acknowledgments · ${detail.title}` : "History"}
        description="Complete response history with timestamps"
      >
        {detail ? (
          <div className="space-y-2">
            <div className="rounded-xl border p-2.5 text-xs">
              <p className="font-bold">{detail.body}</p>
              <p className="mt-1 text-[10px] text-muted-foreground">
                Sent {dateTime(detail.createdAt)} · {detail.audienceCount} recipient(s) · {acksFor(detail.id).length} responded
              </p>
            </div>
            {acksFor(detail.id).length === 0 ? (
              <EmptyState title="No acknowledgments yet" hint="Agents appear here as soon as they respond." icon="⏳" />
            ) : null}
            {acksFor(detail.id).map((a) => (
              <div key={`${a.broadcastId}-${a.userId}`} className="flex items-center justify-between gap-2 rounded-lg border p-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">
                    {a.userName} <span className="text-[10px] text-muted-foreground">({a.userRole})</span>
                  </p>
                  <p className="text-[10px] text-muted-foreground">{dateTime(a.acknowledgedAt)}</p>
                </div>
                <Badge variant="success">
                  <CheckCircle2 className="h-2.5 w-2.5" /> {a.response}
                </Badge>
              </div>
            ))}
            <p className="flex items-center gap-1 pt-1 text-[10px] text-muted-foreground">
              <Users className="h-3 w-3" /> Pending: {Math.max(0, detail.audienceCount - acksFor(detail.id).length)} agent(s)
            </p>
          </div>
        ) : null}
      </Sheet>
    </div>
  );

  function commentLoadingOrEmpty() {
    if (commentsLoading) {
      return (
        <div className="flex items-center justify-center py-8 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      );
    }
    if (comments.length === 0) {
      return <EmptyState title="No comments yet" hint="Private comments from agents appear here." icon="💬" />;
    }
    return (
      <div className="space-y-2">
        {comments.map((c) => (
          <div key={c.id} className="rounded-xl border p-2.5">
            <p className="text-xs text-slate-700">{c.body}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              <strong>{c.userName ?? "Agent"}</strong> · {dateTime(c.createdAt)}
            </p>
          </div>
        ))}
        <p className="flex items-center gap-1 pt-1 text-[10px] text-muted-foreground">
          <MessageSquareText className="h-3 w-3" /> Each comment is visible only to its author and management.
        </p>
      </div>
    );
  }
}
