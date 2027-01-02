"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Phone,
  PhoneCall,
  Send,
  Star,
  X,
} from "lucide-react";
import { Sheet } from "@/components/ui/dialog";
import { cn, timeAgo, waLink } from "@/lib/utils";
import {
  MY_LEADS_STATUS_PILLS,
  fieldDisplay,
  formatInr,
  leadHeadline,
  statusLabel,
  type AgentLeadsLayoutStyle,
} from "@/lib/my-leads";
import { LeadFields15, StatusBadge, rawStatus } from "@/components/agent/lead-fields-15";
import { QuickReportForm } from "@/components/agent/lead-report-form";

export type LeadListRow = Record<string, unknown> & {
  id: number;
  nicheColor?: string;
  callCount?: number;
  lastTouchedAt?: string | null;
  assignedAt?: string | null;
  canDial?: boolean;
  dialTarget?: string | null;
};

export type MyLeadsLayoutProps = {
  layout: AgentLeadsLayoutStyle;
  rows: LeadListRow[];
  loading: boolean;
  fieldPolicy?: Record<string, string>;
  activeId: number | null;
  onSelect: (id: number) => void;
  onOpen: (id: number) => void;
  onReportDone: (leadId: number, result: { status: string; lead: Record<string, unknown> }) => void | Promise<void>;
  emptyState: ReactNode;
};

/* ------------------------------------------------------------------ */
/* Small shared helpers                                                */
/* ------------------------------------------------------------------ */

function rowPhone(row: LeadListRow, policy?: Record<string, string>): string | null {
  const d = fieldDisplay(row, { id: 9, label: "Mobile NO", short: "Mobile", kind: "phone", keys: ["phone", "mobile_no", "phone_e164", "phone_normalized", "dialTarget"], policyKeys: ["phone"] }, policy);
  if (d.empty || d.masked) return null;
  const target = row.dialTarget;
  return typeof target === "string" && target.trim() ? target : d.text;
}

function money(row: LeadListRow): string | null {
  for (const k of ["lead_close_amount", "deal_amount", "dealAmount", "leadCloseAmount"]) {
    const v = row[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") return formatInr(v) ?? String(v);
  }
  return null;
}

function rating(row: LeadListRow): string | null {
  const v = row.rating;
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(1) : String(v);
}

function reviews(row: LeadListRow): string | null {
  for (const k of ["reviews_count", "reviewsCount", "reviews"]) {
    const v = row[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") {
      const comp = row.competitor_reviews ?? row.competitorReviews;
      return comp === null || comp === undefined || String(comp).trim() === "" ? String(v) : `${String(v)} vs ${String(comp)}`;
    }
  }
  return null;
}

function webStatus(row: LeadListRow): string | null {
  for (const k of ["website_status", "websiteStatus"]) {
    const v = row[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") return String(v);
  }
  return null;
}

function webBadgeTone(value: string): string {
  const v = value.toLowerCase();
  if (v.includes("no website")) return "border-rose-200 bg-rose-50 text-rose-700";
  if (v.includes("broken")) return "border-amber-200 bg-amber-50 text-amber-700";
  if (v.includes("has website")) return "border-emerald-200 bg-emerald-50 text-emerald-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

function CallActions({
  row,
  policy,
  dark = false,
  size = "sm",
  onOpen,
}: {
  row: LeadListRow;
  policy?: Record<string, string>;
  dark?: boolean;
  size?: "sm" | "lg";
  onOpen?: () => void;
}) {
  const phone = rowPhone(row, policy);
  const base = size === "lg" ? "h-11 px-4 text-sm" : "h-9 px-2.5 text-xs";
  const btn = dark ? "border-slate-700 bg-slate-800 text-slate-100" : "border-slate-200 bg-white text-slate-700";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {phone ? (
        <>
          <a
            href={`tel:${phone}`}
            className={cn("inline-flex items-center gap-1.5 rounded-lg border font-bold", base, "border-blue-600 bg-blue-600 text-white")}
          >
            <PhoneCall className={size === "lg" ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden /> Call now
          </a>
          <a
            href={waLink(phone, `Hello ${leadHeadline(row)}, regarding your business enquiry`)}
            target="_blank"
            rel="noreferrer"
            className={cn("inline-flex items-center gap-1.5 rounded-lg border font-bold", base, "border-emerald-500 bg-emerald-50 text-emerald-700")}
          >
            <MessageCircle className={size === "lg" ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden /> WhatsApp
          </a>
        </>
      ) : (
        <span className={cn("inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold", dark ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-400")}>
          <Phone className="h-3 w-3" aria-hidden /> Number hidden
        </span>
      )}
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className={cn("inline-flex items-center gap-1.5 rounded-lg border font-bold", base, btn)}
        >
          <Send className={size === "lg" ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden /> Open lead
        </button>
      ) : null}
    </div>
  );
}

function MetaChips({ row, dark = false }: { row: LeadListRow; dark?: boolean }) {
  const r = rating(row);
  const rev = reviews(row);
  const web = webStatus(row);
  const amt = money(row);
  const chip = dark ? "bg-slate-800 text-slate-300" : "bg-slate-100 text-slate-600";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {r ? (
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold", chip)}>
          <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden /> {r}
        </span>
      ) : null}
      {rev ? <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", chip)}>{rev} reviews</span> : null}
      {web ? (
        <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold", dark ? "border-slate-700 bg-slate-800 text-slate-300" : webBadgeTone(web))}>
          {web}
        </span>
      ) : null}
      {amt ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">{amt}</span> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 1 + 6 — Classic Split Desk / Dark Midnight Console                  */
/* ------------------------------------------------------------------ */

function SplitDesk({ rows, fieldPolicy, activeId, onSelect, onOpen, onReportDone, emptyState, loading, dark }: MyLeadsLayoutProps & { dark: boolean }) {
  const active = rows.find((r) => r.id === activeId) ?? rows[0] ?? null;
  const surface = dark ? "border-slate-800 bg-slate-900 text-slate-100" : "border-slate-200 bg-white";
  const muted = dark ? "text-slate-400" : "text-muted-foreground";

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(280px,360px)_1fr]">
      <div className={cn("rounded-2xl border p-2", surface)}>
        <p className={cn("px-1 pb-1.5 text-[11px] font-bold uppercase tracking-wide", muted)}>Lead list · {rows.length}</p>
        <div className="thin-scroll max-h-[70dvh] space-y-1.5 overflow-y-auto pr-1 lg:sticky lg:top-16">
          {loading && rows.length === 0 ? <p className={cn("p-4 text-center text-xs", muted)}>Loading leads…</p> : null}
          {!loading && rows.length === 0 ? emptyState : null}
          {rows.map((row) => {
            const isActive = active?.id === row.id;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => onSelect(row.id)}
                className={cn(
                  "block w-full rounded-xl border p-2.5 text-left transition",
                  isActive
                    ? dark
                      ? "border-blue-500/60 bg-slate-800"
                      : "border-blue-500 bg-blue-50/70"
                    : dark
                      ? "border-slate-800 bg-slate-900 hover:border-slate-700"
                      : "border-slate-200 bg-white hover:border-slate-300",
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: String(row.nicheColor ?? "#94a3b8") }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold">{leadHeadline(row)}</span>
                      <StatusBadge statusKey={rawStatus(row)} dark={dark} />
                    </span>
                    <span className={cn("mt-0.5 block truncate text-[11px]", muted)}>
                      {String(row.lead_code ?? row.leadCode ?? `#${row.id}`)} · {String(row.city_keyword ?? row.cityKeyword ?? row.city ?? "—")}
                    </span>
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className={cn("hidden rounded-2xl border p-3 sm:p-4 lg:block", surface)}>
        {active ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-lg font-extrabold">{leadHeadline(active)}</p>
                <p className={cn("text-[11px]", muted)}>
                  {String(active.lead_code ?? active.leadCode ?? `#${active.id}`)} · {statusLabel(rawStatus(active))} ·{" "}
                  {active.callCount ?? 0} calls · touched {timeAgo((active.lastTouchedAt ?? active.assignedAt ?? null) as string | null)}
                </p>
              </div>
              <CallActions row={active} policy={fieldPolicy} dark={dark} onOpen={() => onOpen(active.id)} />
            </div>
            <div className="mt-3">
              <LeadFields15 lead={active} fieldPolicy={fieldPolicy} dark={dark} columns="2" />
            </div>
            <div className={cn("mt-3 rounded-xl border p-3", dark ? "border-slate-800 bg-slate-950/60" : "border-slate-200 bg-slate-50")}>
              <p className={cn("mb-2 text-[11px] font-bold uppercase tracking-wide", muted)}>Status update &amp; call notes</p>
              <QuickReportForm
                key={active.id}
                leadId={active.id}
                currentStatus={rawStatus(active)}
                currentAmount={String(active.lead_close_amount ?? active.dealAmount ?? "")}
                currentOutcome={String(active.call_outcome ?? active.callOutcome ?? "")}
                dark={dark}
                onDone={(res) => onReportDone(active.id, res)}
              />
            </div>
          </>
        ) : (
          emptyState
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2 — Compact CRM Table + Slide-Over Drawer                           */
/* ------------------------------------------------------------------ */

function CompactTable(props: MyLeadsLayoutProps) {
  const { rows, fieldPolicy, onOpen, onReportDone, emptyState, loading } = props;
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const drawerLead = rows.find((r) => r.id === drawerId) ?? null;
  const head = ["Lead", "City", "Mobile", "Rating", "Reviews", "Website status", "Call status", "Lead status", "Close ₹"];
  const th = "whitespace-nowrap p-2 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500";

  return (
    <>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[900px] border-collapse text-xs">
          <thead className="bg-slate-50">
            <tr>
              {head.map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={head.length} className="p-6 text-center text-xs text-muted-foreground">
                  Loading leads…
                </td>
              </tr>
            ) : null}
            {!loading && rows.length === 0 ? (
              <tr>
                <td colSpan={head.length} className="p-4">
                  {emptyState}
                </td>
              </tr>
            ) : null}
            {rows.map((row) => (
              <tr
                key={row.id}
                onClick={() => setDrawerId(row.id)}
                className={cn("cursor-pointer border-t border-slate-100 hover:bg-blue-50/50", drawerId === row.id && "bg-blue-50/70")}
              >
                <td className="p-2">
                  <p className="max-w-[220px] truncate font-bold">{leadHeadline(row)}</p>
                  <p className="text-[10px] text-slate-500">{String(row.lead_code ?? row.leadCode ?? `#${row.id}`)}</p>
                </td>
                <td className="p-2">{String(row.city_keyword ?? row.cityKeyword ?? row.city ?? "—")}</td>
                <td className="p-2 font-mono">{rowPhone(row, fieldPolicy) ?? "—"}</td>
                <td className="p-2">{rating(row) ?? "—"}</td>
                <td className="p-2">{reviews(row) ?? "—"}</td>
                <td className="p-2">{webStatus(row) ?? "—"}</td>
                <td className="p-2">{String(row.call_status ?? row.callStatus ?? row.call_outcome ?? "—")}</td>
                <td className="p-2">
                  <StatusBadge statusKey={rawStatus(row)} />
                </td>
                <td className="p-2 font-semibold text-emerald-700">{money(row) ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {drawerLead ? (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close details"
            onClick={() => setDrawerId(null)}
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
          />
          <aside className="animate-sheet relative z-10 flex h-full w-full max-w-full flex-col overflow-y-auto border-l border-slate-200 bg-white shadow-2xl sm:w-[min(560px,94vw)]">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b bg-white/95 p-3 backdrop-blur">
              <div className="min-w-0">
                <p className="truncate text-base font-extrabold">{leadHeadline(drawerLead)}</p>
                <p className="text-[11px] text-muted-foreground">
                  {String(drawerLead.lead_code ?? drawerLead.leadCode ?? `#${drawerLead.id}`)} · {statusLabel(rawStatus(drawerLead))}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerId(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white"
                aria-label="Close drawer"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="space-y-3 p-3">
              <CallActions row={drawerLead} policy={fieldPolicy} size="lg" onOpen={() => onOpen(drawerLead.id)} />
              <LeadFields15 lead={drawerLead} fieldPolicy={fieldPolicy} columns="1" />
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Status update &amp; call notes</p>
                <QuickReportForm
                  key={drawerLead.id}
                  leadId={drawerLead.id}
                  currentStatus={rawStatus(drawerLead)}
                  currentAmount={String(drawerLead.lead_close_amount ?? drawerLead.dealAmount ?? "")}
                  currentOutcome={String(drawerLead.call_outcome ?? drawerLead.callOutcome ?? "")}
                  onDone={async (res) => {
                    await onReportDone(drawerLead.id, res);
                    setDrawerId(null);
                  }}
                />
              </div>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 3 — Focus Dialer Mode                                               */
/* ------------------------------------------------------------------ */

function FocusDialer(props: MyLeadsLayoutProps) {
  const { rows, fieldPolicy, onOpen, onReportDone, emptyState, loading } = props;
  const [index, setIndex] = useState(0);
  const lead = rows[Math.min(index, Math.max(0, rows.length - 1))] ?? null;

  if (loading && !lead) return <p className="p-6 text-center text-xs text-muted-foreground">Loading leads…</p>;
  if (!lead) return <>{emptyState}</>;

  const next = () => setIndex((i) => Math.min(rows.length - 1, i + 1));
  const prev = () => setIndex((i) => Math.max(0, i - 1));

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wide text-blue-600">
            Focus Dialer · Lead {index + 1} / {rows.length}
          </p>
          <h2 className="mt-0.5 truncate text-xl font-extrabold sm:text-2xl">{leadHeadline(lead)}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {String(lead.lead_code ?? lead.leadCode ?? `#${lead.id}`)} · {String(lead.city_keyword ?? lead.cityKeyword ?? lead.city ?? "—")} · touched{" "}
            {timeAgo((lead.lastTouchedAt ?? lead.assignedAt ?? null) as string | null)}
          </p>
        </div>
        <StatusBadge statusKey={rawStatus(lead)} />
      </div>

      <div className="mt-3">
        <CallActions row={lead} policy={fieldPolicy} size="lg" onOpen={() => onOpen(lead.id)} />
      </div>
      <div className="mt-3">
        <MetaChips row={lead} />
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-2 sm:p-3">
        <LeadFields15
          lead={lead}
          fieldPolicy={fieldPolicy}
          columns="3"
          editableAmount
          amountValue={String(lead.lead_close_amount ?? lead.dealAmount ?? "")}
          onAmountChange={() => undefined}
        />
      </div>

      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Status update &amp; call notes</p>
        <QuickReportForm
          key={lead.id}
          leadId={lead.id}
          currentStatus={rawStatus(lead)}
          currentAmount={String(lead.lead_close_amount ?? lead.dealAmount ?? "")}
          currentOutcome={String(lead.call_outcome ?? lead.callOutcome ?? "")}
          onDone={async (res) => {
            await onReportDone(lead.id, res);
            if (index < rows.length - 1) next();
          }}
        />
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={prev}
          disabled={index <= 0}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-40 sm:flex-none"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
        </button>
        <button
          type="button"
          onClick={next}
          disabled={index >= rows.length - 1}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-40 sm:flex-none"
        >
          Next lead <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 4 — Kanban Pipeline Board                                           */
/* ------------------------------------------------------------------ */

function KanbanBoard(props: MyLeadsLayoutProps) {
  const { rows, fieldPolicy, onOpen, emptyState, loading } = props;
  const columns = useMemo(() => {
    const defs = [{ key: "NEW", label: "New", dot: "bg-slate-400" }, ...MY_LEADS_STATUS_PILLS.map((p) => ({ key: p.key as string, label: p.label, dot: p.dot }))];
    return defs.map((d) => ({
      ...d,
      items: rows.filter((r) => {
        const s = rawStatus(r).toUpperCase();
        if (d.key === "NEW") return s === "NEW" || s === "";
        return s === d.key;
      }),
    }));
  }, [rows]);

  if (loading && rows.length === 0) return <p className="p-6 text-center text-xs text-muted-foreground">Loading leads…</p>;
  if (rows.length === 0) return <>{emptyState}</>;

  return (
    <div className="thin-scroll -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
      {columns.map((col) => (
        <div key={col.key} className="w-[270px] shrink-0 snap-start rounded-2xl border border-slate-200 bg-slate-50/70 p-2 sm:w-[290px]">
          <div className="mb-2 flex items-center justify-between px-1">
            <p className="flex items-center gap-1.5 text-xs font-bold">
              <span className={cn("h-2 w-2 rounded-full", col.dot)} aria-hidden /> {col.label}
            </p>
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600">{col.items.length}</span>
          </div>
          <div className="thin-scroll max-h-[62dvh] space-y-2 overflow-y-auto pr-0.5">
            {col.items.length === 0 ? <p className="py-4 text-center text-[11px] text-slate-400">No leads</p> : null}
            {col.items.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onOpen(row.id)}
                className="block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-left shadow-sm transition hover:border-blue-400"
              >
                <p className="truncate text-xs font-bold">{leadHeadline(row)}</p>
                <p className="truncate text-[10px] text-slate-500">
                  {String(row.lead_code ?? row.leadCode ?? `#${row.id}`)} · {String(row.city_keyword ?? row.cityKeyword ?? row.city ?? "—")}
                </p>
                <div className="mt-1.5">
                  <MetaChips row={row} />
                </div>
                <div className="mt-1.5 flex items-center justify-between">
                  <span className="text-[10px] text-slate-400">{rowPhone(row, fieldPolicy) ?? "number hidden"}</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-600">
                    <PhoneCall className="h-3 w-3" aria-hidden /> Open
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 5 — Modern Card Grid (expandable 15-field panel)                    */
/* ------------------------------------------------------------------ */

function CardGrid(props: MyLeadsLayoutProps & { dark?: boolean }) {
  const { rows, fieldPolicy, onOpen, onReportDone, emptyState, loading, dark } = props;
  const [expanded, setExpanded] = useState<number | null>(null);
  const surface = dark ? "border-slate-800 bg-slate-900 text-slate-100" : "border-slate-200 bg-white";

  if (loading && rows.length === 0) return <p className="p-6 text-center text-xs text-muted-foreground">Loading leads…</p>;
  if (rows.length === 0) return <>{emptyState}</>;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((row) => {
        const open = expanded === row.id;
        return (
          <article key={row.id} className={cn("rounded-2xl border p-3 shadow-sm", surface)}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold">{leadHeadline(row)}</p>
                <p className={cn("text-[11px]", dark ? "text-slate-400" : "text-muted-foreground")}>
                  {String(row.lead_code ?? row.leadCode ?? `#${row.id}`)} · {String(row.city_keyword ?? row.cityKeyword ?? row.city ?? "—")}
                </p>
              </div>
              <StatusBadge statusKey={rawStatus(row)} dark={dark} />
            </div>
            <div className="mt-2">
              <MetaChips row={row} dark={dark} />
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <CallActions row={row} policy={fieldPolicy} dark={dark} />
              <button
                type="button"
                onClick={() => setExpanded(open ? null : row.id)}
                aria-expanded={open}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 text-[11px] font-bold",
                  dark ? "border-slate-700 bg-slate-800 text-slate-200" : "border-slate-200 bg-slate-50 text-slate-700",
                )}
              >
                {open ? "Hide 15 fields" : "All 15 fields"}
              </button>
            </div>
            {open ? (
              <div className="mt-3 space-y-3">
                <LeadFields15 lead={row} fieldPolicy={fieldPolicy} dark={dark} columns="1" dense />
                <QuickReportForm
                  key={`q-${row.id}`}
                  leadId={row.id}
                  currentStatus={rawStatus(row)}
                  currentAmount={String(row.lead_close_amount ?? row.dealAmount ?? "")}
                  currentOutcome={String(row.call_outcome ?? row.callOutcome ?? "")}
                  dark={dark}
                  compact
                  onDone={(res) => onReportDone(row.id, res)}
                />
                <button
                  type="button"
                  onClick={() => onOpen(row.id)}
                  className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white"
                >
                  Open full workspace
                </button>
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 7 — Mobile-First Bottom Sheet                                       */
/* ------------------------------------------------------------------ */

function BottomSheetCards(props: MyLeadsLayoutProps) {
  const { rows, fieldPolicy, onOpen, onReportDone, emptyState, loading } = props;
  const [sheetId, setSheetId] = useState<number | null>(null);
  const sheetLead = rows.find((r) => r.id === sheetId) ?? null;

  if (loading && rows.length === 0) return <p className="p-6 text-center text-xs text-muted-foreground">Loading leads…</p>;
  if (rows.length === 0) return <>{emptyState}</>;

  return (
    <>
      <div className="space-y-2.5 pb-28">
        {rows.map((row) => (
          <article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-base font-extrabold">{leadHeadline(row)}</p>
                <p className="text-[11px] text-muted-foreground">
                  {String(row.lead_code ?? row.leadCode ?? `#${row.id}`)} · {String(row.city_keyword ?? row.cityKeyword ?? row.city ?? "—")}
                </p>
              </div>
              <StatusBadge statusKey={rawStatus(row)} />
            </div>
            <div className="mt-2">
              <MetaChips row={row} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSheetId(row.id)}
                className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm font-bold text-blue-700"
              >
                Update status
              </button>
              <button
                type="button"
                onClick={() => onOpen(row.id)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-700"
              >
                Open lead
              </button>
            </div>
          </article>
        ))}
      </div>

      {/* Floating thumb-friendly action bar (mobile first) */}
      {rows[0] ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
          <div className="grid grid-cols-3 gap-2">
            <a
              href={rowPhone(rows[0], fieldPolicy) ? `tel:${rowPhone(rows[0], fieldPolicy)}` : undefined}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-3 text-sm font-bold text-white aria-disabled:opacity-50"
              aria-disabled={!rowPhone(rows[0], fieldPolicy)}
            >
              <PhoneCall className="h-4 w-4" aria-hidden /> Call
            </a>
            <a
              href={rowPhone(rows[0], fieldPolicy) ? waLink(rowPhone(rows[0], fieldPolicy) ?? "", `Hello ${leadHeadline(rows[0])}`) : undefined}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-3 text-sm font-bold text-emerald-700 aria-disabled:opacity-50"
              aria-disabled={!rowPhone(rows[0], fieldPolicy)}
            >
              <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
            </a>
            <button
              type="button"
              onClick={() => setSheetId(rows[0]!.id)}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold text-slate-800"
            >
              <Send className="h-4 w-4" aria-hidden /> Status
            </button>
          </div>
        </div>
      ) : null}

      <Sheet
        open={Boolean(sheetLead)}
        onOpenChange={(v) => !v && setSheetId(null)}
        title={sheetLead ? `Update · ${leadHeadline(sheetLead)}` : "Update lead"}
        description="Pick a status, write your call notes and save — it syncs instantly."
      >
        {sheetLead ? (
          <div className="space-y-3">
            <CallActions row={sheetLead} policy={fieldPolicy} size="lg" onOpen={() => onOpen(sheetLead.id)} />
            <LeadFields15 lead={sheetLead} fieldPolicy={fieldPolicy} columns="1" dense />
            <QuickReportForm
              key={sheetLead.id}
              leadId={sheetLead.id}
              currentStatus={rawStatus(sheetLead)}
              currentAmount={String(sheetLead.lead_close_amount ?? sheetLead.dealAmount ?? "")}
              currentOutcome={String(sheetLead.call_outcome ?? sheetLead.callOutcome ?? "")}
              onDone={async (res) => {
                await onReportDone(sheetLead.id, res);
                setSheetId(null);
              }}
            />
          </div>
        ) : null}
      </Sheet>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 8 — Minimal Glass Executive                                         */
/* ------------------------------------------------------------------ */

function GlassExecutive(props: MyLeadsLayoutProps) {
  const { rows, fieldPolicy, onOpen, emptyState, loading } = props;
  if (loading && rows.length === 0) return <p className="p-6 text-center text-xs text-slate-500">Loading leads…</p>;
  if (rows.length === 0) return <>{emptyState}</>;

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {rows.map((row) => (
        <article
          key={row.id}
          className="rounded-2xl border border-white/70 bg-white/70 p-4 shadow-sm backdrop-blur-xl ring-1 ring-slate-200/50"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold tracking-tight text-slate-900">{leadHeadline(row)}</p>
              <p className="text-[11px] font-medium text-slate-500">
                {String(row.lead_code ?? row.leadCode ?? `#${row.id}`)} · {statusLabel(rawStatus(row))}
              </p>
            </div>
            <StatusBadge statusKey={rawStatus(row)} />
          </div>
          <div className="mt-3">
            <LeadFields15 lead={row} fieldPolicy={fieldPolicy} columns="2" dense className="[&>div]:rounded-xl [&>div]:border-slate-200/70 [&>div]:bg-white/60" />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <CallActions row={row} policy={fieldPolicy} onOpen={() => onOpen(row.id)} />
            <span className="text-[10px] font-medium text-slate-400">{timeAgo((row.lastTouchedAt ?? row.assignedAt ?? null) as string | null)}</span>
          </div>
        </article>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Switcher                                                            */
/* ------------------------------------------------------------------ */

export function MyLeadsLayoutView(props: MyLeadsLayoutProps) {
  switch (props.layout) {
    case "classic_split":
      return <SplitDesk {...props} dark={false} />;
    case "dark_midnight":
      return <SplitDesk {...props} dark />;
    case "compact_table":
      return <CompactTable {...props} />;
    case "focus_dialer":
      return <FocusDialer {...props} />;
    case "kanban_pipeline":
      return <KanbanBoard {...props} />;
    case "modern_cards":
      return <CardGrid {...props} />;
    case "mobile_bottom_sheet":
      return <BottomSheetCards {...props} />;
    case "minimal_glass":
      return <GlassExecutive {...props} />;
    default:
      return <SplitDesk {...props} dark={false} />;
  }
}

export type { AgentLeadsLayoutStyle };
