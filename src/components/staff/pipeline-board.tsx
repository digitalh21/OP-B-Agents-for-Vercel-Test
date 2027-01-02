"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  GripVertical,
  Loader2,
  RefreshCcw,
  RotateCcw,
  Search,
  Timer,
  TrendingUp,
  Trophy,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Input, NativeSelect, Stat } from "@/components/ui/field";
import { STATUS_META } from "@/lib/rbac";
import { isManagementRole } from "@/lib/roles";
import { AssignedToBadge } from "@/components/shared/assignment-badge";
import { BulkActionsBar } from "@/components/staff/bulk-actions-bar";
import { LeadPeek, OpenLeadButton } from "@/components/shared/lead-peek";
import { cn, dateTime, inr, num, timeAgo } from "@/lib/utils";
import { StageCounters } from "@/components/staff/stage-counters";
import { safeJson } from "@/lib/safe-json";

type Agent = { id: string; name: string; role: string; isOnline: boolean; lastSeenAt: string | null };
type Card = Record<string, unknown> & {
  id: number;
  assignedAgentId: number | null;
  accessUnlocked: boolean;
  callCount: number;
  dealAmount: string | null;
  commissionAmount: string | null;
  assignedAt: string | null;
  lastTouchedAt: string | null;
  updatedAt: string;
  agent: { id: string; name: string; role: string; isOnline: boolean; lastSeenAt: string | null } | null;
};
type Column = { key: string; label: string; staffOnly: boolean; virtual: boolean; count: number; cards: Card[] };

export function PipelineBoard() {
  const { nicheId, setNicheId, niches, user } = useApp();
  const canReturnToResearch = isManagementRole(user.role);
  const [columns, setColumns] = useState<Column[]>([]);
  const [roster, setRoster] = useState<Agent[]>([]);
  const [totals, setTotals] = useState<{
    total: number;
    pending?: number;
    paymentApproval?: number;
    won: number;
    archived?: number;
    value: number;
  } | null>(null);
  const [agentId, setAgentId] = useState("");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [compact, setCompact] = useState(false);
  const [peekId, setPeekId] = useState<number | null>(null);
  // Two-pipeline structure: Assigned Leads Pipeline & Deals Won Pipeline
  const [pipeline, setPipeline] = useState<"assigned" | "deals">("assigned");
  const [selected, setSelected] = useState<number[]>([]);
  const [busyBulk, setBusyBulk] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const boardRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ pipeline });
    if (nicheId) params.set("nicheId", String(nicheId));
    if (agentId) params.set("agentId", String(agentId));
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/pipeline/board?${params.toString()}`);
    if (res.ok) {
      const json = (await safeJson(res)) as { columns: Column[]; roster: Agent[]; totals: typeof totals };
      setColumns(json.columns);
      setRoster(json.roster);
      setTotals(json.totals);
    }
    setLoading(false);
  }, [nicheId, agentId, q, pipeline]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onSync = () => {
      setSyncing(true);
      void load().finally(() => setSyncing(false));
    };
    window.addEventListener("ags-autosync", onSync);
    return () => window.removeEventListener("ags-autosync", onSync);
  }, [load]);

  const agents = useMemo(() => roster.filter((r) => r.role === "AGENT"), [roster]);

  async function move(leadId: number, toStage: string) {
    setMoving(true);
    const res = await fetch("/api/pipeline/board", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadId, toStage }),
    });
    if (res.ok) {
      if (toStage === "LOST") {
        toast.success("Lead marked as Lost Lead and routed to Research → Lost Leads tab");
      } else {
        toast.success(`Moved to ${STATUS_META[toStage]?.label ?? toStage}`);
      }
      await load();
    } else {
      const json = (await safeJson(res)) as { error?: string };
      toast.error(json?.error ?? "Move failed");
    }
    setMoving(false);
  }

  const openDetail = (id: number) => setPeekId(id);

  const toggleSelect = (id: number) =>
    setSelected((sel) => (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]));

  async function bulkRun(op: string, extra: Record<string, unknown> = {}) {
    setBusyBulk(true);
    try {
      const res = await fetch(`/api/leads/bulk?op=${op}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selected, ...extra }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) toast.error(json?.error ?? "Bulk action failed");
      setSelected([]);
      await load();
    } finally {
      setBusyBulk(false);
    }
  }

  function onDrop(stage: string) {
    if (dragId === null) return;
    const id = dragId;
    setDragId(null);
    setOverStage(null);
    void move(id, stage);
  }

  async function returnToResearch(leadIds: number[]) {
    if (!canReturnToResearch || leadIds.length === 0) return;
    const idSet = new Set(leadIds);
    const snapshotColumns = columns;
    const snapshotTotals = totals;

    setColumns((prev) =>
      prev.map((col) => {
        const nextCards = col.cards.filter((c) => !idSet.has(c.id));
        const removed = col.cards.length - nextCards.length;
        return removed > 0 ? { ...col, cards: nextCards, count: Math.max(0, col.count - removed) } : col;
      }),
    );
    setTotals((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        total: Math.max(0, prev.total - leadIds.length),
      };
    });
    setSelected((prev) => prev.filter((id) => !idSet.has(id)));
    if (peekId && idSet.has(peekId)) setPeekId(null);

    setMoving(true);
    try {
      const res = await fetch("/api/research-leads", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadIds }),
      });
      const json = (await safeJson(res)) as { error?: string; returned?: number };
      if (!res.ok) throw new Error(json?.error ?? `Return failed (${res.status})`);
      toast.success("Lead moved to Return to Research and Assign to SYS queue", {
        description:
          (json.returned ?? leadIds.length) > 1
            ? `${json.returned ?? leadIds.length} leads moved out of active Lead Pipeline.`
            : undefined,
      });
      await load();
    } catch (e) {
      setColumns(snapshotColumns);
      setTotals(snapshotTotals);
      toast.error(e instanceof Error ? e.message : "Return to research failed");
    } finally {
      setMoving(false);
    }
  }

  return (
    <div className="space-y-3 p-3 sm:p-4 lg:p-6">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Active Leads" value={num(totals?.total ?? 0)} hint="across working stages" />
        <Stat label="Pending" value={num(totals?.pending ?? 0)} tone="warn" hint="in Pending stage" />
        <Stat label="Closed Won" value={num(totals?.won ?? 0)} tone="success" hint={`${num(totals?.archived ?? 0)} archived`} />
        <Stat label="Won value" value={inr(totals?.value ?? 0)} tone="info" />
      </div>

      <div className="space-y-2 rounded-xl border bg-white p-2 sm:p-3">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-muted-foreground sm:left-2.5 sm:top-2.5 sm:h-4 sm:w-4" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search business, phone or lead code"
              className="pl-11 sm:pl-8"
              inputMode="search"
            />
          </div>
          <Button
            variant="outline"
            size="icon"
            className="h-11 w-11 shrink-0 sm:h-10 sm:w-10"
            onClick={() => void load()}
            aria-label="Refresh board"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap">
          <NativeSelect value={agentId} onChange={(e) => setAgentId(e.target.value)} className="lg:w-auto lg:min-w-[170px]">
            <option value={0}>All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            value={nicheId}
            onChange={(e) => setNicheId(Number(e.target.value))}
            className="lg:w-auto lg:min-w-[170px]"
          >
            <option value={0}>All niches</option>
            {niches.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name} ({num(n.total ?? 0)})
              </option>
            ))}
          </NativeSelect>
          <Button variant="outline" size="sm" className="col-span-2 lg:col-span-1" onClick={() => setCompact((c) => !c)}>
            {compact ? "Comfort view" : "Compact view"}
          </Button>
        </div>
        <p className="text-[10px] text-muted-foreground">
          {pipeline === "assigned"
            ? "Assigned Leads Pipeline — New, Pending, In Process, Call back, No Response, and Reject / Not Interest stages."
            : "Deals Won Pipeline — Payment Approval (first stage) → Closed Won → Archived."}
        </p>
      </div>

      {/* ---------- two-pipeline structure: Assigned Leads Pipeline & Deals Won Pipeline ---------- */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(
          [
            {
              key: "assigned",
              label: "Assigned Leads Pipeline",
              sub: "New · Pending · In Process · Call back · No Response · Reject / Not Interest",
              icon: Users,
            },
            {
              key: "deals",
              label: "Deals Won Pipeline",
              sub: "Payment Approval → Closed Won → Archived",
              icon: Trophy,
            },
          ] as const
        ).map((tab) => {
          const on = pipeline === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setPipeline(tab.key)}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition sm:p-3",
                on ? "border-blue-500 bg-blue-50 shadow-sm" : "border-slate-200 bg-white hover:bg-slate-50",
              )}
            >
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                  on ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-500",
                )}
              >
                <tab.icon className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className={cn("block truncate text-xs font-bold sm:text-sm", on ? "text-blue-700" : "text-slate-700")}>
                  {tab.label}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground">{tab.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* exact stage counters */}
      {pipeline === "assigned" ? (
        <StageCounters scope="staff" nicheId={nicheId} agentId={agentId} q={q} pipeline="assigned" />
      ) : null}

      {/* bulk actions bar for Kanban selections */}
      {user.role !== "AGENT" ? (
        <BulkActionsBar
          selectedIds={selected}
          agents={agents}
          onClear={() => setSelected([])}
          onDone={() => {
            setSelected([]);
            void load();
          }}
          onAssign={async (agentId) => void (await bulkRun("assign", { agentId }))}
          onStatus={async (status) => void (await bulkRun("status", { status }))}
          onResearch={() => returnToResearch(selected)}
          canResearch={canReturnToResearch}
          onPool={async () => void (await bulkRun("pool"))}
          onFields={async (fields) => void (await bulkRun("fields", { fields }))}
        />
      ) : null}

      {syncing && !busyBulk ? (
        <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <RefreshCcw className="h-3 w-3 animate-spin" /> auto-syncing board…
        </p>
      ) : null}

      {busyBulk ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Applying bulk action to {selected.length} lead(s)…
        </p>
      ) : null}

      {moving ? (
        <p className="flex items-center gap-1.5 text-xs text-blue-700">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Updating pipeline…
        </p>
      ) : null}

      {/* board */}
      <div ref={boardRef} className="flex gap-3 overflow-x-auto pb-3 thin-scroll">
        {columns.map((col) => {
          const dotColor: Record<string, string> = {
            NEW: "bg-slate-400",
            PENDING: "bg-cyan-500",
            IN_PROGRESS: "bg-blue-500",
            CALLBACK: "bg-amber-500",
            NO_RESPONSE: "bg-orange-500",
            REJECTED: "bg-rose-500",
            PAYMENT_APPROVAL: "bg-violet-500",
            CLOSED: "bg-emerald-500",
            ARCHIVED: "bg-slate-500",
          };
          return (
          <div
            key={col.key}
            onDragOver={(e) => {
              e.preventDefault();
              setOverStage(col.key);
            }}
            onDragLeave={() => setOverStage((s) => (s === col.key ? null : s))}
            onDrop={() => onDrop(col.key)}
            className={cn(
              "flex min-w-[240px] flex-1 flex-col rounded-xl border p-3 transition",
              STATUS_META[col.key]?.kanban ?? "bg-slate-50 border-slate-300",
              overStage === col.key && "ring-2 ring-blue-400 ring-offset-1",
            )}
          >
            <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
              <p className="flex min-w-0 items-center gap-2 text-sm font-bold text-slate-800">
                <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", dotColor[col.key] ?? "bg-blue-500")} />
                <span className="truncate">{col.label}</span>
              </p>
              <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-white/80 px-1.5 text-[11px] font-bold text-slate-600 shadow-sm ring-1 ring-slate-200/70">
                {num(col.count)}
              </span>
            </div>

            <div className="max-h-[58vh] min-h-[80px] space-y-2 overflow-y-auto thin-scroll">
              {col.cards.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-center text-[10px] text-muted-foreground">
                  Drop cards here
                </p>
              ) : null}

              {col.cards.map((card) => {
                const stage = String(card.status ?? col.key);
                const agent = card.agent;

                return (
                  <div
                    key={card.id}
                    draggable
                    onDragStart={() => setDragId(card.id)}
                    onDragEnd={() => setDragId(null)}
                    className={cn(
                      "cursor-grab rounded-lg border bg-white p-2 shadow-sm transition active:cursor-grabbing",
                      dragId === card.id && "opacity-50",
                      compact ? "space-y-1" : "space-y-1.5",
                    )}
                  >
                    <div className="flex items-start gap-1.5">
                      <input
                        type="checkbox"
                        checked={selected.includes(card.id)}
                        onChange={() => toggleSelect(card.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Select lead ${card.id}`}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer"
                      />
                      <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300" />
                      <div className="min-w-0 flex-1">
                        <button
                          className="block w-full truncate text-left text-xs font-bold text-blue-700 hover:underline"
                          onClick={() => void openDetail(card.id)}
                          title="Open full lead details"
                        >
                          {String(card.business_name ?? `Lead #${card.id}`)}
                        </button>
                        <p className="truncate text-[10px] text-muted-foreground">
                          {String(card.lead_code ?? `#${card.id}`)} · {String(card.city_keyword ?? "—")}
                        </p>
                      </div>
                    </div>

                    {!compact ? (
                      <div className="flex flex-wrap items-center gap-1 pl-5">
                        {card.rating ? (
                          <span className="rounded bg-amber-50 px-1 py-0.5 text-[9px] font-semibold text-amber-700">
                            ★ {Number(card.rating).toFixed(1)}
                          </span>
                        ) : null}
                        {!card.reviews_count__hidden ? (
                          <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] text-slate-600">
                            {String(card.reviews_count ?? "••")} vs {String(card.competitor_reviews ?? "••")}
                          </span>
                        ) : null}
                        {card.call_status ? (
                          <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] text-slate-600">
                            {String(card.call_status)}
                          </span>
                        ) : null}
                        {card.dealAmount ? (
                          <span className="rounded bg-emerald-50 px-1 py-0.5 text-[9px] font-semibold text-emerald-700">
                            {inr(card.dealAmount)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    <div className="pl-5">
                      <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Assigned to:</p>
                      <AssignedToBadge agent={agent} />
                    </div>

                    {!compact ? (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-5 text-[10px] text-muted-foreground">
                        <span>assigned {timeAgo(card.assignedAt)}</span>
                        <span>touched {timeAgo(card.lastTouchedAt ?? card.updatedAt)}</span>
                        <span>{card.callCount} calls</span>
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-1 pl-5">
                      <OpenLeadButton
                        leadId={card.id}
                        leadCode={String(card.lead_code ?? card.id)}
                        isStaff={true}
                        label="View Lead"
                      />
                      {canReturnToResearch ? (
                        <button
                          type="button"
                          onClick={() => void returnToResearch([card.id])}
                          disabled={busyBulk || moving}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          title="Return to Research and Assign to SYS"
                          aria-label="Return to Research and Assign to SYS"
                        >
                          <RotateCcw className="h-3 w-3" /> Return to Research
                        </button>
                      ) : null}
                    </div>

                    {/* quick stage move */}
                    <select
                      value={stage}
                      onChange={(e) => void move(card.id, e.target.value)}
                      className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[9px] font-medium text-slate-600"
                      aria-label="Move to stage"
                    >
                      {[
                        "NEW",
                        "PENDING",
                        "IN_PROGRESS",
                        "CALLBACK",
                        "NO_RESPONSE",
                        "REJECTED",
                        "PAYMENT_APPROVAL",
                        "CLOSED",
                        "ARCHIVED",
                        "LOST",
                      ].map((s) => (
                        <option key={s} value={s}>
                          → {STATUS_META[s]?.label ?? s}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            <p className="mt-1.5 px-1 text-[9px] text-muted-foreground">
              Showing {col.cards.length} of {num(col.count)}
            </p>
          </div>
          );
        })}
      </div>

      <LeadPeek leadId={peekId} isStaff={true} onClose={() => setPeekId(null)} />

      <p className="flex items-center justify-center gap-1 pb-2 text-[10px] text-muted-foreground">
        <TrendingUp className="h-3 w-3" /> Drag cards across stages or use the stage selector. Moving a lead to Lost Lead
        automatically routes it into Research → Lost Leads tab.
      </p>
    </div>
  );
}
