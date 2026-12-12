"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  CalendarDays,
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
import { BroadcastOverlay, type BroadcastPreviewInput } from "@/components/shared/broadcast-overlay";
import { MediaFields, type MediaValue } from "@/components/shared/media-fields";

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

export function BroadcastScheduler() {
  const [mode, setMode] = useState<Mode>("single");
  const [name, setName] = useState("");
  const [audience, setAudience] = useState("AGENT");
  const [broadcastType, setBroadcastType] = useState("dismissible_popup");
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
  /** "Load / Choose Template" — templates for the currently open mode. */
  const [tpls, setTpls] = useState<Array<{ id: number; title: string; mode: string | null; body: string; displayFormat?: string | null; imageUrl?: string | null; audioUrl?: string | null; videoUrl?: string | null; steps?: Array<{ title?: string; body?: string; dayOffset?: number; timeOfDay?: string; weekdays?: string; displayFormat?: string | null; imageUrl?: string | null; audioUrl?: string | null; videoUrl?: string | null }> | null }>>([]);
  const [draft, setDraft] = useState({ title: "", body: "", runAt: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/broadcasts/schedule", { cache: "no-store" });
      const json = (await res.json()) as { campaigns?: Campaign[]; steps?: Step[]; counts?: Record<string, number>; error?: string };
      if (!res.ok) throw new Error(json.error ?? `Load failed (${res.status})`);
      setCampaigns(json.campaigns ?? []);
      // Templates for the "Load / Choose Template" picker. Fetched here so the
      // dropdown is populated in every mode without an extra round-trip on open.
      fetch("/api/broadcasts/templates", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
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
  function applyTemplate(id: string) {
    const t = tpls.find((x) => String(x.id) === id);
    if (!t) return;
    setName((n) => n.trim() || t.title);
    const steps = Array.isArray(t.steps) && t.steps.length > 0 ? t.steps : null;
    if (steps) {
      setSlots(
        steps.map((st) => ({
          ...emptySlot(Number(st.dayOffset ?? 0)),
          title: st.title ?? "",
          body: st.body ?? "",
          timeOfDay: st.timeOfDay ?? "10:00",
          // ISO weekday list "1,5" -> number[] for the pill selector
          weekdays: String(st.weekdays ?? "1")
            .split(",")
            .map((d) => Number(d.trim()))
            .filter((d) => d >= 1 && d <= 7),
          dayOffset: String(st.dayOffset ?? 0),
          runAt: mode === "scheduled" ? plusDays(Number(st.dayOffset ?? 0)) : plusDays(0),
        })),
      );
    } else {
      setSlots([
        {
          ...emptySlot(0),
          title: t.title,
          body: t.body,
        },
      ]);
    }
    setPickedTpl(String(t.id));
    toast.success(`Loaded “${t.title}” — ${steps ? steps.length : 1} step(s). Tweak anything, nothing is saved yet.`);
  }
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
    if (!name.trim()) return toast.error("Give the campaign a name");
    for (const [i, s] of slots.entries()) {
      if (!s.title.trim() || !s.body.trim()) return toast.error(`Step ${i + 1} needs both a title and a message`);
      if (needsDates && !s.runAt) return toast.error(`Step ${i + 1} needs a date & time`);
      if (needsWeekdays && s.weekdays.length === 0) return toast.error(`Step ${i + 1} needs at least one weekday`);
    }
    setBusy("save");
    try {
      const payload: Record<string, unknown> = {
        mode,
        name: name.trim(),
        audienceRole: audience,
        broadcastType,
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
      const json = (await res.json()) as { error?: string; steps?: number };
      if (!res.ok) throw new Error(json.error ?? `Save failed (${res.status})`);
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
      const json = (await res.json()) as { error?: string; dispatched?: number; dripSends?: number; failed?: Array<{ reason: string }> };
      if (!res.ok) throw new Error(json.error ?? `Dispatch failed (${res.status})`);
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
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Action failed (${res.status})`);
      toast.success(action === "delete" ? "Step deleted" : action === "pause" ? "Step paused" : "Step resumed");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  async function campaignAction(c: Campaign, status: "active" | "paused" | "cancelled") {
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
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Action failed (${res.status})`);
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
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Update failed (${res.status})`);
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
        <div className="mb-4 inline-flex max-w-full flex-wrap items-center gap-1 overflow-x-auto rounded-full border border-slate-200 bg-slate-100 p-1">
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
                "rounded-full px-4 py-1.5 text-[10px] font-bold transition",
                mode === m.key ? "bg-blue-700 text-white shadow-sm" : "text-slate-600 hover:text-slate-900",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* ---- Load / Choose Template: present in ALL FOUR modes ---- */}
        <div className="mb-3 space-y-1 rounded-xl border bg-slate-50/60 p-3">
          <Label htmlFor="sched-template">Load / Choose Template</Label>
          <NativeSelect id="sched-template" value={pickedTpl} onChange={(e) => applyTemplate(e.target.value)}>
            <option value="">
              {modeTemplates.length === 0
                ? `No ${MODES.find((m) => m.key === mode)?.label} templates yet`
                : `Choose a ${MODES.find((m) => m.key === mode)?.label} template…`}
            </option>
            {modeTemplates.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.title}
                {Array.isArray(t.steps) && t.steps.length > 0 ? ` — ${t.steps.length} steps` : ""}
                {t.displayFormat && t.displayFormat !== "TEXT" ? ` · ${t.displayFormat}` : ""}
              </option>
            ))}
          </NativeSelect>
          <p className="text-[10px] leading-snug text-muted-foreground">
            Lists only <strong>{TEMPLATE_MODE_FOR[mode]}</strong> templates and fills the campaign name, every step,
            day offsets, weekdays, times and media attachments. Nothing is written to Supabase until you save.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1 sm:col-span-2">
            <Label>Campaign name *</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="December onboarding drip" />
          </div>
          <div className="space-y-1">
            <Label>Target roles</Label>
            <NativeSelect value={audience} onChange={(e) => setAudience(e.target.value)}>
              {AUDIENCES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label>
              Type <span className="text-rose-600">*</span> (Display Style)
            </Label>
            <NativeSelect value={broadcastType} onChange={(e) => setBroadcastType(e.target.value)}>
              {BROADCAST_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </NativeSelect>
          </div>

          {mode === "drip" ? (
            <>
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
                  Each agent receives a step once their account is that many days old. Dispatched by the scheduler, never
                  twice per user.
                </p>
              )}
            </>
          ) : null}
        </div>

        {/* ---- steps ---- */}
        <div className="mt-4 space-y-3">
          {slots.map((s, i) => (
            <div key={s.key} className="rounded-xl border p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-extrabold">
                  {mode === "drip" ? `Step ${i + 1} · Day ${s.dayOffset || 0}` : mode === "single" ? "Broadcast" : `Step ${i + 1}`}
                </p>
                {slots.length > 1 ? (
                  <Button size="xs" variant="ghost" className="text-rose-600" onClick={() => setSlots((p) => p.filter((x) => x.key !== s.key))}>
                    <X className="h-3 w-3" /> Remove
                  </Button>
                ) : null}
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Title *</Label>
                  <Input value={s.title} onChange={(e) => updateSlot(s.key, { title: e.target.value })} placeholder="Day 1 — Welcome" />
                </div>
                {needsDates || mode === "single" ? (
                  <div className="space-y-1">
                    <Label>
                      Start Date &amp; Time <span className="text-[9px] text-muted-foreground">IST</span> *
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
                {mode === "single" ? (
                  <div className="space-y-1">
                    <Label>
                      Expiry / End Date &amp; Time <span className="text-[9px] text-muted-foreground">IST</span>
                    </Label>
                    <Input type="datetime-local" value={s.expiresAt} onChange={(e) => updateSlot(s.key, { expiresAt: e.target.value })} />
                  </div>
                ) : null}
                <div className="space-y-1 sm:col-span-2">
                  <Label>Message *</Label>
                  <Textarea rows={2} value={s.body} onChange={(e) => updateSlot(s.key, { body: e.target.value })} placeholder="What agents should see…" />
                </div>
                {/* Display format + media attachments, identical on every mode and
                    every step, so a drip can mix text, image, audio and video. */}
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
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {mode !== "single" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSlots((p) => [...p, emptySlot(mode === "drip" ? (Number(p[p.length - 1]?.dayOffset) || 0) + 3 : 0)])}
            >
              <Plus className="h-3.5 w-3.5" />
              {needsDates ? "Add Another Date & Time" : "Add Step"}
            </Button>
          ) : null}
        </div>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void save()}
          className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 text-sm font-bold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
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
            <CalendarDays className="h-3.5 w-3.5" /> Scheduled &amp; Drip Queue
          </p>
          <div className="flex items-center gap-2">
            <Badge variant="muted">
              {counts.SCHEDULED ?? 0} scheduled · {counts.ACTIVE_DRIP ?? 0} drip · {counts.SENT ?? 0} sent · {counts.PAUSED ?? 0} paused
            </Badge>
            <Button size="sm" variant="outline" onClick={() => void runDispatcher()} disabled={busy !== null} className="h-9 gap-1.5 rounded-xl border-slate-300">
              {busy === "dispatch" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send due now
            </Button>
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading} className="h-9 w-9 rounded-xl border-slate-300 p-0" aria-label="Refresh">
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </Button>
          </div>
        </div>
        <div className="p-3 sm:p-4">
        {campaigns.length > 0 ? (
          <div className="mb-3 space-y-1.5">
            {campaigns.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2">
                <span className="min-w-0 flex-1 truncate text-xs font-bold">{c.name}</span>
                <Badge variant="muted">{c.mode}</Badge>
                <Badge variant={c.status === "active" ? "success" : c.status === "paused" ? "warn" : "danger"}>{c.status}</Badge>
                <span className="text-[10px] text-muted-foreground">
                  {c.audienceRole} · {c.stepCount} step(s)
                </span>
                <span className="flex flex-wrap gap-1">
                  {/* View opens the EXACT agent-facing popup/banner for this
                      campaign's first step — same component, same media, same
                      lock behaviour, with an Admin preview badge. */}
                  <Button
                    size="xs"
                    variant="secondary"
                    title="Preview exactly what agents see"
                    onClick={() => {
                      const first = steps.find((st) => st.campaignId === String(c.id));
                      setPreview({
                        id: first?.broadcastId ?? undefined,
                        title: first?.title ?? c.name,
                        body:
                          first?.body ??
                          `Campaign “${c.name}” · ${c.mode} · ${c.stepCount} step(s) · audience ${c.audienceRole}`,
                        imageUrl: first?.imageUrl ?? null,
                        audioUrl: first?.audioUrl ?? null,
                        videoUrl: first?.videoUrl ?? null,
                        kind: "POPUP",
                        broadcastType: ((first as unknown as { broadcastType?: string } | undefined)?.broadcastType ??
                          "dismissible_popup") as never,
                        createdByName: c.name,
                      });
                    }}
                  >
                    <Eye className="h-3 w-3" /> View
                  </Button>
                  {c.status === "paused" ? (
                    <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void campaignAction(c, "active")}>
                      <Play className="h-3 w-3" /> Resume
                    </Button>
                  ) : (
                    <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void campaignAction(c, "paused")}>
                      <Pause className="h-3 w-3" /> Pause
                    </Button>
                  )}
                  <Button size="xs" variant="ghost" className="text-rose-600" disabled={busy !== null} onClick={() => void campaignAction(c, "cancelled")}>
                    <Trash2 className="h-3 w-3" /> Delete
                  </Button>
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {loading && steps.length === 0 ? (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading queue…
          </p>
        ) : steps.length === 0 ? (
          <EmptyState
            icon={<CalendarClock className="h-6 w-6 text-slate-400" />}
            title="Nothing scheduled yet"
            hint="Pick a mode above, add your dates or drip steps, and save. Due steps are turned into live broadcasts by the dispatcher."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-2 py-2">Step</th>
                  <th className="px-2 py-2">Campaign</th>
                  <th className="px-2 py-2">When</th>
                  <th className="px-2 py-2">Audience</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {steps.map((s) => (
                  <tr key={s.id} className="align-middle hover:bg-slate-50/60">
                    <td className="px-2 py-2">
                      <p className="font-semibold">{s.title}</p>
                      <p className="text-[10px] text-muted-foreground">
                        #{s.stepIndex}
                        {s.mode === "ONBOARDING_DRIP" ? ` · day ${s.dayOffset} @ ${s.timeOfDay}` : ""}
                        {s.mode === "WEEKLY_RECURRING" ? ` · weekdays ${s.weekdays} @ ${s.timeOfDay}` : ""}
                      </p>
                    </td>
                    <td className="px-2 py-2 text-[11px]">{s.campaignName}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-[11px]">{s.runAt ? dateTime(s.runAt) : "per user join date"}</td>
                    <td className="px-2 py-2 text-[11px]">{s.audienceRole}</td>
                    <td className="px-2 py-2">
                      <Badge variant={statusTone(s.status)}>{s.status}</Badge>
                      {s.sentAt ? <p className="mt-0.5 text-[9px] text-muted-foreground">sent {dateTime(s.sentAt)}</p> : null}
                      {s.lastError ? <p className="mt-0.5 text-[9px] text-rose-600">{s.lastError.slice(0, 60)}</p> : null}
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <Button
                          size="xs"
                          variant="secondary"
                          title="Preview exactly what the agent sees"
                          onClick={() =>
                            setPreview({
                              id: s.broadcastId ?? undefined,
                              title: s.title,
                              body: s.body,
                              imageUrl: s.imageUrl ?? null,
                              audioUrl: s.audioUrl ?? null,
                              videoUrl: s.videoUrl ?? null,
                              kind: "POPUP",
                              broadcastType: (s as unknown as { broadcastType?: string }).broadcastType as never,
                              createdByName: s.campaignName,
                            })
                          }
                        >
                          <Eye className="h-3 w-3" /> View
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={s.status === "SENT" || busy !== null}
                          onClick={() => {
                            setEditing(s);
                            setDraft({ title: s.title, body: s.body, runAt: s.runAt ? toLocalInput(new Date(s.runAt)) : "" });
                          }}
                        >
                          <Pencil className="h-3 w-3" /> Edit
                        </Button>
                        {s.status === "PAUSED" ? (
                          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void stepAction(s, "resume")}>
                            <Play className="h-3 w-3" /> Resume
                          </Button>
                        ) : (
                          <Button size="xs" variant="outline" disabled={s.status === "SENT" || busy !== null} onClick={() => void stepAction(s, "pause")}>
                            <Pause className="h-3 w-3" /> Pause
                          </Button>
                        )}
                        <Button size="xs" variant="ghost" className="text-rose-600" disabled={busy !== null} onClick={() => void stepAction(s, "delete")}>
                          <Trash2 className="h-3 w-3" /> Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </div>

      {/* ---- exact agent-facing preview (same component users see) ---- */}
      {preview ? <BroadcastOverlay preview={preview} onPreviewClose={() => setPreview(null)} /> : null}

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
