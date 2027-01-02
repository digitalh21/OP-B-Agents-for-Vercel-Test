"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Copy,
  Eye,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Input, Label, NativeSelect, Textarea } from "@/components/ui/field";
import { cn, dateTime } from "@/lib/utils";
import { BROADCAST_DISPLAY_STYLES, isBroadcastDisplayStyle } from "@/lib/popup-presets";
import { BROADCAST_PRESETS, THEME_OPTIONS, TYPE_OPTIONS, resolveThemeValue, resolveTypeOption } from "@/lib/broadcast-presets";
import { type BroadcastPreviewInput } from "@/components/shared/broadcast-overlay";
import { AdminLivePreviewModal } from "@/components/shared/admin-live-preview";
import { MediaFields, type MediaValue } from "@/components/shared/media-fields";
import { safeJson } from "@/lib/safe-json";

/**
 * Broadcast scheduler — Multi-Date campaigns, Drip sequences and Weekly
 * recurring sends, all created from ONE form and persisted in live Supabase
 * (`broadcast_schedules` for the campaign, `broadcast_drip_steps` per slot).
 *
 * Deliberately always expanded: no collapsed panels or hidden accordions, so the
 * date/time pickers and the drip builder are impossible to miss.
 *
 * Times are collected as IST wall-clock values via `datetime-local` and sent as
 * ISO strings; the server stores TIMESTAMPTZ, so nothing depends on the browser
 * or server timezone.
 */

type Mode = "single" | "scheduled" | "drip" | "recurring";

const MODES: Array<{ key: Mode; label: string; hint: string }> = [
  { key: "single", label: "Single Broadcast", hint: "One message, sent now or at a chosen start date & time." },
  { key: "scheduled", label: "Multi-Date Schedule", hint: "Several calendar dates & times inside ONE campaign — e.g. teaser, check-in, final push." },
  { key: "drip", label: "Drip Sequence", hint: "Day-offset steps triggered by a new user joining or by the campaign start date." },
  { key: "recurring", label: "Recurring Weekly", hint: "Repeats on chosen weekdays at a set time — e.g. Monday targets, Friday training." },
];

const AUDIENCES = ["ALL", "AGENT", "MANAGER", "HR", "ADMIN"];
// Exact wording shared with the template editor and the Use-in-Broadcast popup.
const BROADCAST_TYPES = BROADCAST_DISPLAY_STYLES;
const WEEKDAYS = [
  { iso: 1, label: "Mon" },
  { iso: 2, label: "Tue" },
  { iso: 3, label: "Wed" },
  { iso: 4, label: "Thu" },
  { iso: 5, label: "Fri" },
  { iso: 6, label: "Sat" },
  { iso: 7, label: "Sun" },
];

type Slot = {
  key: string;
  title: string;
  body: string;
  runAt: string;
  expiresAt: string;
  dayOffset: string;
  timeOfDay: string;
  weekdays: number[];
  /** rich media for this individual slot */
  media: MediaValue;
};

const uid = () => Math.random().toString(36).slice(2, 9);

/** Local ISO string for `datetime-local` (no timezone suffix). */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function plusDays(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return toLocalInput(d);
}

const emptySlot = (dayOffset = 0): Slot => ({
  key: uid(),
  title: "",
  body: "",
  runAt: plusDays(0),
  expiresAt: "",
  dayOffset: String(dayOffset),
  timeOfDay: "10:00",
  weekdays: [1],
  media: { displayFormat: "TEXT", imageUrl: "", audioUrl: "", videoUrl: "" },
});

type Campaign = { id: number; name: string; mode: string; audienceRole: string; status: string; stepCount: number; createdAt: string | null };
type Step = {
  id: number;
  campaignId: string;
  campaignName: string;
  mode: string;
  stepIndex: number;
  dayOffset: number;
  runAt: string | null;
  weekdays: string | null;
  timeOfDay: string;
  title: string;
  body: string;
  audienceRole: string;
  displayFormat?: string | null;
  imageUrl?: string | null;
  audioUrl?: string | null;
  videoUrl?: string | null;
  status: string;
  sentAt: string | null;
  broadcastId: number | null;
  lastError: string | null;
  targetUserId?: string | null;
};

function statusTone(s: string): "success" | "warn" | "danger" | "muted" | "default" {
  if (s === "SENT") return "success";
  if (s === "SCHEDULED" || s === "ACTIVE_DRIP") return "default";
  if (s === "PAUSED") return "warn";
  if (s === "FAILED" || s === "CANCELLED") return "danger";
  return "muted";
}

export type BroadcastTemplatePrefill = {
  id: number;
  title: string;
  body: string;
  kind: string;
  mode?: string | null;
  displayFormat?: string | null;
  imageUrl?: string | null;
  audioUrl?: string | null;
  videoUrl?: string | null;
  steps?: Array<{
    title?: string;
    body?: string;
    dayOffset?: number;
    timeOfDay?: string;
    weekdays?: string;
    displayFormat?: string | null;
    imageUrl?: string | null;
    audioUrl?: string | null;
    videoUrl?: string | null;
  }> | null;
};

export function BroadcastScheduler({
  prefillTemplate,
  prefillNonce,
}: {
  prefillTemplate?: BroadcastTemplatePrefill | null;
  prefillNonce?: number;
}) {
  const [mode, setMode] = useState<Mode>("single");
  const [name, setName] = useState("");
  const [audience, setAudience] = useState("AGENT");
  const [broadcastType, setBroadcastType] = useState("dismissible_popup");
  const [uiType, setUiType] = useState("dismissible_popup");
  const [theme, setTheme] = useState("royal_blue");
  const [labelBadge, setLabelBadge] = useState("ANNOUNCEMENT");
  const [trigger, setTrigger] = useState<"campaign_start" | "user_join">("campaign_start");
  const [startDate, setStartDate] = useState(plusDays(0));
  const [slots, setSlots] = useState<Slot[]>([emptySlot(0)]);
  const [pickedTpl, setPickedTpl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Step | null>(null);
  /** "View" — renders the exact agent-facing popup/banner for a step. */
  const [preview, setPreview] = useState<BroadcastPreviewInput | null>(null);
  /** Queue tabs: Scheduled / Running / Paused / Completed */
  const [queueTab, setQueueTab] = useState<"scheduled" | "running" | "paused" | "completed">("scheduled");
  /** "Load / Choose Template" — templates for the currently open mode. */
  const [tpls, setTpls] = useState<Array<{ id: number; title: string; body: string; kind?: string; mode: string | null; displayFormat?: string | null; imageUrl?: string | null; audioUrl?: string | null; videoUrl?: string | null; theme?: string | null; type?: string | null; steps?: Array<{ title?: string; body?: string; dayOffset?: number; timeOfDay?: string; weekdays?: string; displayFormat?: string | null; imageUrl?: string | null; audioUrl?: string | null; videoUrl?: string | null }> | null }>>([]);
  const [draft, setDraft] = useState({ title: "", body: "", runAt: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/broadcasts/schedule", { cache: "no-store" });
      const json = (await safeJson(res)) as { campaigns?: Campaign[]; steps?: Step[]; counts?: Record<string, number>; error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Load failed (${res.status})`);
      setCampaigns(json.campaigns ?? []);
      // Templates for the "Load / Choose Template" picker. Fetched here so the
      // dropdown is populated in every mode without an extra round-trip on open.
      fetch("/api/broadcasts/templates", { cache: "no-store" })
        .then(async (r) => (r.ok ? await safeJson(r) : null))
        .then((tj: { rows?: typeof tpls } | null) => setTpls(tj?.rows ?? []))
        .catch(() => undefined);
      // Per-user onboarding child rows would flood the queue; show parents only.
      setSteps((json.steps ?? []).filter((s) => !s.targetUserId));
      setCounts(json.counts ?? {});
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the schedule queue");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);


  /** Which template tab feeds the currently open scheduler mode. */
  const TEMPLATE_MODE_FOR: Record<Mode, string> = {
    single: "SINGLE",
    scheduled: "MULTI_DATE",
    drip: "DRIP",
    recurring: "WEEKLY",
  };
  const modeTemplates = tpls.filter((t) => (t.mode ?? "SINGLE") === TEMPLATE_MODE_FOR[mode]);

  /** Fills the whole form — steps, offsets, weekdays and media — from a template. */
  function applyTemplateObject(t: BroadcastTemplatePrefill, targetMode: Mode) {
    setName(t.title);
    const resolved = resolveTypeOption((t as any).type || (t.kind === "BANNER" ? "site_banner" : "dismissible_popup"));
    setUiType(resolved.value);
    setBroadcastType(resolved.broadcastType);
    setTheme(resolveThemeValue((t as any).theme));
    const steps = Array.isArray(t.steps) && t.steps.length > 0 ? t.steps : null;
    if (steps) {
      setSlots(
        steps.map((st) => ({
          ...emptySlot(Number(st.dayOffset ?? 0)),
          title: st.title ?? "",
          body: st.body ?? "",
          timeOfDay: st.timeOfDay ?? "10:00",
          weekdays: String(st.weekdays ?? "1")
            .split(",")
            .map((d) => Number(d.trim()))
            .filter((d) => d >= 1 && d <= 7),
          dayOffset: String(st.dayOffset ?? 0),
          runAt: targetMode === "scheduled" ? plusDays(Number(st.dayOffset ?? 0)) : plusDays(0),
          media: {
            displayFormat: st.displayFormat ?? t.displayFormat ?? "TEXT",
            imageUrl: st.imageUrl ?? "",
            audioUrl: st.audioUrl ?? "",
            videoUrl: st.videoUrl ?? "",
          },
        })),
      );
    } else {
      setSlots([
        {
          ...emptySlot(0),
          title: t.title,
          body: t.body,
          media: {
            displayFormat: t.displayFormat ?? "TEXT",
            imageUrl: t.imageUrl ?? "",
            audioUrl: t.audioUrl ?? "",
            videoUrl: t.videoUrl ?? "",
          },
        },
      ]);
    }
    setPickedTpl(String(t.id));
  }

  function applyTemplate(id: string) {
    const t = tpls.find((x) => String(x.id) === id);
    if (!t) return;
    applyTemplateObject(t as BroadcastTemplatePrefill, mode);
    toast.success(`Loaded “${t.title}” — ${Array.isArray(t.steps) && t.steps.length > 0 ? t.steps.length : 1} step(s). Tweak anything, nothing is saved yet.`);
  }

  useEffect(() => {
    if (!prefillTemplate || !prefillNonce) return;
    const modeMap: Record<string, Mode> = { SINGLE: "single", MULTI_DATE: "scheduled", DRIP: "drip", WEEKLY: "recurring" };
    const targetMode = modeMap[(prefillTemplate.mode ?? "SINGLE").toUpperCase()] ?? "single";
    setMode(targetMode);
    applyTemplateObject(prefillTemplate, targetMode);
    toast.success(`Template loaded: ${prefillTemplate.title}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillNonce]);
  const needsDates = mode === "scheduled";
  const needsOffsets = mode === "drip";
  const needsWeekdays = mode === "recurring";

  function updateSlot(key: string, patch: Partial<Slot>) {
    setSlots((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  }
  function toggleWeekday(key: string, iso: number) {
    setSlots((prev) =>
      prev.map((s) =>
        s.key === key
          ? { ...s, weekdays: s.weekdays.includes(iso) ? s.weekdays.filter((d) => d !== iso) : [...s.weekdays, iso].sort() }
          : s,
      ),
    );
  }

  async function save() {
    const effectiveName = (name.trim() || (mode === "single" ? slots[0]?.title.trim() : "") || "").trim();
    if (!effectiveName) return toast.error(mode === "single" ? "Give the broadcast a title" : "Give the campaign a name");
    for (const [i, s] of slots.entries()) {
      if (!s.title.trim() || !s.body.trim()) return toast.error(`Step ${i + 1} needs both a title and a message`);
      if (needsDates && !s.runAt) return toast.error(`Step ${i + 1} needs a date & time`);
      if (needsWeekdays && s.weekdays.length === 0) return toast.error(`Step ${i + 1} needs at least one weekday`);
    }
    setBusy("save");
    try {
      const payload: Record<string, unknown> = {
        mode,
        name: effectiveName,
        audienceRole: audience,
        broadcastType,
        type: uiType,
        theme,
        themeColor: theme,
        labelBadge,
        trigger,
        startDate: trigger === "campaign_start" ? new Date(startDate).toISOString() : null,
      };
      if (mode === "single") {
        payload.title = slots[0]!.title;
        payload.bodyText = slots[0]!.body;
        payload.scheduledAt = slots[0]!.runAt ? new Date(slots[0]!.runAt).toISOString() : null;
        payload.expiresAt = slots[0]!.expiresAt ? new Date(slots[0]!.expiresAt).toISOString() : null;
        payload.displayFormat = slots[0]!.media.displayFormat;
        payload.imageUrl = slots[0]!.media.imageUrl || null;
        payload.audioUrl = slots[0]!.media.audioUrl || null;
        payload.videoUrl = slots[0]!.media.videoUrl || null;
      } else {
        const list = slots.map((s) => ({
          title: s.title,
          body: s.body,
          runAt: s.runAt ? new Date(s.runAt).toISOString() : null,
          dayOffset: Number(s.dayOffset) || 0,
          timeOfDay: s.timeOfDay,
          weekdays: needsWeekdays ? s.weekdays.join(",") : null,
          expiresAt: s.expiresAt ? new Date(s.expiresAt).toISOString() : null,
          displayFormat: s.media.displayFormat,
          imageUrl: s.media.imageUrl || null,
          audioUrl: s.media.audioUrl || null,
          videoUrl: s.media.videoUrl || null,
        }));
        if (mode === "scheduled") payload.slots = list;
        else payload.steps = list;
      }
      const res = await fetch("/api/broadcasts/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await safeJson(res)) as { error?: string; steps?: number };
      if (!res.ok) throw new Error(json?.error ?? `Save failed (${res.status})`);
      toast.success(`Campaign saved with ${json.steps ?? slots.length} step(s)`);
      setName("");
      setSlots([emptySlot(0)]);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  async function runDispatcher() {
    setBusy("dispatch");
    try {
      const res = await fetch("/api/cron/broadcast-dispatch", { method: "POST" });
      const json = (await safeJson(res)) as { error?: string; dispatched?: number; dripSends?: number; failed?: Array<{ reason: string }> };
      if (!res.ok) throw new Error(json?.error ?? `Dispatch failed (${res.status})`);
      toast.success(`Dispatched ${json.dispatched ?? 0} scheduled step(s), ${json.dripSends ?? 0} onboarding message(s)`);
      if (json.failed?.length) toast.warning(`${json.failed.length} failed — ${json.failed[0]!.reason}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Dispatch failed");
    } finally {
      setBusy(null);
    }
  }

  async function stepAction(step: Step, action: "pause" | "resume" | "delete") {
    setBusy(`step-${step.id}`);
    try {
      const res =
        action === "delete"
          ? await fetch(`/api/broadcasts/schedule?stepId=${step.id}`, { method: "DELETE" })
          : await fetch("/api/broadcasts/schedule", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ stepId: step.id, status: action === "pause" ? "PAUSED" : "SCHEDULED" }),
            });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Action failed (${res.status})`);
      toast.success(action === "delete" ? "Step deleted" : action === "pause" ? "Step paused" : "Step resumed");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  async function campaignAction(c: Campaign, status: "active" | "paused" | "cancelled" | "completed") {
    setBusy(`cmp-${c.id}`);
    try {
      const res =
        status === "cancelled"
          ? await fetch(`/api/broadcasts/schedule?campaignId=${c.id}`, { method: "DELETE" })
          : await fetch("/api/broadcasts/schedule", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ campaignId: c.id, status }),
            });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Action failed (${res.status})`);
      toast.success(status === "cancelled" ? "Campaign deleted" : status === "paused" ? "Campaign paused" : "Campaign resumed");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  async function saveEdit() {
    if (!editing) return;
    setBusy("edit");
    try {
      const res = await fetch("/api/broadcasts/schedule", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stepId: editing.id,
          title: draft.title,
          bodyText: draft.body,
          runAt: draft.runAt ? new Date(draft.runAt).toISOString() : undefined,
        }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Update failed (${res.status})`);
      toast.success("Step updated");
      setEditing(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* ================= builder ================= */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <CalendarClock className="h-3.5 w-3.5" /> Schedule a broadcast · multi-date &amp; drip
          </p>
        </div>
        <div className="p-3 sm:p-4">
        {/* ---- mode pills ---- */}
        <div className="mb-4 rounded-2xl bg-slate-100 p-1.5">
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-4">
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                aria-pressed={mode === m.key}
                onClick={() => {
                  setMode(m.key);
                  setSlots(m.key === "drip" ? [emptySlot(0), emptySlot(3), emptySlot(7)] : [emptySlot(0)]);
                }}
                className={cn(
                  "rounded-xl px-4 py-2.5 text-sm font-semibold transition",
                  mode === m.key ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-900",
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* ---- Template / Theme / Type ---- */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label>Load / Choose Template ({MODES.find((m) => m.key === mode)?.label ?? "Single"})</Label>
            <NativeSelect
              id="sched-template"
              value={pickedTpl}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (v.startsWith("preset:")) {
                  const p = BROADCAST_PRESETS.find((x) => x.key === v.slice("preset:".length));
                  if (!p) return;
                  const typeOpt = resolveTypeOption(p.type);
                  setUiType(typeOpt.value);
                  setBroadcastType(typeOpt.broadcastType);
                  setTheme(resolveThemeValue(p.theme));
                  setName(p.title);
                  setSlots([{ ...emptySlot(0), title: p.title, body: p.body, media: { displayFormat: p.displayFormat, imageUrl: "", audioUrl: "", videoUrl: "" } }]);
                  setPickedTpl(v);
                  toast.success(`Preset loaded: ${p.title}`);
                  return;
                }
                applyTemplate(v);
              }}
            >
              <option value="">— Choose a template to auto-fill —</option>
              {modeTemplates.length > 0 ? (
                <optgroup label={`Saved ${MODES.find((m) => m.key === mode)?.label ?? ""} Templates`}>
                  {modeTemplates.map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {t.title}
                      {Array.isArray(t.steps) && t.steps.length > 0 ? ` — ${t.steps.length} steps` : ""}
                    </option>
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
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label>Theme / Color</Label>
            <div className="flex items-center gap-2">
              <span className="h-8 w-8 shrink-0 rounded-lg border shadow-sm" style={{ background: (THEME_OPTIONS.find((t)=>t.value===theme)?.swatch ?? "#1d4ed8") }} />
              <NativeSelect value={theme} onChange={(e) => setTheme(e.target.value)}>
                {THEME_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div className="space-y-1">
            <Label>Label / Badge</Label>
            <NativeSelect value={labelBadge} onChange={(e) => setLabelBadge(e.target.value)}>
              {["ANNOUNCEMENT","UPDATE","NEW FEATURE","IMPORTANT ALERT","URGENT ACTION","REMINDER","MAINTENANCE","HOLIDAY NOTICE","GREETING","POLICY CHANGE","COMPLIANCE & KYC","TARGET & SLAB PUSH","CONTEST & BONUS","PAYOUT NOTICE","TRAINING SESSION","SPEED-TO-LEAD","QA & HYGIENE","WEEKEND PREP","CELEBRATION","SYSTEM NOTICE"].map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label>
              Type <span className="text-rose-600">*</span> (Display Style)
            </Label>
            <NativeSelect
              value={uiType}
              onChange={(e) => {
                const opt = resolveTypeOption(e.target.value);
                setUiType(opt.value);
                setBroadcastType(opt.broadcastType);
              }}
            >
              {TYPE_OPTIONS.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label>Target roles</Label>
            <NativeSelect value={audience} onChange={(e) => setAudience(e.target.value)}>
              {AUDIENCES.map((a) => (
                <option key={a} value={a}>
                  {a === "ALL" ? "All Roles" : a === "AGENT" ? "All Agents" : a === "MANAGER" ? "Managers" : a === "HR" ? "HR" : "Admins"}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        {mode === "single" ? (
          /* ---- Single Broadcast: flat form matching screenshot ---- */
          <div className="mt-3 space-y-3">
            <div className="flex items-center justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 rounded-lg border-slate-300"
                onClick={() =>
                  setPreview({
                    title: slots[0]?.title || "Broadcast title",
                    body: slots[0]?.body || "Broadcast message",
                    imageUrl: slots[0]?.media.imageUrl || null,
                    audioUrl: slots[0]?.media.audioUrl || null,
                    videoUrl: slots[0]?.media.videoUrl || null,
                    kind: broadcastType === "site_banner" ? "BANNER" : "POPUP",
                    broadcastType: broadcastType as never,
                    createdByName: "Management",
                    theme,
                    labelBadge,
                  } as any)
                }
              >
                <Eye className="h-3.5 w-3.5" /> Preview
              </Button>
            </div>
            <div className="space-y-1">
              <Label>Title <span className="text-rose-600">*</span></Label>
              <Input
                value={slots[0]?.title ?? ""}
                onChange={(e) => updateSlot(slots[0]!.key, { title: e.target.value })}
                placeholder="Broadcast title"
              />
            </div>
            <div className="space-y-1">
              <Label>Message <span className="text-rose-600">*</span></Label>
              <Textarea
                rows={3}
                value={slots[0]?.body ?? ""}
                onChange={(e) => updateSlot(slots[0]!.key, { body: e.target.value })}
                placeholder="Broadcast message"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>
                  Start Date &amp; Time <span className="text-[9px] text-muted-foreground">(IST)</span> <span className="text-rose-600">*</span>
                </Label>
                <Input
                  type="datetime-local"
                  value={slots[0]?.runAt ?? ""}
                  onChange={(e) => updateSlot(slots[0]!.key, { runAt: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>
                  Expiry Date &amp; Time <span className="text-[9px] text-muted-foreground">(IST, optional)</span>
                </Label>
                <Input
                  type="datetime-local"
                  value={slots[0]?.expiresAt ?? ""}
                  onChange={(e) => updateSlot(slots[0]!.key, { expiresAt: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Target roles</Label>
              <NativeSelect value={audience} onChange={(e) => setAudience(e.target.value)}>
                {AUDIENCES.map((a) => (
                  <option key={a} value={a}>
                    {a === "ALL" ? "All Roles" : a === "AGENT" ? "All Agents" : a === "MANAGER" ? "Managers" : a === "HR" ? "HR" : "Admins"}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <MediaFields
              value={slots[0]?.media ?? { displayFormat: "TEXT", imageUrl: "", audioUrl: "", videoUrl: "" }}
              onChange={(media) => updateSlot(slots[0]!.key, { media })}
              uploadKind="BROADCAST_SINGLE"
            />
          </div>
        ) : (
          /* ---- Multi-date / Drip / Recurring ---- */
          <div className="mt-3 space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label>Campaign name <span className="text-rose-600">*</span></Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 rounded-lg border-slate-300"
                  onClick={() =>
                    setPreview({
                      title: slots[0]?.title || name || "Broadcast title",
                      body: slots[0]?.body || "Broadcast message",
                      imageUrl: slots[0]?.media.imageUrl || null,
                      audioUrl: slots[0]?.media.audioUrl || null,
                      videoUrl: slots[0]?.media.videoUrl || null,
                      kind: broadcastType === "site_banner" ? "BANNER" : "POPUP",
                      broadcastType: broadcastType as never,
                      createdByName: name || "Management",
                      theme,
                    } as any)
                  }
                >
                  <Eye className="h-3.5 w-3.5" /> Preview
                </Button>
              </div>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Campaign name" />
            </div>

            {mode === "drip" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Trigger</Label>
                  <NativeSelect value={trigger} onChange={(e) => setTrigger(e.target.value as typeof trigger)}>
                    <option value="campaign_start">Campaign Start Date</option>
                    <option value="user_join">New User Join (per agent)</option>
                  </NativeSelect>
                </div>
                {trigger === "campaign_start" ? (
                  <div className="space-y-1">
                    <Label>
                      Campaign start <span className="text-[9px] text-muted-foreground">IST</span>
                    </Label>
                    <Input type="datetime-local" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                ) : (
                  <p className="self-end rounded-lg bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-muted-foreground">
                    Each agent receives a step once their account is that many days old. Dispatched by the scheduler, never twice per user.
                  </p>
                )}
              </div>
            ) : null}

            {slots.map((s, i) => (
              <div key={s.key} className="rounded-xl border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold">
                    {mode === "drip" ? `Step ${i + 1} · Day ${s.dayOffset || 0}` : mode === "scheduled" ? `Date ${i + 1}` : `Step ${i + 1}`}
                  </p>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="h-7 gap-1 rounded-lg border-slate-300 px-2 text-[11px]"
                      onClick={() =>
                        setPreview({
                          title: s.title || `Step ${i + 1}`,
                          body: s.body || "Broadcast message",
                          imageUrl: s.media.imageUrl || null,
                          audioUrl: s.media.audioUrl || null,
                          videoUrl: s.media.videoUrl || null,
                          kind: broadcastType === "site_banner" ? "BANNER" : "POPUP",
                          broadcastType: broadcastType as never,
                          createdByName: name || "Management",
                          theme,
                        } as any)
                      }
                    >
                      <Eye className="h-3 w-3" /> View
                    </Button>
                    {slots.length > 1 ? (
                      <Button size="xs" variant="ghost" className="text-rose-600" onClick={() => setSlots((p) => p.filter((x) => x.key !== s.key))}>
                        <X className="h-3 w-3" /> Remove
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label>Title <span className="text-rose-600">*</span></Label>
                    <Input value={s.title} onChange={(e) => updateSlot(s.key, { title: e.target.value })} placeholder="Step title" />
                  </div>
                  {needsDates ? (
                    <div className="space-y-1">
                      <Label>
                        Start Date &amp; Time <span className="text-[9px] text-muted-foreground">(IST)</span> <span className="text-rose-600">*</span>
                      </Label>
                      <Input type="datetime-local" value={s.runAt} onChange={(e) => updateSlot(s.key, { runAt: e.target.value })} />
                    </div>
                  ) : null}
                  {needsOffsets ? (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label>Day offset</Label>
                        <Input
                          inputMode="numeric"
                          value={s.dayOffset}
                          onChange={(e) => updateSlot(s.key, { dayOffset: e.target.value.replace(/[^\d]/g, "") })}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>
                          Time <span className="text-[9px] text-muted-foreground">IST</span>
                        </Label>
                        <Input type="time" value={s.timeOfDay} onChange={(e) => updateSlot(s.key, { timeOfDay: e.target.value })} />
                      </div>
                    </div>
                  ) : null}
                  {mode === "scheduled" ? (
                    <div className="space-y-1">
                      <Label>
                        Expiry / End Date &amp; Time <span className="text-[9px] text-muted-foreground">(IST, optional)</span>
                      </Label>
                      <Input type="datetime-local" value={s.expiresAt} onChange={(e) => updateSlot(s.key, { expiresAt: e.target.value })} />
                    </div>
                  ) : null}
                  <div className="space-y-1 sm:col-span-2">
                    <Label>Message <span className="text-rose-600">*</span></Label>
                    <Textarea rows={2} value={s.body} onChange={(e) => updateSlot(s.key, { body: e.target.value })} placeholder="Broadcast message" />
                  </div>
                  <div className="sm:col-span-2">
                    <MediaFields
                      value={s.media}
                      onChange={(media) => updateSlot(s.key, { media })}
                      uploadKind={`BROADCAST_${mode.toUpperCase()}`}
                    />
                  </div>
                  {needsWeekdays ? (
                    <div className="space-y-1 sm:col-span-2">
                      <Label>Repeats on</Label>
                      <div className="flex flex-wrap gap-1">
                        {WEEKDAYS.map((d) => (
                          <button
                            key={d.iso}
                            type="button"
                            onClick={() => toggleWeekday(s.key, d.iso)}
                            className={cn(
                              "rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition",
                              s.weekdays.includes(d.iso) ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50",
                            )}
                          >
                            {d.label}
                          </button>
                        ))}
                        <Input type="time" value={s.timeOfDay} onChange={(e) => updateSlot(s.key, { timeOfDay: e.target.value })} className="ml-2 w-auto" />
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ))}

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSlots((p) => [...p, emptySlot(mode === "drip" ? (Number(p[p.length - 1]?.dayOffset) || 0) + 3 : 0)])}
              >
                <Plus className="h-3.5 w-3.5" />
                {needsDates ? "Add Another Date & Time" : "Add Step"}
              </Button>
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void save()}
          className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 text-sm font-bold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy === "save" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
          Publish / Schedule Broadcast
        </button>
        </div>
      </div>

      {/* ================= queue ================= */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <CalendarClock className="h-3.5 w-3.5" /> Scheduled &amp; Drip Queue
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void runDispatcher()}
            disabled={busy !== null}
            className="h-9 gap-1.5 rounded-xl border-slate-300"
          >
            {busy === "dispatch" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Send due now
          </Button>
        </div>
        <div className="p-3 sm:p-4">
          {(() => {
            const enriched = campaigns.map((c) => {
              const cSteps = steps.filter((st) => st.campaignId === String(c.id));
              const sentCount = cSteps.filter((st) => st.status === "SENT").length;
              const scheduledCount = cSteps.filter((st) => st.status === "SCHEDULED" || st.status === "ACTIVE_DRIP").length;
              const st = String(c.status ?? "").toLowerCase();
              const isCompleted = st === "completed" || st === "cancelled" || st === "expired" || st === "sent";
              const isPaused = !isCompleted && st === "paused";
              const isRunning = !isCompleted && !isPaused && (st === "running" || st === "active" || st === "sending" || (st === "active" && (sentCount > 0 || cSteps.some((x) => x.status === "ACTIVE_DRIP"))));
              const isScheduled = !isCompleted && !isPaused && !isRunning;
              return { c, cSteps, sentCount, scheduledCount, isRunning, isScheduled, isPaused, isCompleted };
            });
            const scheduledItems = enriched.filter((x) => x.isScheduled);
            const runningItems = enriched.filter((x) => x.isRunning);
            const pausedItems = enriched.filter((x) => x.isPaused);
            const completedItems = enriched.filter((x) => x.isCompleted);
            const list = queueTab === "scheduled" ? scheduledItems : queueTab === "running" ? runningItems : queueTab === "paused" ? pausedItems : completedItems;

            return (
              <>
                <div className="mb-3 flex overflow-x-auto no-scrollbar">
                  <div className="inline-flex min-w-max items-center gap-1 rounded-xl bg-slate-100 p-1">
                    {([
                      ["scheduled", `Scheduled (${scheduledItems.length})`],
                      ["running", `Running Broadcasts (${runningItems.length})`],
                      ["paused", `Paused (${pausedItems.length})`],
                      ["completed", `Completed Broadcasts (${completedItems.length})`],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setQueueTab(key as "scheduled" | "running" | "completed")}
                        className={cn(
                          "min-h-[40px] whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition",
                          queueTab === key ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-900",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {loading && campaigns.length === 0 ? (
                  <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading queue…
                  </p>
                ) : list.length === 0 ? (
                  <EmptyState
                    icon={<CalendarClock className="h-6 w-6 text-slate-400" />}
                    title={queueTab === "scheduled" ? "No scheduled broadcasts" : "No running broadcasts"}
                    hint={queueTab === "scheduled" ? "Upcoming and paused campaigns will appear here." : "Active/live campaigns will appear here once they start sending."}
                  />
                ) : (
                  <div className="space-y-2">
                    {list.map(({ c, cSteps, sentCount, scheduledCount, isRunning, isCompleted, isPaused }) => {
                      const statusWord = c.status === "paused" ? "paused" : c.status === "cancelled" ? "cancelled" : c.status === "completed" ? "complete" : scheduledCount > 0 ? "scheduled" : "complete";
                      const first = cSteps[0];
                      const previewInput: BroadcastPreviewInput = {
                        id: first?.broadcastId ?? undefined,
                        title: first?.title ?? c.name,
                        body: first?.body ?? `Campaign “${c.name}” · ${c.mode} · ${c.stepCount} step(s) · audience ${c.audienceRole}`,
                        imageUrl: (first as any)?.imageUrl ?? null,
                        audioUrl: (first as any)?.audioUrl ?? null,
                        videoUrl: (first as any)?.videoUrl ?? null,
                        kind: "POPUP",
                        broadcastType: ((first as any)?.broadcastType ?? "dismissible_popup") as any,
                        createdByName: c.name,
                        theme: (first as any)?.theme ?? "royal_blue",
                      } as any;
                      const total = cSteps.length || c.stepCount || 0;
                      const progressPct = total > 0 ? Math.round((sentCount / total) * 100) : 0;
                      return (
                        <div key={c.id} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-[15px] font-extrabold text-slate-900">{c.name}</p>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                {sentCount} sent · {scheduledCount} scheduled · {statusWord}
                              </p>
                              {isRunning ? (
                                <div className="mt-2 max-w-xs">
                                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                                    <span>Delivery progress</span>
                                    <span className="font-semibold text-slate-700">{sentCount}/{total} ({progressPct}%)</span>
                                  </div>
                                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200">
                                    <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${progressPct}%` }} />
                                  </div>
                                </div>
                              ) : null}
                              <div className="mt-3 flex flex-wrap items-center gap-2">
                                <select
                                  className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700"
                                  value={isPaused ? "paused" : isCompleted ? "completed" : isRunning ? "running" : "scheduled"}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    const mapped = v === "running" ? "active" : v === "scheduled" ? "active" : v === "paused" ? "paused" : "completed";
                                    void campaignAction(c, mapped as "active" | "paused" | "cancelled" | "completed");
                                  }}
                                  aria-label="Change status"
                                >
                                  <option value="scheduled">Scheduled</option>
                                  <option value="running">Running</option>
                                  <option value="paused">Paused</option>
                                  <option value="completed">Completed</option>
                                </select>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8 gap-1.5 rounded-lg border-slate-300 px-3 text-[12px]"
                                  onClick={() => setPreview(previewInput)}
                                >
                                  <Eye className="h-3.5 w-3.5" /> View
                                </Button>
                                {isCompleted ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 gap-1.5 rounded-lg border-slate-300 px-3 text-[12px]"
                                    onClick={() => {
                                      const modeMap: Record<string, Mode> = { recurring: "recurring", drip: "drip", scheduled: "scheduled", single: "single" };
                                      const targetMode = modeMap[c.mode] ?? (cSteps.length > 1 ? "scheduled" : "single");
                                      setMode(targetMode);
                                      setName(c.name);
                                      setAudience(c.audienceRole);
                                      if (cSteps.length > 0) {
                                        setSlots(cSteps.map((st) => ({
                                          key: uid(),
                                          title: st.title,
                                          body: st.body,
                                          runAt: st.runAt ? toLocalInput(new Date(st.runAt)) : plusDays(Number(st.dayOffset ?? 0)),
                                          expiresAt: "",
                                          dayOffset: String(st.dayOffset ?? 0),
                                          timeOfDay: st.timeOfDay ?? "10:00",
                                          weekdays: String(st.weekdays ?? "1").split(",").map((d) => Number(d.trim())).filter((d) => d >= 1 && d <= 7),
                                          media: { displayFormat: st.displayFormat ?? "TEXT", imageUrl: st.imageUrl ?? "", audioUrl: st.audioUrl ?? "", videoUrl: st.videoUrl ?? "" },
                                        })));
                                      }
                                      window.scrollTo({ top: 0, behavior: "smooth" });
                                      toast.success("Campaign loaded into builder — adjust and reschedule.");
                                    }}
                                  >
                                    <Copy className="h-3.5 w-3.5" /> Clone/Reschedule
                                  </Button>
                                ) : c.status === "paused" ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 gap-1.5 rounded-lg border-slate-300 px-3 text-[12px]"
                                    disabled={busy !== null}
                                    onClick={() => void campaignAction(c, "active")}
                                  >
                                    <Play className="h-3.5 w-3.5" /> Resume
                                  </Button>
                                ) : (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-8 gap-1.5 rounded-lg border-slate-300 px-3 text-[12px]"
                                      disabled={busy !== null}
                                      onClick={() => void campaignAction(c, "paused")}
                                    >
                                      <Pause className="h-3.5 w-3.5" /> {isRunning ? "Stop" : "Pause"}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-8 gap-1.5 rounded-lg border-emerald-300 px-3 text-[12px] text-emerald-700 hover:bg-emerald-50"
                                      disabled={busy !== null}
                                      onClick={() => void campaignAction(c, "completed")}
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" /> Mark as Completed
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8 gap-1.5 rounded-lg border-slate-300 px-3 text-[12px] text-rose-600 hover:text-rose-700"
                                  disabled={busy !== null}
                                  onClick={() => void campaignAction(c, "cancelled")}
                                >
                                  <Trash2 className="h-3.5 w-3.5" /> Delete
                                </Button>
                              </div>
                            </div>

                            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[10px] font-semibold text-sky-700">
                                {c.mode === "recurring" ? "recurring" : c.mode === "drip" ? "drip" : "scheduled"}
                              </span>
                              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                {c.audienceRole}
                              </span>
                              <span className={cn(
                                "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold",
                                c.status === "paused"
                                  ? "border-amber-200 bg-amber-50 text-amber-700"
                                  : c.status === "cancelled"
                                    ? "border-rose-200 bg-rose-50 text-rose-700"
                                    : isCompleted
                                      ? "border-slate-200 bg-slate-100 text-slate-600"
                                      : isRunning
                                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                        : "border-sky-200 bg-sky-50 text-sky-700",
                              )}>
                                {c.status === "paused" ? "paused" : c.status === "cancelled" ? "cancelled" : isCompleted ? "Completed" : isRunning ? "Running" : "Scheduled"}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>

      {/* ---- exact agent-facing preview (Admin Live Preview modal) ---- */}
      {preview ? <AdminLivePreviewModal preview={preview} onClose={() => setPreview(null)} /> : null}

      {/* ---- step editor ---- */}
      {editing ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" onClick={() => setEditing(null)}>
          <div className="w-full max-w-md space-y-3 rounded-2xl border bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-sm font-extrabold">Edit scheduled step</p>
            <div className="space-y-1">
              <Label>Title</Label>
              <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Message</Label>
              <Textarea rows={3} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>
                Date &amp; Time <span className="text-[9px] text-muted-foreground">IST</span>
              </Label>
              <Input type="datetime-local" value={draft.runAt} onChange={(e) => setDraft({ ...draft, runAt: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() =>
                  setPreview({
                    title: draft.title || editing.title || "Broadcast title",
                    body: draft.body || editing.body || "Broadcast message",
                    imageUrl: editing.imageUrl ?? null,
                    audioUrl: editing.audioUrl ?? null,
                    videoUrl: editing.videoUrl ?? null,
                    kind: "POPUP",
                    broadcastType: ((editing as unknown as { broadcastType?: string }).broadcastType ?? "dismissible_popup") as never,
                    createdByName: editing.campaignName,
                    theme: (editing as any).theme ?? theme,
                  } as any)
                }
              >
                <Eye className="h-3.5 w-3.5" /> View
              </Button>
              <Button size="sm" disabled={busy === "edit"} onClick={() => void saveEdit()}>
                {busy === "edit" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save step
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
