"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileUp,
  FlaskConical,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, Input, Label, NativeSelect } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { SecureLink } from "@/components/shared/secure-link";
import { FindProfileButton } from "@/components/shared/user-profile-modal";
import { useInteraction } from "@/components/shared/security-guard";
import { cn, dateTime, num, timeAgo } from "@/lib/utils";
import {
  RESEARCH_STATUSES,
  RESEARCH_STATUS_LABEL,
  isLostResearchStatus,
  isReadyToAssignResearchStatus,
  isReturnedResearchStatus,
  isVerifiedResearchStatus,
  type ResearchStatus,
} from "@/lib/research-types";
import { LEAD_EXPORT_COLUMNS, downloadCsv, exportFilename, toLeadCsv } from "@/lib/lead-export";
import { safeJson } from "@/lib/safe-json";

type Agent = { id: string; name: string; role: string; email: string; perDayLimit?: number; untouchedNew?: number; remainingCapacity?: number };

type Row = {
  id: number;
  lead_code: string | null;
  city_keyword: string | null;
  gmap_link: string | null;
  title: string;
  rating: string | null;
  reviews: number | null;
  niche_or_category: string | null;
  opens_at: string | null;
  mobile_no: string | null;
  website_status: string | null;
  website: string | null;
  status_service: string | null;
  call_status: string | null;
  lead_status: string | null;
  lead_close_amount: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  research_status: ResearchStatus;
  research_notes: string | null;
  source: string;
  returned_from_pipeline_at: string | null;
  returned_by: string | null;
  created_at?: string | null;
  updated_at: string | null;
  promoted_lead_id: number | null;
};

type Payload = {
  rows: Row[];
  total: number;
  counts: Record<string, number>;
  tabCounts?: {
    fresh: number;
    returned: number;
    verified: number;
    readyToAssign: number;
    assigned?: number;
    lost: number;
    sent?: number;
  };
  niches: string[];
  agents: Agent[];
};

type ResearchTab = "fresh" | "verified" | "ready" | "assigned" | "returned" | "lost";

type FieldKey =
  | "title"
  | "city_keyword"
  | "gmap_link"
  | "rating"
  | "reviews"
  | "niche_or_category"
  | "opens_at"
  | "mobile_no"
  | "website_status"
  | "website"
  | "status_service";

type FieldDef = {
  key: FieldKey;
  label: string;
  required?: boolean;
  span?: boolean;
  url?: boolean;
  numeric?: boolean;
};

const FIELD_DEFS: FieldDef[] = [
  { key: "title", label: "Business Name", required: true, span: true },
  { key: "city_keyword", label: "City keyword" },
  { key: "niche_or_category", label: "Niche / Category" },
  { key: "mobile_no", label: "Mobile no." },
  { key: "opens_at", label: "Opens at" },
  { key: "website_status", label: "Website status" },
  { key: "website", label: "Website URL", url: true },
  { key: "gmap_link", label: "Google Maps link", url: true },
  { key: "status_service", label: "Service status" },
  { key: "rating", label: "Rating", numeric: true },
  { key: "reviews", label: "Reviews", numeric: true },
];

function statusPill(s: string): string {
  switch (s) {
    case "VERIFIED":
      return "border-emerald-300 bg-emerald-50 text-emerald-800";
    case "READY_TO_ASSIGN":
      return "border-violet-300 bg-violet-50 text-violet-800";
    case "SENT":
      return "border-teal-200 bg-teal-50 text-teal-700";
    case "FRESH":
    case "PENDING":
      return "border-blue-200 bg-blue-50 text-blue-700";
    case "RESEARCHED":
      return "border-indigo-200 bg-indigo-50 text-indigo-700";
    case "RETURNED":
    case "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS":
      return "border-amber-300 bg-amber-50 text-amber-800";
    case "LOST_LEAD":
      return "border-rose-300 bg-rose-50 text-rose-800";
    default:
      return "border-slate-200 bg-slate-100 text-slate-600";
  }
}

function statusTextClass(s: string): string {
  switch (s) {
    case "VERIFIED":
      return "text-emerald-700";
    case "READY_TO_ASSIGN":
      return "text-violet-700";
    case "SENT":
      return "text-teal-700";
    case "FRESH":
    case "PENDING":
      return "text-blue-700";
    case "RESEARCHED":
      return "text-indigo-700";
    case "RETURNED":
    case "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS":
      return "text-amber-800";
    case "LOST_LEAD":
      return "text-rose-700";
    default:
      return "text-slate-600";
  }
}

function statusPillText(s: string): string {
  switch (s) {
    case "VERIFIED":
      return "Verified Lead";
    case "READY_TO_ASSIGN":
      return "Ready To Assign";
    case "SENT":
      return "Assigned";
    case "FRESH":
      return "Fresh Upload";
    case "PENDING":
      return "Pending";
    case "RESEARCHED":
      return "Researched";
    case "RETURNED":
    case "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS":
      return "Returned";
    case "LOST_LEAD":
      return "Lost Lead";
    default:
      return s;
  }
}

function rowKey(r: { id?: number | string | null; lead_code?: string | null }, index?: number): string {
  if (r.id !== undefined && r.id !== null && String(r.id) !== "") return `id:${String(r.id)}`;
  if (r.lead_code) return `code:${r.lead_code}`;
  return `idx:${index ?? 0}`;
}

const EMPTY_FORM: Record<string, string> = {
  title: "",
  city_keyword: "",
  gmap_link: "",
  rating: "",
  reviews: "",
  niche_or_category: "",
  opens_at: "",
  mobile_no: "",
  website_status: "",
  website: "",
  status_service: "",
  lead_close_amount: "",
  assigned_agent_id: "",
  research_status: "FRESH",
  research_notes: "",
};

function rowToForm(r: Row): Record<string, string> {
  return {
    title: r.title ?? "",
    city_keyword: r.city_keyword ?? "",
    gmap_link: r.gmap_link ?? "",
    rating: r.rating ?? "",
    reviews: r.reviews === null ? "" : String(r.reviews),
    niche_or_category: r.niche_or_category ?? "",
    opens_at: r.opens_at ?? "",
    mobile_no: r.mobile_no ?? "",
    website_status: r.website_status ?? "",
    website: r.website ?? "",
    status_service: r.status_service ?? "",
    lead_close_amount: r.lead_close_amount ?? "",
    assigned_agent_id: r.assigned_agent_id ?? "",
    research_status: r.research_status ?? "FRESH",
    research_notes: r.research_notes ?? "",
  };
}

export function ResearchWorkspace({ viewer }: { viewer: { id: string; role: string } }) {
  const { trackAction } = useInteraction();
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<ResearchTab>("fresh");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [nicheFilter, setNicheFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkAssignMode, setBulkAssignMode] = useState<"agent" | "random">("agent");

  // modal state
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [form, setForm] = useState<Record<string, string>>(EMPTY_FORM);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const t = (sp.get("tab") ?? "").toLowerCase();
    if (t === "returned") setActiveTab("returned");
    else if (t === "verified") setActiveTab("verified");
    else if (t === "ready" || t === "ready_to_assign") setActiveTab("ready");
    else if (t === "lost" || t === "lost_leads") setActiveTab("lost");
    else if (t === "fresh") setActiveTab("fresh");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ tab: activeTab });
    if (q.trim()) params.set("q", q.trim());
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (nicheFilter) params.set("niche", nicheFilter);
    try {
      const res = await fetch(`/api/research-leads?${params.toString()}`, { cache: "no-store" });
      const json = (await safeJson(res)) as Payload & { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Load failed (${res.status})`);
      setData(json);
      const live = new Set(json.rows.map((r, i) => rowKey(r, i)));
      setSelected((prev) => prev.filter((k) => live.has(k)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the research queue");
    } finally {
      setLoading(false);
    }
  }, [activeTab, q, statusFilter, nicheFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onSync = () => void load();
    window.addEventListener("ags-autosync", onSync);
    return () => window.removeEventListener("ags-autosync", onSync);
  }, [load]);

  function switchTab(nextTab: ResearchTab) {
    setActiveTab(nextTab);
    setStatusFilter("ALL");
    setSelected([]);
    setPage(1);
  }

  const rows = data?.rows ?? [];
  const rowsAll = rows;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const pageRows = useMemo(
    () => rows.map((r, i) => ({ r, i })).slice((page - 1) * pageSize, page * pageSize),
    [rows, page, pageSize],
  );

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [pageCount, page]);

  const agents = data?.agents ?? [];
  const inQueue = data?.total ?? 0;

  const freshCount =
    data?.tabCounts?.fresh ??
    (data?.counts?.FRESH ?? 0) + (data?.counts?.RESEARCHED ?? 0);
  const returnedCount =
    data?.tabCounts?.returned ??
    (data?.counts?.RETURNED ?? data?.counts?.RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS ?? 0);
  const verifiedCount = data?.tabCounts?.verified ?? (data?.counts?.VERIFIED ?? 0);
  const readyCount = data?.tabCounts?.readyToAssign ?? (data?.counts?.READY_TO_ASSIGN ?? 0);
  const assignedCount = data?.tabCounts?.assigned ?? (data?.counts?.SENT ?? 0);
  const lostCount = data?.tabCounts?.lost ?? (data?.counts?.LOST_LEAD ?? 0);

  /** Primary action label & target stage for the active tab. */
  const primaryAction = useMemo(() => {
    if (activeTab === "verified") {
      return {
        buttonLabel: "Send to Ready To Assign",
        bulkLabel: "Send Selected to Ready To Assign",
        allLabel: "Send All Verified to Ready To Assign",
        targetStage: "READY_TO_ASSIGN" as const,
      };
    }
    return {
      buttonLabel: "Send to Verified Leads",
      bulkLabel: "Send Selected to Verified Leads",
      allLabel: "Send All to Verified Leads",
      targetStage: "VERIFIED" as const,
    };
  }, [activeTab]);

  function openModal(target: Row | "new") {
    trackAction(target === "new" ? "research:new" : `research:find-lead:${target.id}`, {
      title: target === "new" ? undefined : target.title,
    });
    setForm(target === "new" ? { ...EMPTY_FORM } : rowToForm(target));
    setEditing(target);
  }

  async function saveModal(advanceStage?: "VERIFIED" | "READY_TO_ASSIGN") {
    if (!form.title.trim()) return toast.error("Business Name is required");
    setBusy(advanceStage ? "advance-modal" : "save");
    const isEdit = editing !== "new" && editing !== null;
    try {
      const payload = advanceStage ? { ...form, research_status: advanceStage } : form;
      const res = await fetch("/api/research-leads", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit ? { id: (editing as Row).id, ...payload } : { ...payload, source: "FIND_LEAD" },
        ),
      });
      const json = (await safeJson(res)) as { error?: string; row?: Row; created?: Row[] };
      if (!res.ok) throw new Error(json?.error ?? `Save failed (${res.status})`);

      if (advanceStage && !isEdit && json.created?.[0]?.id) {
        await transitionLeads([json.created[0].id], advanceStage);
      } else if (advanceStage === "READY_TO_ASSIGN" || payload.research_status === "READY_TO_ASSIGN") {
        toast.success("Lead moved to Ready To Assign tab (eligible for Automation / Cron)");
      } else if (advanceStage === "VERIFIED" || payload.research_status === "VERIFIED") {
        toast.success("Lead moved to Verified Leads tab");
      } else {
        toast.success(isEdit ? "Research lead updated" : "Lead added to Fresh Upload Leads queue");
      }
      setEditing(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  async function inlineAssignRow(rowId: number, agentId: string | null) {
    setBusy(`assign-${rowId}`);
    try {
      if (activeTab === "ready" && agentId) {
        // In Ready To Assign, choosing an agent allocates the lead to that agent
        const res = await fetch("/api/research-leads/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: [rowId], targetStage: "SENT", assignedAgentId: agentId }),
        });
        const json = (await safeJson(res)) as { error?: string; assignments?: Array<{ assignedAt: string }> };
        if (!res.ok) throw new Error(json?.error ?? "Assign failed");
        const assignedAtIso = json.assignments?.[0]?.assignedAt;
        toast.success(
          assignedAtIso
            ? `Lead assigned at ${dateTime(assignedAtIso)} — moved to Assigned Leads Pipeline`
            : "Lead assigned to agent and moved to Assigned Leads Pipeline",
        );
      } else {
        const res = await fetch("/api/research-leads", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            agentId ? { ids: [rowId], assigned_agent_id: agentId } : { ids: [rowId], pool: true },
          ),
        });
        const json = (await safeJson(res)) as { error?: string };
        if (!res.ok) throw new Error(json?.error ?? "Assign failed");
        toast.success(agentId ? "Pre-selected agent updated" : "Set to Unassigned");
      }
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setBusy(null);
    }
  }

  async function randomAssignRow(rowId: number) {
    setBusy(`assign-${rowId}`);
    try {
      const res = await fetch("/api/research-leads/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [rowId], targetStage: "SENT", assignedAgentId: null, random: true }),
      });
      const json = (await safeJson(res)) as { error?: string; assignments?: Array<{ agentName: string; assignedAt: string }> };
      if (!res.ok) throw new Error(json?.error ?? "Random assign failed");
      const a = json.assignments?.[0];
      toast.success(
        a
          ? `Randomly assigned to ${a.agentName} at ${dateTime(a.assignedAt)}`
          : "Lead assigned randomly to an eligible agent",
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Random assign failed");
    } finally {
      setBusy(null);
    }
  }

  async function onPickFile(file: File) {
    if (file.size > 8 * 1024 * 1024) return toast.error("CSV too large (max 8MB)");
    setBusy("csv");
    try {
      const csv = await file.text();
      const res = await fetch("/api/research-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      const json = (await safeJson(res)) as {
        error?: string;
        count?: number;
        rejected?: Array<{ index: number; error: string }>;
        csvErrors?: Array<{ line: number; error: string }>;
        unmapped?: string[];
      };
      if (!res.ok) throw new Error(json?.error ?? `Upload failed (${res.status})`);
      const problems = [
        ...(json.csvErrors ?? []),
        ...(json.rejected ?? []).map((r) => ({ line: r.index + 2, error: r.error })),
      ];
      toast.success(`Uploaded ${json.count ?? 0} lead(s) to Fresh Upload Leads`);
      if (json.unmapped?.length) toast.info(`Ignored unknown columns: ${json.unmapped.join(", ")}`);
      if (problems.length) {
        toast.warning(`${problems.length} row(s) skipped — e.g. line ${problems[0]!.line}: ${problems[0]!.error}`);
      }
      setActiveTab("fresh");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  /**
   * Moves selected leads to `VERIFIED` ("Send to Verified Leads") or
   * `READY_TO_ASSIGN` ("Send to Ready To Assign") with optimistic UI updates.
   */
  async function transitionLeads(ids: number[], targetStage: "VERIFIED" | "READY_TO_ASSIGN" | "FRESH" | "RETURNED") {
    if (ids.length === 0) return toast.error("Select at least one lead");
    const idSet = new Set(ids);
    const snapshot = data;

    // Optimistic UI update: remove rows from the current tab and update tab badges
    setData((prev) => {
      if (!prev) return prev;
      const nextRows = prev.rows.filter((r) => !idSet.has(r.id));
      const removed = prev.rows.length - nextRows.length;
      const prevTabCounts = prev.tabCounts ?? {
        fresh: freshCount,
        returned: returnedCount,
        verified: verifiedCount,
        readyToAssign: readyCount,
        lost: lostCount,
      };
      return {
        ...prev,
        rows: nextRows,
        total: Math.max(0, prev.total - removed),
        tabCounts: {
          ...prevTabCounts,
          fresh:
            targetStage === "FRESH"
              ? prevTabCounts.fresh + removed
              : activeTab === "fresh"
                ? Math.max(0, prevTabCounts.fresh - removed)
                : prevTabCounts.fresh,
          returned:
            targetStage === "RETURNED"
              ? prevTabCounts.returned + removed
              : activeTab === "returned"
                ? Math.max(0, prevTabCounts.returned - removed)
                : prevTabCounts.returned,
          lost: activeTab === "lost" ? Math.max(0, prevTabCounts.lost - removed) : prevTabCounts.lost,
          verified:
            targetStage === "VERIFIED"
              ? prevTabCounts.verified + removed
              : activeTab === "verified"
                ? Math.max(0, prevTabCounts.verified - removed)
                : prevTabCounts.verified,
          readyToAssign:
            targetStage === "READY_TO_ASSIGN"
              ? prevTabCounts.readyToAssign + removed
              : prevTabCounts.readyToAssign,
        },
      };
    });

    setBusy("send");
    try {
      const res = await fetch("/api/research-leads/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, tab: activeTab, targetStage }),
      });
      const json = (await safeJson(res)) as {
        error?: string;
        promoted?: Array<{ leadId: number; leadCode: string; title: string }>;
        skipped?: Array<{ title: string; reason: string }>;
      };
      if (!res.ok) throw new Error(json?.error ?? `Action failed (${res.status})`);
      const n = json.promoted?.length ?? ids.length;
      toast.success(
        targetStage === "READY_TO_ASSIGN"
          ? `${n} lead${n === 1 ? "" : "s"} moved to Ready To Assign tab`
          : targetStage === "FRESH"
            ? `${n} lead${n === 1 ? "" : "s"} sent back to Fresh Upload Leads`
            : targetStage === "RETURNED"
              ? `${n} lead${n === 1 ? "" : "s"} moved to Return to Research and Assign tab`
              : `${n} lead${n === 1 ? "" : "s"} moved to Verified Leads tab`,
        {
          description:
            targetStage === "READY_TO_ASSIGN"
              ? "Now in Ready To Assign — eligible to be picked up and assigned to agents by Automation / Cron."
              : targetStage === "FRESH"
                ? "Back in Fresh Upload Leads for a fresh research pass."
                : targetStage === "RETURNED"
                  ? "Back in Return to Research and Assign to SYS for re-verification."
                  : "Open the Verified Leads tab to review and click 'Send to Ready To Assign'.",
        },
      );
      if (json.skipped?.length) {
        toast.warning(`${json.skipped.length} skipped — ${json.skipped[0]!.title}: ${json.skipped[0]!.reason}`);
      }
      setSelected([]);
      await load();
    } catch (e) {
      setData(snapshot);
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  function exportCsv(scope: "all" | "selected") {
    const picked = scope === "selected" ? rowsAll.filter((r, i) => selected.includes(rowKey(r, i))) : [];
    const targetRows = scope === "all" ? rowsAll : picked.length > 0 ? picked : rowsAll;
    if (targetRows.length === 0) {
      toast.error("Nothing to export");
      return;
    }
    if (scope === "selected" && picked.length === 0) {
      toast.info("Nothing selected — exporting all visible leads instead");
    }
    downloadCsv(
      exportFilename(`research-${activeTab}-leads`, scope),
      toLeadCsv(targetRows as unknown as Array<Record<string, unknown>>, LEAD_EXPORT_COLUMNS),
    );
    toast.success(`Exported ${targetRows.length} lead(s) to CSV`);
  }

  function selectedIds(): number[] {
    const keys = new Set(selected);
    return rowsAll
      .filter((r, i) => keys.has(rowKey(r, i)))
      .map((r) => Number(r.id))
      .filter((n) => Number.isFinite(n));
  }

  const selectedSendable = useMemo(
    () =>
      rowsAll
        .filter((r, i) => selected.includes(rowKey(r, i)) && r.research_status !== "SENT")
        .map((r) => r.id),
    [rowsAll, selected],
  );

  async function bulkStatus(status: "RESEARCHED" | "FRESH" | "VERIFIED" | "READY_TO_ASSIGN") {
    if (selected.length === 0) return toast.error("Select at least one lead");
    if (status === "VERIFIED" || status === "READY_TO_ASSIGN") {
      await transitionLeads(selectedIds(), status);
      return;
    }
    setBusy(`status-${status}`);
    try {
      const res = await fetch("/api/research-leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds(), research_status: status }),
      });
      const json = (await safeJson(res)) as { error?: string; updated?: number };
      if (!res.ok) throw new Error(json?.error ?? `Update failed (${res.status})`);
      toast.success(`${json.updated ?? 0} lead(s) marked ${status === "RESEARCHED" ? "Researched" : "Fresh"}`);
      setSelected([]);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }

  async function bulkAssign(agentId: string | null) {
    if (selected.length === 0) return toast.error("Select at least one lead");
    setBusy("assign");
    try {
      if (activeTab === "ready" && (agentId || bulkAssignMode === "random")) {
        const useRandom = bulkAssignMode === "random" || !agentId;
        const res = await fetch("/api/research-leads/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ids: selectedIds(),
            targetStage: "SENT",
            assignedAgentId: useRandom ? null : agentId,
            random: useRandom,
          }),
        });
        const json = (await safeJson(res)) as { error?: string; promotedCount?: number };
        if (!res.ok) throw new Error(json?.error ?? `Assign failed (${res.status})`);
        toast.success(
          `${json.promotedCount ?? selected.length} Ready To Assign lead${(json.promotedCount ?? selected.length) === 1 ? "" : "s"} allocated${useRandom ? " randomly across eligible agents" : " to agent"}`,
        );
        setSelected([]);
      } else {
        const res = await fetch("/api/research-leads", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            agentId ? { ids: selectedIds(), assigned_agent_id: agentId } : { ids: selectedIds(), pool: true },
          ),
        });
        const json = (await safeJson(res)) as { error?: string; updated?: number };
        if (!res.ok) throw new Error(json?.error ?? `Assign failed (${res.status})`);
        toast.success(agentId ? `${json.updated} lead(s) pre-assigned` : `${json.updated} lead(s) set to Unassigned`);
      }
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setBusy(null);
    }
  }

  async function bulkDelete() {
    if (selected.length === 0) return toast.error("Select at least one lead");
    setBusy("bulkdel");
    try {
      const qs = selectedIds().map((id) => `id=${id}`).join("&");
      const res = await fetch(`/api/research-leads?${qs}`, { method: "DELETE" });
      const json = (await safeJson(res)) as { error?: string; deleted?: number };
      if (!res.ok) throw new Error(json?.error ?? `Delete failed (${res.status})`);
      toast.success(`${json.deleted} lead(s) removed from the research queue`);
      setSelected([]);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: number) {
    setBusy(`del-${id}`);
    try {
      const res = await fetch(`/api/research-leads?id=${id}`, { method: "DELETE" });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "Delete failed");
      toast.success("Removed from the research queue");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(null);
    }
  }

  function toggleSelect(key: string) {
    if (!key) return;
    setSelected((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  }

  const modalStatus = (editing && editing !== "new" ? editing.research_status : (form.research_status ?? "FRESH")) as string;

  const allSelected = pageRows.length > 0 && pageRows.every(({ r, i }) => selected.includes(rowKey(r, i)));
  const someSelected = pageRows.some(({ r, i }) => selected.includes(rowKey(r, i)));

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = !allSelected && someSelected;
  }, [allSelected, someSelected]);

  const toggleAll = () =>
    setSelected((prev) => {
      const pageKeys = pageRows.map(({ r, i }) => rowKey(r, i));
      const allIn = pageKeys.length > 0 && pageKeys.every((k) => prev.includes(k));
      return allIn ? prev.filter((k) => !pageKeys.includes(k)) : [...new Set([...prev, ...pageKeys])];
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-extrabold tracking-tight sm:text-xl">
            <FlaskConical className="h-5 w-5 text-blue-700" strokeWidth={2.25} /> Research and Assign to SYS
          </h1>
          <p className="text-xs text-muted-foreground">
            Research &amp; verify leads across <strong>Fresh Upload Leads</strong> and{" "}
            <strong>Return to Research and Assign to SYS</strong> → click <strong>Send to Verified Leads</strong> →
            review in <strong>Verified Leads</strong> and click <strong>Send to Ready To Assign</strong> for{" "}
            <strong>Automation / Cron</strong> agent allocation.
          </p>
        </div>
      </div>

      {/* ---- COLOR-CODED TABS WITH LIVE CIRCULAR COUNT BADGES ---- */}
      <div
        className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1 lg:grid lg:grid-cols-5"
        role="tablist"
        aria-label="Research and Assign to SYS queues"
      >
        {/* Tab 1: Fresh Upload Leads (Blue theme) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "fresh"}
          onClick={() => switchTab("fresh")}
          className={cn(
            "group flex min-w-[240px] shrink-0 items-center justify-between gap-2.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-all lg:min-w-0 lg:shrink",
            activeTab === "fresh"
              ? "border-blue-600 bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-md ring-2 ring-blue-600/20"
              : "border-blue-200 bg-blue-50/60 text-blue-950 hover:border-blue-400 hover:bg-blue-50",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition",
                activeTab === "fresh" ? "bg-white/20 text-white" : "bg-blue-600 text-white shadow-sm",
              )}
            >
              <FileUp className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p
                className={cn(
                  "truncate text-xs font-extrabold tracking-tight sm:text-sm",
                  activeTab === "fresh" ? "text-white" : "text-blue-950",
                )}
              >
                Fresh Upload Leads
              </p>
              <p className={cn("truncate text-[10px]", activeTab === "fresh" ? "text-blue-100" : "text-blue-700/80")}>
                Action: Send to Verified Leads
              </p>
            </div>
          </div>
          <span
            aria-label={`${freshCount} fresh upload leads`}
            className={cn(
              "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-xs font-black tabular-nums shadow-sm",
              activeTab === "fresh" ? "bg-white text-blue-700" : "bg-blue-600 text-white",
            )}
          >
            {num(freshCount)}
          </span>
        </button>

        {/* Tab 3: Verified Leads (Emerald/Green theme) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "verified"}
          onClick={() => switchTab("verified")}
          className={cn(
            "group flex min-w-[240px] shrink-0 items-center justify-between gap-2.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-all lg:min-w-0 lg:shrink",
            activeTab === "verified"
              ? "border-emerald-600 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md ring-2 ring-emerald-600/20"
              : "border-emerald-300 bg-emerald-50/70 text-emerald-950 hover:border-emerald-400 hover:bg-emerald-100/70",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition",
                activeTab === "verified" ? "bg-white/20 text-white" : "bg-emerald-600 text-white shadow-sm",
              )}
            >
              <BadgeCheck className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p
                className={cn(
                  "truncate text-xs font-extrabold tracking-tight sm:text-sm",
                  activeTab === "verified" ? "text-white" : "text-emerald-950",
                )}
              >
                Verified Leads
              </p>
              <p
                className={cn(
                  "truncate text-[10px]",
                  activeTab === "verified" ? "text-emerald-50" : "text-emerald-800/80",
                )}
              >
                Action: Send to Ready To Assign
              </p>
            </div>
          </div>
          <span
            aria-label={`${verifiedCount} verified leads`}
            className={cn(
              "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-xs font-black tabular-nums shadow-sm",
              activeTab === "verified" ? "bg-white text-emerald-700" : "bg-emerald-600 text-white",
            )}
          >
            {num(verifiedCount)}
          </span>
        </button>

        {/* Tab 4: Ready To Assign (Violet/Indigo theme) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ready"}
          onClick={() => switchTab("ready")}
          className={cn(
            "group flex min-w-[240px] shrink-0 items-center justify-between gap-2.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-all lg:min-w-0 lg:shrink",
            activeTab === "ready"
              ? "border-violet-600 bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-md ring-2 ring-violet-600/20"
              : "border-violet-300 bg-violet-50/70 text-violet-950 hover:border-violet-400 hover:bg-violet-100/70",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition",
                activeTab === "ready" ? "bg-white/20 text-white" : "bg-violet-600 text-white shadow-sm",
              )}
            >
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p
                className={cn(
                  "truncate text-xs font-extrabold tracking-tight sm:text-sm",
                  activeTab === "ready" ? "text-white" : "text-violet-950",
                )}
              >
                Ready To Assign
              </p>
              <p className={cn("truncate text-[10px]", activeTab === "ready" ? "text-violet-100" : "text-violet-800/80")}>
                Eligible for Automation / Cron
              </p>
            </div>
          </div>
          <span
            aria-label={`${readyCount} ready to assign leads`}
            className={cn(
              "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-xs font-black tabular-nums shadow-sm",
              activeTab === "ready" ? "bg-white text-violet-700" : "bg-violet-600 text-white",
            )}
          >
            {num(readyCount)}
          </span>
        </button>

        {/* Tab 4: Assigned Leads */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "assigned"}
          onClick={() => switchTab("assigned")}
          className={cn(
            "group flex min-w-[240px] shrink-0 items-center justify-between gap-2.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-all lg:min-w-0 lg:shrink",
            activeTab === "assigned"
              ? "border-teal-600 bg-gradient-to-r from-teal-600 to-cyan-600 text-white shadow-md ring-2 ring-teal-600/20"
              : "border-teal-300 bg-teal-50/70 text-teal-950 hover:border-teal-400 hover:bg-teal-100/70",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition", activeTab === "assigned" ? "bg-white/20 text-white" : "bg-teal-600 text-white shadow-sm")}>
              <Users className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className={cn("truncate text-xs font-extrabold tracking-tight sm:text-sm", activeTab === "assigned" ? "text-white" : "text-teal-950")}>
                Assigned Leads
              </p>
              <p className={cn("truncate text-[10px]", activeTab === "assigned" ? "text-teal-100" : "text-teal-800/80")}>
                Leads currently assigned to agents
              </p>
            </div>
          </div>
          <span aria-label={`${assignedCount} assigned leads`} className={cn("flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-xs font-black tabular-nums shadow-sm", activeTab === "assigned" ? "bg-white text-teal-700" : "bg-teal-600 text-white")}>
            {num(assignedCount)}
          </span>
        </button>

        {/* Tab 2: Return to Research and Assign to SYS (Amber/Orange theme) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "returned"}
          onClick={() => switchTab("returned")}
          className={cn(
            "group flex min-w-[240px] shrink-0 items-center justify-between gap-2.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-all lg:min-w-0 lg:shrink",
            activeTab === "returned"
              ? "border-amber-500 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md ring-2 ring-amber-500/25"
              : "border-amber-300 bg-amber-50/70 text-amber-950 hover:border-amber-400 hover:bg-amber-100/70",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition",
                activeTab === "returned" ? "bg-white/20 text-white" : "bg-amber-500 text-white shadow-sm",
              )}
            >
              <RotateCcw className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p
                className={cn(
                  "truncate text-xs font-extrabold tracking-tight sm:text-sm",
                  activeTab === "returned" ? "text-white" : "text-amber-950",
                )}
              >
                Return to Research and Assign to SYS
              </p>
              <p className={cn("truncate text-[10px]", activeTab === "returned" ? "text-amber-50" : "text-amber-800/80")}>
                Action: Send to Verified Leads
              </p>
            </div>
          </div>
          <span
            aria-label={`${returnedCount} returned leads`}
            className={cn(
              "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-xs font-black tabular-nums shadow-sm",
              activeTab === "returned" ? "bg-white text-amber-700" : "bg-amber-500 text-white",
            )}
          >
            {num(returnedCount)}
          </span>
        </button>

        {/* Tab 6: Lost Leads (Rose/Red theme) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "lost"}
          onClick={() => switchTab("lost")}
          className={cn(
            "group flex min-w-[240px] shrink-0 items-center justify-between gap-2.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-all lg:min-w-0 lg:shrink",
            activeTab === "lost"
              ? "border-rose-600 bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-md ring-2 ring-rose-600/20"
              : "border-rose-300 bg-rose-50/70 text-rose-950 hover:border-rose-400 hover:bg-rose-100/70",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition",
                activeTab === "lost" ? "bg-white/20 text-white" : "bg-rose-600 text-white shadow-sm",
              )}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p
                className={cn(
                  "truncate text-xs font-extrabold tracking-tight sm:text-sm",
                  activeTab === "lost" ? "text-white" : "text-rose-950",
                )}
              >
                Lost Leads
              </p>
              <p className={cn("truncate text-[10px]", activeTab === "lost" ? "text-rose-100" : "text-rose-800/80")}>
                Auto-routed Lost Lead records
              </p>
            </div>
          </div>
          <span
            aria-label={`${lostCount} lost leads`}
            className={cn(
              "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-xs font-black tabular-nums shadow-sm",
              activeTab === "lost" ? "bg-white text-rose-700" : "bg-rose-600 text-white",
            )}
          >
            {num(lostCount)}
          </span>
        </button>
      </div>

      {/* ---- contextual banner for active tab ---- */}
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs",
          activeTab === "returned"
            ? "border-amber-200 bg-amber-50/90 text-amber-900"
            : activeTab === "verified"
              ? "border-emerald-200 bg-emerald-50/90 text-emerald-900"
              : activeTab === "ready"
                ? "border-violet-200 bg-violet-50/90 text-violet-900"
                : activeTab === "lost"
                  ? "border-rose-200 bg-rose-50/90 text-rose-900"
                  : "border-blue-200 bg-blue-50/80 text-blue-900",
        )}
      >
        <div className="flex items-center gap-2">
          {activeTab === "returned" ? (
            <>
              <RotateCcw className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                Showing <strong>{num(rows.length)}</strong> lead{rows.length === 1 ? "" : "s"} returned from{" "}
                <strong>Lead Pipeline</strong>. Verify details and click{" "}
                <strong>Send to Verified Leads</strong> to move them to the <strong>Verified Leads</strong> tab.
              </span>
            </>
          ) : activeTab === "verified" ? (
            <>
              <BadgeCheck className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>
                Showing <strong>{num(rows.length)}</strong> verified lead{rows.length === 1 ? "" : "s"}. Click{" "}
                <strong>Send to Ready To Assign</strong> to move leads into the <strong>Ready To Assign</strong> queue.
              </span>
            </>
          ) : activeTab === "ready" ? (
            <>
              <Sparkles className="h-4 w-4 shrink-0 text-violet-700" />
              <span>
                Showing <strong>{num(rows.length)}</strong> lead{rows.length === 1 ? "" : "s"} in{" "}
                <strong>Ready To Assign</strong>. <strong>Only leads in this Ready To Assign tab</strong> are eligible
                to be picked up and assigned to agents by <strong>Automation / Cron</strong>.
              </span>
            </>
          ) : activeTab === "lost" ? (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" />
              <span>
                Showing <strong>{num(rows.length)}</strong> lead{rows.length === 1 ? "" : "s"} marked as{" "}
                <strong>Lost Lead</strong> and automatically routed here. You can inspect/edit any lead and click{" "}
                <strong>Send to Verified Leads</strong> to re-verify it.
              </span>
            </>
          ) : (
            <>
              <FileUp className="h-4 w-4 shrink-0 text-blue-700" />
              <span>
                Showing <strong>{num(rows.length)}</strong> fresh upload lead{rows.length === 1 ? "" : "s"} awaiting
                initial research. Click <strong>Send to Verified Leads</strong> once verified.
              </span>
            </>
          )}
        </div>
        <span className="font-semibold">
          Ready To Assign: <strong className="tabular-nums">{num(readyCount)}</strong> · Verified:{" "}
          <strong className="tabular-nums">{num(verifiedCount)}</strong>
        </span>
      </div>

      {/* ---- toolbar: left action group, right filters ---- */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onPickFile(f);
          }}
        />
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === "csv" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
              Upload Leads (CSV / Bulk)
            </button>
            {activeTab !== "ready" ? (
              <>
                <button
                  type="button"
                  disabled={busy !== null || selectedSendable.length === 0}
                  onClick={() => void transitionLeads(selectedSendable, primaryAction.targetStage)}
                  className={cn(
                    "inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-bold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50",
                    activeTab === "verified"
                      ? "bg-violet-600 hover:bg-violet-700"
                      : "bg-emerald-600 hover:bg-emerald-700",
                  )}
                >
                  {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {primaryAction.buttonLabel} ({selectedSendable.length})
                </button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null || inQueue === 0}
                  onClick={() =>
                    void transitionLeads(
                      rowsAll.map((r) => Number(r.id)),
                      primaryAction.targetStage,
                    )
                  }
                  className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700"
                >
                  <Send className="h-4 w-4" /> {primaryAction.allLabel}
                </Button>
              </>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void load()}
              className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700"
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} /> Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={rowsAll.length === 0}
              onClick={() => exportCsv("all")}
              className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700"
            >
              <Download className="h-4 w-4" /> Export All
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => openModal("new")}
              className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700"
            >
              <Plus className="h-4 w-4" /> Add lead
            </Button>
          </div>

          <div className="flex w-full flex-col gap-2 lg:w-80 lg:shrink-0">
            <div className="relative">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={
                  activeTab === "returned" || activeTab === "lost"
                    ? "Search business / code / returned by…"
                    : "Search title / city / code…"
                }
                aria-label="Search title / city / code"
                className="h-11 rounded-xl border-slate-300 pl-11 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <NativeSelect
                value={nicheFilter}
                onChange={(e) => setNicheFilter(e.target.value)}
                aria-label="All niches"
                className="h-10 rounded-xl border-slate-300 text-xs"
              >
                <option value="">All niches</option>
                {(data?.niches ?? []).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter status"
                className="h-10 rounded-xl border-slate-300 text-xs"
              >
                <option value="ALL">All in current tab ({rows.length})</option>
                {activeTab === "fresh" ? (
                  <>
                    <option value="FRESH">Fresh / Pending ({data?.counts?.FRESH ?? 0})</option>
                    <option value="RESEARCHED">Researched ({data?.counts?.RESEARCHED ?? 0})</option>
                  </>
                ) : activeTab === "returned" ? (
                  <option value="RETURNED">Returned ({returnedCount})</option>
                ) : activeTab === "verified" ? (
                  <option value="VERIFIED">Verified ({verifiedCount})</option>
                ) : activeTab === "ready" ? (
                  <option value="READY_TO_ASSIGN">Ready To Assign ({readyCount})</option>
                ) : (
                  <option value="LOST_LEAD">Lost Lead ({lostCount})</option>
                )}
              </NativeSelect>
            </div>
          </div>
        </div>
      </div>

      {/* ---- bulk action bar ---- */}
      {selected.length > 0 ? (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 shadow-sm",
            activeTab === "returned"
              ? "border-amber-300 bg-amber-50/90"
              : activeTab === "verified"
                ? "border-emerald-300 bg-emerald-50/90"
                : activeTab === "ready"
                  ? "border-violet-300 bg-violet-50/90"
                  : activeTab === "lost"
                    ? "border-rose-300 bg-rose-50/90"
                    : "border-blue-200 bg-blue-50/80",
          )}
        >
          <span
            className={cn(
              "inline-flex h-7 items-center rounded-full px-3 text-[10px] font-bold uppercase tracking-wider text-white",
              activeTab === "returned"
                ? "bg-amber-600"
                : activeTab === "verified"
                  ? "bg-emerald-600"
                  : activeTab === "ready"
                    ? "bg-violet-600"
                    : activeTab === "lost"
                      ? "bg-rose-600"
                      : "bg-blue-700",
            )}
          >
            {selected.length} lead{selected.length === 1 ? "" : "s"} selected
          </span>
          {activeTab !== "ready" ? (
            <Button
              size="xs"
              disabled={busy !== null || selectedSendable.length === 0}
              onClick={() => void transitionLeads(selectedSendable, primaryAction.targetStage)}
              className={cn(
                "h-8 gap-1.5 rounded-full text-white disabled:cursor-not-allowed disabled:opacity-50",
                activeTab === "verified" ? "bg-violet-600 hover:bg-violet-700" : "bg-emerald-600 hover:bg-emerald-700",
              )}
            >
              {busy === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {primaryAction.buttonLabel} ({selectedSendable.length})
            </Button>
          ) : null}
          {activeTab === "verified" ? (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null || selectedSendable.length === 0}
                onClick={() => void transitionLeads(selectedSendable, "FRESH")}
                className="h-8 gap-1.5 rounded-full border-blue-300 bg-blue-50 px-3 font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
              >
                {busy === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                Send to Fresh Upload Leads ({selectedSendable.length})
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null || selectedSendable.length === 0}
                onClick={() => void transitionLeads(selectedSendable, "RETURNED")}
                className="h-8 gap-1.5 rounded-full border-amber-300 bg-amber-50 px-3 font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
              >
                {busy === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                Return to Research and Assign ({selectedSendable.length})
              </Button>
            </>
          ) : null}
          {activeTab === "fresh" ? (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void bulkStatus("RESEARCHED")}
                className="h-8 gap-1.5 rounded-full border-slate-300 bg-white"
              >
                {busy === "status-RESEARCHED" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                Mark Researched
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void bulkStatus("FRESH")}
                className="h-8 gap-1.5 rounded-full border-slate-300 bg-white"
              >
                {busy === "status-FRESH" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Clock className="h-3.5 w-3.5" />
                )}
                Mark Fresh
              </Button>
            </>
          ) : null}
          <div className="flex items-center gap-1">
            <NativeSelect
              aria-label="Assign selected to agent"
              className="h-8 w-auto min-w-[10rem] bg-white text-[11px]"
              value=""
              disabled={busy !== null}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (v === "__random__") {
                  setBulkAssignMode("random");
                  void bulkAssign(null);
                } else if (v === "__pool__") {
                  setBulkAssignMode("agent");
                  void bulkAssign(null);
                } else {
                  setBulkAssignMode("agent");
                  void bulkAssign(v);
                }
              }}
            >
              <option value="">
                {activeTab === "ready" ? "Assign To (Agent / Auto Random)…" : "Pre-assign Selected to…"}
              </option>
              {activeTab === "ready" ? (
                <option value="__random__">Auto / Random Agent (respecting daily quota)</option>
              ) : null}
              <option value="__pool__">Unassigned (Ready To Assign)</option>
              {(activeTab === "ready" ? agents.filter((a) => a.role === "AGENT") : agents).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.role})
                  {typeof a.perDayLimit === "number"
                    ? ` · limit ${a.perDayLimit}/day · ${a.untouchedNew ?? 0} untouched · ${a.remainingCapacity ?? 0} left`
                    : ""}
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => exportCsv("selected")} className="bg-white">
            <Download className="h-3 w-3" /> Export Selected
          </Button>
          <Button size="xs" variant="ghost" className="text-rose-600" disabled={busy !== null} onClick={() => void bulkDelete()}>
            {busy === "bulkdel" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
            Delete Selected
          </Button>
          <Button size="xs" variant="ghost" className="ml-auto" disabled={busy !== null} onClick={() => setSelected([])}>
            Clear selection
          </Button>
        </div>
      ) : null}

      {/* ---- staging grid ---- */}
      {loading && !data ? (
        <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading research queue…
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FlaskConical className="h-6 w-6 text-slate-400" />}
          title={
            activeTab === "returned"
              ? "No leads in Return to Research and Assign to SYS"
              : activeTab === "verified"
                ? "No leads in Verified Leads"
                : activeTab === "ready"
                  ? "No leads in Ready To Assign"
                  : activeTab === "lost"
                    ? "No leads in Lost Leads"
                    : "No leads in Fresh Upload Leads"
          }
          hint={
            activeTab === "returned"
              ? "When a manager clicks 'Return to Research' in Lead Pipeline, the lead appears here. Click 'Send to Verified Leads' after verifying."
              : activeTab === "verified"
                ? "Click 'Send to Verified Leads' in Fresh Upload Leads or Return to Research and Assign to SYS to move verified leads here, then click 'Send to Ready To Assign'."
                : activeTab === "ready"
                  ? "Click 'Send to Ready To Assign' on leads in the Verified Leads tab. Only leads here are picked up by Automation / Cron."
                  : activeTab === "lost"
                    ? "Leads marked as 'Lost Lead' are automatically routed here and stay in this tab."
                    : "Upload a CSV or add a lead manually, research it, then click 'Send to Verified Leads'."
          }
        />
      ) : (
        <div
          className={cn(
            "overflow-x-auto rounded-2xl border bg-white shadow-sm",
            activeTab === "returned"
              ? "border-amber-200"
              : activeTab === "verified"
                ? "border-emerald-200"
                : activeTab === "ready"
                  ? "border-violet-200"
                  : activeTab === "lost"
                    ? "border-rose-200"
                    : "border-slate-200",
          )}
        >
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead
              className={cn(
                "border-b text-[10px] font-bold uppercase tracking-wider",
                activeTab === "returned"
                  ? "border-amber-200 bg-amber-50/70 text-amber-900"
                  : activeTab === "verified"
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                    : activeTab === "ready"
                      ? "border-violet-200 bg-violet-50/70 text-violet-900"
                      : activeTab === "lost"
                        ? "border-rose-200 bg-rose-50/70 text-rose-900"
                        : "border-slate-200 bg-slate-50/80 text-slate-500",
              )}
            >
              <tr>
                <th className="w-12 cursor-pointer p-3" onClick={toggleAll}>
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    id="research-select-all"
                    aria-label="Select all visible leads"
                    className="pointer-events-none h-4 w-4 accent-blue-700"
                    checked={allSelected}
                    readOnly
                    onChange={() => undefined}
                    tabIndex={-1}
                  />
                </th>
                <th className="p-3">Business</th>
                <th className="p-3">City / Niche</th>
                <th className="p-3">Contact</th>
                {activeTab === "returned" || activeTab === "lost" ? (
                  <th className="p-3">{activeTab === "lost" ? "Lost By & When" : "Returned By & When"}</th>
                ) : null}
                <th className="p-3">Status &amp; Agent</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {pageRows.map(({ r, i: ri }) => {
                const isReturned = isReturnedResearchStatus(r.research_status);
                const isVerified = isVerifiedResearchStatus(r.research_status);
                const isReady = isReadyToAssignResearchStatus(r.research_status);
                const isLost = isLostResearchStatus(r.research_status);

                return (
                  <tr
                    key={rowKey(r, ri)}
                    onClick={() => toggleSelect(rowKey(r, ri))}
                    title="Click anywhere on the row to select it"
                    className={cn(
                      "cursor-pointer align-middle hover:bg-slate-50/70",
                      selected.includes(rowKey(r, ri)) &&
                        (activeTab === "returned"
                          ? "bg-amber-50/70"
                          : activeTab === "verified"
                            ? "bg-emerald-50/70"
                            : activeTab === "ready"
                              ? "bg-violet-50/70"
                              : activeTab === "lost"
                                ? "bg-rose-50/70"
                                : "bg-blue-50/70"),
                    )}
                  >
                    <td
                      className="cursor-pointer p-3"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(rowKey(r, ri));
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.title}`}
                        className="pointer-events-none h-4 w-4 accent-blue-700"
                        checked={selected.includes(rowKey(r, ri))}
                        readOnly
                        onChange={() => undefined}
                        tabIndex={-1}
                      />
                    </td>
                    <td className="max-w-[18rem] p-3">
                      <p className="truncate text-[13px] font-bold text-slate-800">{r.title}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10px] text-muted-foreground">
                        <span className="font-mono">{r.lead_code ?? "no code"}</span>
                        {" · "}
                        <Star className="inline h-3 w-3 text-amber-500" aria-hidden="true" /> {r.rating ?? "0.00"} (
                        {r.reviews ?? 0})
                        {r.gmap_link ? (
                          <span onClick={(e) => e.stopPropagation()} className="inline-flex">
                            <SecureLink
                              href={r.gmap_link}
                              className="inline-flex items-center gap-0.5 font-semibold text-blue-700 hover:underline"
                            >
                              <MapPin className="h-3 w-3" /> Maps
                            </SecureLink>
                          </span>
                        ) : null}
                      </p>
                      {r.research_notes ? (
                        <p className="mt-1 truncate text-[10px] italic text-slate-500" title={r.research_notes}>
                          Note: {r.research_notes}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap p-3">
                      <p className="font-semibold text-slate-700">{r.city_keyword ?? "—"}</p>
                      <p className="text-[10px] text-muted-foreground">{r.niche_or_category ?? "—"}</p>
                    </td>
                    <td className="whitespace-nowrap p-3">
                      <p className="font-mono text-[11px] text-slate-700">{r.mobile_no ?? "—"}</p>
                      {(() => {
                        const ws = (r.website_status ?? "").toLowerCase();
                        if (r.website && /redesign/.test(ws))
                          return (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700">
                              <ExternalLink className="h-3 w-3" /> Needs Redesign
                            </span>
                          );
                        if (r.website && !/no/.test(ws))
                          return (
                            <span onClick={(e) => e.stopPropagation()} className="inline-flex">
                              <SecureLink
                                href={r.website}
                                className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" /> Has Website
                              </SecureLink>
                            </span>
                          );
                        return <span className="text-[10px] text-muted-foreground">No Website</span>;
                      })()}
                    </td>

                    {activeTab === "returned" || activeTab === "lost" ? (
                      <td className="whitespace-nowrap p-3">
                        <div
                          className={cn(
                            "inline-flex flex-col rounded-lg border px-2.5 py-1.5",
                            activeTab === "lost"
                              ? "border-rose-200 bg-rose-50/70"
                              : "border-amber-200 bg-amber-50/70",
                          )}
                        >
                          <span
                            className={cn(
                              "flex items-center gap-1 text-[11px] font-bold",
                              activeTab === "lost" ? "text-rose-900" : "text-amber-900",
                            )}
                          >
                            <UserCheck className={cn("h-3 w-3", activeTab === "lost" ? "text-rose-700" : "text-amber-700")} />
                            {r.returned_by ?? "Staff / Agent"}
                          </span>
                          <span
                            className={cn(
                              "mt-0.5 flex items-center gap-1 text-[10px]",
                              activeTab === "lost" ? "text-rose-800/90" : "text-amber-800/90",
                            )}
                          >
                            <Clock className="h-2.5 w-2.5" />
                            {r.returned_from_pipeline_at
                              ? `${timeAgo(r.returned_from_pipeline_at)} (${dateTime(r.returned_from_pipeline_at)})`
                              : r.updated_at
                                ? `${timeAgo(r.updated_at)} (${dateTime(r.updated_at)})`
                                : "Recently"}
                          </span>
                        </div>
                      </td>
                    ) : null}

                    <td className="whitespace-nowrap p-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-col gap-1">
                        <span
                          title={RESEARCH_STATUS_LABEL[r.research_status] ?? r.research_status}
                          className={cn(
                            "inline-flex w-fit max-w-[11rem] whitespace-normal rounded-full border px-2.5 py-0.5 text-center text-[9px] font-bold uppercase leading-tight tracking-wide",
                            statusPill(r.research_status),
                          )}
                        >
                          {statusPillText(r.research_status)}
                        </span>
                        <div className="flex items-center gap-1">
                          <NativeSelect
                            aria-label={`Assign ${r.title} to agent`}
                            value={r.assigned_agent_id ?? ""}
                            disabled={busy !== null}
                            onChange={(e) => {
                              const nextAgent = e.target.value || null;
                              if (nextAgent === "__random__") {
                                void randomAssignRow(r.id);
                                return;
                              }
                              void inlineAssignRow(r.id, nextAgent);
                            }}
                            className="h-7 min-w-[9.5rem] rounded-lg border-slate-300 text-[10px] font-semibold"
                          >
                            <option value="">
                              {activeTab === "ready" ? "Assign To…" : "Unassigned"}
                            </option>
                            {activeTab === "ready" ? (
                              <option value="__random__">Auto / Random Agent</option>
                            ) : null}
                            {(activeTab === "ready" ? agents.filter((a) => a.role === "AGENT") : agents).map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name} ({a.role})
                                {typeof a.perDayLimit === "number"
                                  ? ` · ${a.perDayLimit}/day · ${a.remainingCapacity ?? 0} left`
                                  : ""}
                              </option>
                            ))}
                          </NativeSelect>
                          {r.assigned_agent_id ? (
                            <FindProfileButton
                              userId={r.assigned_agent_id}
                              label=""
                              size="xs"
                              className="h-6 w-6 rounded-md border-slate-300 p-0"
                            />
                          ) : null}
                        </div>
                      </div>
                    </td>

                    <td className="whitespace-nowrap p-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="xs"
                          variant="outline"
                          className="h-8 gap-1.5 rounded-lg border-slate-300"
                          onClick={() => openModal(r)}
                        >
                          <Search className="h-3.5 w-3.5" /> {isReturned || isLost ? "Research / Edit" : "Find Lead"}
                        </Button>
                        {isVerified || activeTab === "verified" ? (
                          <>
                            <Button
                              size="xs"
                              disabled={busy !== null}
                              onClick={() => void transitionLeads([r.id], "READY_TO_ASSIGN")}
                              className="h-8 gap-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-700"
                            >
                              {busy === "send" ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Send className="h-3.5 w-3.5" />
                              )}
                              Send to Ready To Assign
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy !== null}
                              onClick={() => void transitionLeads([r.id], "FRESH")}
                              className="h-8 gap-1.5 rounded-lg border-blue-300 bg-blue-50 font-semibold text-blue-800 hover:bg-blue-100"
                              title="Send this lead back to Fresh Upload Leads"
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Send to Fresh Upload Leads
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy !== null}
                              onClick={() => void transitionLeads([r.id], "RETURNED")}
                              className="h-8 gap-1.5 rounded-lg border-amber-300 bg-amber-50 font-semibold text-amber-800 hover:bg-amber-100"
                              title="Return this lead to Return to Research and Assign queue"
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Return to Research and Assign
                            </Button>
                          </>
                        ) : isReady || activeTab === "ready" ? (
                          <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 text-[10px] font-bold text-violet-800">
                            <Sparkles className="h-3.5 w-3.5" /> Ready To Assign
                          </span>
                        ) : (
                          <Button
                            size="xs"
                            disabled={busy !== null}
                            onClick={() => void transitionLeads([r.id], "VERIFIED")}
                            className="h-8 gap-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                          >
                            {busy === "send" ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Send className="h-3.5 w-3.5" />
                            )}
                            Send to Verified Leads
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={`Discard ${r.title}`}
                          disabled={busy !== null}
                          onClick={() => void remove(r.id)}
                        >
                          {busy === `del-${r.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-4 w-4 text-rose-600" />
                          )}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- rows-per-page + pagination bar ---- */}
      {rows.length > 0 ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2 px-2.5 shadow-sm sm:px-3">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="shrink-0 gap-1 rounded-xl border-slate-300 text-slate-700"
          >
            <ChevronLeft className="h-4 w-4" /> Prev
          </Button>
          <p className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground">
            <span className="font-semibold text-slate-800">
              Page {page}/{num(pageCount)}
            </span>
            <span>
              {" "}
              · showing {pageRows.length ? (page - 1) * pageSize + 1 : 0}–
              {(page - 1) * pageSize + pageRows.length} of {num(rows.length)} rows
            </span>
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <RowsPerPage
              id="rows-per-page-research"
              value={pageSize}
              onChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pageCount}
              onClick={() => setPage((p) => p + 1)}
              className="gap-1 rounded-xl border-slate-300 text-slate-700"
            >
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* ---- Find Lead / Research & Verify modal ---- */}
      <Sheet
        open={editing !== null}
        onOpenChange={(v) => !v && setEditing(null)}
        title={
          editing === "new"
            ? "Add a lead to Fresh Upload Leads"
            : isReturnedResearchStatus(editing?.research_status)
              ? "Returned Lead — Research & Send to Verified Leads"
              : isVerifiedResearchStatus(editing?.research_status)
                ? "Verified Lead — Review & Send to Ready To Assign"
                : "Find Lead — Research & Send to Verified Leads"
        }
        description={
          editing === "new" || editing === null
            ? "Every field maps 1:1 onto the live leads & pipeline_leads tables."
            : `${editing.title}${editing.lead_code ? ` · ${editing.lead_code}` : ""}${
                editing.returned_by ? ` · By ${editing.returned_by}` : ""
              } · ${dateTime(editing.returned_from_pipeline_at ?? editing.updated_at)}`
        }
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p className="hidden text-[10px] text-muted-foreground sm:block">
              Links open through SecureLink — the URL is never shown in the status bar.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void saveModal()}>
                {busy === "save" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {editing === "new" ? "Add to queue" : "Save research"}
              </Button>
              {editing !== "new" && editing && isVerifiedResearchStatus(editing.research_status) ? (
                <Button
                  size="sm"
                  className="bg-violet-600 text-white hover:bg-violet-700"
                  disabled={busy !== null}
                  onClick={() => void saveModal("READY_TO_ASSIGN")}
                >
                  {busy === "advance-modal" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Send to Ready To Assign
                </Button>
              ) : (
                <Button
                  size="sm"
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                  disabled={busy !== null}
                  onClick={() => void saveModal("VERIFIED")}
                >
                  {busy === "advance-modal" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Send to Verified Leads
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-3 p-4">
          {editing && editing !== "new" && isReturnedResearchStatus(editing.research_status) ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-bold">Returned from Lead Pipeline</p>
              <p className="mt-0.5 text-[11px]">
                Returned by <strong>{editing.returned_by ?? "Management"}</strong> on{" "}
                <strong>{dateTime(editing.returned_from_pipeline_at ?? editing.updated_at)}</strong>.
                {editing.research_notes ? ` Reason: "${editing.research_notes}"` : ""}
              </p>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            {FIELD_DEFS.map((f) => (
              <div key={f.key} className={cn("space-y-1", f.span && "sm:col-span-2")}>
                <Label>
                  {f.label}
                  {f.required ? <span className="text-rose-600"> *</span> : null}
                </Label>
                <Input
                  value={form[f.key] ?? ""}
                  inputMode={f.numeric ? "decimal" : undefined}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  placeholder={f.key === "title" ? "e.g. Agrawal Real Estate Consultants" : ""}
                />
                {f.url && form[f.key] ? (
                  <SecureLink
                    href={form[f.key]!}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" /> Open (URL concealed)
                  </SecureLink>
                ) : null}
              </div>
            ))}

            <div className="space-y-1">
              <Label>Lead close amount (₹)</Label>
              <Input
                inputMode="decimal"
                value={form.lead_close_amount ?? ""}
                onChange={(e) => setForm({ ...form, lead_close_amount: e.target.value.replace(/[^\d.]/g, "") })}
                placeholder="0"
              />
            </div>

            <div className="space-y-1">
              <Label>Pre-select Agent (optional)</Label>
              <NativeSelect
                value={form.assigned_agent_id ?? ""}
                onChange={(e) => setForm({ ...form, assigned_agent_id: e.target.value })}
              >
                <option value="">Ready To Assign (Unassigned)</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.role})
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1.5">
              <Label>Current Queue Status</Label>
              <div className="space-y-1 pt-0.5">
                <span
                  title={RESEARCH_STATUS_LABEL[modalStatus as ResearchStatus] ?? modalStatus}
                  className={cn(
                    "inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide",
                    statusPill(modalStatus),
                  )}
                >
                  {statusPillText(modalStatus)}
                </span>
                <p className={cn("text-[11px] font-semibold", statusTextClass(modalStatus))}>
                  {RESEARCH_STATUS_LABEL[modalStatus as ResearchStatus] ?? modalStatus}
                </p>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Research status</Label>
              <NativeSelect
                value={form.research_status ?? "FRESH"}
                onChange={(e) => setForm({ ...form, research_status: e.target.value })}
                className="h-11 rounded-xl border-2 border-blue-600/80 text-sm"
              >
                {RESEARCH_STATUSES.filter((s) => s !== "SENT" && s !== "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS").map(
                  (s) => (
                    <option key={s} value={s}>
                      {RESEARCH_STATUS_LABEL[s]}
                    </option>
                  ),
                )}
              </NativeSelect>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label>Research notes</Label>
              <Input
                value={form.research_notes ?? ""}
                onChange={(e) => setForm({ ...form, research_notes: e.target.value })}
                placeholder="Verified by phone · owner interested in a website"
              />
            </div>
          </div>

          <p className="rounded-lg bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-muted-foreground">
            Researching as {viewer.role}. Click <strong>Send to Verified Leads</strong> to move this lead to the{" "}
            <strong>Verified Leads</strong> tab, then click <strong>Send to Ready To Assign</strong> so{" "}
            <strong>Automation / Cron</strong> can allocate it to agents.
          </p>
        </div>
      </Sheet>
    </div>
  );
}

function RowsPerPage({ id, value, onChange }: { id: string; value: number; onChange: (n: number) => void }) {
  return (
    <label htmlFor={id} className="flex shrink-0 items-center gap-2">
      <span className="hidden text-xs font-medium text-slate-500 sm:inline">Rows per page</span>
      <span className="relative inline-flex items-center">
        <select
          id={id}
          value={value}
          aria-label="Rows per page"
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-9 w-16 cursor-pointer appearance-none rounded-full border border-slate-200 bg-white pl-4 pr-7 text-xs font-semibold text-slate-800 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          {[10, 25, 50, 100, 200].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-slate-400" />
      </span>
    </label>
  );
}
