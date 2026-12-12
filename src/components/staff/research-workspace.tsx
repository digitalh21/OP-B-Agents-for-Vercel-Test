"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileUp,
  Users,
  FlaskConical,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, Input, Label, NativeSelect } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { SecureLink } from "@/components/shared/secure-link";
import { FindProfileButton } from "@/components/shared/user-profile-modal";
import { useInteraction } from "@/components/shared/security-guard";
import { cn, dateTime, num } from "@/lib/utils";
import { RESEARCH_STATUSES, RESEARCH_STATUS_LABEL, type ResearchStatus } from "@/lib/research-types";
import { LEAD_EXPORT_COLUMNS, downloadCsv, exportFilename, toLeadCsv } from "@/lib/lead-export";

/**
 * "Research and Assign to SYS" — the staging workspace.
 *
 * Leads are researched, verified and enriched here against the same 18-field
 * shape as the live `leads` table, then promoted with "Send to SYS". Promotion
 * writes straight into Supabase, mints a unique lead_code and forces
 * call_status/lead_status to 'New'. The staging row is KEPT, tagged SENT with
 * the promoted lead id, and can be sent back to research from here or from the
 * Lead Pipeline. The workspace re-fetches in place, so nothing here needs a
 * page reload.
 *
 * Banking Guard is respected: external links go through <SecureLink> (no URL in
 * the status bar) and every "Find Lead" open is reported to the interaction
 * tracker so it counts against the click quota like the rest of the CRM.
 */

type Agent = { id: string; name: string; role: string; email: string };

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
  updated_at: string | null;
  promoted_lead_id: number | null;
};

type Payload = {
  rows: Row[];
  total: number;
  counts: Record<string, number>;
  niches: string[];
  agents: Agent[];
};

/** The 11 business fields a researcher may inspect and edit. */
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

/** Soft pill tone for the STATUS column (screenshot style). */
function statusPill(s: string): string {
  switch (s) {
    case "SENT":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "PENDING":
      return "border-amber-200 bg-amber-50 text-amber-700";
    case "RESEARCHED":
      return "border-blue-200 bg-blue-50 text-blue-700";
    case "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS":
      return "border-violet-200 bg-violet-50 text-violet-700";
    default:
      return "border-slate-200 bg-slate-100 text-slate-600";
  }
}

/** Full-name text color that matches each status pill tone. */
function statusTextClass(s: string): string {
  switch (s) {
    case "SENT":
      return "text-emerald-700";
    case "PENDING":
      return "text-amber-800";
    case "RESEARCHED":
      return "text-blue-700";
    case "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS":
      return "text-violet-700";
    default:
      return "text-slate-600";
  }
}

/** Compact pill text; the full label lives in dropdowns, tooltips and the DB. */
function statusPillText(s: string): string {
  switch (s) {
    case "SENT":
      return "Sent";
    case "PENDING":
      return "Pending";
    case "RESEARCHED":
      return "Researched";
    case "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS":
      return "Returned";
    default:
      return s;
  }
}

/**
 * Stable selection key for a staging row.
 *
 * Module scope on purpose: it is pure, so it cannot be captured stale by a
 * useCallback and there is no declaration-order hazard. Postgres integers can
 * arrive as strings or numbers depending on the column type, and mixing the two
 * silently breaks `selected.includes(...)` — the checkbox then looks dead because
 * the controlled `checked` value never matches. The row index is the last resort
 * so two rows can never share a key (a duplicate React key makes one of them
 * unclickable).
 */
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
  research_status: "PENDING",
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
    research_status: r.research_status ?? "PENDING",
    research_notes: r.research_notes ?? "",
  };
}

export function ResearchWorkspace({ viewer }: { viewer: { id: string; role: string } }) {
  const { trackAction } = useInteraction();
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [nicheFilter, setNicheFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  /**
   * Selected staging rows, keyed by a STABLE STRING id.
   *
   * Postgres integers can arrive over the wire as strings (bigint) or numbers
   * depending on the column type, and mixing the two silently breaks
   * `selected.includes(r.id)` — the checkbox then appears to do nothing because
   * the controlled `checked` value never matches. Keying everything through
   * `rowKey()` makes selection type-proof.
   */
  const [selected, setSelected] = useState<string[]>([]);

  // modal state
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [form, setForm] = useState<Record<string, string>>(EMPTY_FORM);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (nicheFilter) params.set("niche", nicheFilter);
    try {
      const res = await fetch(`/api/research-leads?${params.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as Payload & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Load failed (${res.status})`);
      setData(json);
      // Drop selections that are no longer on screen (e.g. after a promotion).
      // Drop selections that are no longer on screen, comparing on the same
      // stable string key so a numeric/string id change cannot orphan them.
      const live = new Set(json.rows.map((r, i) => rowKey(r, i)));
      setSelected((prev) => prev.filter((k) => live.has(k)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the research queue");
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, nicheFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = data?.rows ?? [];
  const rowsAll = rows;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  // Carry the ORIGINAL index so selection keys stay stable across pages.
  const pageRows = useMemo(() => rows.map((r, i) => ({ r, i })).slice((page - 1) * pageSize, page * pageSize), [rows, page, pageSize]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [pageCount, page]);
  const agents = data?.agents ?? [];
  const inQueue = data?.total ?? 0;

  function openModal(target: Row | "new") {
    // Counts against the click quota exactly like opening a lead elsewhere.
    trackAction(target === "new" ? "research:new" : `research:find-lead:${target.id}`, {
      title: target === "new" ? undefined : target.title,
    });
    setForm(target === "new" ? { ...EMPTY_FORM } : rowToForm(target));
    setEditing(target);
  }

  async function saveModal() {
    if (!form.title.trim()) return toast.error("Business Name is required");
    setBusy("save");
    const isEdit = editing !== "new" && editing !== null;
    try {
      const res = await fetch("/api/research-leads", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isEdit ? { id: (editing as Row).id, ...form } : { ...form, source: "FIND_LEAD" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Save failed (${res.status})`);
      toast.success(isEdit ? "Research lead updated" : "Lead added to the research queue");
      setEditing(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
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
      const json = (await res.json()) as {
        error?: string;
        count?: number;
        rejected?: Array<{ index: number; error: string }>;
        csvErrors?: Array<{ line: number; error: string }>;
        unmapped?: string[];
      };
      if (!res.ok) throw new Error(json.error ?? `Upload failed (${res.status})`);
      const problems = [...(json.csvErrors ?? []), ...(json.rejected ?? []).map((r) => ({ line: r.index + 2, error: r.error }))];
      toast.success(`Uploaded ${json.count ?? 0} lead(s) to the research queue`);
      if (json.unmapped?.length) toast.info(`Ignored unknown columns: ${json.unmapped.join(", ")}`);
      if (problems.length) toast.warning(`${problems.length} row(s) skipped — e.g. line ${problems[0]!.line}: ${problems[0]!.error}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function sendToSys(ids: number[], label: string) {
    if (ids.length === 0) return toast.error("Select at least one researched lead");
    setBusy("send");
    try {
      const res = await fetch("/api/research-leads/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const json = (await res.json()) as {
        error?: string;
        promoted?: Array<{ leadId: number; leadCode: string; title: string }>;
        skipped?: Array<{ title: string; reason: string }>;
        remainingInQueue?: number;
      };
      if (!res.ok) throw new Error(json.error ?? `Send failed (${res.status})`);
      const n = json.promoted?.length ?? 0;
      toast.success(`${label}: ${n} lead${n === 1 ? "" : "s"} sent to SYS`, {
        description: json.promoted?.length
          ? `${json.promoted.map((p) => p.leadCode).slice(0, 4).join(", ")}${(json.promoted?.length ?? 0) > 4 ? " …" : ""} — now live in the Leadsheet and Lead Pipeline with call/lead status "New".`
          : undefined,
      });
      if (json.skipped?.length) {
        toast.warning(`${json.skipped.length} skipped — ${json.skipped[0]!.title}: ${json.skipped[0]!.reason}`);
      }
      setSelected([]);
      // In-place refresh: the queue and the counters update without a reload.
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send to SYS failed");
    } finally {
      setBusy(null);
    }
  }

  /** Builds and downloads a CSV of the canonical 18 lead columns. */
  function exportCsv(scope: "all" | "selected") {
    // "Export Selected" falls back to every visible row when nothing is ticked,
    // so the button is never a dead end.
    const picked = scope === "selected" ? rowsAll.filter((r, i) => selected.includes(rowKey(r, i))) : [];
    const rows = scope === "all" ? rowsAll : picked.length > 0 ? picked : rowsAll;
    if (rows.length === 0) {
      toast.error("Nothing to export");
      return;
    }
    if (scope === "selected" && picked.length === 0) {
      toast.info("Nothing selected — exporting all visible leads instead");
    }
    downloadCsv(
      exportFilename("research-leads", scope),
      toLeadCsv(rows as unknown as Array<Record<string, unknown>>, LEAD_EXPORT_COLUMNS),
    );
    toast.success(`Exported ${rows.length} lead(s) to CSV`);
  }

  /** Resolves the selected string keys back to the numeric ids the API expects. */
  function selectedIds(): number[] {
    const keys = new Set(selected);
    return rowsAll.filter((r, i) => keys.has(rowKey(r, i))).map((r) => Number(r.id)).filter((n) => Number.isFinite(n));
  }

  /** Selected rows that can actually be sent to SYS (SENT rows are skipped). */
  const selectedSendable = useMemo(
    () => rowsAll.filter((r, i) => selected.includes(rowKey(r, i)) && r.research_status !== "SENT").map((r) => r.id),
    [rowsAll, selected],
  );
  /** Selected SENT rows carrying a live lead id — the only ones "Return to Research" can move back. */
  const selectedReturnable = useMemo(
    () => rowsAll.filter((r, i) => selected.includes(rowKey(r, i)) && r.research_status === "SENT" && r.promoted_lead_id != null).map((r) => r.id),
    [rowsAll, selected],
  );

  /** Marks the selection Researched / Pending in ONE round-trip. SENT rows are never re-tagged. */
  async function bulkStatus(status: "RESEARCHED" | "PENDING") {
    if (selected.length === 0) return toast.error("Select at least one lead");
    setBusy(`status-${status}`);
    try {
      const res = await fetch("/api/research-leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds(), research_status: status }),
      });
      const json = (await res.json()) as { error?: string; updated?: number; skipped?: number };
      if (!res.ok) throw new Error(json.error ?? `Update failed (${res.status})`);
      toast.success(
        `${json.updated ?? 0} lead(s) marked ${status === "RESEARCHED" ? "Researched" : "Pending"}${json.skipped ? ` · ${json.skipped} SENT row(s) skipped` : ""}`,
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }

  /** Returns SENT staging rows to the queue; archives the pipeline/lead-work rows. */
  async function returnToResearch(stagingIds: number[]) {
    if (stagingIds.length === 0) return;
    setBusy("return");
    try {
      const res = await fetch("/api/research-leads", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stagingIds, reason: "Returned from the research queue for re-verification" }),
      });
      const json = (await res.json()) as { error?: string; returned?: number };
      if (!res.ok) throw new Error(json.error ?? `Return failed (${res.status})`);
      toast.success(`${json.returned ?? stagingIds.length} lead(s) returned to Research and Assign to SYS`);
      setSelected([]);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Return failed");
    } finally {
      setBusy(null);
    }
  }

  /** Assigns the whole selection in ONE round-trip; null sends them to the Pool. */
  async function bulkAssign(agentId: string | null) {
    if (selected.length === 0) return toast.error("Select at least one lead");
    setBusy("assign");
    try {
      const res = await fetch("/api/research-leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(agentId ? { ids: selectedIds(), assigned_agent_id: agentId } : { ids: selectedIds(), pool: true }),
      });
      const json = (await res.json()) as { error?: string; updated?: number };
      if (!res.ok) throw new Error(json.error ?? `Assign failed (${res.status})`);
      toast.success(agentId ? `${json.updated} lead(s) assigned` : `${json.updated} lead(s) moved to the open Pool`);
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
      const json = (await res.json()) as { error?: string; deleted?: number };
      if (!res.ok) throw new Error(json.error ?? `Delete failed (${res.status})`);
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
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Delete failed");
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

  /** Status shown read-only in the modal (the row's current status, or PENDING for a new lead). */
  const modalStatus = (editing && editing !== "new" ? editing.research_status : (form.research_status ?? "PENDING")) as string;

  const allSelected = pageRows.length > 0 && pageRows.every(({ r, i }) => selected.includes(rowKey(r, i)));
  const someSelected = pageRows.some(({ r, i }) => selected.includes(rowKey(r, i)));

  /* Header checkbox shows the platform "mixed" dash when part of the page is ticked. */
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
            Staging workspace — verify &amp; enrich leads, then <strong>Send to SYS</strong> promotes them into the live{" "}
            <code className="font-mono text-[10px]">leads</code> table.
          </p>
        </div>
      </div>

      {/* ---- stat cards, click to filter ---- */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
        {(
          [
            { label: "Pending", filter: "PENDING", value: data?.counts?.PENDING ?? 0, pill: "border-amber-200 bg-amber-50 text-amber-700", pillLabel: "Pending" },
            { label: "Researched", filter: "RESEARCHED", value: data?.counts?.RESEARCHED ?? 0, pill: "border-blue-200 bg-blue-50 text-blue-700", pillLabel: "Researched" },
            { label: "Return to research and assign to SYS", filter: "RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS", value: data?.counts?.RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS ?? 0, pill: "border-violet-200 bg-violet-50 text-violet-700", pillLabel: "Returned", tiny: true },
            { label: "Sent", filter: "SENT", value: data?.counts?.SENT ?? 0, pill: "border-emerald-200 bg-emerald-50 text-emerald-700", pillLabel: "Sent" },
            { label: "Total", filter: "ALL", value: inQueue, pill: "border-slate-200 bg-slate-100 text-slate-600", pillLabel: "Total" },
          ] as const
        ).map((s) => {
          const active = statusFilter === s.filter;
          return (
            <button
              key={s.label}
              type="button"
              onClick={() => setStatusFilter(active ? "ALL" : s.filter)}
              aria-pressed={active}
              title={s.filter === "ALL" ? "Show every status" : `Show ${RESEARCH_STATUS_LABEL[s.filter as ResearchStatus]} rows`}
              className={cn(
                "flex flex-col items-center justify-center rounded-2xl border bg-white px-3 py-3 text-center shadow-sm transition",
                active ? "border-blue-500 ring-2 ring-blue-600" : "border-slate-200 hover:border-slate-300",
              )}
            >
              <p className={cn("font-bold uppercase text-slate-500", "tiny" in s && s.tiny ? "text-[8px] leading-tight tracking-wide" : "text-[10px] tracking-wider")}>{s.label}</p>
              <p className="mt-0.5 text-2xl font-extrabold tabular-nums text-slate-900 sm:text-3xl">{s.value}</p>
              <span className={cn("mt-1.5 inline-flex rounded-full border px-3 py-0.5 text-[9px] font-bold uppercase tracking-wide", s.pill)}>{s.pillLabel}</span>
            </button>
          );
        })}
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
            <button
              type="button"
              disabled={busy !== null || selectedSendable.length === 0}
              onClick={() => void sendToSys(selectedSendable, "Send selected")}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
            >
              {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send Selected ({selectedSendable.length})
            </button>
            <Button variant="outline" size="sm" disabled={busy !== null || inQueue === 0} onClick={() => void sendToSys(rowsAll.map((r) => Number(r.id)), "Send all researched")} className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700">
              <Send className="h-4 w-4" /> Send All Researched to SYS
            </Button>
            <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()} className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700">
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} /> Refresh
            </Button>
            <Button variant="outline" size="sm" disabled={rowsAll.length === 0} onClick={() => exportCsv("all")} className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700">
              <Download className="h-4 w-4" /> Export All
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => openModal("new")} className="h-10 gap-2 rounded-xl border-slate-300 text-xs font-bold text-slate-700">
              <Plus className="h-4 w-4" /> Add lead
            </Button>
          </div>

          <div className="flex w-full flex-col gap-2 lg:w-80 lg:shrink-0">
            <div className="relative">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search title / city / code…"
                aria-label="Search title / city / code"
                className="h-11 rounded-xl border-slate-300 pl-11 text-sm"
              />
            </div>
            <NativeSelect value={nicheFilter} onChange={(e) => setNicheFilter(e.target.value)} aria-label="All niches" className="h-11 rounded-xl border-2 border-blue-600/70 text-sm">
              <option value="">All niches</option>
              {(data?.niches ?? []).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="All statuses" className="h-11 rounded-xl border-slate-300 text-sm">
              <option value="ALL">All statuses</option>
              {RESEARCH_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {RESEARCH_STATUS_LABEL[st]} ({data?.counts?.[st] ?? 0})
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
      </div>

      {/* ---- bulk action bar: appears as soon as one row is selected ---- */}
      {/* NOT sticky on purpose: the app header is `sticky top-0 z-30`, so a sticky
          bar at z-20 slid underneath it on scroll and its buttons became
          unclickable. In normal flow the bulk actions are always reachable. */}
      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/80 px-3 py-2 shadow-sm">
          <span className="inline-flex h-7 items-center rounded-full bg-blue-700 px-3 text-[10px] font-bold uppercase tracking-wider text-white">
            {selected.length} lead{selected.length === 1 ? "" : "s"} selected
          </span>
          <Button size="xs" disabled={busy !== null || selectedSendable.length === 0} onClick={() => void sendToSys(selectedSendable, "Send selected")} className="h-8 gap-1.5 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
            {busy === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Send Selected to SYS ({selectedSendable.length})
          </Button>
          <Button
            size="xs"
            disabled={busy !== null || selectedReturnable.length === 0}
            onClick={() => void returnToResearch(selectedReturnable)}
            className="h-8 gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 font-semibold text-violet-800 transition hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-45"
            title={selectedReturnable.length === 0 ? "No selected SENT rows carry a live lead" : `Return ${selectedReturnable.length} lead(s) to the research queue`}
          >
            {busy === "return" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            Return To Research and Assign to SYS ({selectedReturnable.length})
          </Button>
          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void bulkStatus("RESEARCHED")} className="h-8 gap-1.5 rounded-full border-slate-300 bg-white">
            {busy === "status-RESEARCHED" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
            Mark Researched
          </Button>
          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void bulkStatus("PENDING")} className="h-8 gap-1.5 rounded-full border-slate-300 bg-white">
            {busy === "status-PENDING" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clock className="h-3.5 w-3.5" />}
            Mark Pending
          </Button>
          <div className="flex items-center gap-1">
            <NativeSelect
              aria-label="Assign selected to agent"
              className="h-7 w-auto min-w-[9rem] text-[11px]"
              value=""
              disabled={busy !== null}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (v === "__pool__") void bulkAssign(null);
                else void bulkAssign(v);
              }}
            >
              <option value="">Assign Selected to…</option>
              <option value="__pool__">Pool (Unassigned / Open Pool)</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.role})
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void bulkAssign(null)}>
            <Users className="h-3 w-3" /> Assign Selected to Pool
          </Button>
          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => exportCsv("selected")}>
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
          title="No leads in the research queue"
          hint="Upload a CSV or add a lead manually, research it, then Send to SYS to publish it to the Leadsheet and Lead Pipeline."
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[860px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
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
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {pageRows.map(({ r, i: ri }) => (
                <tr
                  key={rowKey(r, ri)}
                  onClick={() => toggleSelect(rowKey(r, ri))}
                  title="Click anywhere on the row to select it"
                  className={cn(
                    "cursor-pointer align-middle hover:bg-slate-50/70",
                    selected.includes(rowKey(r, ri)) && "bg-blue-50/70",
                  )}
                >
                  <td className="cursor-pointer p-3" onClick={(e) => { e.stopPropagation(); toggleSelect(rowKey(r, ri)); }}>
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
                      <Star className="inline h-3 w-3 text-amber-500" aria-hidden="true" /> {r.rating ?? "0.00"} ({r.reviews ?? 0})
                      {r.gmap_link ? (
                        <span onClick={(e) => e.stopPropagation()} className="inline-flex">
                          <SecureLink href={r.gmap_link} className="inline-flex items-center gap-0.5 font-semibold text-blue-700 hover:underline">
                            <MapPin className="h-3 w-3" /> Maps
                          </SecureLink>
                        </span>
                      ) : null}
                    </p>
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
                            <SecureLink href={r.website} className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:underline">
                              <ExternalLink className="h-3 w-3" /> Has Website
                            </SecureLink>
                          </span>
                        );
                      return (
                        <span className="text-[10px] text-muted-foreground">No Website</span>
                      );
                    })()}
                  </td>
                  <td className="whitespace-nowrap p-3">
                    <span
                      title={RESEARCH_STATUS_LABEL[r.research_status] ?? r.research_status}
                      className={cn("inline-flex max-w-[11rem] whitespace-normal rounded-full border px-2.5 py-0.5 text-center text-[9px] font-bold uppercase leading-tight tracking-wide", statusPill(r.research_status))}
                    >
                      {statusPillText(r.research_status)}
                    </span>
                    <span className={cn("mt-0.5 block max-w-[11rem] text-[9px] font-semibold leading-tight", statusTextClass(r.research_status))}>
                      {RESEARCH_STATUS_LABEL[r.research_status] ?? r.research_status}
                    </span>
                    <span className="mt-1 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <Users className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                      <span className="text-[10px] font-semibold text-slate-600">
                        {r.assigned_agent_name ?? (r.assigned_agent_id ? "Assigned" : "Pool")}
                      </span>
                      {r.assigned_agent_id ? (
                        <FindProfileButton userId={r.assigned_agent_id} label="" size="xs" className="h-5 w-5 rounded-md border-slate-300 p-0" />
                      ) : null}
                    </span>
                  </td>
                  <td className="whitespace-nowrap p-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1.5">
                      <Button size="xs" variant="outline" className="h-8 gap-1.5 rounded-lg border-slate-300" onClick={() => openModal(r)}>
                        <Search className="h-3.5 w-3.5" /> Find Lead
                      </Button>
                      {r.research_status === "SENT" ? (
                        <span
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-[10px] font-bold text-emerald-700"
                          title={r.promoted_lead_id ? `Promoted to lead #${r.promoted_lead_id}` : "Already sent to SYS"}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Sent{r.promoted_lead_id ? ` · lead #${r.promoted_lead_id}` : ""}
                        </span>
                      ) : (
                        <Button size="xs" disabled={busy !== null} onClick={() => void sendToSys([r.id], "Send to SYS")} className="h-8 gap-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700">
                          {busy === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                          Send to SYS
                        </Button>
                      )}
                      {r.research_status === "SENT" ? (
                        <Button
                          size="xs"
                          variant="outline"
                          className="h-8 w-8 rounded-lg border-slate-300 p-0"
                          aria-label="Return to Research and Assign to SYS"
                          title="Return to Research and Assign to SYS — archives the pipeline lead and re-opens this row for research"
                          disabled={busy !== null}
                          onClick={() => void returnToResearch([r.id])}
                        >
                          {busy === "return" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`Discard ${r.title}`}
                        disabled={busy !== null}
                        onClick={() => void remove(r.id)}
                      >
                        {busy === `del-${r.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-4 w-4 text-rose-600" />}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- rows-per-page + pagination bar ---- */}
      {rows.length > 0 ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2 px-2.5 shadow-sm sm:px-3">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="shrink-0 gap-1 rounded-xl border-slate-300 text-slate-700">
            <ChevronLeft className="h-4 w-4" /> Prev
          </Button>
          <p className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground">
            <span className="font-semibold text-slate-800">
              Page {page}/{num(pageCount)}
            </span>
            <span>
              {" "}
              · showing {pageRows.length ? (page - 1) * pageSize + 1 : 0}–{(page - 1) * pageSize + pageRows.length} of {num(rows.length)} rows
            </span>
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <RowsPerPage id="rows-per-page-research" value={pageSize} onChange={(n) => { setPageSize(n); setPage(1); }} />
            <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)} className="gap-1 rounded-xl border-slate-300 text-slate-700">
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* ---- Find Lead / Add lead modal ---- */}
      <Sheet
        open={editing !== null}
        onOpenChange={(v) => !v && setEditing(null)}
        title={editing === "new" ? "Add a lead to research" : "Find Lead — research & verify"}
        description={
          editing === "new" || editing === null
            ? "Every field maps 1:1 onto the live 18-column leads table."
            : `${editing.title}${editing.lead_code ? ` · ${editing.lead_code}` : ""} · staged ${dateTime(editing.updated_at)}`
        }
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <p className="hidden text-[10px] text-muted-foreground sm:block">
              Links open through SecureLink — the URL is never shown in the status bar.
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button size="sm" disabled={busy === "save"} onClick={() => void saveModal()}>
                {busy === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {editing === "new" ? "Add to queue" : "Save research"}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-3 p-4">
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
              <Label>Pre-select assigned agent</Label>
              <NativeSelect
                value={form.assigned_agent_id ?? ""}
                onChange={(e) => setForm({ ...form, assigned_agent_id: e.target.value })}
              >
                <option value="">Pool (Unassigned / Open Pool)</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.role})
                  </option>
                ))}
              </NativeSelect>
            </div>

            {/* ---- current status: soft pill + full name ---- */}
            <div className="space-y-1.5">
              <Label>Status</Label>
              <div className="space-y-1 pt-0.5">
                <span
                  title={RESEARCH_STATUS_LABEL[modalStatus as ResearchStatus] ?? modalStatus}
                  className={cn("inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide", statusPill(modalStatus))}
                >
                  {statusPillText(modalStatus)}
                </span>
                <p className={cn("text-[11px] font-semibold", statusTextClass(modalStatus))}>
                  {RESEARCH_STATUS_LABEL[modalStatus as ResearchStatus] ?? modalStatus}
                </p>
              </div>
            </div>

            {/* ---- editable research status ---- */}
            <div className="space-y-1">
              <Label>Research status</Label>
              <NativeSelect
                value={form.research_status ?? "PENDING"}
                onChange={(e) => setForm({ ...form, research_status: e.target.value })}
                className="h-11 rounded-xl border-2 border-blue-600/80 text-sm"
              >
                {RESEARCH_STATUSES.filter((s) => s !== "SENT").map((s) => (
                  <option key={s} value={s}>
                    {RESEARCH_STATUS_LABEL[s]}
                  </option>
                ))}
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
            Researching as {viewer.role}. On <strong>Send to SYS</strong> this row is inserted into the live leads table
            with a unique <code className="font-mono">lead_code</code> and both <code className="font-mono">call_status</code>{" "}
            and <code className="font-mono">lead_status</code> set to <strong>New</strong>, then removed from this queue.
          </p>
        </div>
      </Sheet>
    </div>
  );

}

/* ------------------------------------------------------------------ */
/* "Rows per page" — compact pill select used by the pagination bar   */
/* ------------------------------------------------------------------ */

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
