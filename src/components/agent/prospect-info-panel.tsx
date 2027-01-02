"use client";

import { ExternalLink, Lock, Star } from "lucide-react";
import { cn, timeAgo } from "@/lib/utils";
import { formatInr } from "@/lib/my-leads";
import {
  DEFAULT_PROSPECT_INFO_ORDER,
  PROSPECT_INFO_FIELDS,
  parseProspectInfoOrder,
  type ProspectFieldOrderItem,
  type ProspectFieldSpec,
} from "@/lib/my-leads-themes";

/**
 * `Open Lead` -> **Prospect info**, rendered STRICTLY in the Admin's saved order
 * (`system_settings.agent_prospect_info_order`, edited by the drag-and-drop
 * Lead Field Order & Prospect Info Builder).
 *
 * Safety guarantees:
 *  - all 17 fields are keyed by their stable numeric id, so a stale, partial or
 *    duplicated stored order can never produce duplicate React keys,
 *  - hidden fields (Admin Visible/Hidden toggle OR the Role Field Visibility
 *    matrix) are skipped, never rendered as broken rows,
 *  - every optional value falls back to "—".
 */
export function ProspectInfoGrid({
  lead,
  fieldPolicy,
  order,
  dark = false,
  className,
}: {
  lead: Record<string, unknown>;
  fieldPolicy?: Record<string, string>;
  order?: ProspectFieldOrderItem[];
  dark?: boolean;
  className?: string;
}) {
  // Tolerant: parseProspectInfoOrder always returns the full 17 unique ids.
  const ordered = order && order.length ? parseProspectInfoOrder(JSON.stringify(order)) : DEFAULT_PROSPECT_INFO_ORDER;
  const byId = new Map(PROSPECT_INFO_FIELDS.map((f) => [f.id, f]));

  const items = ordered
    .filter((o) => o.visible)
    .map((o) => byId.get(o.id))
    .filter((f): f is ProspectFieldSpec => Boolean(f))
    .map((spec) => ({ spec, value: readValue(lead, spec), hidden: isHidden(spec, fieldPolicy), masked: isMasked(spec, fieldPolicy) }))
    .filter((x) => !x.hidden);

  if (items.length === 0) {
    return (
      <p className={cn("mt-2 text-xs", dark ? "text-slate-400" : "text-muted-foreground", className)}>
        No Prospect info fields are visible for your role.
      </p>
    );
  }

  return (
    <dl className={cn("mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3", className)}>
      {items.map(({ spec, value, masked }) => (
        <ProspectCell key={spec.id} spec={spec} value={value} masked={masked} dark={dark} />
      ))}
    </dl>
  );
}

/** Reads the display value for one Prospect info field (never throws). */
function readValue(lead: Record<string, unknown>, spec: ProspectFieldSpec): string | null {
  const pick = (...keys: string[]): string | null => {
    for (const k of keys) {
      const v = lead[k];
      if (v !== null && v !== undefined && String(v).trim() !== "") return String(v).trim();
    }
    return null;
  };
  switch (spec.id) {
    case 1:
      return pick("category_name", "niche_category", "nicheName", "niche");
    case 2:
      return pick("call_status", "callStatus", "call_outcome", "callOutcome");
    case 3:
      return pick("status", "lead_status", "pipeline_status");
    case 4:
      return pick("phone", "mobile_no");
    case 5:
      return pick("phone_normalized", "phoneNormalized", "phone");
    case 6:
      return pick("gmap_link", "gmapLink");
    case 7:
      return pick("website_url", "websiteUrl", "website");
    case 8:
      return pick("contact_name", "contactName");
    case 9:
      return pick("assigned_at", "assignedAt");
    case 10:
      return pick("rating");
    case 11:
      return pick("reviews_count", "reviewsCount", "reviews");
    case 12: {
      const name = pick("competitor_name", "competitorName");
      const count = pick("competitor_reviews", "competitorReviews");
      if (count && name) return `${count}`;
      return count ?? name;
    }
    case 13:
      return pick("city_keyword", "cityKeyword", "city");
    case 14:
      return pick("opens_at", "opensAt");
    case 15:
      return pick("website_status", "websiteStatus");
    case 16:
      return pick("service_status", "statusService", "status_service");
    case 17:
      return pick("lead_close_amount", "deal_amount", "dealAmount", "leadCloseAmount");
    default:
      return null;
  }
}

function isHidden(spec: ProspectFieldSpec, policy?: Record<string, string>): boolean {
  if (!policy) return false;
  return policy[spec.policyKey] === "HIDDEN";
}

function isMasked(spec: ProspectFieldSpec, policy?: Record<string, string>): boolean {
  if (!policy) return false;
  return policy[spec.policyKey] === "MASKED";
}

function ProspectCell({
  spec,
  value,
  masked,
  dark,
}: {
  spec: ProspectFieldSpec;
  value: string | null;
  masked: boolean;
  dark: boolean;
}) {
  const empty = value === null || value === "";
  const base = dark ? "border-slate-700 bg-slate-800/70" : "border-slate-200 bg-slate-50";
  const labelCls = dark ? "text-slate-400" : "text-slate-500";

  /* ---- rating / reviews / competitor tiles (the old Google-signal cards) ---- */
  if (spec.kind === "rating") {
    const n = Number(value ?? 0);
    return (
      <div key={spec.id} className={cn("rounded-lg p-2 text-center", dark ? "bg-amber-500/15" : "bg-amber-50")}>
        <dt className={cn("flex items-center justify-center gap-1 text-[10px] font-semibold", dark ? "text-amber-300" : "text-amber-700")}>
          <Star className="h-3 w-3 fill-amber-500 text-amber-500" aria-hidden /> {spec.label}
        </dt>
        <dd className={cn("text-lg font-bold", dark ? "text-amber-200" : "text-amber-700")}>
          {empty ? "—" : Number.isFinite(n) ? n.toFixed(1) : value}
        </dd>
      </div>
    );
  }
  if (spec.kind === "tile") {
    const isCompetitor = spec.id === 12;
    const compName = isCompetitor ? null : null;
    const tone = isCompetitor
      ? dark
        ? "bg-rose-500/15 text-rose-300"
        : "bg-rose-50 text-rose-700"
      : dark
        ? "bg-blue-500/15 text-blue-300"
        : "bg-blue-50 text-blue-700";
    return (
      <div key={spec.id} className={cn("rounded-lg p-2 text-center", tone)}>
        <dt className="truncate text-[10px] font-semibold">{compName ?? spec.label}</dt>
        <dd className="text-lg font-bold">{empty ? "—" : value}</dd>
      </div>
    );
  }

  return (
    <div key={spec.id} className={cn("min-w-0 rounded-lg border px-2 py-1.5", base)}>
      <dt className={cn("truncate text-[10px] font-bold uppercase tracking-wide", labelCls)}>{spec.label}</dt>
      <dd className={cn("mt-0.5 truncate text-xs font-semibold", dark ? "text-slate-100" : "text-slate-900")}>
        {masked ? (
          <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1 font-mono text-[11px] font-semibold text-amber-700">
            <Lock className="h-2.5 w-2.5" aria-hidden /> {value ?? "••••"}
          </span>
        ) : empty ? (
          <span className={dark ? "text-slate-500" : "text-slate-400"}>—</span>
        ) : spec.kind === "link" ? (
          <a
            href={/^https?:\/\//i.test(value!) ? value! : `https://${value!}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-full items-center gap-1 truncate text-blue-600 underline decoration-dotted"
          >
            <span className="truncate">{value!.replace(/^https?:\/\//, "")}</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
          </a>
        ) : spec.kind === "money" ? (
          <span className="font-bold text-emerald-700">{formatInr(value) ?? value}</span>
        ) : spec.kind === "time" ? (
          <span>{timeAgo(value)}</span>
        ) : spec.kind === "phone" ? (
          <a href={`tel:${value}`} className="font-mono font-semibold text-blue-700 underline decoration-dotted">
            {value}
          </a>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}
