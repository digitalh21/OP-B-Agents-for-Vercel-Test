"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye, EyeOff, Loader2, MapPin, Phone, RefreshCw, RotateCcw, Search, Star, X } from "lucide-react";
import { toast } from "sonner";
import { Badge, EmptyState, Input, NativeSelect } from "@/components/ui/field";
import { SecureLink } from "@/components/shared/secure-link";
import { cn, dateTime, inr } from "@/lib/utils";
import { CALL_STATUS_PRESETS, PIPELINE_STATUS_PRESETS, isLostLeadLabel, withLiveCallStatuses, withLivePipelineStatuses, type LeadRow } from "@/lib/lead-sheet";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { canSeeNichesFilter } from "@/lib/rbac";
import { normalizeRole } from "@/lib/menu-visibility";
import { safeJson } from "@/lib/safe-json";

type Revealed = { mobile_no: string | null; gmap_link: string | null; lead_close_amount: string | null };

type Payload = {
  leads: LeadRow[];
  total: number;
  viewer: { id: string; role: string; isAgent: boolean };
  niches: string[];
  statuses: string[];
  callStatuses: string[];
  /** call_status -> live row count (UNFILTERED, role-scoped) */
  statusCounts: Record<string, number>;
  /** lead_status -> live row count (UNFILTERED, role-scoped) — drives the counter strip */
  pipelineStatusCounts: Record<string, number>;
  agents: Array<{ id: string; name: string; role: string; customUserId: string | null }>;
};

/** Pastel card palette for the large PIPELINE STATUS metric cards (per spec). */
const PIPELINE_CARD: Record<string, { card: string; dot: string; text: string; count: string }> = {
  pool: { card: "border-amber-200 bg-amber-50", dot: "bg-amber-500", text: "text-amber-700", count: "text-amber-800" },
  new: { card: "border-blue-200 bg-blue-50", dot: "bg-blue-600", text: "text-blue-700", count: "text-blue-800" },
  pending: { card: "border-cyan-200 bg-cyan-50", dot: "bg-cyan-600", text: "text-cyan-700", count: "text-cyan-800" },
  contacted: { card: "border-sky-200 bg-sky-50", dot: "bg-sky-500", text: "text-sky-700", count: "text-sky-800" },
  "follow-up": { card: "border-indigo-200 bg-indigo-50", dot: "bg-indigo-600", text: "text-indigo-700", count: "text-indigo-800" },
  interested: { card: "border-purple-200 bg-purple-50", dot: "bg-purple-600", text: "text-purple-700", count: "text-purple-800" },
  "demo scheduled": { card: "border-pink-200 bg-pink-50", dot: "bg-pink-500", text: "text-pink-700", count: "text-pink-800" },
  negotiation: { card: "border-violet-200 bg-violet-50", dot: "bg-violet-600", text: "text-violet-700", count: "text-violet-800" },
  "payment approval": { card: "border-purple-200 bg-purple-50", dot: "bg-purple-600", text: "text-purple-700", count: "text-purple-800" },
  "closed won": { card: "border-emerald-200 bg-emerald-50", dot: "bg-emerald-600", text: "text-emerald-700", count: "text-emerald-800" },
  archived: { card: "border-gray-300 bg-gray-100", dot: "bg-gray-500", text: "text-gray-600", count: "text-gray-700" },
  "lost lead": { card: "border-rose-200 bg-rose-50", dot: "bg-rose-600", text: "text-rose-700", count: "text-rose-800" },
  "not interested": { card: "border-gray-300 bg-gray-100", dot: "bg-gray-500", text: "text-gray-600", count: "text-gray-700" },
};
const pipelineCardTone = (label: string) => PIPELINE_CARD[label.trim().toLowerCase()] ?? PIPELINE_CARD["new"]!;

/** Spec palette for the CALL statuses (exact tints per attachment). */
type Tone = { bg: string; border: string; text: string; dot: string; ring: string; solid: string };
const SLATE: Tone = { bg: "bg-slate-100", border: "border-slate-300", text: "text-slate-800", dot: "bg-slate-400", ring: "ring-slate-800", solid: "bg-slate-800" };
const CALL_TONE: Record<string, Tone> = {
  new: { bg: "bg-blue-50", border: "border-blue-200", text: "text-blue-700", dot: "bg-blue-600", ring: "ring-blue-600", solid: "bg-blue-600" },
  pending: { bg: "bg-cyan-50", border: "border-cyan-200", text: "text-cyan-700", dot: "bg-cyan-600", ring: "ring-cyan-600", solid: "bg-cyan-600" },
  "in process": { bg: "bg-indigo-50", border: "border-indigo-200", text: "text-indigo-700", dot: "bg-indigo-600", ring: "ring-indigo-600", solid: "bg-indigo-600" },
  callback: { bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-800", dot: "bg-amber-500", ring: "ring-amber-500", solid: "bg-amber-500" },
  "no response": { bg: "bg-orange-50", border: "border-orange-200", text: "text-orange-700", dot: "bg-orange-500", ring: "ring-orange-500", solid: "bg-orange-500" },
  "reject / not interest": { bg: "bg-rose-50", border: "border-rose-200", text: "text-rose-700", dot: "bg-rose-600", ring: "ring-rose-600", solid: "bg-rose-600" },
  "payment approval": { bg: "bg-purple-50", border: "border-purple-200", text: "text-purple-700", dot: "bg-purple-600", ring: "ring-purple-600", solid: "bg-purple-600" },
  "closed won": { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", dot: "bg-emerald-600", ring: "ring-emerald-600", solid: "bg-emerald-600" },
  archived: { bg: "bg-gray-100", border: "border-gray-300", text: "text-gray-600", dot: "bg-gray-500", ring: "ring-gray-500", solid: "bg-gray-500" },
  "lost lead": { bg: "bg-rose-50", border: "border-rose-200", text: "text-rose-700", dot: "bg-rose-600", ring: "ring-rose-600", solid: "bg-rose-600" },
};
/** Spec palette for the PIPELINE sales stages (ATT matches the dropdown screenshot). */
const PIPELINE_TONE: Record<string, Tone> = {
  pool: SLATE,
  new: SLATE,
  pending: { bg: "bg-cyan-50", border: "border-cyan-200", text: "text-cyan-700", dot: "bg-cyan-600", ring: "ring-cyan-600", solid: "bg-cyan-600" },
  contacted: { bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-800", dot: "bg-amber-500", ring: "ring-amber-500", solid: "bg-amber-500" },
  "follow-up": { bg: "bg-orange-50", border: "border-orange-200", text: "text-orange-700", dot: "bg-orange-500", ring: "ring-orange-500", solid: "bg-orange-500" },
  interested: { bg: "bg-indigo-50", border: "border-indigo-200", text: "text-indigo-700", dot: "bg-indigo-600", ring: "ring-indigo-600", solid: "bg-indigo-600" },
  "demo scheduled": { bg: "bg-violet-50", border: "border-violet-200", text: "text-violet-700", dot: "bg-violet-600", ring: "ring-violet-600", solid: "bg-violet-600" },
  negotiation: { bg: "bg-purple-50", border: "border-purple-200", text: "text-purple-700", dot: "bg-purple-600", ring: "ring-purple-600", solid: "bg-purple-600" },
  "payment approval": { bg: "bg-purple-50", border: "border-purple-200", text: "text-purple-700", dot: "bg-purple-600", ring: "ring-purple-600", solid: "bg-purple-600" },
  "closed won": { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", dot: "bg-emerald-600", ring: "ring-emerald-600", solid: "bg-emerald-600" },
  archived: { bg: "bg-gray-100", border: "border-gray-300", text: "text-gray-600", dot: "bg-gray-500", ring: "ring-gray-500", solid: "bg-gray-500" },
  "lost lead": { bg: "bg-rose-50", border: "border-rose-200", text: "text-rose-700", dot: "bg-rose-600", ring: "ring-rose-600", solid: "bg-rose-600" },
  "not interested": { bg: "bg-gray-100", border: "border-gray-300", text: "text-gray-600", dot: "bg-gray-500", ring: "ring-gray-500", solid: "bg-gray-500" },
};
const callTone = (label?: string | null): Tone => CALL_TONE[(label ?? "").trim().toLowerCase()] ?? SLATE;
const pipelineTone = (label?: string | null): Tone => PIPELINE_TONE[(label ?? "").trim().toLowerCase()] ?? SLATE;

const AUTO_HIDE_MS = 60_000;

/**
 * Lead sheet for the strict `leads` table.
 *
 * Agents only receive leads where assigned_agent_id = their user id, with the
 * sensitive fields (mobile_no, gmap_link, lead_close_amount) masked by the
 * SERVER. Each row has a Show / Hide Information toggle: "Show" asks the server
 * for that one lead's sensitive fields (counts as a click against the quota,
 * unless the admin disabled it) and re-hides them automatically after 60s.
 */
export function LeadSheet({ role }: { role: string }) {
  // Admin-controlled status filter style (same toggle as My Leads)
  const { flags } = useFeatureFlags();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [niche, setNiche] = useState("");
  /**
   * Niches filter visibility is Admin-controlled per role. When the active role is
   * not enabled the select is hidden AND any stale selection is ignored, so the
   * viewer automatically gets every lead they can see with no niche filtering.
   * (GET /api/my-leads enforces the same rule server-side.)
   */
  const nichesVisible = canSeeNichesFilter(role, flags.nichesFilterRoles);
  const effectiveNiche = nichesVisible ? niche : "";
  const [pipelineStatus, setPipelineStatus] = useState("");
  const [callStatus, setCallStatus] = useState("");
  /** "" = All Assigned, "unassigned" = the open Pool, otherwise an agent's user id. */
  const [assigned, setAssigned] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [assignBusy, setAssignBusy] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<Record<number, Revealed>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const timers = useRef<Record<number, number>>({});
  const isAgent = role === "AGENT";
  /** Inline-edit gates driven by Admin Control Panel → Lead Sheet Editing Controls. */
  const normalizedRole = normalizeRole(role);
  const editRoles = flags.leadsheetEditRoles ?? [];
  const roleAllowed = editRoles.includes(normalizedRole);
  const callEditEnabled = flags.leadsheetEditCallStatusEnabled && roleAllowed;
  const pipelineEditEnabled = flags.leadsheetEditPipelineStatusEnabled && roleAllowed;
  const assignEditEnabled = flags.leadsheetEditAssignedEnabled && roleAllowed && !isAgent;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (effectiveNiche) params.set("niche", effectiveNiche);
      // The API ignores agent filters for agents, so Assigned / Pool filters are staff-only.
      if (assigned && !isAgent) params.set("assigned", assigned);
      if (pipelineStatus) params.set("pipelineStatus", pipelineStatus);
      if (callStatus) params.set("callStatus", callStatus);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);
      const res = await fetch(`/api/my-leads?${params.toString()}`, { cache: "no-store" });
      const json = (await safeJson(res)) as Payload & { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "Could not load leads");
      setData(json);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load leads");
    } finally {
      setLoading(false);
    }
  }, [q, effectiveNiche, pipelineStatus, callStatus, assigned, fromDate, toDate, nichesVisible, isAgent]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), q ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);

  /* Silent background refresh when the admin enables it (Auto-Sync matrix, module "leads") */
  useEffect(() => {
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<{ modules?: string[] }>).detail;
      if (!detail?.modules || detail.modules.includes("leads")) void load();
    };
    window.addEventListener("ags-autosync", onSync);
    return () => window.removeEventListener("ags-autosync", onSync);
  }, [load]);

  useEffect(() => {
    const t = timers.current;
    return () => Object.values(t).forEach((id) => window.clearTimeout(id));
  }, []);

  /**
   * Inline Call Status change — optimistic UI (no reload, instant paint), one
   * PATCH writes leads.call_status server-side with an audit_logs + lead_history
   * entry. On failure the row snaps back and a toast explains.
   */
  /** Inline call-status change — instant optimistic bump of the bottom pill strip (statusCounts). */
  async function updateCallStatus(leadId: number, next: string) {
    const previous = data;
    const isLost = isLostLeadLabel(next);
    setData((d) => {
      if (!d) return d;
      const target = d.leads.find((l) => l.id === leadId);
      const from = target?.call_status ?? null;
      const counts = { ...d.statusCounts };
      const bump = (label: string, delta: number) => {
        const matched = Object.keys(counts).find((k) => k.toLowerCase() === label.trim().toLowerCase()) ?? label;
        counts[matched] = Math.max(0, (counts[matched] ?? 0) + delta);
      };
      if (from && from.trim().toLowerCase() !== next.trim().toLowerCase()) bump(from, -1);
      if (!isLost) bump(next, 1);
      return {
        ...d,
        leads: isLost
          ? d.leads.filter((l) => l.id !== leadId)
          : d.leads.map((l) => (l.id === leadId ? { ...l, call_status: next } : l)),
        total: isLost ? Math.max(0, d.total - 1) : d.total,
        statusCounts: counts,
      };
    });
    try {
      const res = await fetch(`/api/my-leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "callStatus", callStatus: next }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Update failed (${res.status})`);
      toast.success(
        isLost ? "Marked as Lost Lead and routed to Research → Lost Leads tab" : `Call status → ${next}`,
      );
    } catch (e) {
      setData(previous ?? null);
      toast.error(e instanceof Error ? e.message : "Could not update call status");
    }
  }

  /** Resets every filter back to "All" and lets the effect reload the unfiltered list. */
  function clearFilters() {
    setQ("");
    setNiche("");
    setPipelineStatus("");
    setCallStatus("");
    setAssigned("");
    setFromDate("");
    setToDate("");
  }

  /** Inline row assignment — synced straight to leads.assigned_agent_id. */
  async function assignLead(id: number, agentId: string) {
    const previous = data;
    // Optimistic: assigning to an agent forces New + pool_status=assigned; unassigning returns to Pool.
    const nextStage = agentId ? "New" : "Pool";
    setData((d) => {
      if (!d) return d;
      const target = d.leads.find((l) => l.id === id);
      const fromPipeline = target?.lead_status ?? null;
      const fromCall = target?.call_status ?? null;
      const bump = (map: Map<string, number> | Record<string, number>, label: string, delta: number) => {
        const out = { ...(map as Record<string, number>) };
        const matched = Object.keys(out).find((k) => k.toLowerCase() === label.trim().toLowerCase()) ?? label;
        out[matched] = Math.max(0, (out[matched] ?? 0) + delta);
        return out;
      };
      let pipelineStatusCounts = d.pipelineStatusCounts;
      let statusCounts = d.statusCounts;
      if (fromPipeline && fromPipeline.trim().toLowerCase() !== nextStage.toLowerCase()) {
        pipelineStatusCounts = bump(pipelineStatusCounts, fromPipeline, -1);
        pipelineStatusCounts = bump(pipelineStatusCounts, nextStage, 1);
      }
      if (fromCall && fromCall.trim().toLowerCase() !== nextStage.toLowerCase()) {
        statusCounts = bump(statusCounts, fromCall, -1);
        statusCounts = bump(statusCounts, nextStage, 1);
      }
      return {
        ...d,
        leads: d.leads.map((l) =>
          l.id === id
            ? {
                ...l,
                assigned_agent_id: agentId || null,
                lead_status: nextStage,
                pipeline_status: nextStage,
                call_status: nextStage,
                pool_status: agentId ? "assigned" : "open",
              }
            : l,
        ),
        pipelineStatusCounts,
        statusCounts,
      };
    });
    setAssignBusy(id);
    try {
      const res = await fetch(`/api/my-leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "assign", agentId }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Assign failed (${res.status})`);
      toast.success(agentId ? "Lead assigned — status reset to New" : "Lead moved to Pool");
    } catch (e) {
      setData(previous ?? null);
      toast.error(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setAssignBusy(null);
    }
  }

  const hide = useCallback((id: number) => {
    window.clearTimeout(timers.current[id]);
    delete timers.current[id];
    setRevealed((r) => {
      const next = { ...r };
      delete next[id];
      return next;
    });
  }, []);

  async function toggle(lead: LeadRow) {
    if (revealed[lead.id]) return hide(lead.id);

    let value: Revealed;
    if (!lead.masked) {
      // management already received the real values — this toggle is visual only
      value = { mobile_no: lead.mobile_no, gmap_link: lead.gmap_link, lead_close_amount: lead.lead_close_amount };
    } else {
      setBusy(lead.id);
      try {
        const res = await fetch(`/api/my-leads/${lead.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "reveal" }),
        });
        const json = (await safeJson(res)) as Revealed & { error?: string; locked?: boolean };
        if (!res.ok) {
          toast.error(json.locked ? "Daily click quota reached — contact your manager." : (json?.error ?? "Could not reveal"));
          return;
        }
        value = { mobile_no: json.mobile_no, gmap_link: json.gmap_link, lead_close_amount: json.lead_close_amount };
      } catch {
        toast.error("Network error");
        return;
      } finally {
        setBusy(null);
      }
    }
    setRevealed((r) => ({ ...r, [lead.id]: value }));
    timers.current[lead.id] = window.setTimeout(() => hide(lead.id), AUTO_HIDE_MS);
  }

  /** Preset stages first, then any live lead_status values not already covered. */
  const callStatusOptions = useMemo(() => withLiveCallStatuses(data?.callStatuses), [data?.callStatuses]);

  const pipelineStatusCounts = data?.pipelineStatusCounts ?? {};
  const statusCounts = data?.statusCounts ?? {};

  const mergeLower = (obj: Record<string, number>) => {
    const map = new Map<string, number>();
    for (const [k, v] of Object.entries(obj)) map.set(k.trim().toLowerCase(), Number(v) || 0);
    return map;
  };
  const pipelineCountsByLower = useMemo(() => mergeLower(pipelineStatusCounts), [pipelineStatusCounts]);
  const callCountsByLower = useMemo(() => mergeLower(statusCounts), [statusCounts]);

  const pipelineAllCount = useMemo(() => [...pipelineCountsByLower.values()].reduce((acc, n) => acc + n, 0), [pipelineCountsByLower]);
  const callAllCount = useMemo(() => [...callCountsByLower.values()].reduce((acc, n) => acc + n, 0), [callCountsByLower]);

  const buildCards = (presets: readonly string[], liveKeys: string[], map: Map<string, number>) => {
    const cards: Array<{ label: string; value: number; filter: string }> = [];
    const seen = new Set<string>();
    for (const label of [...presets, ...liveKeys]) {
      const trimmed = label.trim();
      const key = trimmed.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      cards.push({ label: trimmed, value: map.get(key) ?? 0, filter: trimmed });
    }
    return cards;
  };
  const pipelineCards = useMemo(() => buildCards(PIPELINE_STATUS_PRESETS, Object.keys(pipelineStatusCounts), pipelineCountsByLower), [pipelineCountsByLower, pipelineStatusCounts]);
  const callCards = useMemo(() => buildCards(CALL_STATUS_PRESETS, Object.keys(statusCounts), callCountsByLower), [callCountsByLower, statusCounts]);

  const pipelineOptions = useMemo(() => withLivePipelineStatuses(data?.statuses), [data?.statuses]);

  /** Inline Pipeline Status change — optimistic UI; server writes lead_status (+ pipeline_status) with audit trail + lead_history; Lost returns the row to the pool. */
  async function updatePipelineStatus(leadId: number, next: string) {
    const previous = data;
    const isLost = isLostLeadLabel(next);
    setData((d) => {
      if (!d) return d;
      const target = d.leads.find((l) => l.id === leadId);
      const from = target?.lead_status ?? null;
      const counts = { ...d.pipelineStatusCounts };
      const bump = (label: string, delta: number) => {
        const matched = Object.keys(counts).find((k) => k.toLowerCase() === label.trim().toLowerCase()) ?? label;
        counts[matched] = Math.max(0, (counts[matched] ?? 0) + delta);
      };
      if (from && from.trim().toLowerCase() !== next.trim().toLowerCase()) bump(from, -1);
      if (!isLost) bump(next, 1);
      return {
        ...d,
        leads: isLost
          ? d.leads.filter((l) => l.id !== leadId)
          : d.leads.map((l) =>
              l.id === leadId
                ? {
                    ...l,
                    lead_status: next,
                    pipeline_status: next,
                  }
                : l,
            ),
        total: isLost ? Math.max(0, d.total - 1) : d.total,
        pipelineStatusCounts: counts,
      };
    });
    try {
      const res = await fetch(`/api/my-leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pipelineStatus", pipelineStatus: next }),
      });
      const json = (await safeJson(res)) as { error?: string; returnedToPool?: boolean };
      if (!res.ok) throw new Error(json?.error ?? `Update failed (${res.status})`);
      toast.success(
        isLost ? "Marked as Lost Lead and routed to Research → Lost Leads tab" : `Pipeline status → ${next}`,
      );
    } catch (e) {
      setData(previous ?? null);
      toast.error(e instanceof Error ? e.message : "Could not update pipeline status");
    }
  }

  const leads = useMemo(() => data?.leads ?? [], [data]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight sm:text-xl">
            {isAgent ? "My Assigned Leads" : "Lead Sheet"}
          </h1>
          <p className="text-xs text-muted-foreground">
            {isAgent
              ? "Only leads assigned to you are shown. Contact details stay hidden until you tap Show."
              : "All leads. Sensitive columns are hidden by default — use the row toggle to reveal them."}
          </p>
        </div>
        <Badge variant="muted">{data ? `${data.total} lead${data.total === 1 ? "" : "s"}` : "…"}</Badge>
      </div>

      {/* ---- top metric cards: PIPELINE STATUS ---- */}
      <div className="-mx-0.5 overflow-x-auto pb-1 thin-scroll" role="group" aria-label="Pipeline status quick filters">
        <div className="flex min-w-max gap-2 px-0.5">
          <button
            type="button"
            onClick={() => setPipelineStatus("")}
            aria-pressed={pipelineStatus === ""}
            className={cn(
              "flex min-w-[7.25rem] flex-col items-start gap-1 rounded-2xl border px-3 py-3 text-left shadow-sm transition",
              pipelineStatus === ""
                ? "border-slate-800 bg-slate-900 text-white"
                : "border-slate-200 bg-white text-slate-800 hover:border-slate-300",
            )}
            title="Show every pipeline status"
          >
            <span className={cn("text-[9px] font-bold uppercase tracking-wider", pipelineStatus === "" ? "text-slate-300" : "text-slate-500")}>ALL</span>
            <span className="text-2xl font-extrabold leading-none tabular-nums">{pipelineAllCount}</span>
          </button>
          {pipelineCards.map((card) => {
            const tone = pipelineCardTone(card.label);
            const active = pipelineStatus.trim().toLowerCase() === card.filter.trim().toLowerCase();
            return (
              <button
                key={card.label}
                type="button"
                onClick={() => setPipelineStatus(active ? "" : card.filter)}
                aria-pressed={active}
                title={`Filter pipeline status: ${card.label}`}
                className={cn(
                  "flex min-w-[7.25rem] flex-col items-start gap-1 rounded-2xl border px-3 py-3 text-left shadow-sm transition",
                  active
                    ? "border-transparent bg-slate-900 text-white ring-2 ring-slate-700"
                    : cn(tone.card, tone.text, "hover:brightness-95"),
                )}
              >
                <span className={cn("flex items-center gap-1.5 whitespace-nowrap text-[9px] font-bold uppercase tracking-wider", active ? "text-slate-300" : "opacity-80")}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", active ? "bg-white" : tone.dot)} aria-hidden="true" />
                  {card.label}
                </span>
                <span className={cn("text-2xl font-extrabold leading-none tabular-nums", card.value > 0 ? "" : active ? "text-white/60" : "text-slate-300")}>
                  {card.value}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ---- bottom strip: CALL STATUS (compact pills) ---- */}
      <div>
        <p className="mb-1 px-0.5 text-[9px] font-bold uppercase tracking-widest text-slate-400">Call Status</p>
        <div className="-mx-0.5 overflow-x-auto pb-1 thin-scroll" role="group" aria-label="Call status quick filters">
          <div className="flex min-w-max gap-2 px-0.5">
            <button
              type="button"
              onClick={() => setCallStatus("")}
              aria-pressed={callStatus === ""}
              className={cn(
                "flex h-9 items-center gap-1.5 rounded-full border px-3 text-[10px] font-bold uppercase tracking-wide shadow-sm transition",
                callStatus === ""
                  ? "border-slate-800 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300",
              )}
              title="Show every call status"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true" />
              All <span className="tabular-nums">{callAllCount}</span>
            </button>
            {callCards.map((card) => {
              const tone = callTone(card.label);
              const active = callStatus.trim().toLowerCase() === card.filter.trim().toLowerCase();
              return (
                <button
                  key={card.label}
                  type="button"
                  onClick={() => setCallStatus(active ? "" : card.filter)}
                  aria-pressed={active}
                  title={`Filter call status: ${card.label}`}
                  className={cn(
                    "flex h-9 items-center gap-1.5 rounded-full border px-3 text-[10px] font-bold shadow-sm transition whitespace-nowrap",
                    active ? cn("border-transparent text-white", tone.solid) : cn(tone.bg, tone.border, tone.text),
                  )}
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full", active ? "bg-white" : tone.dot)} aria-hidden="true" />
                  <span>{card.label}</span>
                  <span className={cn("inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1 tabular-nums", active ? "bg-white/20" : "bg-black/5")}>
                    {card.value}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search business, code or city…"
            className="pl-8"
          />
        </div>
        {nichesVisible ? (
          <NativeSelect
            aria-label="Filter by niche"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            className="w-auto"
          >
            <option value="">All niches</option>
            {data?.niches.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <NativeSelect aria-label="Pipeline Status" value={pipelineStatus} onChange={(e) => setPipelineStatus(e.target.value)} className="h-10 w-auto min-w-[9rem]">
          <option value="">All Pipeline Statuses</option>
          {pipelineOptions.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </NativeSelect>
        {!isAgent ? (
          <NativeSelect
            aria-label="Call Status"
            value={callStatus}
            onChange={(e) => setCallStatus(e.target.value)}
            className="h-10 w-auto min-w-[9rem]"
          >
            <option value="">All Call Statuses</option>
            {callStatusOptions.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        {!isAgent ? (
          <NativeSelect
            aria-label="Filter by assigned agent"
            value={assigned}
            onChange={(e) => setAssigned(e.target.value)}
            className="h-10 w-auto min-w-[10rem] max-w-[16rem]"
          >
            <option value="">All Assigned</option>
            <option value="unassigned">Unassigned / Pool</option>
            {(data?.agents ?? []).map((a) => (
              <option key={a.id} value={a.id} title={a.role}>
                {a.name}
                {a.customUserId ? ` · ${a.customUserId}` : ""}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <Input type="date" aria-label="From date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-10 w-auto rounded-xl border-slate-300 text-xs" />
        <Input type="date" aria-label="To date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-10 w-auto rounded-xl border-slate-300 text-xs" />
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold hover:border-slate-400 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
        <button
          type="button"
          onClick={clearFilters}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3 text-xs font-semibold text-slate-500 hover:bg-slate-200"
          title="Reset search, niche, Assigned, pipeline status, call status and dates back to All"
        >
          <X className="h-4 w-4" /> Clear
        </button>
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading leads…
        </div>
      ) : leads.length === 0 ? (
        <EmptyState
          icon="📋"
          title={isAgent ? "No leads assigned to you yet" : "No leads found"}
          hint={isAgent ? "Your manager will assign leads to you." : "Adjust the filters or add leads."}
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[1100px] text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2">Lead</th>
                <th className="px-3 py-2">Assigned</th>
                <th className="px-3 py-2">Niche · City</th>
                <th className="px-3 py-2">Rating</th>
                <th className="px-3 py-2">Opens</th>
                <th className="px-3 py-2">Website</th>
                <th className="px-3 py-2">Service</th>
                <th className="px-3 py-2">Call</th>
                <th className="px-3 py-2">Pipeline status</th>
                <th className="px-3 py-2">Mobile</th>
                <th className="px-3 py-2">Map</th>
                <th className="px-3 py-2">Close amount</th>
                <th className="px-3 py-2 text-right">Info</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {leads.map((l) => {
                const r = revealed[l.id];
                const shown = Boolean(r);
                return (
                  <tr key={l.id} className="align-top hover:bg-slate-50/60">
                    <td className="sticky left-0 bg-white px-3 py-2 shadow-[1px_0_0_#e2e8f0]">
                      <p className="font-bold text-slate-900">{l.title}</p>
                      <p className="font-mono text-[10px] text-muted-foreground">{l.lead_code}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {l.assigned_at ? (
                        <p className="mb-1 text-center text-[9px] font-semibold uppercase tracking-wide text-slate-500">
                          Assigned {dateTime(l.assigned_at)}
                        </p>
                      ) : null}
                      {isAgent ? (
                        l.assigned_agent_id ? (
                          <span className="inline-flex min-w-[6.5rem] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-slate-700 shadow-sm">
                            {(data?.agents ?? []).find((a) => a.id === l.assigned_agent_id)?.name ?? "Assigned"}
                          </span>
                        ) : (
                          <span className="inline-flex min-w-[9rem] items-center justify-center rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide text-amber-800" title="Unassigned / Open Pool">
                            POOL (Unassigned)
                          </span>
                        )
                      ) : !assignEditEnabled ? (
                        l.assigned_agent_id ? (
                          <span className="inline-flex min-w-[6.5rem] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-slate-700 shadow-sm">
                            {(data?.agents ?? []).find((a) => a.id === l.assigned_agent_id)?.name ?? "Assigned"}
                          </span>
                        ) : (
                          <span className="inline-flex min-w-[9rem] items-center justify-center rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide text-amber-800">
                            POOL (Unassigned)
                          </span>
                        )
                      ) : (
                        <div className="relative inline-flex">
                          <NativeSelect
                            aria-label={`Assign ${l.title} to an agent`}
                            value={l.assigned_agent_id ?? ""}
                            disabled={assignBusy === l.id}
                            onChange={(e) => void assignLead(l.id, e.target.value)}
                            className={cn(
                              "h-9 min-w-[9rem] appearance-none rounded-lg border px-3 pr-7 text-[11px] font-bold shadow-sm",
                              l.assigned_agent_id
                                ? "border-slate-200 bg-white text-slate-700"
                                : "border-amber-200 bg-amber-50 text-amber-800",
                            )}
                          >
                            <option value="">POOL (Unassigned)</option>
                            {(data?.agents ?? []).map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </NativeSelect>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-medium">{l.niche_or_category ?? "—"}</p>
                      <p className="text-[10px] text-muted-foreground">{l.city_keyword ?? "—"}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                        {l.rating ?? 0}
                      </span>
                      <span className="ml-1 text-[10px] text-muted-foreground">({l.reviews ?? 0})</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{l.opens_at ?? "—"}</td>
                    <td className="px-3 py-2">
                      <p>{l.website_status ?? "—"}</p>
                      {l.website ? (
                        <SecureLink href={l.website} className="block max-w-[11rem] truncate text-[10px] text-blue-600 underline">
                          {l.website.replace(/^https?:\/\//, "")}
                        </SecureLink>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-700">{l.status_service ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      {!callEditEnabled ? (
                        <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[10px] font-semibold text-slate-700">
                          {l.call_status ?? "—"}
                        </span>
                      ) : (
                        <NativeSelect
                          aria-label={`Call status for ${l.title}`}
                          value={l.call_status ?? "New"}
                          onChange={(e) => void updateCallStatus(l.id, e.target.value)}
                          className="h-8 min-w-[8.5rem] rounded-lg border-slate-300 bg-white text-[10px] font-semibold text-slate-700"
                        >
                          {l.call_status && !withLiveCallStatuses(data?.callStatuses).some((v) => v.toLowerCase() === l.call_status!.toLowerCase()) ? (
                            <option value={l.call_status}>{l.call_status}</option>
                          ) : null}
                          {callStatusOptions.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const tone = pipelineTone(l.lead_status);
                        const value = l.lead_status ?? "New";
                        if (!pipelineEditEnabled) {
                          return (
                            <span
                              title={l.lead_status ?? "unknown"}
                              className={cn("inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide", tone.bg, tone.border, tone.text)}
                            >
                              {l.lead_status ?? "—"}
                            </span>
                          );
                        }
                        const options = l.lead_status && !pipelineOptions.some((v) => v.toLowerCase() === l.lead_status!.toLowerCase())
                          ? [...pipelineOptions, l.lead_status]
                          : pipelineOptions;
                        return (
                          <NativeSelect
                            aria-label={`Pipeline status for ${l.title}`}
                            value={value}
                            onChange={(e) => void updatePipelineStatus(l.id, e.target.value)}
                            className={cn(
                              "h-8 min-w-[8.5rem] appearance-none rounded-full border px-3 text-[10px] font-bold uppercase tracking-wide",
                              tone.bg,
                              tone.border,
                              tone.text,
                            )}
                          >
                            {options.map((v) => (
                              <option key={v} value={v}>
                                {v}
                              </option>
                            ))}
                          </NativeSelect>
                        );
                      })()}
                    </td>

                    {/* ---- sensitive columns: masked until the row toggle is on ---- */}
                    <td className="whitespace-nowrap px-3 py-2 font-mono">
                      {shown ? (
                        <span className="inline-flex items-center gap-1.5" data-allow-select="true">
                          <Phone className="h-3 w-3 text-emerald-600" />
                          {r?.mobile_no ?? "—"}
                        </span>
                      ) : (
                        <span className="text-slate-400">{l.mobile_no ? (l.masked ? l.mobile_no : "•••••• ••••") : "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {shown ? (
                        r?.gmap_link ? (
                          <SecureLink href={r.gmap_link} className="inline-flex items-center gap-1 text-blue-600 underline">
                            <MapPin className="h-3 w-3" /> Open map
                          </SecureLink>
                        ) : (
                          "—"
                        )
                      ) : (
                        <span className="text-slate-400">{l.has_gmap ? "••••••••" : "—"}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-semibold">
                      {shown ? (
                        r?.lead_close_amount ? inr(r.lead_close_amount) : "—"
                      ) : (
                        <span className="text-slate-400">{l.has_amount ? "₹ ••••••" : "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void toggle(l)}
                        disabled={busy === l.id}
                        aria-pressed={shown}
                        className={`inline-flex h-12 w-24 flex-col items-center justify-center gap-0.5 rounded-xl border px-2 leading-tight transition disabled:opacity-60 ${
                          shown
                            ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                            : "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                        }`}
                      >
                        {busy === l.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : shown ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                        <span className="text-[8px] font-bold uppercase leading-[1.15] tracking-wide">{shown ? "Hide Information" : "Show Information"}</span>
                      </button>
                      {!isAgent && l.created_at ? (
                        <p className="mt-1 text-[9px] text-muted-foreground">{dateTime(l.created_at)}</p>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
