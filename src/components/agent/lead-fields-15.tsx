"use client";

import { Copy, ExternalLink, IndianRupee, Lock, Phone, Star } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  LEAD_15_FIELDS,
  fieldDisplay,
  statusPill,
  type LeadFieldSpec,
} from "@/lib/my-leads";
import { groupLeadFields, type LeadFieldOrderItem } from "@/lib/my-leads-themes";

/**
 * ALL 15 agent-facing lead fields, always rendered — in the order the workspace
 * spec asks for. Nothing is ever dropped from the grid: an empty value renders
 * as an em-dash, an Admin-hidden value as "Restricted" (so the agent knows the
 * field exists but is not shared with them).
 *
 * The same component is used by the detail view, the split desk, the drawer,
 * the focus dialer, the cards and the glass grid — so all 8 layouts show the
 * identical 15 rows.
 */
export function LeadFields15({
  lead,
  fieldPolicy,
  dark = false,
  columns = "2",
  editableAmount = false,
  onAmountChange,
  amountValue,
  className,
  dense = false,
  order,
  grouped = false,
}: {
  lead: Record<string, unknown>;
  fieldPolicy?: Record<string, string>;
  dark?: boolean;
  columns?: "1" | "2" | "3";
  /** When true field 15 renders as an ₹ numeric input the agent can type into. */
  editableAmount?: boolean;
  amountValue?: string;
  onAmountChange?: (value: string) => void;
  className?: string;
  dense?: boolean;
  /**
   * Admin-defined order / visibility / grouping (Admin Control Panel ->
   * Lead Field Order & Grouping Builder, system_settings.agent_lead_field_order).
   * When omitted the canonical 1..15 order is used.
   */
  order?: LeadFieldOrderItem[];
  /** Render the Admin's groups as collapsible sections. */
  grouped?: boolean;
}) {
  const gridCls =
    columns === "1"
      ? "grid-cols-1"
      : columns === "3"
        ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
        : "grid-cols-1 sm:grid-cols-2";

  const cell = (spec: LeadFieldSpec) => (
    <FieldCell
      key={spec.id}
      spec={spec}
      lead={lead}
      fieldPolicy={fieldPolicy}
      dark={dark}
      dense={dense}
      editableAmount={editableAmount && spec.kind === "money"}
      amountValue={amountValue}
      onAmountChange={onAmountChange}
    />
  );

  const byId = new Map(LEAD_15_FIELDS.map((f) => [f.id, f]));

  // Admin grouping: collapsible sections, strictly in the Admin's order.
  if (grouped && order && order.length > 0) {
    const sections = groupLeadFields(order);
    return (
      <div className={cn("space-y-2", className)}>
        {sections.map((sec, i) => (
          <details
            key={`${sec.group}-${i}`}
            open
            className={cn("rounded-xl border p-2", dark ? "border-slate-700 bg-slate-900/60" : "border-slate-200 bg-slate-50/60")}
          >
            <summary
              className={cn(
                "cursor-pointer select-none text-[10px] font-bold uppercase tracking-wide",
                dark ? "text-slate-300" : "text-slate-500",
              )}
            >
              {sec.group} · {sec.items.length}
            </summary>
            <dl className={cn("mt-2 grid gap-2", gridCls)}>
              {sec.items.map((item) => {
                const spec = byId.get(item.id);
                return spec ? cell(spec) : null;
              })}
            </dl>
          </details>
        ))}
      </div>
    );
  }

  // Flat grid, still in the Admin's exact order (hidden fields omitted).
  const specs = order && order.length > 0
    ? order.filter((o) => o.visible).map((o) => byId.get(o.id)).filter((x): x is LeadFieldSpec => Boolean(x))
    : LEAD_15_FIELDS;

  return <dl className={cn("grid gap-2", gridCls, className)}>{specs.map(cell)}</dl>;
}

function FieldCell({
  spec,
  lead,
  fieldPolicy,
  dark,
  dense,
  editableAmount,
  amountValue,
  onAmountChange,
}: {
  spec: LeadFieldSpec;
  lead: Record<string, unknown>;
  fieldPolicy?: Record<string, string>;
  dark: boolean;
  dense: boolean;
  editableAmount: boolean;
  amountValue?: string;
  onAmountChange?: (value: string) => void;
}) {
  const d = fieldDisplay(lead, spec, fieldPolicy);
  const phone = spec.kind === "phone" && !d.empty && !d.masked ? d.text : null;

  const box = dark
    ? "rounded-lg border border-slate-700/80 bg-slate-900/70"
    : "rounded-lg border border-slate-200 bg-slate-50/80";
  const label = dark
    ? "text-[10px] font-bold uppercase tracking-wide text-slate-400"
    : "text-[10px] font-bold uppercase tracking-wide text-slate-500";
  const value = dark ? "text-slate-100" : "text-slate-900";

  return (
    <div className={cn(box, dense ? "px-2.5 py-1.5" : "px-3 py-2")} data-field={spec.short}>
      <dt className={cn(label, "flex items-center gap-1")}>
        <span className="truncate">{spec.label}</span>
        {d.hidden ? <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden /> : null}
      </dt>
      <dd className={cn("mt-0.5 break-words text-sm font-medium", value)}>
        {/* 15 — Lead Close Amount: ₹ numeric input when the caller allows editing */}
        {editableAmount ? (
          <span className="flex items-center gap-1.5">
            <IndianRupee className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="1"
              value={amountValue ?? ""}
              onChange={(e) => onAmountChange?.(e.target.value)}
              placeholder={d.empty ? "0" : String(amountValue ?? "").replace(/[^\d.]/g, "")}
              className={cn(
                "h-8 w-full rounded-md border px-2 text-sm font-semibold tabular-nums outline-none focus:ring-2",
                dark
                  ? "border-slate-700 bg-slate-800 text-slate-100 focus:ring-blue-500/40"
                  : "border-slate-300 bg-white text-slate-900 focus:ring-blue-500/30",
              )}
              aria-label="Lead Close Amount in rupees"
            />
          </span>
        ) : spec.kind === "link" && d.href ? (
          <a
            href={d.href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-full items-center gap-1 break-all text-blue-600 underline underline-offset-2"
          >
            <span className="break-all">{d.text.replace(/^https?:\/\//, "")}</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
          </a>
        ) : spec.kind === "phone" && phone ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono font-semibold">{d.text}</span>
            <a
              href={`tel:${phone}`}
              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[11px] font-bold text-blue-700"
            >
              <Phone className="h-3 w-3" aria-hidden /> Call
            </a>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(phone);
                  toast.success("Number copied");
                } catch {
                  toast.error("Copy is blocked by the browser");
                }
              }}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-bold text-slate-700"
            >
              <Copy className="h-3 w-3" aria-hidden /> Copy
            </button>
          </span>
        ) : spec.kind === "rating" && !d.empty ? (
          <span className="flex items-center gap-1">
            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden />
            {d.text}
          </span>
        ) : spec.kind === "money" && !d.empty ? (
          <span className="font-bold text-emerald-700">{d.text}</span>
        ) : spec.kind === "status" && !d.empty ? (
          <StatusBadge statusKey={String(rawStatus(lead))} label={d.text} dark={dark} />
        ) : (
          <span className={cn(d.empty && (dark ? "text-slate-500" : "text-slate-400"))}>
            {d.hidden ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-amber-600">
                <Lock className="h-3 w-3" aria-hidden /> Restricted
              </span>
            ) : (
              d.text
            )}
          </span>
        )}
      </dd>
    </div>
  );
}

/** Raw stored status key for the pill lookup (lead_status → pipeline_status → status). */
export function rawStatus(lead: Record<string, unknown>): string {
  for (const k of ["status", "lead_status", "leadStatus", "pipeline_status", "pipelineStatus"]) {
    const v = lead[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") return String(v);
  }
  return "";
}

/** Pill for any status value; falls back to a neutral chip for unknown values. */
export function StatusBadge({
  statusKey,
  label,
  dark = false,
  className,
}: {
  statusKey: string | null | undefined;
  label?: string;
  dark?: boolean;
  className?: string;
}) {
  const pill = statusPill(statusKey);
  const cls = pill
    ? dark
      ? pill.pillDark
      : pill.pill
    : dark
      ? "border-slate-700 bg-slate-800 text-slate-200"
      : "border-slate-200 bg-slate-50 text-slate-700";
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold",
        cls,
        className,
      )}
    >
      {label ?? pill?.label ?? String(statusKey ?? "—")}
    </span>
  );
}
