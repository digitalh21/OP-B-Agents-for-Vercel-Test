"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Download, RefreshCcw, RefreshCw, ScrollText, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, DesktopTable, Input, Label, MobileList, NativeSelect, Stat } from "@/components/ui/field";
import { toast } from "sonner";
import { OpenLeadButton } from "@/components/shared/lead-peek";
import { cn, dateTime, num, timeAgo } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

type Log = {
  /** Turso id: "audit_logs:<uuid|serial>" */
  id: string;
  action: string;
  detail: string | null;
  meta: unknown;
  createdAt: string;
  leadId: number | null;
  businessName: string | null;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
};

type AdminLog = {
  /** Turso id: "admin_audit_logs:<…>" | "profile_activity_logs:<…>" */
  id: string;
  /** 'admin' = admin_audit_logs, 'profile' = profile_activity_logs */
  source: "admin" | "profile";
  /** same as id — the selection key */
  rowKey: string;
  action: string;
  detail: string | null;
  /** target_type · target_id · ip_address for admin rows; section · field for profile rows */
  metaLine?: string | null;
  createdAt: string;
  leadId: number | null;
  businessName: string | null;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
};

type Person = { id: string; name: string; email: string; role: string; customUserId: string | null };

const SOURCE_TABS = [
  { key: "system", label: "System Events" },
  { key: "admin", label: "Admin & Profile Logs" },
  { key: "clear", label: "Clear Audit History" },
] as const;

type Tab = (typeof SOURCE_TABS)[number]["key"];

const pad2 = (n: number) => String(n).padStart(2, "0");
const fmtDateInput = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dayStart = (s: string) => new Date(`${s}T00:00:00`);
const dayEnd = (s: string) => new Date(`${s}T23:59:59.999`);
const validDate = (s: string) => s.trim().length > 0 && !Number.isNaN(dayStart(s).getTime());

export function AuditTrail() {
  const [tab, setTab] = useState<Tab>("system");

  /* ---- shared stats + action catalogue ---- */
  const [global, setGlobal] = useState({ today: 0, total: 0, actionTypes: 0, adminTotal: 0, profileTotal: 0 });
  const [actions, setActions] = useState<Array<{ action: string; count: number }>>([]);
  const [adminActions, setAdminActions] = useState<Array<{ action: string; count: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [systemTotal, setSystemTotal] = useState(0);
  const [systemPageSize, setSystemPageSize] = useState(50);
  const [adminPageSize, setAdminPageSize] = useState(50);
  const [adminTotal, setAdminTotal] = useState(0);
  const [adminCounts, setAdminCounts] = useState({ all: 0, admin: 0, profile: 0 });

  /* ---- choose-user population + selection ---- */
  const [people, setPeople] = useState<Person[]>([]);
  const [actorIds, setActorIds] = useState<string[]>([]);

  /* ---- System Events state ---- */
  const [rows, setRows] = useState<Log[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [action, setAction] = useState("ALL");
  const [leadId, setLeadId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  /** free-text search across action, detail, actor and IP (server-side, Turso) */
  const [q, setQ] = useState("");

  /* ---- Admin & Profile Logs state ---- */
  const [adminRows, setAdminRows] = useState<AdminLog[]>([]);
  const [adminPage, setAdminPage] = useState(1);
  const [adminTotalPages, setAdminTotalPages] = useState(1);
  const [adminSelected, setAdminSelected] = useState<string[]>([]);
  const [adminAction, setAdminAction] = useState("ALL");
  const [adminLogSource, setAdminLogSource] = useState<"all" | "admin" | "profile">("all");
  const [adminFrom, setAdminFrom] = useState("");
  const [adminTo, setAdminTo] = useState("");

  /* ---- Clear Audit History state ---- */
  const [cFrom, setCFrom] = useState("");
  const [cTo, setCTo] = useState("");
  const [cActions, setCActions] = useState<string[]>([]);
  const [cActor, setCActor] = useState("");
  const [cSources, setCSources] = useState<string[]>(["audit_logs"]);
  const [cCount, setCCount] = useState<{ total: number; counts: Record<string, number> } | null>(null);
  const [cPhrase, setCPhrase] = useState("");
  const [cBusy, setCBusy] = useState(false);

  /* ------------------------------------------------------------------ */
  /* Loaders                                                             */
  /* ------------------------------------------------------------------ */

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(systemPageSize) });
    if (action !== "ALL") params.set("action", action);
    if (actorIds.length) params.set("actorIds", actorIds.join(","));
    if (validDate(from)) params.set("from", dayStart(from).toISOString());
    if (validDate(to)) params.set("to", dayEnd(to).toISOString());
    if (leadId) params.set("leadId", leadId);
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/admin/audit-logs?${params.toString()}`);
    if (res.ok) {
      const json = (await safeJson(res)) as {
        rows: Log[];
        actions: Array<{ action: string; count: number }>;
        total: number;
        totalPages: number;
        global?: { today: number; total: number; actionTypes: number; adminTotal: number; profileTotal: number };
      };
      setRows(json.rows);
      setActions(json.actions);
      setSystemTotal(Number(json.total ?? 0));
      if (json.global) setGlobal(json.global);
      setTotalPages(json.totalPages);
    }
  }, [page, action, leadId, actorIds, from, to, systemPageSize, q]);

  const loadAdmin = useCallback(async () => {
    const params = new URLSearchParams({ page: String(adminPage), pageSize: String(adminPageSize), source: "admin" });
    if (actorIds.length) params.set("actorIds", actorIds.join(","));
    if (adminAction !== "ALL") params.set("action", adminAction);
    if (validDate(adminFrom)) params.set("from", dayStart(adminFrom).toISOString());
    if (validDate(adminTo)) params.set("to", dayEnd(adminTo).toISOString());
    if (adminLogSource !== "all") params.set("logSource", adminLogSource);
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/admin/audit-logs?${params.toString()}`);
    if (res.ok) {
      const json = (await safeJson(res)) as {
        rows: AdminLog[];
        actions?: Array<{ action: string; count: number }>;
        total: number;
        totalPages: number;
        sourceCounts?: { all: number; admin: number; profile: number };
        global?: { today: number; total: number; actionTypes: number; adminTotal: number; profileTotal: number };
      };
      setAdminRows(json.rows);
      setAdminTotalPages(json.totalPages);
      setAdminTotal(Number(json.total ?? 0));
      if (json.actions) setAdminActions(json.actions);
      if (json.sourceCounts) setAdminCounts(json.sourceCounts);
      if (json.global) setGlobal(json.global);
    }
  }, [adminPage, actorIds, adminAction, adminFrom, adminTo, adminLogSource, adminPageSize, q]);

  useEffect(() => {
    if (tab === "system") void load();
  }, [load, tab]);

  useEffect(() => {
    if (tab === "admin") void loadAdmin();
  }, [loadAdmin, tab]);

  /* "Choose User" is populated from live user/profile data (name, email, Custom ID). */
  useEffect(() => {
    let alive = true;
    fetch("/api/agents", { cache: "no-store" })
      .then(async (r) => (r.ok ? await safeJson(r) : null))
      .then((j: { rows?: Person[] } | null) => {
        if (alive && j?.rows) setPeople(j.rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  /* Prefill the Clear Audit History range: last 60 days, today inclusive. */
  useEffect(() => {
    setCFrom((prev) => {
      if (prev) return prev;
      const d = new Date();
      d.setDate(d.getDate() - 60);
      return fmtDateInput(d);
    });
    setCTo((prev) => prev || fmtDateInput(new Date()));
  }, []);

  /* Combined catalogue for the Clear tab chips. */
  const allActionTypes = useMemo(() => {
    const byAction = new Map<string, number>(actions.map((a) => [a.action, a.count]));
    for (const a of adminActions) byAction.set(a.action, (byAction.get(a.action) ?? 0) + a.count);
    return [...byAction.entries()].map(([action, count]) => ({ action, count })).sort((a, b) => b.count - a.count);
  }, [actions, adminActions]);

  /* ------------------------------------------------------------------ */
  /* Deletion                                                            */
  /* ------------------------------------------------------------------ */

  /** Deletes audit HISTORY rows only — never touches leads, profiles or balances. */
  async function deleteLogs(payload: Record<string, unknown>, label: string, after?: () => void | Promise<void>) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/audit-logs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await safeJson(res)) as { error?: string; deleted?: number };
      if (!res.ok) throw new Error(json?.error ?? `Delete failed (${res.status})`);
      toast.success(`${label}: ${json.deleted ?? 0} history row(s) removed`);
      setSelected([]);
      setAdminSelected([]);
      if (after) await after();
      else await load();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function deleteAdminSelected() {
    // Selection keys are Turso ids ("admin_audit_logs:…" / "profile_activity_logs:…"),
    // so each row is removed from exactly the stream it came from.
    await deleteLogs({ ids: adminSelected }, "Delete Selected Logs", () => loadAdmin());
  }

  /** Server-side CSV export of the active tab with the current filters applied. */
  function exportCsv() {
    const params = new URLSearchParams({ source: tab === "admin" ? "admin" : "system", format: "csv" });
    if (actorIds.length) params.set("actorIds", actorIds.join(","));
    if (q.trim()) params.set("q", q.trim());
    if (tab === "admin") {
      if (adminAction !== "ALL") params.set("action", adminAction);
      if (validDate(adminFrom)) params.set("from", dayStart(adminFrom).toISOString());
      if (validDate(adminTo)) params.set("to", dayEnd(adminTo).toISOString());
      if (adminLogSource !== "all") params.set("logSource", adminLogSource);
    } else {
      if (action !== "ALL") params.set("action", action);
      if (validDate(from)) params.set("from", dayStart(from).toISOString());
      if (validDate(to)) params.set("to", dayEnd(to).toISOString());
      if (leadId) params.set("leadId", leadId);
    }
    window.open(`/api/admin/audit-logs?${params.toString()}`, "_blank", "noopener");
  }

  async function previewClear() {
    setCBusy(true);
    try {
      const res = await fetch("/api/admin/audit-logs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preview: true,
          from: validDate(cFrom) ? dayStart(cFrom).toISOString() : undefined,
          to: validDate(cTo) ? dayEnd(cTo).toISOString() : undefined,
          actions: cActions,
          actorId: cActor || undefined,
          actorIds: actorIds.length ? actorIds : undefined,
          sources: cSources,
        }),
      });
      const json = (await safeJson(res)) as { error?: string; total?: number; counts?: Record<string, number> };
      if (!res.ok) throw new Error(json?.error ?? `Preview failed (${res.status})`);
      setCCount({ total: json.total ?? 0, counts: json.counts ?? {} });
      if ((json.total ?? 0) === 0) toast.info("No audit history matches those criteria");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setCBusy(false);
    }
  }

  const toggleActor = (id: string) => {
    setActorIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setPage(1);
    setAdminPage(1);
  };
  const clearActors = () => {
    setActorIds([]);
    setPage(1);
    setAdminPage(1);
  };

  /* ------------------------------------------------------------------ */
  /* Render                                                              */
  /* ------------------------------------------------------------------ */

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Audit Trail</h1>
          <p className="mt-0.5 text-sm text-slate-500">Activity &amp; audit logs plus the Turso storage offload and migration controls</p>
        </div>
        <Button size="sm" className="gap-1.5 rounded-lg bg-blue-500 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-blue-600" onClick={exportCsv}>
          <Download className="h-4 w-4" /> Export CSV
        </Button>
      </div>

      {/* ---- KPI cards ---- */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="Events (24h)" value={num(global.today)} tone="info" className="p-4" />
        <Stat
          label="Total events"
          value={num(global.total)}
          hint={`${num(global.adminTotal)} admin · ${num(global.profileTotal)} profile logs`}
          className="p-4"
        />
        <Stat label="Action types" value={num(global.actionTypes)} hint="status, uploads, edits" tone="success" className="p-4" />
      </div>

      {/* ---- search + export (applies to the active tab) ---- */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
              setAdminPage(1);
            }}
            placeholder="Search action, detail, actor or IP…"
            className="pl-9"
            aria-label="Search audit trail"
          />
        </div>
        <Button size="sm" variant="outline" onClick={exportCsv} className="gap-1.5">
          <Download className="h-4 w-4" aria-hidden="true" />
          Export CSV
        </Button>
      </div>

      {/* ---- Segmented tabs ---- */}
      <div role="tablist" aria-label="Audit trail views" className="rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-3">
          {SOURCE_TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                "rounded-xl px-4 py-3 text-xs font-bold transition sm:text-sm",
                tab === t.key
                  ? "bg-blue-700 text-white shadow-sm"
                  : "text-slate-500 hover:bg-slate-50 hover:text-slate-800",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ================= SYSTEM EVENTS ================= */}
      {tab === "system" ? (
        <>
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
            <div className="flex items-stretch gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 sm:left-3.5" />
                <Input
                  value={leadId}
                  onChange={(e) => {
                    setLeadId(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Filter by lead ID"
                  inputMode="numeric"
                  aria-label="Filter by lead ID"
                  className="h-12 rounded-xl border-slate-300 pl-11 text-sm focus-visible:ring-2 focus-visible:ring-blue-600 sm:h-11 sm:pl-10"
                />
              </div>
              <button
                type="button"
                onClick={() => void load()}
                aria-label="Refresh"
                className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-blue-700 text-blue-700 transition hover:bg-blue-50 sm:h-11 sm:w-11"
              >
                <RefreshCcw className="h-5 w-5 sm:h-4 sm:w-4" />
              </button>
            </div>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
              <NativeSelect value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} aria-label="All actions" className="h-11 rounded-xl border-slate-300 sm:h-11">
                <option value="ALL">All actions</option>
                {actions.map((a) => (
                  <option key={a.action} value={a.action}>
                    {a.action} ({num(a.count)})
                  </option>
                ))}
              </NativeSelect>
              <ChooseUser people={people} actorIds={actorIds} onToggle={toggleActor} onClear={clearActors} />
              <Input type="date" aria-label="From date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="h-11 rounded-xl border-slate-300" />
              <Input type="date" aria-label="To date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="h-11 rounded-xl border-slate-300" />
            </div>
          </div>

          {selected.length > 0 ? (
            <div className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-rose-300 bg-rose-50/95 px-3 py-2 shadow-sm">
              <Badge variant="danger">{selected.length} log row(s) selected</Badge>
              <span className="text-[10px] text-rose-800">
                Deletes audit HISTORY only — leads, profiles, balances, locks and statuses are never touched.
              </span>
              <Button
                size="xs"
                variant="destructive"
                className="ml-auto"
                disabled={busy}
                onClick={() => void deleteLogs({ ids: selected }, "Delete Selected Logs", () => load())}
              >
                <Trash2 className="h-3 w-3" /> Delete Selected Logs
              </Button>
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => setSelected([])}>
                Clear selection
              </Button>
            </div>
          ) : null}

          <DesktopTable className="rounded-2xl">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="w-10 p-3">
                    <input
                      type="checkbox"
                      aria-label="Select all rows on this page"
                      className="h-3.5 w-3.5 accent-rose-600"
                      checked={rows.length > 0 && rows.every((r) => selected.includes(r.id))}
                      onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])}
                    />
                  </th>
                  <th className="p-3">When</th>
                  <th className="p-3">Actor</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Lead</th>
                  <th className="p-3">Detail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr
                    key={l.id}
                    className={cn(
                      "border-b align-top transition-colors last:border-0 hover:bg-slate-50/60",
                      selected.includes(l.id) && "bg-rose-50/50",
                    )}
                  >
                    <td className="p-3" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select audit log ${l.id}`}
                        className="h-3.5 w-3.5 cursor-pointer accent-rose-600"
                        checked={selected.includes(l.id)}
                        onChange={() => setSelected((prev) => (prev.includes(l.id) ? prev.filter((x) => x !== l.id) : [...prev, l.id]))}
                      />
                    </td>
                    <td className="whitespace-nowrap p-3 text-[11px] font-medium text-slate-700">
                      {timeAgo(l.createdAt)}
                      <span className="mt-0.5 block text-[10px] font-normal text-muted-foreground">{dateTime(l.createdAt)}</span>
                    </td>
                    <td className="p-3">
                      <span className="font-semibold text-slate-800">{l.actorName ?? "System"}</span>
                      <span className="mt-0.5 block text-[10px] text-muted-foreground">
                        <span className="font-mono">{l.actorId ? `#${l.actorId}` : "#—"}</span>{" "}
                        <span className="font-semibold">{l.actorRole ?? ""}</span>
                      </span>
                    </td>
                    <td className="p-3 text-[11px] font-bold tracking-tight text-slate-800">{l.action}</td>
                    <td className="p-3 text-muted-foreground">
                      {l.leadId ? `#${l.leadId}` : "—"}
                      <span className="block text-[10px]">{l.businessName ?? ""}</span>
                    </td>
                    <td className="p-3 text-slate-700">
                      {l.detail ?? "—"}
                      {l.leadId ? (
                        <span className="mt-1 block">
                          <OpenLeadButton leadId={l.leadId} leadCode={l.businessName} isStaff={true} label="Open Lead" />
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-xs text-muted-foreground">
                      No audit events found.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </DesktopTable>

          <MobileList>
            {rows.map((l) => (
              <div key={l.id} className="rounded-xl border bg-white p-3 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <Badge variant="muted" className="shrink-0">
                    {l.action}
                  </Badge>
                  <span className="shrink-0 text-right text-[10px] text-muted-foreground">
                    {timeAgo(l.createdAt)}
                    <span className="block">{dateTime(l.createdAt)}</span>
                  </span>
                </div>
                {l.detail ? <p className="mt-1.5 text-xs">{l.detail}</p> : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[10px] text-muted-foreground">
                  <span className="font-semibold text-slate-600">
                    {l.actorName ?? "System"} · {l.actorRole ?? "—"}
                  </span>
                  {l.leadId ? (
                    <span>
                      lead #{l.leadId} {l.businessName ? `· ${l.businessName}` : ""}
                    </span>
                  ) : null}
                </div>
                {l.leadId ? (
                  <span className="mt-1.5 block">
                    <OpenLeadButton leadId={l.leadId} leadCode={l.businessName} isStaff={true} />
                  </span>
                ) : null}
              </div>
            ))}
            {rows.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No audit events found.</p> : null}
          </MobileList>

          <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2 px-2.5 shadow-sm sm:px-3">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="shrink-0 gap-1 rounded-xl border-slate-300 text-slate-700">
              <ChevronLeft className="h-4 w-4" /> Prev
            </Button>
            <p className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground">
              <span className="font-semibold text-slate-800">
                Page {page}/{num(totalPages)}
              </span>
              <span>
                {" "}
                · showing {rows.length ? (page - 1) * systemPageSize + 1 : 0}–{(page - 1) * systemPageSize + rows.length} of {num(systemTotal)} rows
              </span>
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <RowsPerPage
                id="rows-per-page-system"
                value={systemPageSize}
                onChange={(n) => {
                  setSystemPageSize(n);
                  setPage(1);
                }}
              />
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="gap-1 rounded-xl border-slate-300 text-slate-700">
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {/* ================= ADMIN & PROFILE LOGS ================= */}
      {tab === "admin" ? (
        <>
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm sm:p-3">
            {/* ---- Row 1: choose user + refresh + delete selected ---- */}
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
              <ChooseUser people={people} actorIds={actorIds} onToggle={toggleActor} onClear={clearActors} className="w-full lg:flex-1" />
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => void loadAdmin()} className="h-11 flex-1 gap-2 rounded-xl border-slate-300 sm:h-10 sm:flex-none">
                  <RefreshCw className="h-4 w-4" /> Refresh
                </Button>
                <button
                  type="button"
                  disabled={adminSelected.length === 0 || busy}
                  onClick={() => void deleteAdminSelected()}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-rose-400 px-4 text-xs font-bold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-60 sm:h-10 sm:flex-none"
                >
                  <Trash2 className="h-4 w-4" /> Delete Selected Logs ({adminSelected.length})
                </button>
              </div>
            </div>
            {/* ---- Row 2: source pills + action + date range + matching count ---- */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 p-1" role="group" aria-label="Log source">
                {(
                  [
                    ["all", "All", adminCounts.all],
                    ["admin", "Admin", adminCounts.admin],
                    ["profile", "Profile", adminCounts.profile],
                  ] as const
                ).map(([key, label, countValue]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={adminLogSource === key}
                    onClick={() => {
                      setAdminLogSource(key);
                      setAdminPage(1);
                    }}
                    className={cn(
                      "rounded-full px-3 py-1.5 text-[10px] font-bold transition",
                      adminLogSource === key ? "bg-blue-700 text-white shadow-sm" : "text-slate-600 hover:text-slate-900",
                    )}
                  >
                    {label} {num(countValue)}
                  </button>
                ))}
              </div>
              <NativeSelect
                value={adminAction}
                onChange={(e) => {
                  setAdminAction(e.target.value);
                  setAdminPage(1);
                }}
                aria-label="All actions"
                className="h-10 w-auto min-w-[10rem] rounded-xl border-slate-300 text-xs"
              >
                <option value="ALL">All actions</option>
                {adminActions.map((a) => (
                  <option key={a.action} value={a.action}>
                    {a.action} ({num(a.count)})
                  </option>
                ))}
              </NativeSelect>
              <Input type="date" aria-label="From date" value={adminFrom} onChange={(e) => { setAdminFrom(e.target.value); setAdminPage(1); }} className="h-10 w-auto rounded-xl border-slate-300" />
              <span className="text-[10px] font-semibold text-muted-foreground">to</span>
              <Input type="date" aria-label="To date" value={adminTo} onChange={(e) => { setAdminTo(e.target.value); setAdminPage(1); }} className="h-10 w-auto rounded-xl border-slate-300" />
              <span className="ml-auto text-[10px] font-semibold text-muted-foreground">{num(adminTotal)} matching log(s)</span>
            </div>
          </div>

          <DesktopTable className="rounded-2xl">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="w-10 p-3">
                    <input
                      type="checkbox"
                      aria-label="Select all rows on this page"
                      className="h-3.5 w-3.5 accent-rose-600"
                      checked={adminRows.length > 0 && adminRows.every((r) => adminSelected.includes(r.rowKey))}
                      onChange={(e) => setAdminSelected(e.target.checked ? adminRows.map((r) => r.rowKey) : [])}
                    />
                  </th>
                  <th className="p-3">When</th>
                  <th className="p-3">Source</th>
                  <th className="p-3">Actor</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Detail</th>
                </tr>
              </thead>
              <tbody>
                {adminRows.map((l) => (
                  <tr
                    key={l.rowKey}
                    className={cn(
                      "border-b align-top transition-colors last:border-0 hover:bg-slate-50/60",
                      adminSelected.includes(l.rowKey) && "bg-rose-50/50",
                    )}
                  >
                    <td className="p-3" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select log ${l.rowKey}`}
                        className="h-3.5 w-3.5 cursor-pointer accent-rose-600"
                        checked={adminSelected.includes(l.rowKey)}
                        onChange={() => setAdminSelected((prev) => (prev.includes(l.rowKey) ? prev.filter((x) => x !== l.rowKey) : [...prev, l.rowKey]))}
                      />
                    </td>
                    <td className="whitespace-nowrap p-3 text-[11px] font-medium text-slate-700">
                      {timeAgo(l.createdAt)}
                      <span className="mt-0.5 block text-[10px] font-normal text-muted-foreground">{dateTime(l.createdAt)}</span>
                    </td>
                    <td className="p-3">
                      <span
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-[10px] font-bold lowercase tracking-wide",
                          l.source === "admin" ? "border-blue-200 bg-blue-50 text-blue-700" : "border-violet-200 bg-violet-50 text-violet-700",
                        )}
                      >
                        {l.source}
                      </span>
                    </td>
                    <td className="p-3" title={l.actorId ?? undefined}>
                      <span className="font-semibold text-slate-800">{l.actorName ?? "System"}</span>
                      <span className="mt-0.5 block text-[10px] font-semibold text-muted-foreground">{l.actorRole ?? ""}</span>
                    </td>
                    <td className="p-3 text-[11px] font-bold tracking-tight text-slate-800">{l.action}</td>
                    <td className="p-3">
                      <span className="text-slate-700">{l.detail ?? "—"}</span>
                      {l.metaLine ? (
                        <span className="mt-0.5 block max-w-[46ch] truncate text-[10px] text-muted-foreground" title={l.metaLine}>
                          {l.metaLine}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {adminRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-xs text-muted-foreground">
                      No admin or profile activity recorded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </DesktopTable>

          <MobileList>
            {adminRows.map((l) => (
              <div key={l.rowKey} className="rounded-xl border bg-white p-3 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[10px] font-bold lowercase",
                        l.source === "admin" ? "border-blue-200 bg-blue-50 text-blue-700" : "border-violet-200 bg-violet-50 text-violet-700",
                      )}
                    >
                      {l.source}
                    </span>
                    <Badge variant="muted">{l.action}</Badge>
                  </div>
                  <span className="shrink-0 text-right text-[10px] text-muted-foreground">
                    {timeAgo(l.createdAt)}
                    <span className="block">{dateTime(l.createdAt)}</span>
                  </span>
                </div>
                {l.detail ? <p className="mt-1.5 text-xs">{l.detail}</p> : null}
                {l.metaLine ? <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{l.metaLine}</p> : null}
                <p className="mt-1.5 text-[10px] font-semibold text-slate-600">
                  {l.actorName ?? "System"} · {l.actorRole ?? "—"}
                </p>
              </div>
            ))}
            {adminRows.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No admin or profile activity recorded yet.</p> : null}
          </MobileList>

          <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2 px-2.5 shadow-sm sm:px-3">
            <Button variant="outline" size="sm" disabled={adminPage <= 1} onClick={() => setAdminPage((p) => p - 1)} className="shrink-0 gap-1 rounded-xl border-slate-300 text-slate-700">
              <ChevronLeft className="h-4 w-4" /> Prev
            </Button>
            <p className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground">
              <span className="font-semibold text-slate-800">
                Page {adminPage}/{num(adminTotalPages)}
              </span>
              <span>
                {" "}
                · showing {adminRows.length ? (adminPage - 1) * adminPageSize + 1 : 0}–{(adminPage - 1) * adminPageSize + adminRows.length} of {num(adminTotal)} rows
              </span>
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <RowsPerPage
                id="rows-per-page-admin"
                value={adminPageSize}
                onChange={(n) => {
                  setAdminPageSize(n);
                  setAdminPage(1);
                }}
              />
              <Button variant="outline" size="sm" disabled={adminPage >= adminTotalPages} onClick={() => setAdminPage((p) => p + 1)} className="gap-1 rounded-xl border-slate-300 text-slate-700">
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {/* ================= CLEAR AUDIT HISTORY ================= */}
      {tab === "clear" ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50">
              <Trash2 className="h-5 w-5 text-rose-500" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 sm:text-base">Clear Audit History</h3>
              <p className="mt-0.5 max-w-2xl text-[11px] leading-snug text-muted-foreground">
                Purges ONLY matching audit history rows from live Supabase. User, lead, wallet and status data is never touched.
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="clear-from" className="text-[11px] font-bold text-slate-700">
                From Date *
              </Label>
              <Input id="clear-from" type="date" value={cFrom} onChange={(e) => { setCFrom(e.target.value); setCCount(null); }} className="h-11 rounded-xl border-slate-300" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="clear-to" className="text-[11px] font-bold text-slate-700">
                To Date *
              </Label>
              <Input id="clear-to" type="date" value={cTo} onChange={(e) => { setCTo(e.target.value); setCCount(null); }} className="h-11 rounded-xl border-slate-300" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="clear-user" className="text-[11px] font-bold text-slate-700">
                User (optional)
              </Label>
              <NativeSelect id="clear-user" value={cActor} onChange={(e) => { setCActor(e.target.value); setCCount(null); }} className="h-11 rounded-xl border-slate-300">
                <option value="">User: All Users</option>
                {people.map((u) => (
                  <option key={u.id} value={u.id}>
                    User: {u.name} · {u.role}
                    {u.customUserId ? ` · ${u.customUserId}` : ""}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <Label className="text-[11px] font-bold text-slate-700">Action Types (none = All Actions)</Label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCActions([]);
                  setCCount(null);
                }}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-[10px] font-bold transition",
                  cActions.length === 0 ? "border-rose-300 bg-rose-50 text-rose-700" : "border-slate-200 text-slate-500 hover:bg-slate-50",
                )}
              >
                All Actions
              </button>
              {allActionTypes.map((a) => (
                <button
                  key={a.action}
                  type="button"
                  onClick={() => {
                    setCActions((prev) => (prev.includes(a.action) ? prev.filter((x) => x !== a.action) : [...prev, a.action]));
                    setCCount(null);
                  }}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-[10px] font-bold transition",
                    cActions.includes(a.action) ? "border-rose-300 bg-rose-50 text-rose-700" : "border-slate-200 text-slate-500 hover:bg-slate-50",
                  )}
                >
                  {a.action} ({num(a.count)})
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <span className="text-[11px] font-bold text-slate-700">Log tables</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Log tables to purge">
              {(
                [
                  { key: "audit_logs", label: "System events" },
                  { key: "admin_audit_logs", label: "Admin logs" },
                  { key: "profile_activity_logs", label: "Profile logs" },
                ] as const
              ).map(({ key, label }) => {
                const checked = cSources.includes(key);
                return (
                  <label
                    key={key}
                    className={cn(
                      "flex cursor-pointer select-none items-center gap-2 rounded-xl border px-3 py-2 transition",
                      checked ? "border-rose-200 bg-rose-50" : "border-slate-200 bg-white hover:border-slate-300",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 shrink-0 accent-rose-600"
                      checked={checked}
                      aria-label={`Include ${label} (${key})`}
                      onChange={() => {
                        setCSources((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
                        setCCount(null);
                      }}
                    />
                    <span className={cn("text-[11px] font-bold", checked ? "text-rose-600" : "text-slate-700")}>{label}</span>
                    <code className="font-mono text-[10px] text-muted-foreground">{key}</code>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="mt-4 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={cBusy || !validDate(cFrom) || !validDate(cTo) || cSources.length === 0}
                onClick={() => void previewClear()}
                className="h-11 gap-2 rounded-xl border-slate-300 px-4 text-xs font-bold text-slate-800 shadow-sm"
              >
                <Search className="h-4 w-4" /> Preview matching count
              </Button>
              {cCount ? (
                <Badge variant={cCount.total ? "danger" : "muted"}>
                  {cCount.total} row(s) — {Object.entries(cCount.counts).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}
                </Badge>
              ) : null}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Input
                  value={cPhrase}
                  onChange={(e) => setCPhrase(e.target.value)}
                  placeholder="Type DELETE to confirm"
                  aria-label="Type DELETE to confirm"
                  className="h-11 w-52 rounded-xl border-slate-300 text-center font-mono placeholder:font-sans sm:w-60"
                  disabled={cBusy}
                />
                <button
                  type="button"
                  disabled={cBusy || cPhrase.trim() !== "DELETE" || !cCount || cCount.total === 0}
                  onClick={async () => {
                    const okDelete = await deleteLogs(
                      {
                        from: cFrom ? dayStart(cFrom).toISOString() : undefined,
                        to: cTo ? dayEnd(cTo).toISOString() : undefined,
                        actions: cActions,
                        actorId: cActor || undefined,
                        sources: cSources,
                      },
                      "Clear Audit History",
                      async () => {
                        await load();
                        await loadAdmin();
                      },
                    );
                    if (okDelete) {
                      setCPhrase("");
                      setCCount(null);
                    }
                  }}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-400 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Trash2 className="h-4 w-4" /> Clear Audit History
                </button>
              </div>
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground">Preview first — the purge button unlocks only after a non-zero preview and typing DELETE.</p>
          </div>
        </div>
      ) : null}

      {/* ---- footer note ---- */}
      <p className="flex items-center justify-center gap-1 pb-2 text-[10px] text-muted-foreground">
        <ScrollText className="h-3 w-3" /> Immutable audit trail — every status change, upload and edit is recorded with user + lead id.
      </p>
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

/* ------------------------------------------------------------------ */
/* "Choose User" — multi-select dropdown with search + All Users      */
/* ------------------------------------------------------------------ */

function ChooseUser({
  people,
  actorIds,
  onToggle,
  onClear,
  className,
}: {
  people: Person[];
  actorIds: string[];
  onToggle: (id: string) => void;
  onClear: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((u) => `${u.name} ${u.email} ${u.role} ${u.customUserId ?? ""}`.toLowerCase().includes(q));
  }, [people, query]);

  const label =
    actorIds.length === 0
      ? "Choose User: All Users"
      : actorIds.length === 1
        ? `Choose User: ${people.find((p) => p.id === actorIds[0])?.name ?? "1 user"}`
        : `Choose User: ${actorIds.length} users selected`;

  return (
    <div className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex h-11 w-full items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-left text-xs font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-slate-50"
      >
        <span className="truncate">{label}</span>
        <ChevronDown className={cn("ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform", open && "rotate-180")} />
      </button>

      {actorIds.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {actorIds.map((id) => {
            const u = people.find((p) => p.id === id);
            return (
              <span key={id} className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                {u ? `${u.name}${u.customUserId ? ` · ${u.customUserId}` : ""}` : id.slice(0, 8)}
                <button type="button" aria-label="Remove filter" className="text-blue-500 hover:text-blue-800" onClick={() => onToggle(id)}>
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}

      {open ? (
        <div className="absolute left-0 top-full z-30 mt-2 w-full min-w-72 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl">
          <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email or Custom ID…" className="mb-2 h-9 rounded-xl" />
          <div className="thin-scroll max-h-64 space-y-0.5 overflow-y-auto">
            <button
              type="button"
              onClick={onClear}
              className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span className="text-slate-500">All Users</span>
              {actorIds.length === 0 ? <span className="ml-auto text-[10px] font-bold uppercase text-blue-700">active</span> : null}
            </button>
            {filtered.map((u) => (
              <label key={u.id} className="flex cursor-pointer items-start gap-2 rounded-xl px-2 py-1.5 hover:bg-slate-50">
                <input
                  type="checkbox"
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-blue-700"
                  checked={actorIds.includes(u.id)}
                  onChange={() => onToggle(u.id)}
                />
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-semibold text-slate-800">
                    {u.name} <span className="font-normal text-muted-foreground">· {u.role}</span>
                  </span>
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {u.customUserId ? `${u.customUserId} — ` : ""}
                    {u.email}
                  </span>
                </span>
              </label>
            ))}
            {filtered.length === 0 ? <p className="px-2 py-3 text-center text-[11px] text-muted-foreground">No users match that search.</p> : null}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
            <span className="text-[10px] text-muted-foreground">{actorIds.length} selected</span>
            <div className="flex gap-1.5">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  onClear();
                }}
              >
                Clear Selection
              </Button>
              <Button size="xs" variant="outline" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
