"use client";

import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { AGENT_LEADS_LAYOUT_STYLES, type AgentLeadsLayoutStyle } from "@/lib/my-leads";

/**
 * Admin Control Panel → "My Leads Layout & Theme".
 *
 * One global choice persisted in Supabase `system_settings`
 * (`agent_leads_layout_style`). Every card carries a miniature of the real
 * design, and the panel below it is a live preview of exactly what agents get
 * — both update the moment the Admin picks a style (agents pick it up through
 * the feature-flag poll, ~20s, no reload).
 */
export function MyLeadsLayoutPicker({
  value,
  canEdit,
  busy,
  onChange,
}: {
  value: string;
  canEdit: boolean;
  busy: boolean;
  onChange: (next: AgentLeadsLayoutStyle) => void;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="My Leads layout style">
      {AGENT_LEADS_LAYOUT_STYLES.map((style) => {
        const active = value === style.value;
        return (
          <button
            key={style.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={!canEdit || busy}
            onClick={() => {
              if (!active) onChange(style.value);
            }}
            className={cn(
              "group relative rounded-xl border p-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
              active ? "border-blue-600 bg-blue-50 ring-2 ring-blue-500/30" : "border-slate-200 bg-white hover:border-blue-300",
            )}
          >
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
              <LayoutThumb value={style.value} />
            </div>
            <p className="mt-1.5 flex items-center gap-1 text-[11px] font-bold leading-tight text-slate-900">
              {style.label}
              {active ? <Check className="h-3 w-3 shrink-0 text-blue-600" aria-hidden /> : null}
            </p>
            <p className="mt-0.5 text-[10px] leading-snug text-slate-500">{style.description}</p>
          </button>
        );
      })}
    </div>
  );
}

/** Tiny wireframe of one layout style (pure CSS, no images). */
function LayoutThumb({ value }: { value: string }) {
  const bar = "rounded-full bg-slate-300";
  const card = "rounded-[3px] border border-slate-200 bg-white";
  const dark = value === "dark_midnight";
  const wrap = cn("flex h-[68px] w-full gap-1 p-1.5", dark && "bg-slate-900");

  if (value === "classic_split" || value === "dark_midnight") {
    return (
      <div className={wrap}>
        <div className="flex w-2/5 flex-col gap-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn("h-1/3 rounded-[3px] border", dark ? "border-slate-700 bg-slate-800" : "border-slate-200 bg-white")} />
          ))}
        </div>
        <div className={cn("flex-1 rounded-[3px] border p-1", dark ? "border-slate-700 bg-slate-800" : "border-slate-200 bg-white")}>
          <div className={cn("h-1.5 w-2/3 rounded-full", dark ? "bg-slate-600" : "bg-slate-300")} />
          <div className="mt-1 grid grid-cols-2 gap-1">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={cn("h-2 rounded-[2px]", dark ? "bg-slate-700" : "bg-slate-100")} />
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (value === "compact_table") {
    return (
      <div className={cn(wrap, "flex-col gap-[3px]")}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex gap-1">
            {[0, 1, 2, 3].map((j) => (
              <div key={j} className={cn("h-2 flex-1 rounded-[2px]", j === 0 ? "bg-slate-400" : "bg-slate-200")} />
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (value === "focus_dialer") {
    return (
      <div className={cn(wrap, "flex-col items-center justify-center gap-1")}>
        <div className={cn("h-1.5 w-1/2", bar)} />
        <div className="h-5 w-5 rounded-full bg-blue-600" />
        <div className="flex gap-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn("h-2 w-6 rounded-full", i === 1 ? "bg-blue-400" : "bg-slate-200")} />
          ))}
        </div>
      </div>
    );
  }
  if (value === "kanban_pipeline") {
    return (
      <div className={cn(wrap, "gap-1")}>
        {[0, 1, 2, 3].map((c) => (
          <div key={c} className="flex flex-1 flex-col gap-1 rounded-[3px] bg-slate-100 p-1">
            <div className="h-1 w-2/3 rounded-full bg-slate-400" />
            {Array.from({ length: c % 2 === 0 ? 2 : 1 }).map((_, i) => (
              <div key={i} className={cn(card, "h-2.5")} />
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (value === "modern_cards") {
    return (
      <div className={cn(wrap, "grid grid-cols-2 gap-1")}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={cn(card, "p-1")}>
            <div className="h-1 w-3/4 rounded-full bg-slate-400" />
            <div className="mt-1 h-1 w-1/2 rounded-full bg-slate-200" />
          </div>
        ))}
      </div>
    );
  }
  if (value === "mobile_bottom_sheet") {
    return (
      <div className={cn(wrap, "flex-col justify-between gap-1")}>
        <div className="space-y-1">
          {[0, 1].map((i) => (
            <div key={i} className={cn(card, "p-1")}>
              <div className="h-1 w-2/3 rounded-full bg-slate-400" />
              <div className="mt-1 h-1 w-1/3 rounded-full bg-slate-200" />
            </div>
          ))}
        </div>
        <div className="flex gap-1">
          <div className="h-3 flex-1 rounded-full bg-blue-600" />
          <div className="h-3 flex-1 rounded-full bg-emerald-400" />
          <div className="h-3 flex-1 rounded-full bg-slate-300" />
        </div>
      </div>
    );
  }
  // minimal_glass
  return (
    <div className={cn(wrap, "grid grid-cols-2 gap-1 bg-gradient-to-br from-slate-100 to-blue-50")}>
      {[0, 1].map((i) => (
        <div key={i} className="rounded-[5px] border border-white bg-white/60 p-1 backdrop-blur">
          <div className="h-1 w-2/3 rounded-full bg-slate-400" />
          <div className="mt-1 grid grid-cols-2 gap-[2px]">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="h-1 rounded-[1px] bg-slate-200" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Live preview of the selected style at ~1:1 scale (what agents will see). */
export function MyLeadsLayoutPreview({ value, saving }: { value: string; saving?: boolean }) {
  const style = AGENT_LEADS_LAYOUT_STYLES.find((s) => s.value === value);
  const dark = value === "dark_midnight";
  const glass = value === "minimal_glass";
  const card = dark
    ? "border-slate-700 bg-slate-800"
    : glass
      ? "border-white/70 bg-white/70 backdrop-blur"
      : "border-slate-200 bg-white";

  const lead = (i: number) => (
    <div key={i} className={cn("rounded-lg border p-2", card)}>
      <div className="flex items-center justify-between gap-2">
        <p className={cn("truncate text-[11px] font-bold", dark ? "text-slate-100" : "text-slate-900")}>Green Bowl Cafe #{i + 1}</p>
        <span className="rounded-full border border-blue-200 bg-blue-50 px-1.5 text-[9px] font-bold text-blue-700">In Process</span>
      </div>
      <p className={cn("text-[9px]", dark ? "text-slate-400" : "text-slate-500")}>LD-9001{i} · Nagpur · ★ 4.6</p>
    </div>
  );

  return (
    <div
      className={cn(
        "rounded-xl border p-2",
        dark ? "border-slate-800 bg-slate-950" : glass ? "border-white/70 bg-gradient-to-br from-slate-50 to-blue-50" : "border-slate-200 bg-slate-50",
      )}
    >
      <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
        Live agent preview
        {saving ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
      </p>
      {value === "classic_split" || value === "dark_midnight" ? (
        <div className="grid grid-cols-[110px_1fr] gap-2">
          <div className="space-y-1.5">{lead(0)}</div>
          <div className={cn("rounded-lg border p-2", card)}>
            <p className={cn("text-[11px] font-bold", dark ? "text-slate-100" : "text-slate-900")}>Green Bowl Cafe</p>
            <div className="mt-1.5 grid grid-cols-2 gap-1">
              {["Lead #", "City", "Gmap", "Rating", "Reviews", "Niche", "Opens", "Mobile", "Website", "Lead status"].map((l) => (
                <span
                  key={l}
                  className={cn(
                    "rounded border px-1 py-0.5 text-[8px] font-semibold",
                    dark ? "border-slate-700 bg-slate-900 text-slate-300" : "border-slate-200 bg-slate-50 text-slate-600",
                  )}
                >
                  {l} · —
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : value === "compact_table" ? (
        <div className={cn("overflow-hidden rounded-lg border", card)}>
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn("grid grid-cols-4 gap-2 px-2 py-1 text-[9px]", i > 0 && (dark ? "border-t border-slate-700" : "border-t border-slate-100"))}>
              <span className="truncate font-bold">Green Bowl #{i + 1}</span>
              <span className="text-slate-500">Nagpur</span>
              <span className="text-slate-500">★ 4.6</span>
              <span className="text-slate-500">₹25,000</span>
            </div>
          ))}
        </div>
      ) : value === "focus_dialer" ? (
        <div className={cn("rounded-lg border p-3 text-center", card)}>
          <p className="text-[9px] font-bold uppercase tracking-wide text-blue-600">Lead 1 / 20</p>
          <p className={cn("mt-0.5 text-sm font-extrabold", dark ? "text-slate-100" : "text-slate-900")}>Green Bowl Cafe</p>
          <div className="mt-2 flex justify-center gap-2">
            <span className="rounded-lg bg-blue-600 px-3 py-1 text-[10px] font-bold text-white">Call now</span>
            <span className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1 text-[10px] font-bold text-emerald-700">WhatsApp</span>
          </div>
          <p className="mt-2 text-[9px] text-slate-500">Status · Call notes · ₹ Lead Close Amount · Next lead →</p>
        </div>
      ) : value === "kanban_pipeline" ? (
        <div className="grid grid-cols-4 gap-1.5">
          {["Pending", "In Process", "Call back", "Payment"].map((c, i) => (
            <div key={c} className={cn("rounded-lg border p-1.5", card)}>
              <p className="text-[8px] font-bold">{c}</p>
              {i < 2 ? <div className={cn("mt-1 rounded border p-1 text-[8px]", card)}>Green Bowl</div> : null}
            </div>
          ))}
        </div>
      ) : value === "modern_cards" ? (
        <div className="grid grid-cols-2 gap-2">{[0, 1].map((i) => lead(i))}</div>
      ) : value === "mobile_bottom_sheet" ? (
        <div className="space-y-2">
          {lead(0)}
          <div className="flex gap-1.5">
            <span className="flex-1 rounded-lg bg-blue-600 px-2 py-1.5 text-center text-[10px] font-bold text-white">Call</span>
            <span className="flex-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-center text-[10px] font-bold text-emerald-700">WhatsApp</span>
            <span className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-[10px] font-bold text-slate-700">Status</span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className={cn("rounded-xl border p-2 backdrop-blur", card)}>
              <p className="text-[11px] font-extrabold text-slate-900">Green Bowl Cafe #{i + 1}</p>
              <div className="mt-1 grid grid-cols-3 gap-1">
                {["Lead #", "City", "Mobile", "Website", "Reviews", "₹"].map((l) => (
                  <span key={l} className="rounded border border-slate-200/70 bg-white/60 px-1 py-0.5 text-[8px] font-semibold text-slate-600">
                    {l}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="mt-1.5 text-[10px] text-muted-foreground">
        <span className="font-semibold">{style?.label ?? "Classic Split Desk"}</span> — {style?.description}
      </p>
    </div>
  );
}
