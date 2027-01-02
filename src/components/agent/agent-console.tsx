"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCcw, Repeat, Search, Clock } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/app-shell";
import { LeadModal } from "@/components/agent/lead-modal";
import { ThemedMyLeads, type ThemedLeadRow } from "@/components/agent/my-leads-themed";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { EmptyState, Input, Label, NativeSelect, SectionCard, Stat, Textarea } from "@/components/ui/field";
import { AGENT_FILTERS } from "@/lib/rbac";
import { cn, hms, num, timeAgo } from "@/lib/utils";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { pingRequestCounts } from "@/components/shared/request-counts";
import { safeJson } from "@/lib/safe-json";
import { startPoll } from "@/lib/client-guard";
import { MY_LEADS_STATUS_PILLS, statusLabel } from "@/lib/my-leads";
import { myLeadsStyle } from "@/lib/my-leads-themes";
import { StatusBadge } from "@/components/agent/lead-fields-15";

/** Status filter options for My Leads — "ALL" plus the agent pipeline stages. */
const STATUS_FILTERS = [{ key: "ALL", label: "All", dot: "bg-slate-400" }, ...AGENT_FILTERS] as const;

type LeadRow = ThemedLeadRow & {
  nicheColor: string;
  accessUnlocked?: boolean;
  callCount: number;
  lastTouchedAt: string | null;
  assignedAt: string | null;
  canDial?: boolean;
};

type RecentLog = {
  id: string;
  leadId: number;
  title: string;
  status: string;
  notes: string;
  outcome?: string;
  amount?: string;
  at: string;
};

function str(v: unknown): string | null {
  return v === null || v === undefined || v === "" ? null : String(v);
}

export function AgentConsole() {
  const { nicheId, user, niches } = useApp();
  // Admin-controlled display mode for the status filter (Settings → System):
  // "buttons" = inline pills, "dropdown" = clean select. Polled via flags.
  const { flags } = useFeatureFlags();
  // Admin Control Panel -> My Leads Layout & Theme (25 styles).
  const style = myLeadsStyle(flags.agentLeadsLayoutStyle);
  const layout = style.value;
  const isDark = style.tokens.dark;
  const isKanban = style.family === "kanban";

  const [tab, setTab] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [data, setData] = useState<{
    rows: LeadRow[];
    total: number;
    totalPages: number;
    tabCounts: Record<string, number>;
    callsLogged: number;
    fieldPolicy?: Record<string, string>;
  } | null>(null);
  const [openLead, setOpenLead] = useState<number | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [recent, setRecent] = useState<RecentLog[]>([]);
  const [todaySeconds, setTodaySeconds] = useState(0);
  const [requestOpen, setRequestOpen] = useState(false);
  const [reqQty, setReqQty] = useState(10);
  const [reqNote, setReqNote] = useState("");
  const [reqNiche, setReqNiche] = useState(0);
  const [reqBusy, setReqBusy] = useState(false);
  const [replaceLeadId, setReplaceLeadId] = useState(0);
  const [replaceReason, setReplaceReason] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({
      tab,
      page: String(page),
      // The Kanban board needs the whole working set, not one 20-row page.
      pageSize: isKanban ? "100" : "20",
    });
    if (nicheId) params.set("nicheId", String(nicheId));
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/agent/leads?${params.toString()}`, { cache: "no-store" });
    if (res.ok) setData(await safeJson(res));
    setLoading(false);
  }, [tab, page, nicheId, q, isKanban]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [tab, nicheId, q]);

  // Active-today stat mirrors the server snapshot and ticks ONLY while the tab
  // is visible, matching the Page Visibility tracker that syncs every 60s.
  useEffect(() => {
    let alive = true;
    const ping = () => {
      void fetch("/api/agent/track-time")
        .then(async (r) => (r.ok ? await safeJson(r) : null))
        .then((j: { today?: { activeSeconds?: number } } | null) => {
          if (alive && j?.today) setTodaySeconds(j.today.activeSeconds ?? 0);
        })
        .catch(() => undefined);
    };
    void ping();
    const stopLoad = startPoll(ping, { everyMs: 60_000, immediate: false, label: "agent-console" });
    const tick = setInterval(() => {
      if (document.visibilityState === "visible") setTodaySeconds((s) => s + 1);
    }, 1000);
    return () => {
      alive = false;
      stopLoad();
      clearInterval(tick);
    };
  }, []);

  /**
   * A status/notes report was saved (from a layout's quick form OR the detail
   * modal). Patch the row in place so the list badge, KPI counts and recent
   * call history update IMMEDIATELY, then re-sync from the server in the
   * background — no page reload, no spinner flicker.
   */
  const handleReportDone = useCallback(
    async (
      leadId: number,
      info: { status?: string; notes?: string; callOutcome?: string; leadCloseAmount?: string },
    ) => {
      setOpenLead((cur) => (cur === leadId ? null : cur));
      setData((cur) => {
        if (!cur) return cur;
        const rows = cur.rows.map((r) =>
          r.id === leadId
            ? ({
                ...r,
                status: info.status ?? r.status,
                call_status: info.status ? statusLabel(info.status) : r.call_status,
                call_outcome: info.callOutcome ?? r.call_outcome,
                ...(info.leadCloseAmount !== undefined && info.leadCloseAmount !== ""
                  ? { lead_close_amount: info.leadCloseAmount, dealAmount: info.leadCloseAmount }
                  : {}),
                lastTouchedAt: new Date().toISOString(),
                callCount: Number(r.callCount ?? 0) + 1,
              } as LeadRow)
            : r,
        );
        const tabCounts = { ...cur.tabCounts };
        if (info.status) tabCounts[info.status] = (tabCounts[info.status] ?? 0) + 1;
        return { ...cur, rows, tabCounts, callsLogged: (cur.callsLogged ?? 0) + 1 };
      });

      const known = data?.rows.find((r) => r.id === leadId);
      setRecent((cur) =>
        [
          {
            id: `${leadId}-${Date.now()}`,
            leadId,
            title: String(known?.business_name ?? known?.title ?? known?.businessName ?? `Lead #${leadId}`),
            status: info.status ?? "",
            notes: info.notes ?? "",
            outcome: info.callOutcome,
            amount: info.leadCloseAmount,
            at: new Date().toISOString(),
          },
          ...cur,
        ].slice(0, 6),
      );

      void load();
    },
    [data?.rows, load],
  );

  async function sendReplace() {
    if (replaceLeadId === 0) {
      toast.error("Select the lead you want replaced");
      return;
    }
    if (replaceReason.trim().length < 10) {
      toast.error("Reason must be at least 10 characters");
      return;
    }
    setReqBusy(true);
    const res = await fetch("/api/leads/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "REPLACE_LEAD", leadId: replaceLeadId, reason: replaceReason.trim() }),
    });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success("Replacement request sent to Admin/HR/Manager");
      pingRequestCounts();
      setRequestOpen(false);
      setReplaceReason("");
      setReplaceLeadId(0);
    } else toast.error(json?.error ?? "Could not send request");
    setReqBusy(false);
  }

  async function sendRequest() {
    setReqBusy(true);
    const res = await fetch("/api/agent/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quantity: reqQty, nicheId: reqNiche || undefined, note: reqNote }),
    });
    if (res.ok) {
      toast.success("Request sent to Admin/HR");
      pingRequestCounts();
      setRequestOpen(false);
      setReqNote("");
    } else toast.error("Could not send request");
    setReqBusy(false);
  }

  /** Stable identities: the modal is a child that must not re-fetch on parent renders. */
  const closeLeadModal = useCallback(() => setOpenLead(null), []);
  const handleLeadChanged = useCallback(
    (info?: { status?: string; notes?: string; callOutcome?: string; leadCloseAmount?: string }) => {
      if (!info || !openLead) {
        void load();
        return;
      }
      void handleReportDone(openLead, info);
    },
    [openLead, handleReportDone, load],
  );

  const rows = useMemo(() => (data?.rows ?? []) as LeadRow[], [data?.rows]);
  const counts = data?.tabCounts ?? {};
  const totalAssigned = Object.values(counts).reduce((a, b) => a + b, 0);
  const activeTab = STATUS_FILTERS.find((f) => f.key === tab);

  /** Top KPI counts: All + the six working stages + calls logged. */
  const kpis: Array<{ key: string; label: string; value: number; dot?: string }> = [
    { key: "ALL", label: "All", value: totalAssigned },
    ...MY_LEADS_STATUS_PILLS.map((p) => ({
      key: p.key as string,
      label: p.label,
      value: Number(counts[p.key] ?? 0),
      dot: p.dot,
    })),
    { key: "CALLS", label: "Calls logged", value: Number(data?.callsLogged ?? 0) },
  ];

  // The style's own page background drives the whole workspace shell.
  const shellCls = cn(style.tokens.page, style.tokens.text, style.tokens.typography);
  const mutedCls = isDark ? "text-slate-400" : "text-muted-foreground";

  const emptyState = (
    <EmptyState
      title={totalAssigned === 0 ? "No leads found" : "No leads in this bucket"}
      hint={
        totalAssigned === 0
          ? "You have no leads assigned yet. Ask Admin/HR for an allocation, or use Request Replace Lead once leads arrive."
          : "Nothing in this status right now. Tap another KPI card above to switch status."
      }
      icon="📋"
    />
  );

  return (
    <div className={cn("min-h-[calc(100dvh-4rem)] space-y-3 p-3 sm:p-4 lg:p-6", shellCls)}>
      {/* ── KPI counts — tap a card to filter (updates instantly on every report) ── */}
      <div className="thin-scroll -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {kpis.map((k) => {
          const active = k.key === tab || (k.key === "CALLS" && false);
          const clickable = k.key !== "CALLS";
          return (
            <button
              key={k.key}
              type="button"
              disabled={!clickable}
              onClick={() => clickable && setTab(k.key)}
              aria-pressed={active}
              className={cn(
                "min-w-[104px] shrink-0 rounded-xl border p-2 text-left shadow-sm transition sm:min-w-[128px] sm:p-3",
                active
                  ? isDark
                    ? "border-blue-500/60 bg-slate-800"
                    : "border-blue-500 bg-blue-50"
                  : isDark
                    ? "border-slate-800 bg-slate-900"
                    : "border-slate-200 bg-white",
                !clickable && "cursor-default",
              )}
            >
              <span className={cn("flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide", mutedCls)}>
                {k.dot ? <span className={cn("h-2 w-2 shrink-0 rounded-full", k.dot)} aria-hidden /> : null}
                <span className="truncate">{k.label}</span>
              </span>
              <span className="mt-0.5 block text-lg font-extrabold tabular-nums sm:text-xl">{num(k.value)}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:max-w-md">
        <Stat label="Active today" value={hms(todaySeconds)} hint="visible tab only" tone="success" />
        <Stat label="Layout" value={layout.replace(/_/g, " ")} hint="set by Admin" />
      </div>

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-muted-foreground sm:left-2.5 sm:top-2.5 sm:h-4 sm:w-4" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search business, city, phone"
            className={cn("pl-11 sm:pl-8", isDark && "border-slate-700 bg-slate-900 text-slate-100")}
            inputMode="search"
          />
        </div>
        <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 sm:h-10 sm:w-10" onClick={() => void load()} aria-label="Refresh">
          <RefreshCcw className="h-4 w-4" />
        </Button>
      </div>

      {/* Status filter — style is Admin-controlled (buttons vs dropdown). */}
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("text-[11px] font-semibold uppercase tracking-wide", mutedCls)}>Status</span>
        {flags.leadStatusDisplayMode === "dropdown" ? (
          <NativeSelect
            value={tab}
            onChange={(e) => setTab(e.target.value)}
            className={cn("w-auto min-w-44", isDark && "border-slate-700 bg-slate-900 text-slate-100")}
            aria-label="Filter leads by status"
          >
            {STATUS_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.key === "ALL" ? `All statuses (${totalAssigned})` : `${f.label} (${counts[f.key] ?? 0})`}
              </option>
            ))}
          </NativeSelect>
        ) : (
          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1" role="group" aria-label="Filter leads by status">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setTab(f.key)}
                aria-pressed={tab === f.key}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold",
                  tab === f.key
                    ? "border-blue-500 bg-blue-50 text-blue-700"
                    : isDark
                      ? "border-slate-700 bg-slate-900 text-slate-300"
                      : "border-slate-200 bg-white text-slate-600",
                )}
              >
                <span className={cn("h-2 w-2 shrink-0 rounded-full", f.dot)} />
                <span className="whitespace-nowrap">{f.label}</span>
                <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-bold text-slate-600">
                  {f.key === "ALL" ? totalAssigned : (counts[f.key] ?? 0)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between px-0.5">
        <p className={cn("text-[11px] font-semibold uppercase tracking-wide", mutedCls)}>
          {activeTab?.label} · {num(data?.total ?? rows.length)} leads
        </p>
        {data && data.totalPages > 1 ? (
          <p className={cn("text-[11px]", mutedCls)}>
            Page {page}/{data.totalPages}
          </p>
        ) : null}
      </div>

      {/* ── The 8 designs — one component, selected by the Admin Control Panel ── */}
      <ThemedMyLeads
        style={style}
        rows={rows}
        loading={loading}
        fieldPolicy={data?.fieldPolicy}
        activeId={activeId ?? rows[0]?.id ?? null}
        onSelect={(id) => setActiveId(id)}
        onOpen={(id) => setOpenLead(id)}
        onReportDone={(leadId, res) =>
          handleReportDone(leadId, {
            status: res.status,
            callOutcome: String(res.lead?.call_outcome ?? res.lead?.callOutcome ?? ""),
            leadCloseAmount: String(res.lead?.lead_close_amount ?? ""),
          })
        }
        emptyState={emptyState}
      />

      {/* Recent call history — appended as soon as a report is saved */}
      {recent.length > 0 ? (
        <section className={cn("rounded-2xl border p-3", isDark ? "border-slate-800 bg-slate-900" : "border-slate-200 bg-white")}>
          <p className={cn("mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide", mutedCls)}>
            <Clock className="h-3.5 w-3.5" aria-hidden /> Recent call history
          </p>
          <ul className="space-y-1.5">
            {recent.map((r) => (
              <li key={r.id} className={cn("rounded-lg border p-2 text-xs", isDark ? "border-slate-800 bg-slate-950/60" : "border-slate-100 bg-slate-50")}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold">{r.title}</span>
                  <span className="flex items-center gap-2">
                    {r.status ? <StatusBadge statusKey={r.status} dark={isDark} /> : null}
                    <span className={cn("text-[10px]", mutedCls)}>{timeAgo(r.at)}</span>
                  </span>
                </div>
                <p className={cn("mt-0.5 text-[11px]", mutedCls)}>
                  {r.outcome ? `${r.outcome} · ` : ""}
                  {r.amount ? `₹${r.amount} · ` : ""}
                  {r.notes}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data && data.totalPages > 1 ? (
        <div className={cn("flex items-center justify-between gap-2 rounded-xl border p-2", isDark ? "border-slate-800 bg-slate-900" : "bg-white")}>
          <Button variant="outline" size="sm" className="flex-1 sm:flex-none" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            <ChevronLeft className="h-4 w-4" /> Prev
          </Button>
          <span className={cn("hidden text-xs sm:inline", mutedCls)}>
            Page {page} / {data.totalPages} · {num(data.total)} leads
          </span>
          <span className={cn("text-xs sm:hidden", mutedCls)}>
            {page}/{data.totalPages}
          </span>
          <Button variant="outline" size="sm" className="flex-1 sm:flex-none" disabled={page >= data.totalPages} onClick={() => setPage((p) => p + 1)}>
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      ) : null}

      <Button variant="secondary" className="w-full" size="lg" onClick={() => setRequestOpen(true)}>
        <Repeat className="h-4 w-4" /> Request Replace Lead
      </Button>

      <p className={cn("pb-2 text-center text-[10px]", mutedCls)}>
        Signed in as {user.name} · delete permissions are disabled for telecalling agents by policy.
      </p>

      {openLead ? (
        <LeadModal leadId={openLead} onClose={closeLeadModal} onChanged={handleLeadChanged} />
      ) : null}

      <Sheet
        open={requestOpen}
        onOpenChange={setRequestOpen}
        title="Request Replace Lead"
        description="Pick a lead you are stuck on and give a reason — Admin/HR/Manager will approve and assign a fresh lead."
        footer={
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setRequestOpen(false)}>
              Cancel
            </Button>
            <Button className="flex-1" disabled={reqBusy || reqQty < 1} onClick={() => void sendRequest()}>
              {reqBusy ? "Sending…" : "Send request"}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>Lead to replace</Label>
            <NativeSelect value={replaceLeadId} onChange={(e) => setReplaceLeadId(Number(e.target.value))}>
              <option value={0}>— select an assigned lead —</option>
              {rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {String(r.business_name ?? r.businessName ?? `#${r.id}`)} · {statusLabel(str(r.status))}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label>
              <span className="font-semibold text-rose-700">Reason for Replacement *</span>
            </Label>
            <Textarea
              value={replaceReason}
              onChange={(e) => setReplaceReason(e.target.value)}
              placeholder="Number switched off after 4 attempts across 3 days / prospect asked not to be called…"
            />
            <p className="text-[10px] text-muted-foreground">Minimum 10 characters. Goes to Admin/HR/Manager for approval.</p>
          </div>
          <Button
            className="w-full"
            size="lg"
            disabled={reqBusy || replaceLeadId === 0 || replaceReason.trim().length < 10}
            onClick={() => void sendReplace()}
          >
            {reqBusy ? "Sending…" : "Submit replacement request"}
          </Button>
          <div className="border-t pt-2">
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Or request brand-new leads</p>
            <div className="grid grid-cols-2 gap-2">
              <NativeSelect value={reqNiche} onChange={(e) => setReqNiche(Number(e.target.value))}>
                <option value={0}>My niche</option>
                {niches.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </NativeSelect>
              <Input inputMode="numeric" value={reqQty} onChange={(e) => setReqQty(Number(e.target.value) || 0)} placeholder="10" />
            </div>
            <Button variant="outline" className="mt-2 w-full" disabled={reqBusy} onClick={() => void sendRequest()}>
              Request {reqQty} new leads
            </Button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}

export function NicheSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const { niches } = useApp();
  return (
    <NativeSelect value={value} onChange={(e) => onChange(Number(e.target.value))}>
      <option value={0}>My default niche</option>
      {niches.map((n) => (
        <option key={n.id} value={n.id}>
          {n.name} ({num(n.total ?? 0)})
        </option>
      ))}
    </NativeSelect>
  );
}

export { SectionCard };
