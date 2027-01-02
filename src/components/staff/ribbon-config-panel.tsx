"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  Flag,
  Layers,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard, Textarea } from "@/components/ui/field";
import { cn, dateTime } from "@/lib/utils";
import {
  RIBBON_DEVICES,
  RIBBON_GRADIENTS,
  RIBBON_ROLES,
  RIBBON_SCHEDULE_MODES,
  RIBBON_TEMPLATES,
  WEEKDAYS,
  type RibbonMode,
  type RibbonRow,
  type RibbonScheduleMode,
  type RibbonStatus,
} from "@/lib/ribbon-displays";
import { gradientPreset } from "@/lib/ui-config";

/* ------------------------------------------------------------------ */
/* Fetch helper — 6s AbortController + safe JSON                       */
/* ------------------------------------------------------------------ */

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: controller.signal });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { error: text.replace(/<[^>]*>/g, " ").trim().slice(0, 160) || `Unexpected response (${res.status})` };
      }
    }
    if (!res.ok) throw new Error(String(json?.error ?? `Request failed (HTTP ${res.status})`));
    return json as T;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new Error("The server did not answer within 6 seconds");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

type PanelTab = "new" | "scheduled" | "running" | "paused" | "completed";

type FormState = {
  id: number | null;
  title: string;
  message: string;
  mode: RibbonMode;
  status: RibbonStatus;
  scheduleMode: RibbonScheduleMode;
  startAt: string;
  endAt: string;
  dates: string[];
  weekdays: number[];
  everyDay: boolean;
  oncePerSession: boolean;
  roles: string[];
  devices: string[];
  gradientId: string;
  bgFrom: string;
  bgTo: string;
  textColor: string;
  linkLabel: string;
  linkUrl: string;
};

const EMPTY_FORM: FormState = {
  id: null,
  title: "",
  message: "",
  mode: "dismissible",
  status: "running",
  scheduleMode: "immediate",
  startAt: "",
  endAt: "",
  dates: [],
  weekdays: [1, 2, 3, 4, 5],
  everyDay: false,
  oncePerSession: true,
  roles: ["ALL"],
  devices: ["all"],
  gradientId: "aurora",
  bgFrom: "#22d3ee",
  bgTo: "#6366f1",
  textColor: "#ffffff",
  linkLabel: "",
  linkUrl: "",
};

const STATUS_TONE: Record<string, string> = {
  running: "border-emerald-200 bg-emerald-50 text-emerald-700",
  scheduled: "border-amber-200 bg-amber-50 text-amber-700",
  paused: "border-slate-300 bg-slate-100 text-slate-700",
  completed: "border-blue-200 bg-blue-50 text-blue-700",
};

const isoLocal = (v: string | null) => {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Announcement Management → Ribbon Display (full lifecycle manager).
 *
 * Parity with Banners & Popups: dedicated lifecycle tabs with live counts
 * (New · Scheduled · Running · Paused · Completed), a ready-made template
 * gallery, 50+ gradient presets with custom colours, four schedule modes
 * (immediate / date-range / multi-date / drip-recurring), role + device
 * targeting, and per-row Pause / Resume / Edit / Duplicate / Complete Now /
 * Delete actions. Everything persists in Supabase `ribbon_displays` and every
 * mutation is audited to Turso.
 */
export function RibbonConfigPanel({ canEdit }: { canEdit: boolean }) {
  const [rows, setRows] = useState<RibbonRow[]>([]);
  const [counts, setCounts] = useState({ scheduled: 0, running: 0, paused: 0, completed: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<PanelTab>("new");
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState<string | null>(null);
  const [gradientQuery, setGradientQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await api<{ rows: RibbonRow[]; counts: typeof counts }>("/api/ribbon-displays");
      setRows(json.rows ?? []);
      setCounts(json.counts ?? { scheduled: 0, running: 0, paused: 0, completed: 0, total: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the ribbon displays");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleGradients = useMemo(() => {
    const q = gradientQuery.trim().toLowerCase();
    return q ? RIBBON_GRADIENTS.filter((g) => g.label.toLowerCase().includes(q)) : RIBBON_GRADIENTS;
  }, [gradientQuery]);

  const listFor = useCallback(
    (t: PanelTab) => (t === "new" ? [] : rows.filter((r) => r.status === (t as RibbonStatus))),
    [rows],
  );

  function resetForm() {
    setForm(EMPTY_FORM);
  }

  function openEdit(row: RibbonRow) {
    setForm({
      id: row.id,
      title: row.title,
      message: row.message,
      mode: row.mode,
      status: row.status,
      scheduleMode: row.scheduleMode,
      startAt: isoLocal(row.startAt),
      endAt: isoLocal(row.endAt),
      dates: row.dates ?? [],
      weekdays: Array.isArray(row.drip?.weekdays) ? row.drip!.weekdays! : [],
      everyDay: row.drip?.everyDay === true,
      oncePerSession: row.drip?.oncePerSession !== false,
      roles: row.roles ?? ["ALL"],
      devices: row.devices ?? ["all"],
      gradientId: row.gradientId ?? "",
      bgFrom: row.bgFrom,
      bgTo: row.bgTo,
      textColor: row.textColor,
      linkLabel: row.linkLabel,
      linkUrl: row.linkUrl,
    });
    setTab("new");
  }

  function applyTemplate(tplId: string) {
    const t = RIBBON_TEMPLATES.find((x) => x.id === tplId);
    if (!t) return;
    const g = gradientPreset(t.gradient);
    setForm((cur) => ({
      ...EMPTY_FORM,
      id: cur.id,
      title: t.title,
      message: t.message,
      mode: t.mode,
      status: t.status,
      scheduleMode: t.scheduleMode,
      gradientId: t.gradient,
      bgFrom: g?.from ?? "#1d4ed8",
      bgTo: g?.to ?? "#4338ca",
      textColor: g?.text ?? "#ffffff",
      linkLabel: t.linkLabel,
      linkUrl: t.linkUrl,
    }));
    toast.success(`Template loaded: ${t.name}`);
  }

  function pickGradient(id: string) {
    const g = gradientPreset(id);
    setForm((cur) => ({ ...cur, gradientId: id, bgFrom: g?.from ?? cur.bgFrom, bgTo: g?.to ?? cur.bgTo, textColor: g?.text ?? cur.textColor }));
  }

  function toggleIn(list: string[], value: string): string[] {
    if (value === "ALL" || value === "all") return [value];
    const next = list.includes(value) ? list.filter((x) => x !== value) : [...list.filter((x) => x !== "ALL" && x !== "all"), value];
    return next.length ? next : [value === "ALL" ? "ALL" : "all"];
  }

  function toggleWeekday(day: number) {
    setForm((cur) => ({
      ...cur,
      weekdays: cur.weekdays.includes(day) ? cur.weekdays.filter((d) => d !== day) : [...cur.weekdays, day].sort(),
    }));
  }

  async function save(statusOverride?: RibbonStatus) {
    const status = statusOverride ?? form.status;
    if (form.message.trim().length < 4) return toast.error("Add a ribbon message (min 4 characters)");
    if (form.scheduleMode === "range" && !form.startAt) return toast.error("Pick a start date for a date-range schedule");
    if (form.scheduleMode === "multi_date" && form.dates.length === 0) return toast.error("Pick at least one date for a multi-date schedule");
    setBusy("save");
    try {
      const payload = {
        title: form.title.trim(),
        message: form.message.trim(),
        mode: form.mode,
        status,
        scheduleMode: form.scheduleMode,
        startAt: form.startAt ? new Date(form.startAt).toISOString() : null,
        endAt: form.endAt ? new Date(form.endAt).toISOString() : null,
        dates: form.dates,
        drip: { weekdays: form.weekdays, everyDay: form.everyDay, oncePerSession: form.oncePerSession },
        roles: form.roles,
        devices: form.devices,
        gradientId: form.gradientId || null,
        bgFrom: form.bgFrom,
        bgTo: form.bgTo,
        textColor: form.textColor,
        linkLabel: form.linkLabel.trim(),
        linkUrl: form.linkUrl.trim(),
      };
      if (form.id) {
        await api("/api/ribbon-displays", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: form.id, ...payload }) });
        toast.success("Ribbon display updated");
      } else {
        await api("/api/ribbon-displays", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
        toast.success(status === "scheduled" ? "Ribbon display scheduled" : "Ribbon display created");
      }
      resetForm();
      await load();
      setTab(status === "scheduled" ? "scheduled" : "running");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the ribbon display");
    } finally {
      setBusy(null);
    }
  }

  async function act(row: RibbonRow, action: "pause" | "resume" | "complete" | "duplicate") {
    setBusy(`${action}-${row.id}`);
    try {
      await api("/api/ribbon-displays", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: row.id, action }) });
      toast.success(
        action === "pause" ? "Ribbon paused" : action === "resume" ? "Ribbon resumed" : action === "complete" ? "Ribbon completed" : "Ribbon duplicated (paused)",
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  async function remove(row: RibbonRow) {
    if (typeof window !== "undefined" && !window.confirm(`Delete ribbon “${row.title || row.message.slice(0, 40)}”?`)) return;
    setBusy(`delete-${row.id}`);
    try {
      await api(`/api/ribbon-displays?id=${row.id}`, { method: "DELETE" });
      toast.success("Ribbon deleted");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the ribbon");
    } finally {
      setBusy(null);
    }
  }

  const tabs: Array<{ key: PanelTab; label: string; count?: number }> = [
    { key: "new", label: "New Ribbon Display" },
    { key: "scheduled", label: `Scheduled (${counts.scheduled})`, count: counts.scheduled },
    { key: "running", label: `Running Ribbon Displays (${counts.running})`, count: counts.running },
    { key: "paused", label: `Paused (${counts.paused})`, count: counts.paused },
    { key: "completed", label: `Completed Ribbon Displays (${counts.completed})`, count: counts.completed },
  ];

  const rowsToShow = listFor(tab);

  return (
    <SectionCard
      title="Ribbon Display"
      icon={<Flag className="h-3.5 w-3.5" />}
      action={
        <Badge variant={counts.running > 0 ? "success" : "muted"}>
          {counts.running} running · {counts.scheduled} scheduled
        </Badge>
      }
    >
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        Full lifecycle manager for the site-wide <strong>Top Ribbon</strong> — same power as Banners &amp; Popups. It renders
        sticky at the very top of the viewport (<code className="rounded bg-slate-100 px-1">z-50</code>) in normal flow, so
        the header, sidebar and content always start <strong>below</strong> it. Persisted in Supabase{" "}
        <code className="rounded bg-slate-100 px-1">ribbon_displays</code>; every action is audited to Turso.
      </p>

      {/* ---------- lifecycle sub-tabs with live counts ---------- */}
      <div className="no-scrollbar -mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Ribbon lifecycle">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.key)}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors",
                active ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300",
              )}
            >
              {t.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="ml-auto shrink-0 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-bold text-slate-600"
        >
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
        </button>
      </div>

      {error ? (
        <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700">{error}</p>
      ) : null}

      {/* ================= NEW / EDIT FORM ================= */}
      {tab === "new" ? (
        <div className="space-y-3">
          {/* templates */}
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
              <Layers className="h-3 w-3" /> Ready-made templates
            </p>
            <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {RIBBON_TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => applyTemplate(t.id)}
                  disabled={!canEdit}
                  className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 disabled:opacity-50"
                >
                  {t.name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="rb-title">Title</Label>
              <Input id="rb-title" value={form.title} maxLength={140} disabled={!canEdit} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Scheduled maintenance" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rb-mode">Display mode</Label>
              <NativeSelect id="rb-mode" value={form.mode} disabled={!canEdit} onChange={(e) => setForm({ ...form, mode: e.target.value as RibbonMode })}>
                <option value="dismissible">Dismissible (× closes it)</option>
                <option value="sticky_peek">Sticky (10% peek strip, click to expand)</option>
              </NativeSelect>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="rb-msg">Message *</Label>
              <Textarea id="rb-msg" rows={2} value={form.message} maxLength={400} disabled={!canEdit} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="We are performing scheduled maintenance until 06:00 IST." />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rb-link-label">Link label</Label>
              <Input id="rb-link-label" value={form.linkLabel} maxLength={60} disabled={!canEdit} onChange={(e) => setForm({ ...form, linkLabel: e.target.value })} placeholder="Read more" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rb-link-url">Link URL</Label>
              <Input id="rb-link-url" value={form.linkUrl} maxLength={300} disabled={!canEdit} onChange={(e) => setForm({ ...form, linkUrl: e.target.value })} placeholder="/about" />
            </div>
          </div>

          {/* gradient presets */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Gradient presets ({RIBBON_GRADIENTS.length})
              </p>
              <div className="relative min-w-[150px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={gradientQuery}
                  onChange={(e) => setGradientQuery(e.target.value)}
                  placeholder="Search gradients…"
                  aria-label="Search ribbon gradients"
                  className="h-7 w-full rounded-lg border border-slate-200 bg-white pl-7 pr-2 text-[11px] outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            </div>
            <div className="grid max-h-[168px] grid-cols-3 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-5 lg:grid-cols-7">
              {visibleGradients.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  title={g.label}
                  aria-pressed={form.gradientId === g.value}
                  disabled={!canEdit}
                  onClick={() => pickGradient(g.value)}
                  className={cn(
                    "rounded-md border p-0.5 transition disabled:opacity-50",
                    form.gradientId === g.value ? "border-blue-600 ring-2 ring-blue-500/30" : "border-slate-200 hover:border-blue-300",
                  )}
                >
                  <span className="block h-6 w-full rounded" style={{ background: `linear-gradient(90deg,${g.from},${g.to})` }} />
                </button>
              ))}
            </div>
          </div>

          {/* custom colours */}
          <div className="grid gap-2 sm:grid-cols-3">
            {(
              [
                ["rb-from", "Start colour", form.bgFrom, (v: string) => setForm({ ...form, bgFrom: v, gradientId: "" })],
                ["rb-to", "End colour", form.bgTo, (v: string) => setForm({ ...form, bgTo: v, gradientId: "" })],
                ["rb-text", "Text colour", form.textColor, (v: string) => setForm({ ...form, textColor: v })],
              ] as const
            ).map(([id, label, value, onChange]) => (
              <div key={id} className="space-y-1">
                <Label htmlFor={id} className="text-[10px]">
                  {label}
                </Label>
                <div className="flex gap-1.5">
                  <input
                    type="color"
                    aria-label={`${label} picker`}
                    value={value}
                    disabled={!canEdit}
                    onChange={(e) => onChange(e.target.value)}
                    className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-slate-200"
                  />
                  <Input id={id} value={value} disabled={!canEdit} onChange={(e) => onChange(e.target.value.trim())} className="font-mono text-[11px]" />
                </div>
              </div>
            ))}
          </div>

          {/* live preview */}
          <div className="overflow-hidden rounded-xl border">
            <div
              className="flex items-center gap-2 px-3 py-2 text-[12px] font-semibold"
              style={{ background: `linear-gradient(90deg, ${form.bgFrom}, ${form.bgTo})`, color: form.textColor }}
            >
              <span className="min-w-0 flex-1 truncate">
                {form.title ? <strong className="mr-1">{form.title} —</strong> : null}
                {form.message || "Your ribbon message appears here."}
              </span>
              {form.linkLabel ? <span className="shrink-0 underline underline-offset-2">{form.linkLabel}</span> : null}
              {form.mode === "dismissible" ? <span className="shrink-0 opacity-80">×</span> : <span className="shrink-0 opacity-80">⌃</span>}
            </div>
          </div>

          {/* schedule */}
          <div className="rounded-xl border bg-slate-50/70 p-2.5">
            <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
              <CalendarClock className="h-3 w-3" /> Schedule
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="rb-sched">Schedule mode</Label>
                <NativeSelect id="rb-sched" value={form.scheduleMode} disabled={!canEdit} onChange={(e) => setForm({ ...form, scheduleMode: e.target.value as RibbonScheduleMode })}>
                  {RIBBON_SCHEDULE_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </NativeSelect>
                <p className="text-[10px] text-muted-foreground">{RIBBON_SCHEDULE_MODES.find((m) => m.value === form.scheduleMode)?.hint}</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="rb-start">{form.scheduleMode === "range" ? "Start at *" : "Start at (optional)"}</Label>
                <Input id="rb-start" type="datetime-local" value={form.startAt} disabled={!canEdit} onChange={(e) => setForm({ ...form, startAt: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rb-end">End at (optional)</Label>
                <Input id="rb-end" type="datetime-local" value={form.endAt} disabled={!canEdit} onChange={(e) => setForm({ ...form, endAt: e.target.value })} />
              </div>
            </div>

            {form.scheduleMode === "multi_date" ? (
              <div className="mt-2 space-y-1">
                <Label htmlFor="rb-dates" className="text-[10px]">
                  Pick dates ({form.dates.length} selected)
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  <Input
                    id="rb-dates"
                    type="date"
                    disabled={!canEdit}
                    className="w-auto"
                    onChange={(e) => {
                      const d = e.target.value;
                      if (d && !form.dates.includes(d)) setForm({ ...form, dates: [...form.dates, d].sort() });
                      e.target.value = "";
                    }}
                  />
                  {form.dates.map((d) => (
                    <span key={d} className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-800">
                      {d}
                      <button type="button" onClick={() => setForm({ ...form, dates: form.dates.filter((x) => x !== d) })} aria-label={`Remove ${d}`}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {form.scheduleMode === "drip" ? (
              <div className="mt-2 space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((w) => (
                    <button
                      key={w.value}
                      type="button"
                      disabled={!canEdit || form.everyDay}
                      aria-pressed={form.weekdays.includes(w.value)}
                      onClick={() => toggleWeekday(w.value)}
                      className={cn(
                        "rounded-lg border px-2 py-1 text-[11px] font-bold disabled:opacity-40",
                        form.weekdays.includes(w.value) ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
                      )}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={form.everyDay} disabled={!canEdit} onChange={(e) => setForm({ ...form, everyDay: e.target.checked })} className="h-3.5 w-3.5 accent-blue-600" />
                    Every day
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={form.oncePerSession} disabled={!canEdit} onChange={(e) => setForm({ ...form, oncePerSession: e.target.checked })} className="h-3.5 w-3.5 accent-blue-600" />
                    Show once per session
                  </label>
                </div>
              </div>
            ) : null}
          </div>

          {/* targeting */}
          <div className="grid gap-2 lg:grid-cols-2">
            <div className="rounded-xl border bg-slate-50/70 p-2.5">
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Role targeting</p>
              <div className="flex flex-wrap gap-1.5">
                {RIBBON_ROLES.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    disabled={!canEdit}
                    aria-pressed={form.roles.includes(r.value)}
                    onClick={() => setForm({ ...form, roles: toggleIn(form.roles, r.value) })}
                    className={cn(
                      "rounded-lg border px-2 py-1 text-[11px] font-bold disabled:opacity-50",
                      form.roles.includes(r.value) ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-xl border bg-slate-50/70 p-2.5">
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Device targeting</p>
              <div className="flex flex-wrap gap-1.5">
                {RIBBON_DEVICES.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    disabled={!canEdit}
                    aria-pressed={form.devices.includes(d.value)}
                    onClick={() => setForm({ ...form, devices: toggleIn(form.devices, d.value) })}
                    className={cn(
                      "rounded-lg border px-2 py-1 text-[11px] font-bold disabled:opacity-50",
                      form.devices.includes(d.value) ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={!canEdit || busy === "save"} onClick={() => void save("scheduled")}>
              {busy === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />} Schedule ribbon
            </Button>
            <Button size="sm" disabled={!canEdit || busy === "save"} onClick={() => void save("running")}>
              {busy === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {form.id ? "Save changes" : "Create & run now"}
            </Button>
            {form.id ? (
              <Button size="sm" variant="ghost" onClick={resetForm}>
                Cancel edit
              </Button>
            ) : null}
            <span className="text-[11px] text-muted-foreground">
              {form.id ? `Editing ribbon #${form.id}` : "New ribbon display"}
            </span>
          </div>
        </div>
      ) : (
        /* ================= LIFECYCLE LISTS ================= */
        <>
          {loading && rows.length === 0 ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading ribbon displays…
            </p>
          ) : rowsToShow.length === 0 ? (
            <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-xs text-muted-foreground">
              No {tab} ribbon displays yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {rowsToShow.map((r) => (
                <li key={r.id} className="rounded-xl border bg-white p-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div
                        className="mb-1.5 flex items-center gap-2 overflow-hidden rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                        style={{ background: `linear-gradient(90deg, ${r.bgFrom}, ${r.bgTo})`, color: r.textColor }}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {r.title ? <strong className="mr-1">{r.title} —</strong> : null}
                          {r.message}
                        </span>
                      </div>
                      <p className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", STATUS_TONE[r.status] ?? "")}>{r.status}</span>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {r.mode === "sticky_peek" ? "Sticky peek" : "Dismissible"}
                        </span>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {r.scheduleMode}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          roles: {r.roles.join(", ")} · devices: {r.devices.join(", ")}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        {r.startAt ? `From ${dateTime(r.startAt)}` : "Immediate"}
                        {r.endAt ? ` → ${dateTime(r.endAt)}` : ""}
                        {r.dates.length ? ` · dates: ${r.dates.join(", ")}` : ""}
                        {r.createdByName ? ` · by ${r.createdByName}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {r.status === "running" ? (
                        <Button size="xs" variant="outline" disabled={!canEdit || busy === `pause-${r.id}`} onClick={() => void act(r, "pause")}>
                          <Pause className="h-3 w-3" /> Pause
                        </Button>
                      ) : null}
                      {r.status === "paused" || r.status === "scheduled" ? (
                        <Button size="xs" variant="outline" disabled={!canEdit || busy === `resume-${r.id}`} onClick={() => void act(r, "resume")}>
                          <Play className="h-3 w-3" /> Resume
                        </Button>
                      ) : null}
                      <Button size="xs" variant="outline" disabled={!canEdit} onClick={() => openEdit(r)}>
                        <Pencil className="h-3 w-3" /> Edit
                      </Button>
                      <Button size="xs" variant="outline" disabled={!canEdit || busy === `duplicate-${r.id}`} onClick={() => void act(r, "duplicate")}>
                        <Copy className="h-3 w-3" />
                      </Button>
                      {r.status !== "completed" ? (
                        <Button size="xs" variant="outline" disabled={!canEdit || busy === `complete-${r.id}`} onClick={() => void act(r, "complete")}>
                          <CheckCircle2 className="h-3 w-3" /> Complete Now
                        </Button>
                      ) : null}
                      <Button size="xs" variant="ghost" disabled={!canEdit || busy === `delete-${r.id}`} onClick={() => void remove(r)} aria-label="Delete ribbon">
                        <Trash2 className="h-3 w-3 text-rose-600" />
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => { resetForm(); setTab("new"); }}>
              <Plus className="h-3.5 w-3.5" /> New Ribbon Display
            </Button>
          </div>
        </>
      )}
    </SectionCard>
  );

}

// Keep `save` reachable for the toolbar (the JSX above calls the wrapper).
export default RibbonConfigPanel;
