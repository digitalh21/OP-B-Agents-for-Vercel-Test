"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  History as HistoryIcon,
  Loader2,
  Play,
  Plus,
  RefreshCcw,
  Repeat,
  Save,
  Search,
  Sparkles,
  Timer,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { LeadQuickResearchModal } from "@/components/staff/lead-quick-research-modal";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, Stat } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { cn, dateTime, num } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

type UnassignUntouchedAfter = "24h" | "3d" | "7d" | "10d";

type AutomationCronOptions = {
  assignReadyToAssign: boolean;
  unassignUntouchedNew: boolean;
  unassignUntouchedNewAfter: UnassignUntouchedAfter;
  cycleRejectedLeads: boolean;
  archiveApprovedDeals: boolean;
  closeStaleDialers: boolean;
  routeLostLeadsToResearch: boolean;
};

type ScheduleDayTime = { day: "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT" | "SUN"; time: string };
type ScheduleDateTime = { date: string; time: string };

type AutoScheduleConfig = {
  enabled: boolean;
  frequency: "every_15m" | "hourly" | "every_6h" | "daily" | "weekly";
  runTime: string;
  timezone: string;
  weekdays: ScheduleDayTime[];
  specificDates: ScheduleDateTime[];
  rules: AutomationCronOptions;
  updatedAt?: string;
};

type AgentAllocation = {
  agentId: string;
  agentName: string;
  perDayLimit: number;
  previousUntouchedCount: number;
  newlyAddedCount: number;
  totalActiveCount: number;
  remainingCapacity: number;
  assignedLeads: Array<{ leadId?: number; leadCode: string | null; title: string; assignedAt: string }>;
};

type HistoryRow = {
  id: number;
  runType: string;
  rulesRan: string[];
  totalProcessed: number;
  counts: Record<string, number>;
  agentAllocationBreakdown: AgentAllocation[];
  triggeredByName: string | null;
  triggeredByRole: string | null;
  createdAt: string | null;
};

const WEEKDAYS: ScheduleDayTime["day"][] = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const WEEKDAY_LABELS: Record<ScheduleDayTime["day"], string> = {
  MON: "Monday", TUE: "Tuesday", WED: "Wednesday", THU: "Thursday", FRI: "Friday", SAT: "Saturday", SUN: "Sunday",
};

type Preview = {
  readyToAssign: number;
  unassigned: number;
  untouched24h: number;
  rejected: number;
  archived: number;
  lost?: number;
};

type Result = {
  ranAt: string;
  runType?: string;
  rulesRan?: string[];
  totalProcessed?: number;
  agentAllocationBreakdown?: AgentAllocation[];
  readyToAssignAllocated: number;
  unassignedBackToPool: number;
  rejectedCycled: number;
  archived: number;
  staleDialingClosed: number;
  lostLeadsRouted?: number;
  historyMasked: boolean;
  pool: Preview;
};

const DEFAULT_OPTIONS: AutomationCronOptions = {
  assignReadyToAssign: true,
  unassignUntouchedNew: true,
  unassignUntouchedNewAfter: "24h",
  cycleRejectedLeads: true,
  archiveApprovedDeals: true,
  closeStaleDialers: true,
  routeLostLeadsToResearch: true,
};

const DEFAULT_SCHEDULE: AutoScheduleConfig = {
  enabled: false,
  frequency: "daily",
  runTime: "00:00",
  timezone: "Asia/Kolkata",
  weekdays: [],
  specificDates: [],
  rules: { ...DEFAULT_OPTIONS },
};

const RULE_DEFS: Array<{
  key: keyof AutomationCronOptions;
  icon: typeof Users;
  title: string;
  body: string;
  badge: string;
}> = [
  {
    key: "assignReadyToAssign",
    icon: Sparkles,
    title: "Allocate Ready To Assign (Unassigned) leads to agents",
    body: "Smart Daily Top-Up: picks up ONLY leads in the 'Ready To Assign' state/tab and fills each agent up to their Per Day Lead Limit (Agents & HR -> Agent Slabs & Quotas, default 40) minus untouched NEW leads they still hold.",
    badge: "Ready To Assign only",
  },
  {
    key: "unassignUntouchedNew",
    icon: Users,
    title: "Unassign untouched NEW leads (24h)",
    body: "Any lead still in NEW with no call activity for 24 hours is pulled back from the agent into the Ready To Assign queue.",
    badge: "24h SLA",
  },
  {
    key: "cycleRejectedLeads",
    icon: Repeat,
    title: "Cycle rejected leads",
    body: "Not-interested / rejected leads rotate to the next eligible agent (round-robin by cycle count) while previous agent names are masked.",
    badge: "Round-robin",
  },
  {
    key: "archiveApprovedDeals",
    icon: Archive,
    title: "Archive approved Closed Won deals",
    body: "Closed Won leads move to the Archived stage (leaving the agent's active queue while remaining in earnings history).",
    badge: "Deals Won → Archived",
  },
  {
    key: "closeStaleDialers",
    icon: Trash2,
    title: "Close stale dialers (6h+)",
    body: "Dialing logs older than 6 hours are marked ABANDONED so call duration metrics stay accurate.",
    badge: "Telemetry hygiene",
  },
  {
    key: "routeLostLeadsToResearch",
    icon: AlertTriangle,
    title: "Route Lost Lead records to Research → Lost Leads tab",
    body: "Ensures any lead marked as 'Lost Lead' is automatically staged in the dedicated 'Lost Leads' tab inside Research and Assign to SYS.",
    badge: "Lost Leads sync",
  },
];

export function AutomationPanel() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [options, setOptions] = useState<AutomationCronOptions>(DEFAULT_OPTIONS);
  const [schedule, setSchedule] = useState<AutoScheduleConfig>(DEFAULT_SCHEDULE);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [savingOptions, setSavingOptions] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"rules" | "history">("rules");
  const [historyRows, setHistoryRows] = useState<HistoryRow[]>([]);
  const [historyRange, setHistoryRange] = useState<string>("last7");
  const [historyDate, setHistoryDate] = useState<string>("");
  const [historyBusy, setHistoryBusy] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [runningRule, setRunningRule] = useState<keyof AutomationCronOptions | null>(null);
  const [newScheduleDate, setNewScheduleDate] = useState<string>("");
  const [newScheduleDateTime, setNewScheduleDateTime] = useState<string>("00:00");
  const [leadModal, setLeadModal] = useState<{ id: number | null; code: string | null; open: boolean }>({ id: null, code: null, open: false });

  function openLeadView(leadId?: number, leadCode?: string | null) {
    if (!leadId && !leadCode) return;
    setLeadModal({ id: leadId ?? null, code: leadCode ?? null, open: true });
  }

  const load = useCallback(async () => {
    const res = await fetch("/api/cron/daily-cleanup", { cache: "no-store" });
    if (res.ok) {
      const json = (await safeJson(res)) as {
        preview: Preview;
        automationCronConfig?: AutomationCronOptions;
        autoScheduleConfig?: AutoScheduleConfig;
        history?: HistoryRow[];
      };
      setPreview(json.preview);
      if (json.history) setHistoryRows(json.history);
      if (json.automationCronConfig) setOptions(json.automationCronConfig);
      if (json.autoScheduleConfig) setSchedule(json.autoScheduleConfig);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep Ready To Assign count live on auto-sync pulse
  useEffect(() => {
    const onSync = () => void load();
    window.addEventListener("ags-autosync", onSync);
    return () => window.removeEventListener("ags-autosync", onSync);
  }, [load]);

  function toggleOption(key: keyof AutomationCronOptions) {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function toggleScheduleRule(key: keyof AutomationCronOptions) {
    setSchedule((prev) => ({
      ...prev,
      rules: { ...prev.rules, [key]: !prev.rules[key] },
    }));
  }

  const loadHistory = useCallback(async (range: string) => {
    setHistoryBusy(true);
    try {
      const res = await fetch(`/api/cron/daily-cleanup?historyRange=${encodeURIComponent(range)}`, { cache: "no-store" });
      if (res.ok) {
        const json = (await safeJson(res)) as { history?: HistoryRow[] };
        setHistoryRows(json.history ?? []);
      }
    } finally {
      setHistoryBusy(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "history") {
      void loadHistory(historyRange === "specific" && historyDate ? historyDate : historyRange);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, historyRange]);

  function toggleScheduleDay(day: ScheduleDayTime["day"]) {
    setSchedule((prev) => {
      const exists = prev.weekdays.some((w) => w.day === day);
      return {
        ...prev,
        weekdays: exists
          ? prev.weekdays.filter((w) => w.day !== day)
          : [...prev.weekdays, { day, time: prev.runTime || "00:00" }].sort(
              (a, b) => WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day),
            ),
      };
    });
  }

  function setScheduleDayTime(day: ScheduleDayTime["day"], time: string) {
    setSchedule((prev) => ({
      ...prev,
      weekdays: prev.weekdays.map((w) => (w.day === day ? { ...w, time } : w)),
    }));
  }

  function addSpecificDate() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newScheduleDate)) {
      toast.error("Pick a calendar date first");
      return;
    }
    setSchedule((prev) => {
      if (prev.specificDates.some((d) => d.date === newScheduleDate)) return prev;
      return {
        ...prev,
        specificDates: [...prev.specificDates, { date: newScheduleDate, time: newScheduleDateTime || "00:00" }].sort(
          (a, b) => a.date.localeCompare(b.date),
        ),
      };
    });
    setNewScheduleDate("");
  }

  async function runSingleRule(key: keyof AutomationCronOptions) {
    const def = RULE_DEFS.find((r) => r.key === key);
    setRunningRule(key);
    setBusy(true);
    try {
      const res = await fetch("/api/cron/daily-cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run-rule", rule: key }),
      });
      const json = (await safeJson(res)) as Result & { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "Run failed");
      setResult(json);
      setLastRun(json.ranAt);
      toast.success(`Ran single rule: ${def?.title ?? key}`);
      await load();
      await loadHistory(historyRange === "specific" && historyDate ? historyDate : historyRange);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Run failed");
    } finally {
      setRunningRule(null);
      setBusy(false);
    }
  }

  async function saveOptions() {
    setSavingOptions(true);
    try {
      const res = await fetch("/api/cron/daily-cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save-config", options }),
      });
      const json = (await safeJson(res)) as { error?: string; preview?: Preview };
      if (!res.ok) throw new Error(json?.error ?? "Failed to save options");
      if (json.preview) setPreview(json.preview);
      toast.success("Automation / Cron options saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save options");
    } finally {
      setSavingOptions(false);
    }
  }

  async function saveAutoSchedule() {
    setSavingSchedule(true);
    try {
      const res = await fetch("/api/cron/daily-cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save-config", options, autoSchedule: schedule }),
      });
      const json = (await safeJson(res)) as {
        error?: string;
        autoScheduleConfig?: AutoScheduleConfig;
        preview?: Preview;
      };
      if (!res.ok) throw new Error(json?.error ?? "Failed to save Auto-Schedule");
      if (json.autoScheduleConfig) setSchedule(json.autoScheduleConfig);
      if (json.preview) setPreview(json.preview);
      toast.success("Changes saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save Auto-Schedule");
    } finally {
      setSavingSchedule(false);
    }
  }

  async function run() {
    const anyChecked = Object.values(options).some(Boolean);
    if (!anyChecked) {
      toast.error("Check at least one automation option before running");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/cron/daily-cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ options }),
      });
      const json = (await safeJson(res)) as Result & { error?: string };
      if (res.ok) {
        setResult(json);
        setLastRun(json.ranAt);
        toast.success("Checked automation rules executed");
        await load();
      } else {
        toast.error(json?.error ?? "Run failed");
      }
    } finally {
      setBusy(false);
    }
  }

  const readyToAssignCount = preview?.readyToAssign ?? preview?.unassigned ?? 0;
  const checkedOptionsCount = Object.values(options).filter(Boolean).length;
  const checkedScheduleCount = Object.values(schedule.rules).filter(Boolean).length;

  return (
    <div className="space-y-4 p-3 lg:p-6">
      {/* ---- top live stat cards ---- */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat
          label="Untouched 24h"
          value={num(preview?.untouched24h ?? 0)}
          tone="warn"
          hint="will return to Ready To Assign"
        />
        <Stat
          label="Rejected / not interested"
          value={num(preview?.rejected ?? 0)}
          tone="danger"
          hint="ready to cycle"
        />
        <Stat label="Archived" value={num(preview?.archived ?? 0)} hint="in Archived stage" />
        <Stat
          label="Ready To Assign (Unassigned)"
          value={num(readyToAssignCount)}
          tone="info"
          hint="eligible for automation"
        />
      </div>

      {/* ---- Automation tabs (preserve existing design language) ---- */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Automation sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "rules"}
          onClick={() => setActiveTab("rules")}
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold shadow-sm transition",
            activeTab === "rules"
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
          )}
        >
          <Timer className="h-3.5 w-3.5" /> Automation / Cron
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          onClick={() => setActiveTab("history")}
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold shadow-sm transition",
            activeTab === "history"
              ? "border-violet-600 bg-violet-600 text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
          )}
        >
          <HistoryIcon className="h-3.5 w-3.5" /> Cron Execution History &amp; Logs
          <span
            className={cn(
              "flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-black tabular-nums",
              activeTab === "history" ? "bg-white text-violet-700" : "bg-violet-600 text-white",
            )}
          >
            {num(historyRows.length)}
          </span>
        </button>
      </div>

      {/* ---- Section 1: Manual / Instant Automation & Cron Options with Checkboxes ---- */}
      <div className={cn("rounded-2xl border bg-white p-4 shadow-sm", activeTab === "history" && "hidden")}>
        {/* Individual one-click rule buttons */}
        <div className="mb-4 rounded-xl border border-blue-100 bg-blue-50/50 p-3">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-blue-800">
            Run a single rule now (one-click)
          </p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {RULE_DEFS.map((r) => (
              <Button
                key={r.key}
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void runSingleRule(r.key)}
                title={r.body}
                className="h-auto justify-start gap-1.5 whitespace-normal bg-white py-2 text-left text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-800"
              >
                {runningRule === r.key ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                )}
                <span className="whitespace-normal leading-tight">{r.title}</span>
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-bold">
              <Timer className="h-4 w-4 text-blue-600" /> Daily cleanup, Ready To Assign allocation &amp; lead cycling job
            </p>
            <p className="text-[11px] text-muted-foreground">
              Endpoint: <code>POST /api/cron/daily-cleanup</code> · Check/uncheck the rules below ({checkedOptionsCount}/
              {RULE_DEFS.length} enabled). Only leads in the <strong>Ready To Assign</strong> tab are picked up for agent
              allocation.
              {lastRun ? ` Last run ${new Date(lastRun).toLocaleString("en-IN")}.` : " Not run in this session."}
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => void load()}>
              <RefreshCcw className="h-4 w-4" /> Refresh stats
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="flex-1 sm:flex-none"
              disabled={savingOptions}
              onClick={() => void saveOptions()}
            >
              {savingOptions ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save options
            </Button>
            <Button size="sm" className="flex-1 sm:flex-none" disabled={busy} onClick={() => void run()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock className="h-4 w-4" />}
              {busy ? "Running…" : `Run checked (${checkedOptionsCount}) now`}
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Automation / Cron Rules (Check to Enable)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                setOptions((prev) => ({
                  ...prev,
                  assignReadyToAssign: true,
                  unassignUntouchedNew: true,
                  cycleRejectedLeads: true,
                  archiveApprovedDeals: true,
                  closeStaleDialers: true,
                  routeLostLeadsToResearch: true,
                }))
              }
              className="text-[11px] font-semibold text-blue-600 hover:underline"
            >
              Check all
            </button>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={() =>
                setOptions((prev) => ({
                  ...prev,
                  assignReadyToAssign: false,
                  unassignUntouchedNew: false,
                  cycleRejectedLeads: false,
                  archiveApprovedDeals: false,
                  closeStaleDialers: false,
                  routeLostLeadsToResearch: false,
                }))
              }
              className="text-[11px] font-semibold text-slate-500 hover:underline"
            >
              Uncheck all
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {RULE_DEFS.map((r) => {
            const checked = Boolean(options[r.key]);
            const isUnassign = r.key === "unassignUntouchedNew";
            const threshold = options.unassignUntouchedNewAfter;
            const thresholdLabel = threshold === "24h" ? "24h" : threshold === "3d" ? "3 Days" : threshold === "7d" ? "7 Days" : "10 Days";
            return (
              <label
                key={r.key}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition",
                  checked
                    ? "border-blue-300 bg-blue-50/40 shadow-xs"
                    : "border-slate-200 bg-slate-50/50 opacity-75 hover:opacity-100",
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleOption(r.key)}
                  aria-label={isUnassign ? `Unassign untouched NEW leads (${thresholdLabel})` : r.title}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-blue-600"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <r.icon className="h-3.5 w-3.5 shrink-0 text-blue-600" /> {isUnassign ? `Unassign untouched NEW leads (${thresholdLabel})` : r.title}
                    </p>
                    <Badge variant={checked ? "default" : "muted"}>{isUnassign ? `${thresholdLabel} SLA` : r.badge}</Badge>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{isUnassign ? `Any lead still in NEW with no call activity, no status changes, no notes, and no pipeline movement for ${thresholdLabel} is pulled back from the agent into the Ready To Assign queue. Worked/active leads are never unassigned.` : r.body}</p>
                  {isUnassign ? (
                    <div className="mt-2 flex items-center gap-2" onClick={(e) => e.preventDefault()}>
                      <span className="text-[10px] font-semibold text-slate-600">Unassign after:</span>
                      <select
                        value={threshold}
                        onChange={(e) => setOptions((prev) => ({ ...prev, unassignUntouchedNewAfter: e.target.value as UnassignUntouchedAfter }))}
                        className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700"
                      >
                        <option value="24h">24h</option>
                        <option value="3d">3 Days</option>
                        <option value="7d">7 Days</option>
                        <option value="10d">10 Days</option>
                      </select>
                    </div>
                  ) : null}
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* ---- Section 2: Auto-Schedule Feature with Checkboxes ---- */}
      <div className={cn("rounded-2xl border bg-white p-4 shadow-sm", activeTab === "history" && "hidden")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-bold">
              <CalendarClock className="h-4 w-4 text-violet-600" /> Auto-Schedule Configuration
            </p>
            <p className="text-[11px] text-muted-foreground">
              Configure automatic scheduled execution and check exactly which automation rules run on schedule (
              {checkedScheduleCount}/{RULE_DEFS.length} scheduled rules selected).
              {schedule.updatedAt ? ` Saved ${new Date(schedule.updatedAt).toLocaleString("en-IN")}.` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-900">
              <input
                type="checkbox"
                checked={schedule.enabled}
                onChange={(e) => setSchedule((prev) => ({ ...prev, enabled: e.target.checked }))}
                aria-label="Enable Auto-Schedule"
                className="h-4 w-4 cursor-pointer accent-violet-600"
              />
              Enable Auto-Schedule
            </label>
            <Button
              size="sm"
              className="bg-violet-600 text-white hover:bg-violet-700"
              disabled={savingSchedule}
              onClick={() => void saveAutoSchedule()}
            >
              {savingSchedule ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Save Auto-Schedule
            </Button>
          </div>
        </div>

        {/* Multi-day + custom date/time Auto-Schedule controls */}
        <div className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Run on selected days of the week (custom time per day)
            </p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
              {WEEKDAYS.map((day) => {
                const entry = schedule.weekdays.find((w) => w.day === day);
                const checked = Boolean(entry);
                return (
                  <label
                    key={day}
                    className={cn(
                      "flex items-center gap-2 rounded-lg border px-2.5 py-2 transition",
                      checked ? "border-violet-300 bg-violet-50/60" : "border-slate-200 bg-white",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScheduleDay(day)}
                      aria-label={`Schedule on ${WEEKDAY_LABELS[day]}`}
                      className="h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-violet-600"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-slate-800">{WEEKDAY_LABELS[day]}</span>
                      <span className="block text-[10px] uppercase tracking-wide text-slate-400">{day}</span>
                    </span>
                    <Input
                      type="time"
                      aria-label={`${WEEKDAY_LABELS[day]} execution time`}
                      value={entry?.time ?? schedule.runTime ?? "00:00"}
                      disabled={!checked}
                      onChange={(e) => setScheduleDayTime(day, e.target.value)}
                      className="h-8 w-auto bg-white px-1.5 text-xs disabled:opacity-40"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              And/or on specific calendar dates (custom time each)
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="schedule-specific-date">Calendar date</Label>
                <Input
                  id="schedule-specific-date"
                  type="date"
                  value={newScheduleDate}
                  onChange={(e) => setNewScheduleDate(e.target.value)}
                  className="bg-white"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="schedule-specific-time">Execution time</Label>
                <Input
                  id="schedule-specific-time"
                  type="time"
                  value={newScheduleDateTime}
                  onChange={(e) => setNewScheduleDateTime(e.target.value)}
                  className="bg-white"
                />
              </div>
              <Button size="sm" variant="outline" onClick={addSpecificDate} className="bg-white">
                <Plus className="h-4 w-4" /> Add date
              </Button>
              <div className="space-y-1">
                <Label htmlFor="schedule-tz">Timezone</Label>
                <NativeSelect
                  id="schedule-tz"
                  value={schedule.timezone}
                  onChange={(e) => setSchedule((prev) => ({ ...prev, timezone: e.target.value }))}
                  className="bg-white"
                >
                  <option value="Asia/Kolkata">IST (Asia/Kolkata)</option>
                  <option value="UTC">UTC</option>
                </NativeSelect>
              </div>
            </div>
            {schedule.specificDates.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {schedule.specificDates.map((d) => (
                  <span
                    key={d.date}
                    className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-violet-900"
                  >
                    {d.date} · {d.time}
                    <button
                      type="button"
                      aria-label={`Remove ${d.date}`}
                      onClick={() =>
                        setSchedule((prev) => ({
                          ...prev,
                          specificDates: prev.specificDates.filter((x) => x.date !== d.date),
                        }))
                      }
                      className="text-violet-500 hover:text-violet-800"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">
                No specific dates selected — the weekly day schedule above applies.
              </p>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Scheduled Options (Check Which Rules Run on Auto-Schedule)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                setSchedule((prev) => ({
                  ...prev,
                  rules: {
                    ...prev.rules,
                    assignReadyToAssign: true,
                    unassignUntouchedNew: true,
                    cycleRejectedLeads: true,
                    archiveApprovedDeals: true,
                    closeStaleDialers: true,
                    routeLostLeadsToResearch: true,
                  },
                }))
              }
              className="text-[11px] font-semibold text-violet-600 hover:underline"
            >
              Check all scheduled
            </button>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={() =>
                setSchedule((prev) => ({
                  ...prev,
                  rules: {
                    ...prev.rules,
                    assignReadyToAssign: false,
                    unassignUntouchedNew: false,
                    cycleRejectedLeads: false,
                    archiveApprovedDeals: false,
                    closeStaleDialers: false,
                    routeLostLeadsToResearch: false,
                  },
                }))
              }
              className="text-[11px] font-semibold text-slate-500 hover:underline"
            >
              Uncheck all
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {RULE_DEFS.map((r) => {
            const checked = Boolean(schedule.rules[r.key]);
            const isUnassign = r.key === "unassignUntouchedNew";
            const threshold = schedule.rules.unassignUntouchedNewAfter;
            const thresholdLabel = threshold === "24h" ? "24h" : threshold === "3d" ? "3 Days" : threshold === "7d" ? "7 Days" : "10 Days";
            return (
              <label
                key={`sched-${r.key}`}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition",
                  checked
                    ? "border-violet-300 bg-violet-50/40 shadow-xs"
                    : "border-slate-200 bg-slate-50/50 opacity-75 hover:opacity-100",
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleScheduleRule(r.key)}
                  aria-label={`Schedule ${isUnassign ? `Unassign untouched NEW leads (${thresholdLabel})` : r.title}`}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-violet-600"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <r.icon className="h-3.5 w-3.5 shrink-0 text-violet-600" /> {isUnassign ? `Unassign untouched NEW leads (${thresholdLabel})` : r.title}
                    </p>
                    <Badge variant={checked ? "success" : "muted"}>
                      {checked ? "Scheduled" : "Skipped"}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{isUnassign ? `Any lead still in NEW with no call activity, no status changes, no notes, and no pipeline movement for ${thresholdLabel} is pulled back into Ready To Assign. Worked/active leads are never unassigned.` : r.body}</p>
                  {isUnassign ? (
                    <div className="mt-2 flex items-center gap-2" onClick={(e) => e.preventDefault()}>
                      <span className="text-[10px] font-semibold text-slate-600">Unassign after:</span>
                      <select
                        value={threshold}
                        onChange={(e) => setSchedule((prev) => ({ ...prev, rules: { ...prev.rules, unassignUntouchedNewAfter: e.target.value as UnassignUntouchedAfter } }))}
                        className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700"
                      >
                        <option value="24h">24h</option>
                        <option value="3d">3 Days</option>
                        <option value="7d">7 Days</option>
                        <option value="10d">10 Days</option>
                      </select>
                    </div>
                  ) : null}
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* ---- Cron Execution History & Logs tab ---- */}
      {activeTab === "history" ? (
        <div className="rounded-2xl border bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <HistoryIcon className="h-4 w-4 text-violet-600" /> Cron Execution History &amp; Logs
              </p>
              <p className="text-[11px] text-muted-foreground">
                Every completed full job and individual rule run, with per-rule counts and the Agent Allocation
                Breakdown (who received which leads). Stored in Supabase <code>cron_execution_logs</code> and mirrored
                to Turso <code>turso_audit_logs</code>.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="history-range">Days / Date Range</Label>
                <NativeSelect
                  id="history-range"
                  value={historyRange}
                  onChange={(e) => setHistoryRange(e.target.value)}
                  className="h-9 w-auto min-w-[10rem] bg-white text-xs font-semibold"
                >
                  <option value="today">Today</option>
                  <option value="yesterday">Yesterday</option>
                  <option value="last7">Last 7 Days</option>
                  <option value="last30">Last 30 Days</option>
                  <option value="specific">Specific date…</option>
                </NativeSelect>
              </div>
              {historyRange === "specific" ? (
                <div className="space-y-1">
                  <Label htmlFor="history-date">Date</Label>
                  <Input
                    id="history-date"
                    type="date"
                    value={historyDate}
                    onChange={(e) => setHistoryDate(e.target.value)}
                    className="h-9 bg-white text-xs"
                  />
                </div>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                disabled={historyBusy}
                onClick={() => void loadHistory(historyRange === "specific" && historyDate ? historyDate : historyRange)}
                className="h-9 gap-1.5"
              >
                {historyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
                Refresh history
              </Button>
            </div>
          </div>

          <div className="mt-3 space-y-2.5">
            {historyBusy && historyRows.length === 0 ? (
              <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading execution history…
              </p>
            ) : historyRows.length === 0 ? (
              <div className="rounded-xl border border-dashed p-6 text-center">
                <HistoryIcon className="mx-auto h-6 w-6 text-slate-300" />
                <p className="mt-2 text-sm font-bold text-slate-700">No cron executions in this range</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Run the full job or a single rule above and the execution will appear here with its full breakdown.
                </p>
              </div>
            ) : (
              historyRows.map((row) => {
                const expanded = expandedLogId === row.id;
                const ruleLabel = (key: string) =>
                  RULE_DEFS.find((r) => r.key === key)?.title ?? key;
                return (
                  <div key={row.id} className="rounded-xl border border-slate-200 bg-white shadow-sm">
                    <button
                      type="button"
                      onClick={() => setExpandedLogId(expanded ? null : row.id)}
                      aria-expanded={expanded}
                      className="flex w-full flex-wrap items-center gap-2 px-3.5 py-3 text-left"
                    >
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wide",
                          row.runType === "RULE" ? "bg-violet-100 text-violet-800" : "bg-blue-100 text-blue-800",
                        )}
                      >
                        {row.runType === "RULE" ? "Single rule" : "Full job"}
                      </span>
                      <span className="text-xs font-bold text-slate-800">
                        {row.createdAt ? dateTime(row.createdAt) : "—"}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        by {row.triggeredByName ?? "System"} ({row.triggeredByRole ?? "—"})
                      </span>
                      <span className="ml-auto flex items-center gap-1.5">
                        <Badge variant="muted">{num(row.totalProcessed)} processed</Badge>
                        <Badge variant="outline">{row.rulesRan.length} rule{row.rulesRan.length === 1 ? "" : "s"}</Badge>
                        <span className="text-slate-400">{expanded ? "▾" : "▸"}</span>
                      </span>
                    </button>

                    <div className="flex flex-wrap gap-1.5 px-3.5 pb-3">
                      {row.rulesRan.map((rk) => (
                        <span
                          key={rk}
                          className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                        >
                          {ruleLabel(rk)}: <strong className="tabular-nums">{num(row.counts[rk] ?? 0)}</strong>
                        </span>
                      ))}
                      {row.rulesRan.length === 0 ? (
                        <span className="text-[11px] text-muted-foreground">No rules recorded</span>
                      ) : null}
                    </div>

                    {expanded ? (
                      <div className="border-t px-3.5 py-3">
                        <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Agent Allocation Breakdown — who received which leads
                        </p>
                        {row.agentAllocationBreakdown.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground">
                            No Ready To Assign leads were allocated in this run.
                          </p>
                        ) : (
                          <div className="space-y-3">
                            {row.agentAllocationBreakdown.map((a) => (
                              <div key={a.agentId} className="rounded-lg border border-violet-100 bg-violet-50/40 p-2.5">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                  <span className="font-bold text-slate-900">{a.agentName}</span>
                                  <span className="text-muted-foreground">
                                    Limit <strong className="text-slate-700">{num(a.perDayLimit)}/day</strong>
                                  </span>
                                  <span className="text-muted-foreground">
                                    Previous Untouched:{" "}
                                    <strong className="text-amber-700">{num(a.previousUntouchedCount)}</strong>
                                  </span>
                                  <span className="text-muted-foreground">
                                    Newly Added: <strong className="text-emerald-700">{num(a.newlyAddedCount)}</strong>
                                  </span>
                                  <span className="text-muted-foreground">
                                    Total Active: <strong className="text-slate-800">{num(a.totalActiveCount)}</strong>
                                  </span>
                                  <span className="text-muted-foreground">
                                    Remaining: <strong className="text-slate-700">{num(a.remainingCapacity)}</strong>
                                  </span>
                                </div>
                                {a.assignedLeads.length > 0 ? (
                                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                                    {a.assignedLeads.map((l, i) => (
                                      <span
                                        key={`${l.leadCode ?? "lead"}-${i}`}
                                        className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-white px-2 py-0.5 text-[10px] font-medium text-violet-900"
                                        title={l.assignedAt ? `Assigned ${dateTime(l.assignedAt)}` : undefined}
                                      >
                                        {l.title}
                                        {l.leadCode ? <span className="font-mono text-[9px] text-slate-400">{l.leadCode}</span> : null}
                                        <button
                                          type="button"
                                          aria-label="View lead"
                                          className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-violet-600 hover:bg-violet-100 hover:text-violet-900"
                                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); void openLeadView(l.leadId, l.leadCode); }}
                                        >
                                          <Search className="h-3 w-3" />
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {/* ---- Run result summary ---- */}
      {result ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="text-sm font-bold text-emerald-800">Automation run complete</p>
          <ul className="mt-2 space-y-1 text-xs text-emerald-800">
            <li>
              • Ready To Assign leads allocated to agents:{" "}
              <strong>{num(result.readyToAssignAllocated ?? 0)}</strong>
            </li>
            <li>
              • Untouched ({options.unassignUntouchedNewAfter === "24h" ? "24h" : options.unassignUntouchedNewAfter === "3d" ? "3 Days" : options.unassignUntouchedNewAfter === "7d" ? "7 Days" : "10 Days"}) leads returned to Ready To Assign:{" "}
              <strong>{num(result.unassignedBackToPool)}</strong>
            </li>
            <li>
              • Rejected leads cycled to a new agent: <strong>{num(result.rejectedCycled)}</strong> (agent names masked)
            </li>
            <li>
              • Approved Closed Won deals moved to Archived: <strong>{num(result.archived)}</strong>
            </li>
            <li>
              • Stale dialing logs closed: <strong>{num(result.staleDialingClosed)}</strong>
            </li>
          </ul>
          {result.agentAllocationBreakdown && result.agentAllocationBreakdown.length > 0 ? (
            <div className="mt-3 rounded-lg border border-emerald-200 bg-white/70 p-2.5">
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
                Agent Allocation Breakdown
              </p>
              <div className="space-y-2 text-[11px] text-emerald-900">
                {result.agentAllocationBreakdown.map((a) => (
                  <div key={a.agentId} className="rounded-lg border border-emerald-100 bg-white px-2.5 py-2">
                    <p>
                      <Link href={`/agents/${a.agentId}`} className="font-bold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">{a.agentName}</Link> — Previous Untouched {num(a.previousUntouchedCount)} · Newly Added{" "}
                      {num(a.newlyAddedCount)} · Total Active {num(a.totalActiveCount)} / {num(a.perDayLimit)} limit
                    </p>
                    {a.assignedLeads && a.assignedLeads.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {a.assignedLeads.map((l, i) => (
                          <span
                            key={`${l.leadCode ?? "lead"}-${i}`}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-900"
                          >
                            {l.title}
                            {l.leadCode ? <span className="font-mono text-[9px] text-emerald-700/70">{l.leadCode}</span> : null}
                            <button
                              type="button"
                              aria-label="View lead"
                              className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-emerald-700 hover:bg-emerald-100"
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); void openLeadView(l.leadId, l.leadCode); }}
                            >
                              <Search className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant="success">history masked</Badge>
            <Badge variant="muted">
              Ready To Assign (Unassigned): {num(result.pool.readyToAssign ?? result.pool.unassigned)} lead(s)
            </Badge>
            <Badge variant="muted">archived total: {num(result.pool.archived)}</Badge>
          </div>
        </div>
      ) : null}

      <LeadQuickResearchModal
        leadId={leadModal.id}
        leadCode={leadModal.code}
        open={leadModal.open}
        onOpenChange={(v) => setLeadModal((m) => ({ ...m, open: v }))}
        onSaved={() => {}}
      />
    </div>
  );
}
