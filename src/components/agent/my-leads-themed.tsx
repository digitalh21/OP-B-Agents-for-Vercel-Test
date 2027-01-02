"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, MessageCircle, PhoneCall, Send, Star, X } from "lucide-react";
import { Sheet } from "@/components/ui/dialog";
import { cn, timeAgo, waLink } from "@/lib/utils";
import { MY_LEADS_STATUS_PILLS, fieldDisplay, formatInr, leadHeadline, statusLabel } from "@/lib/my-leads";
import type { MyLeadsStyle, MyLeadsTokens } from "@/lib/my-leads-themes";
import { LeadFields15, StatusBadge, rawStatus } from "@/components/agent/lead-fields-15";
import { QuickReportForm } from "@/components/agent/lead-report-form";

export type ThemedLeadRow = Record<string, unknown> & {
  id: number;
  nicheColor?: string;
  callCount?: number;
  lastTouchedAt?: string | null;
  assignedAt?: string | null;
  canDial?: boolean;
  dialTarget?: string | null;
};

export type ThemedLeadsProps = {
  style: MyLeadsStyle;
  rows: ThemedLeadRow[];
  loading?: boolean;
  fieldPolicy?: Record<string, string>;
  activeId?: number | null;
  onSelect?: (id: number) => void;
  onOpen?: (id: number) => void;
  onReportDone?: (leadId: number, info: { status: string; lead?: Record<string, unknown> }) => void | Promise<void>;
  emptyState?: ReactNode;
  /** Admin live preview: mock rows, no network calls */
  preview?: boolean;
};

/* ------------------------------------------------------------------ */
/* Field helpers                                                       */
/* ------------------------------------------------------------------ */

const PHONE_SPEC = {
  id: 9,
  label: "Mobile NO",
  short: "Mobile",
  kind: "phone" as const,
  keys: ["phone", "mobile_no", "phone_e164", "phone_normalized", "dialTarget"],
  policyKeys: ["phone"],
};

function phoneOf(row: ThemedLeadRow, policy?: Record<string, string>): string | null {
  const d = fieldDisplay(row, PHONE_SPEC, policy);
  if (d.empty || d.masked) return null;
  const target = row.dialTarget;
  return typeof target === "string" && target.trim() ? target : d.text;
}

function moneyOf(row: ThemedLeadRow): string | null {
  for (const k of ["lead_close_amount", "deal_amount", "dealAmount", "leadCloseAmount"]) {
    const v = row[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") return formatInr(v) ?? String(v);
  }
  return null;
}

function ratingOf(row: ThemedLeadRow): string | null {
  const v = row.rating;
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(1) : String(v);
}

function reviewsOf(row: ThemedLeadRow): string | null {
  for (const k of ["reviews_count", "reviewsCount", "reviews"]) {
    const v = row[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") {
      const comp = row.competitor_reviews ?? row.competitorReviews;
      return comp === null || comp === undefined || String(comp).trim() === "" ? String(v) : `${String(v)} vs ${String(comp)}`;
    }
  }
  return null;
}

function webOf(row: ThemedLeadRow): string | null {
  for (const k of ["website_status", "websiteStatus"]) {
    const v = row[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") return String(v);
  }
  return null;
}

function cityOf(row: ThemedLeadRow): string {
  return String(row.city_keyword ?? row.cityKeyword ?? row.city ?? "—");
}

function codeOf(row: ThemedLeadRow): string {
  return String(row.lead_code ?? row.leadCode ?? `#${row.id}`);
}

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

function Chips({ row, t }: { row: ThemedLeadRow; t: MyLeadsTokens }) {
  const r = ratingOf(row);
  const rev = reviewsOf(row);
  const web = webOf(row);
  const amt = moneyOf(row);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {r ? (
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold", t.chip)}>
          <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden /> {r}
        </span>
      ) : null}
      {rev ? <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", t.chip)}>{rev} reviews</span> : null}
      {web ? <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", t.chip)}>{web}</span> : null}
      {amt ? <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", t.chip)}>{amt}</span> : null}
    </div>
  );
}

function Actions({
  row,
  t,
  policy,
  onOpen,
  size = "sm",
}: {
  row: ThemedLeadRow;
  t: MyLeadsTokens;
  policy?: Record<string, string>;
  onOpen?: () => void;
  size?: "sm" | "lg";
}) {
  const phone = phoneOf(row, policy);
  const base = size === "lg" ? "h-11 px-4 text-sm" : "h-8 px-2.5 text-[11px]";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {phone ? (
        <>
          <a href={`tel:${phone}`} className={cn("inline-flex items-center gap-1.5 rounded-lg font-bold", base, t.accent)}>
            <PhoneCall className={size === "lg" ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden /> Call now
          </a>
          <a
            href={waLink(phone, `Hello ${leadHeadline(row)}, regarding your business enquiry`)}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border font-bold",
              base,
              t.dark ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300" : "border-emerald-300 bg-emerald-50 text-emerald-700",
            )}
          >
            <MessageCircle className={size === "lg" ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden /> WhatsApp
          </a>
        </>
      ) : (
        <span className={cn("rounded-lg px-2 py-1 text-[11px] font-semibold", t.chip)}>Number masked</span>
      )}
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border font-bold",
            base,
            t.dark ? "border-slate-700 text-slate-200" : "border-slate-300 text-slate-700",
          )}
        >
          <Send className={size === "lg" ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden /> Open lead
        </button>
      ) : null}
    </div>
  );
}

/** The one form used everywhere. In preview mode it renders a static mock. */
function Form({
  row,
  t,
  onReportDone,
  preview,
  compact,
}: {
  row: ThemedLeadRow;
  t: MyLeadsTokens;
  onReportDone?: (leadId: number, info: { status: string; lead?: Record<string, unknown> }) => void | Promise<void>;
  preview?: boolean;
  compact?: boolean;
}) {
  if (preview) {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {MY_LEADS_STATUS_PILLS.slice(0, 5).map((p, i) => (
            <span
              key={p.key}
              className={cn(
                "rounded-full border px-2 py-1 text-[10px] font-bold",
                i === 1 ? t.accent : t.dark ? "border-slate-700 text-slate-300" : "border-slate-300 text-slate-600",
              )}
            >
              {p.label}
            </span>
          ))}
        </div>
        <div className={cn("h-12 rounded-lg", t.inset)} />
        <div className={cn("rounded-lg py-2 text-center text-[11px] font-bold", t.accent)}>Submit &amp; lock report</div>
      </div>
    );
  }
  return (
    <QuickReportForm
      key={row.id}
      leadId={row.id}
      currentStatus={rawStatus(row)}
      currentAmount={String(row.lead_close_amount ?? row.dealAmount ?? "")}
      currentOutcome={String(row.call_outcome ?? row.callOutcome ?? "")}
      dark={t.dark}
      compact={compact}
      onDone={(res) => onReportDone?.(row.id, { status: res.status, lead: res.lead })}
    />
  );
}

function Badge({ row, t }: { row: ThemedLeadRow; t: MyLeadsTokens }) {
  return <StatusBadge statusKey={rawStatus(row)} dark={t.dark} />;
}

function useActive(rows: ThemedLeadRow[], activeId?: number | null) {
  return useMemo(() => rows.find((r) => r.id === activeId) ?? rows[0] ?? null, [rows, activeId]);
}

/* ------------------------------------------------------------------ */
/* Families                                                            */
/* ------------------------------------------------------------------ */

function SplitFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  const active = useActive(p.rows, p.activeId);
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(280px,360px)_1fr]">
      <div className={cn(t.radius, t.card, t.shadow, "p-2")}>
        <p className={cn("px-1 pb-1.5 text-[11px] font-bold uppercase tracking-wide", t.muted)}>Lead list · {p.rows.length}</p>
        <div className="thin-scroll max-h-[70dvh] space-y-1.5 overflow-y-auto pr-1">
          {p.rows.map((row) => {
            const on = active?.id === row.id;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => p.onSelect?.(row.id)}
                className={cn(
                  "block w-full rounded-xl border p-2.5 text-left transition",
                  on ? (t.dark ? "border-blue-500/70" : "border-blue-500 bg-blue-50/70") : t.border,
                  !on && t.card,
                )}
              >
                <span className="flex items-center gap-2">
                  <span className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: String(row.nicheColor ?? "#94a3b8") }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-sm font-bold", t.text)}>{leadHeadline(row)}</span>
                      <Badge row={row} t={t} />
                    </span>
                    <span className={cn("mt-0.5 block truncate text-[11px]", t.muted)}>
                      {codeOf(row)} · {cityOf(row)}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className={cn("hidden lg:block", t.radius, t.card, t.shadow, "p-4", t.typography)}>
        {active ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={cn("truncate text-lg font-extrabold", t.text)}>{leadHeadline(active)}</p>
                <p className={cn("text-[11px]", t.muted)}>
                  {codeOf(active)} · {statusLabel(rawStatus(active))} · {active.callCount ?? 0} calls
                </p>
              </div>
              <Actions row={active} t={t} policy={p.fieldPolicy} onOpen={p.onOpen ? () => p.onOpen!(active.id) : undefined} />
            </div>
            <div className="mt-3">
              <LeadFields15 lead={active} fieldPolicy={p.fieldPolicy} dark={t.dark} columns="2" />
            </div>
            <div className={cn("mt-3 rounded-xl border p-3", t.border, t.inset)}>
              <p className={cn("mb-2 text-[11px] font-bold uppercase tracking-wide", t.muted)}>Status update &amp; call notes</p>
              <Form row={active} t={t} onReportDone={p.onReportDone} preview={p.preview} />
            </div>
          </>
        ) : (
          p.emptyState
        )}
      </div>
    </div>
  );
}

function TableFamily(p: ThemedLeadsProps, dense: boolean) {
  const t = p.style.tokens;
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const lead = p.rows.find((r) => r.id === drawerId) ?? null;
  const cols = dense
    ? ["Lead", "Code", "City", "Mobile", "Rating", "Reviews", "Niche", "Opens", "Web status", "Website", "Service", "Call status", "Lead status", "Close ₹"]
    : ["Lead", "City", "Mobile", "Rating", "Reviews", "Website status", "Call status", "Lead status", "Close ₹"];
  const cell = dense ? "px-1.5 py-1" : "px-2 py-1.5";
  return (
    <>
      <div className={cn("overflow-x-auto", t.radius, t.card, t.shadow)}>
        <table className="w-full min-w-[900px] border-collapse text-left text-[11px] sm:text-xs">
          <thead>
            <tr className={t.dark ? "bg-slate-800" : t.inset}>
              {cols.map((c) => (
                <th key={c} className={cn(cell, "whitespace-nowrap text-[10px] font-bold uppercase tracking-wide", t.muted)}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.rows.map((row) => (
              <tr
                key={row.id}
                onClick={() => setDrawerId(row.id)}
                className={cn("cursor-pointer border-t", t.border, t.dark ? "hover:bg-slate-800/60" : "hover:bg-blue-50/60")}
              >
                <td className={cn(cell, "font-bold", t.text)}>
                  <p className="max-w-[200px] truncate">{leadHeadline(row)}</p>
                </td>
                {dense ? <td className={cn(cell, t.muted)}>{codeOf(row)}</td> : null}
                <td className={cn(cell, t.muted)}>{cityOf(row)}</td>
                <td className={cn(cell, "font-mono", t.muted)}>{phoneOf(row, p.fieldPolicy) ?? "—"}</td>
                <td className={cn(cell, t.muted)}>{ratingOf(row) ?? "—"}</td>
                <td className={cn(cell, t.muted)}>{reviewsOf(row) ?? "—"}</td>
                {dense ? <td className={cn(cell, t.muted)}>{String(row.niche_category ?? row.nicheCategory ?? "—")}</td> : null}
                {dense ? <td className={cn(cell, t.muted)}>{String(row.opens_at ?? row.opensAt ?? "—")}</td> : null}
                <td className={cn(cell, t.muted)}>{webOf(row) ?? "—"}</td>
                {dense ? <td className={cn(cell, "max-w-[140px] truncate", t.muted)}>{String(row.website ?? row.website_url ?? "—")}</td> : null}
                {dense ? <td className={cn(cell, t.muted)}>{String(row.status_service ?? row.statusService ?? "—")}</td> : null}
                <td className={cn(cell, t.muted)}>{String(row.call_status ?? row.callStatus ?? "—")}</td>
                <td className={cell}>
                  <Badge row={row} t={t} />
                </td>
                <td className={cn(cell, "font-semibold")}>{moneyOf(row) ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lead ? (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button type="button" aria-label="Close details" onClick={() => setDrawerId(null)} className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm" />
          <aside className={cn("relative z-10 flex h-full w-full flex-col overflow-y-auto border-l p-3 shadow-2xl sm:w-[min(560px,94vw)]", t.border, t.card)}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={cn("truncate text-base font-extrabold", t.text)}>{leadHeadline(lead)}</p>
                <p className={cn("text-[11px]", t.muted)}>
                  {codeOf(lead)} · {statusLabel(rawStatus(lead))}
                </p>
              </div>
              <button type="button" onClick={() => setDrawerId(null)} className={cn("flex h-9 w-9 items-center justify-center rounded-full", t.accent)} aria-label="Close drawer">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="mt-3 space-y-3">
              <Actions row={lead} t={t} policy={p.fieldPolicy} size="lg" onOpen={p.onOpen ? () => p.onOpen!(lead.id) : undefined} />
              <LeadFields15 lead={lead} fieldPolicy={p.fieldPolicy} dark={t.dark} columns="1" />
              <div className={cn("rounded-xl border p-3", t.border, t.inset)}>
                <Form row={lead} t={t} onReportDone={p.onReportDone} preview={p.preview} />
              </div>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}

function FocusFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  const [i, setI] = useState(0);
  const lead = p.rows[Math.min(i, Math.max(0, p.rows.length - 1))] ?? null;
  if (!lead) return <>{p.emptyState}</>;
  return (
    <div className={cn(t.radius, t.card, t.shadow, "p-3 sm:p-5", t.typography)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={cn("text-[11px] font-bold uppercase tracking-wide", t.muted)}>
            Focus Dialer · {i + 1} / {p.rows.length}
          </p>
          <h2 className={cn("truncate text-xl font-extrabold sm:text-2xl", t.text)}>{leadHeadline(lead)}</h2>
          <p className={cn("text-xs", t.muted)}>
            {codeOf(lead)} · {cityOf(lead)} · touched {timeAgo((lead.lastTouchedAt ?? lead.assignedAt ?? null) as string | null)}
          </p>
        </div>
        <Badge row={lead} t={t} />
      </div>
      <div className="mt-3">
        <Actions row={lead} t={t} policy={p.fieldPolicy} size="lg" onOpen={p.onOpen ? () => p.onOpen!(lead.id) : undefined} />
      </div>
      <div className="mt-2">
        <Chips row={lead} t={t} />
      </div>
      <div className={cn("mt-3 rounded-xl border p-2 sm:p-3", t.border, t.inset)}>
        <LeadFields15 lead={lead} fieldPolicy={p.fieldPolicy} dark={t.dark} columns="3" />
      </div>
      <div className={cn("mt-3 rounded-xl border p-3", t.border, t.inset)}>
        <Form row={lead} t={t} onReportDone={p.onReportDone} preview={p.preview} />
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={i <= 0}
          onClick={() => setI((v) => Math.max(0, v - 1))}
          className={cn("inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-40", t.border, t.text)}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
        </button>
        <button
          type="button"
          disabled={i >= p.rows.length - 1}
          onClick={() => setI((v) => Math.min(p.rows.length - 1, v + 1))}
          className={cn("inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-40", t.accent)}
        >
          Next lead <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

function KanbanFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  const columns = useMemo(() => {
    const defs = [{ key: "NEW", label: "New", dot: "bg-slate-400" }, ...MY_LEADS_STATUS_PILLS.map((x) => ({ key: x.key as string, label: x.label, dot: x.dot }))];
    return defs.map((d) => ({
      ...d,
      items: p.rows.filter((r) => {
        const s = rawStatus(r).toUpperCase();
        return d.key === "NEW" ? s === "NEW" || s === "" : s === d.key;
      }),
    }));
  }, [p.rows]);
  return (
    <div className="thin-scroll -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
      {columns.map((col) => (
        <div key={col.key} className={cn("w-[270px] shrink-0 snap-start p-2 sm:w-[290px]", t.radius, t.border, t.inset, "border")}>
          <div className="mb-2 flex items-center justify-between px-1">
            <p className={cn("flex items-center gap-1.5 text-xs font-bold", t.text)}>
              <span className={cn("h-2 w-2 rounded-full", col.dot)} aria-hidden /> {col.label}
            </p>
            <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", t.chip)}>{col.items.length}</span>
          </div>
          <div className="thin-scroll max-h-[62dvh] space-y-2 overflow-y-auto pr-0.5">
            {col.items.length === 0 ? <p className={cn("py-4 text-center text-[11px]", t.muted)}>No leads</p> : null}
            {col.items.map((row) => (
              <button key={row.id} type="button" onClick={() => (p.onOpen ? p.onOpen(row.id) : p.onSelect?.(row.id))} className={cn("block w-full p-2.5 text-left", t.radius, t.card, t.shadow)}>
                <p className={cn("truncate text-xs font-bold", t.text)}>{leadHeadline(row)}</p>
                <p className={cn("truncate text-[10px]", t.muted)}>
                  {codeOf(row)} · {cityOf(row)}
                </p>
                <div className="mt-1.5">
                  <Chips row={row} t={t} />
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CardFamily(p: ThemedLeadsProps, variant: "grid" | "masonry" | "float") {
  const t = p.style.tokens;
  const [open, setOpen] = useState<number | null>(null);
  const wrap =
    variant === "grid" ? "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" : variant === "masonry" ? "columns-1 gap-3 sm:columns-2 [&>*]:mb-3 [&>*]:break-inside-avoid" : "grid grid-cols-1 gap-4 sm:grid-cols-2";
  return (
    <div className={wrap}>
      {p.rows.map((row) => {
        const expanded = open === row.id;
        return (
          <article key={row.id} className={cn("relative p-3", t.radius, t.card, t.shadow)}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={cn("truncate text-sm font-extrabold", t.text)}>{leadHeadline(row)}</p>
                <p className={cn("text-[11px]", t.muted)}>
                  {codeOf(row)} · {cityOf(row)}
                </p>
              </div>
              <Badge row={row} t={t} />
            </div>
            <div className="mt-2">
              <Chips row={row} t={t} />
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <Actions row={row} t={t} policy={p.fieldPolicy} onOpen={p.onOpen ? () => p.onOpen!(row.id) : undefined} />
              <button
                type="button"
                onClick={() => setOpen(expanded ? null : row.id)}
                aria-expanded={expanded}
                className={cn("rounded-lg border px-2.5 py-1.5 text-[11px] font-bold", t.border, t.text)}
              >
                {expanded ? "Hide fields" : "All 15 fields"}
              </button>
            </div>
            {expanded ? (
              <div className="mt-3 space-y-2">
                <LeadFields15 lead={row} fieldPolicy={p.fieldPolicy} dark={t.dark} columns="1" dense />
                <Form row={row} t={t} onReportDone={p.onReportDone} preview={p.preview} compact />
              </div>
            ) : null}
            {variant === "float" ? (
              <div className="absolute -bottom-3 right-3 flex gap-1.5">
                {phoneOf(row, p.fieldPolicy) ? (
                  <>
                    <a href={`tel:${phoneOf(row, p.fieldPolicy)}`} className={cn("flex h-10 w-10 items-center justify-center rounded-full shadow-lg", t.accent)} aria-label="Call now">
                      <PhoneCall className="h-4 w-4" aria-hidden />
                    </a>
                    <a
                      href={waLink(phoneOf(row, p.fieldPolicy) ?? "", `Hello ${leadHeadline(row)}`)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg"
                      aria-label="WhatsApp"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden />
                    </a>
                  </>
                ) : null}
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

function ListFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  return (
    <div className="space-y-2">
      {p.rows.map((row) => (
        <article key={row.id} className={cn("flex flex-wrap items-center gap-3 p-3", t.radius, t.card, t.shadow)}>
          <span className="h-9 w-1.5 shrink-0 rounded-full" style={{ background: String(row.nicheColor ?? "#94a3b8") }} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className={cn("truncate text-sm font-bold", t.text)}>{leadHeadline(row)}</p>
              <Badge row={row} t={t} />
              <span className={cn("font-mono text-[10px]", t.muted)}>{codeOf(row)}</span>
            </div>
            <p className={cn("mt-0.5 truncate text-[11px]", t.muted)}>
              {cityOf(row)} · {phoneOf(row, p.fieldPolicy) ?? "number masked"} · {String(row.call_status ?? row.callStatus ?? "—")}
            </p>
            <div className="mt-1.5">
              <Chips row={row} t={t} />
            </div>
          </div>
          <Actions row={row} t={t} policy={p.fieldPolicy} onOpen={p.onOpen ? () => p.onOpen!(row.id) : undefined} />
        </article>
      ))}
    </div>
  );
}

function FeedFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  return (
    <div className="space-y-2.5">
      {p.rows.map((row) => (
        <article key={row.id} className={cn("relative flex flex-wrap items-start gap-3 p-3 pl-5", t.radius, t.card, t.shadow)}>
          <span className={cn("absolute inset-y-0 left-0 w-1.5 rounded-l-lg", t.dark ? "bg-blue-500" : "bg-blue-500")} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className={cn("truncate text-sm font-bold", t.text)}>#{codeOf(row)} · {leadHeadline(row)}</p>
              <Badge row={row} t={t} />
            </div>
            <p className={cn("mt-0.5 text-[11px]", t.muted)}>
              {cityOf(row)} · opened {timeAgo((row.lastTouchedAt ?? row.assignedAt ?? null) as string | null)} · {String(row.call_outcome ?? row.callOutcome ?? "no outcome yet")}
            </p>
            <div className="mt-1.5">
              <Chips row={row} t={t} />
            </div>
          </div>
          <Actions row={row} t={t} policy={p.fieldPolicy} onOpen={p.onOpen ? () => p.onOpen!(row.id) : undefined} />
        </article>
      ))}
    </div>
  );
}

function StackedFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  const active = useActive(p.rows, p.activeId);
  return (
    <div className="space-y-3">
      <div className="thin-scroll -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {p.rows.map((row) => {
          const on = active?.id === row.id;
          return (
            <button
              key={row.id}
              type="button"
              onClick={() => p.onSelect?.(row.id)}
              className={cn("w-[220px] shrink-0 p-2.5 text-left", t.radius, t.card, on && "ring-2 ring-blue-500")}
            >
              <p className={cn("truncate text-xs font-bold", t.text)}>{leadHeadline(row)}</p>
              <p className={cn("truncate text-[10px]", t.muted)}>
                {codeOf(row)} · {cityOf(row)}
              </p>
              <div className="mt-1">
                <Badge row={row} t={t} />
              </div>
            </button>
          );
        })}
      </div>
      <div className={cn("p-3 sm:p-4", t.radius, t.card, t.shadow)}>
        {active ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className={cn("text-lg font-extrabold", t.text)}>{leadHeadline(active)}</p>
              <Actions row={active} t={t} policy={p.fieldPolicy} onOpen={p.onOpen ? () => p.onOpen!(active.id) : undefined} />
            </div>
            <div className="mt-3">
              <LeadFields15 lead={active} fieldPolicy={p.fieldPolicy} dark={t.dark} columns="3" />
            </div>
            <div className={cn("mt-3 rounded-xl border p-3", t.border, t.inset)}>
              <Form row={active} t={t} onReportDone={p.onReportDone} preview={p.preview} />
            </div>
          </>
        ) : (
          p.emptyState
        )}
      </div>
    </div>
  );
}

function SheetFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  const [sheetId, setSheetId] = useState<number | null>(null);
  const lead = p.rows.find((r) => r.id === sheetId) ?? null;
  const first = p.rows[0];
  return (
    <>
      <div className="space-y-2.5 pb-24 sm:pb-0">
        {p.rows.map((row) => (
          <article key={row.id} className={cn("p-4", t.radius, t.card, t.shadow)}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={cn("truncate text-base font-extrabold", t.text)}>{leadHeadline(row)}</p>
                <p className={cn("text-[11px]", t.muted)}>
                  {codeOf(row)} · {cityOf(row)}
                </p>
              </div>
              <Badge row={row} t={t} />
            </div>
            <div className="mt-2">
              <Chips row={row} t={t} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setSheetId(row.id)} className={cn("rounded-xl px-3 py-2.5 text-sm font-bold", t.inset, t.text)}>
                Update status
              </button>
              <button type="button" onClick={() => p.onOpen?.(row.id)} className={cn("rounded-xl px-3 py-2.5 text-sm font-bold", t.accent)}>
                Open lead
              </button>
            </div>
          </article>
        ))}
      </div>
      {first && !p.preview ? (
        <div className={cn("fixed inset-x-0 bottom-0 z-40 border-t p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur sm:hidden", t.border, t.dark ? "bg-slate-900/95" : "bg-white/95")}>
          <div className="grid grid-cols-3 gap-2">
            <a href={phoneOf(first, p.fieldPolicy) ? `tel:${phoneOf(first, p.fieldPolicy)}` : undefined} className={cn("flex items-center justify-center gap-1.5 rounded-xl px-3 py-3 text-sm font-bold", t.accent)}>
              <PhoneCall className="h-4 w-4" aria-hidden /> Call
            </a>
            <a
              href={phoneOf(first, p.fieldPolicy) ? waLink(phoneOf(first, p.fieldPolicy) ?? "", `Hello ${leadHeadline(first)}`) : undefined}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-3 text-sm font-bold text-emerald-700"
            >
              <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
            </a>
            <button type="button" onClick={() => setSheetId(first.id)} className={cn("flex items-center justify-center gap-1.5 rounded-xl px-3 py-3 text-sm font-bold", t.inset, t.text)}>
              <Send className="h-4 w-4" aria-hidden /> Status
            </button>
          </div>
        </div>
      ) : null}
      <Sheet
        open={Boolean(lead) && !p.preview}
        onOpenChange={(v) => !v && setSheetId(null)}
        title={lead ? `Update · ${leadHeadline(lead)}` : "Update lead"}
        description="Pick a status, write your call notes and save — it syncs instantly."
      >
        {lead ? (
          <div className="space-y-3">
            <Actions row={lead} t={t} policy={p.fieldPolicy} size="lg" onOpen={() => p.onOpen?.(lead.id)} />
            <LeadFields15 lead={lead} fieldPolicy={p.fieldPolicy} dark={t.dark} columns="1" dense />
            <Form row={lead} t={t} onReportDone={async (id, info) => {
              await p.onReportDone?.(id, info);
              setSheetId(null);
            }} />
          </div>
        ) : null}
      </Sheet>
    </>
  );
}

function GlassFamily(p: ThemedLeadsProps) {
  const t = p.style.tokens;
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {p.rows.map((row) => (
        <article key={row.id} className={cn("p-4", t.radius, t.card, t.shadow)}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className={cn("truncate text-sm font-extrabold tracking-tight", t.text)}>{leadHeadline(row)}</p>
              <p className={cn("text-[11px] font-medium", t.muted)}>
                {codeOf(row)} · {statusLabel(rawStatus(row))}
              </p>
            </div>
            <Badge row={row} t={t} />
          </div>
          <div className="mt-3">
            <LeadFields15 lead={row} fieldPolicy={p.fieldPolicy} dark={t.dark} columns="2" dense />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <Actions row={row} t={t} policy={p.fieldPolicy} onOpen={p.onOpen ? () => p.onOpen!(row.id) : undefined} />
            <span className={cn("text-[10px] font-medium", t.muted)}>{timeAgo((row.lastTouchedAt ?? row.assignedAt ?? null) as string | null)}</span>
          </div>
        </article>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Dispatcher                                                          */
/* ------------------------------------------------------------------ */

export function ThemedMyLeads(props: ThemedLeadsProps) {
  const { style, rows, loading } = props;
  const t = style.tokens;

  const body = (() => {
    if (!rows.length) {
      return (
        <div className={cn("p-6 text-center text-xs", t.muted)}>
          {loading ? "Loading leads…" : (props.emptyState ?? "No leads")}
        </div>
      );
    }
    switch (style.family) {
      case "split":
        return SplitFamily(props);
      case "table":
        return TableFamily(props, false);
      case "dense":
        return TableFamily(props, true);
      case "focus":
        return FocusFamily(props);
      case "kanban":
        return KanbanFamily(props);
      case "cards":
        return CardFamily(props, "grid");
      case "masonry":
        return CardFamily(props, "masonry");
      case "float":
        return CardFamily(props, "float");
      case "feed":
        return FeedFamily(props);
      case "stacked":
        return StackedFamily(props);
      case "sheet":
        return SheetFamily(props);
      case "glass":
        return GlassFamily(props);
      case "list":
      default:
        return ListFamily(props);
    }
  })();

  return <div className={cn(t.page, t.text, t.typography, "rounded-2xl")}>{body}</div>;
}
