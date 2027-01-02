"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, Eye, EyeOff, GripVertical, Loader2, Save } from "lucide-react";
import { cn } from "@/lib/utils";
import { LEAD_15_FIELDS, statusLabel } from "@/lib/my-leads";
import {
  LEAD_FIELD_GROUPS,
  MY_LEADS_STYLES,
  OPEN_LEAD_THEMES,
  PROSPECT_INFO_FIELDS,
  groupLeadFields,
  myLeadsStyle,
  parseLeadFieldOrder,
  parseProspectInfoOrder,
  type LeadFieldGroup,
  type LeadFieldOrderItem,
  type OpenLeadThemeId,
  type ProspectFieldOrderItem,
} from "@/lib/my-leads-themes";
import { ThemedMyLeads, type ThemedLeadRow } from "@/components/agent/my-leads-themed";

/* Mock leads used ONLY by the Admin live previews — never sent anywhere. */
const MOCK_LEADS: ThemedLeadRow[] = [
  {
    id: 9001,
    lead_code: "LD-9001",
    city_keyword: "Nagpur",
    business_name: "Green Bowl Cafe",
    rating: 4.6,
    reviews_count: 128,
    competitor_reviews: 240,
    niche_category: "Restaurants",
    opens_at: "10 AM",
    phone: "9820011001",
    website_status: "No Website",
    website_url: "https://greenbowl.example",
    status_service: "Verified",
    call_status: "In Process",
    lead_status: "In Process",
    status: "IN_PROGRESS",
    lead_close_amount: "25000",
    nicheColor: "#f97316",
    callCount: 3,
    lastTouchedAt: new Date(Date.now() - 1000 * 60 * 40).toISOString(),
  },
  {
    id: 9002,
    lead_code: "LD-9002",
    city_keyword: "Indore",
    business_name: "ShineWheels Car Detailing",
    rating: 4.1,
    reviews_count: 64,
    competitor_reviews: 91,
    niche_category: "Local Services",
    opens_at: "9 AM",
    phone: "9820011002",
    website_status: "Has Website",
    website_url: "https://shinewheels.example",
    status_service: "Pending",
    call_status: "Call back",
    lead_status: "Call back",
    status: "CALLBACK",
    lead_close_amount: "18000",
    nicheColor: "#2563eb",
    callCount: 2,
    lastTouchedAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
  },
  {
    id: 9003,
    lead_code: "LD-9003",
    city_keyword: "Surat",
    business_name: "Coastal Spice Kitchen",
    rating: 3.8,
    reviews_count: 41,
    competitor_reviews: 55,
    niche_category: "Restaurants",
    opens_at: "11 AM",
    phone: "9820011003",
    website_status: "Broken",
    website_url: "",
    status_service: "Unverified",
    call_status: "No Response",
    lead_status: "No Response",
    status: "NO_RESPONSE",
    lead_close_amount: "",
    nicheColor: "#10b981",
    callCount: 1,
    lastTouchedAt: new Date(Date.now() - 1000 * 60 * 60 * 26).toISOString(),
  },
];

/* ------------------------------------------------------------------ */
/* 1) 25-style workspace picker with live interactive preview          */
/* ------------------------------------------------------------------ */

export function MyLeadsStylePicker({
  value,
  canEdit,
  busy,
  onSave,
}: {
  value: string;
  canEdit: boolean;
  busy: boolean;
  onSave: (next: string) => Promise<void>;
}) {
  const saved = MY_LEADS_STYLES.some((s) => s.value === value) ? value : "classic_split";
  const [selected, setSelected] = useState(saved);
  useEffect(() => setSelected(saved), [saved]);
  const dirty = selected !== saved;
  const style = myLeadsStyle(selected);

  return (
    <div className="space-y-3">
      <div className="grid max-h-[420px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" role="radiogroup" aria-label="My Leads layout style">
        {MY_LEADS_STYLES.map((s, i) => {
          const active = selected === s.value;
          const isSaved = saved === s.value;
          return (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!canEdit}
              onClick={() => setSelected(s.value)}
              className={cn(
                "rounded-xl border p-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
                active ? "border-blue-600 bg-blue-50 ring-2 ring-blue-500/30" : "border-slate-200 bg-white hover:border-blue-300",
              )}
            >
              <div className={cn("flex h-[58px] flex-col justify-between overflow-hidden rounded-lg border p-1.5", s.tokens.border, s.tokens.page)}>
                <div className="flex items-center gap-1">
                  <span className={cn("h-1.5 w-8 rounded-full", s.tokens.accent)} />
                  <span className={cn("h-1.5 w-5 rounded-full", s.tokens.dark ? "bg-white/30" : "bg-slate-300")} />
                </div>
                <div className="flex gap-1">
                  {[0, 1, 2].map((k) => (
                    <span key={k} className={cn("h-6 flex-1", s.tokens.radius, s.tokens.card)} />
                  ))}
                </div>
              </div>
              <p className="mt-1.5 flex items-center gap-1 text-[11px] font-bold leading-tight text-slate-900">
                <span className="text-slate-400">{i + 1}.</span>
                {s.label}
                {isSaved ? <Check className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden /> : null}
              </p>
              <p className="mt-0.5 text-[10px] leading-snug text-slate-500">{s.description}</p>
            </button>
          );
        })}
      </div>

      {/* live interactive preview — the very same renderer agents get */}
      <div className="rounded-xl border border-slate-200 bg-white p-2">
        <p className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
          <span>
            Live preview · {style.label}
            {dirty ? <span className="ml-2 text-amber-600">(unsaved)</span> : null}
          </span>
          <span className="font-medium normal-case tracking-normal">sample leads · all 15 fields</span>
        </p>
        <div className="max-h-[440px] overflow-y-auto rounded-xl">
          <ThemedMyLeads style={style} rows={MOCK_LEADS} preview />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canEdit || busy || !dirty}
          onClick={() => void onSave(selected)}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Save className="h-3.5 w-3.5" aria-hidden />}
          Save layout for all agents
        </button>
        {dirty && canEdit ? (
          <button type="button" onClick={() => setSelected(saved)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">
            Discard preview
          </button>
        ) : null}
        <span className="text-[11px] text-muted-foreground">
          Saved: <strong>{myLeadsStyle(saved).label}</strong> · agents pick the new style up within ~20s (no reload)
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2) Open Lead theme picker with live preview                         */
/* ------------------------------------------------------------------ */

export function OpenLeadThemePicker({
  value,
  canEdit,
  busy,
  onSave,
}: {
  value: string;
  canEdit: boolean;
  busy: boolean;
  onSave: (next: string) => Promise<void>;
}) {
  const savedId = (OPEN_LEAD_THEMES.some((t) => t.value === value) ? value : "card_stacked") as OpenLeadThemeId;
  const [selected, setSelected] = useState<OpenLeadThemeId>(savedId);
  useEffect(() => setSelected(savedId), [savedId]);
  const dirty = selected !== savedId;
  const theme = OPEN_LEAD_THEMES.find((t) => t.value === selected) ?? OPEN_LEAD_THEMES[4]!;

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5" role="radiogroup" aria-label="Open Lead theme">
        {OPEN_LEAD_THEMES.map((t) => {
          const active = selected === t.value;
          const isSaved = savedId === t.value;
          return (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!canEdit}
              onClick={() => setSelected(t.value)}
              className={cn(
                "rounded-xl border p-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
                active ? "border-blue-600 bg-blue-50 ring-2 ring-blue-500/30" : "border-slate-200 bg-white hover:border-blue-300",
              )}
            >
              <div className={cn("mb-1.5 h-12 overflow-hidden rounded-lg border p-1", t.border, t.surface)}>
                <div className="flex items-center gap-1">
                  <span className={cn("h-1.5 w-10 rounded-full", t.dark ? "bg-white/40" : "bg-slate-400")} />
                  <span className={cn("h-1.5 w-4 rounded-full", t.accent)} />
                </div>
                <div className={cn("mt-1 grid gap-1", t.twoColumn ? "grid-cols-2" : "grid-cols-3")}>
                  {[0, 1, 2, 3].map((k) => (
                    <span key={k} className={cn("h-3 rounded", t.panel)} />
                  ))}
                </div>
              </div>
              <p className="flex items-center gap-1 text-[11px] font-bold leading-tight text-slate-900">
                {t.label}
                {isSaved ? <Check className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden /> : null}
              </p>
              <p className="mt-0.5 text-[10px] leading-snug text-slate-500">{t.description}</p>
            </button>
          );
        })}
      </div>

      {/* live preview of the opened lead */}
      <div className="rounded-xl border border-slate-200 bg-white p-2">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
          Live preview · {theme.label}
          {dirty ? <span className="ml-2 text-amber-600">(unsaved)</span> : null}
        </p>
        <div className={cn("overflow-hidden rounded-xl p-3", theme.surface, theme.text)}>
          <div className={cn("flex flex-wrap items-start justify-between gap-2 border-b pb-2", theme.border)}>
            <div className="min-w-0">
              <p className="truncate text-base font-extrabold">Green Bowl Cafe</p>
              <p className={cn("text-[11px]", theme.muted)}>LD-9001 · Nagpur · {statusLabel("IN_PROGRESS")}</p>
            </div>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", theme.accent)}>In Process</span>
          </div>
          {theme.sectionNav ? (
            <div className={cn("mt-2 flex flex-wrap gap-1.5 border-b pb-2", theme.border)}>
              {["Info", "Status", "Notes", "History"].map((s, i) => (
                <span key={s} className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", i === 0 ? theme.accent : cn("border", theme.border, theme.muted))}>
                  {s}
                </span>
              ))}
            </div>
          ) : null}
          <div className={cn("mt-2 grid gap-2", theme.twoColumn ? "sm:grid-cols-2" : "grid-cols-1")}>
            <div className={cn("p-2", theme.radius, theme.panel, theme.dense && "p-1.5")}>
              <p className={cn("mb-1 text-[10px] font-bold uppercase tracking-wide", theme.muted)}>Lead information · 15 fields</p>
              <div className="grid grid-cols-2 gap-1">
                {["Lead Code", "City Keyword", "Gmap Link", "Business Name", "Rating", "Reviews", "Niche", "Opens at"].map((f) => (
                  <span key={f} className={cn("rounded border px-1.5 py-1 text-[10px] font-semibold", theme.border, theme.muted)}>
                    {f}
                  </span>
                ))}
              </div>
            </div>
            <div className={cn("p-2", theme.radius, theme.panel, theme.dense && "p-1.5")}>
              <p className={cn("mb-1 text-[10px] font-bold uppercase tracking-wide", theme.muted)}>Status update &amp; call notes</p>
              <div className="flex flex-wrap gap-1">
                {["Pending", "In Process", "Call back", "No Response"].map((s, i) => (
                  <span key={s} className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", i === 1 ? theme.accent : cn("border", theme.border))}>
                    {s}
                  </span>
                ))}
              </div>
              <div className={cn("mt-1.5 h-9 rounded", theme.panel)} />
              <div className={cn("mt-1.5 rounded py-1.5 text-center text-[10px] font-bold", theme.accent)}>Submit &amp; lock report</div>
            </div>
          </div>
          {theme.stickyBar ? (
            <div className={cn("mt-2 flex gap-2 rounded-xl border p-1.5", theme.border, theme.panel)}>
              <span className={cn("flex-1 rounded-lg py-1.5 text-center text-[10px] font-bold", theme.accent)}>Call now</span>
              <span className={cn("flex-1 rounded-lg border py-1.5 text-center text-[10px] font-bold", theme.border)}>WhatsApp</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canEdit || busy || !dirty}
          onClick={() => void onSave(selected)}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Save className="h-3.5 w-3.5" aria-hidden />}
          Save Open Lead theme
        </button>
        {dirty && canEdit ? (
          <button type="button" onClick={() => setSelected(savedId)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">
            Discard
          </button>
        ) : null}
        <span className="text-[11px] text-muted-foreground">
          Saved: <strong>{(OPEN_LEAD_THEMES.find((t) => t.value === savedId) ?? OPEN_LEAD_THEMES[4]!).label}</strong> · applied whenever an agent opens any lead
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3) Lead Field Order & Grouping Builder (tree / hierarchy)           */
/* ------------------------------------------------------------------ */

const FIELD_META = new Map(LEAD_15_FIELDS.map((f) => [f.id, f]));

export function LeadFieldOrderBuilder({
  value,
  canEdit,
  busy,
  onSave,
}: {
  value: string;
  canEdit: boolean;
  busy: boolean;
  onSave: (next: string) => Promise<void>;
}) {
  const saved = useMemo(() => JSON.stringify(parseLeadFieldOrder(value)), [value]);
  const [order, setOrder] = useState<LeadFieldOrderItem[]>(() => parseLeadFieldOrder(value));
  const [collapsed, setCollapsed] = useState<Set<LeadFieldGroup>>(new Set());
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  useEffect(() => setOrder(parseLeadFieldOrder(value)), [value]);

  const dirty = JSON.stringify(order) !== saved;

  function move(index: number, dir: -1 | 1) {
    const next = index + dir;
    if (next < 0 || next >= order.length) return;
    const copy = [...order];
    [copy[index], copy[next]] = [copy[next]!, copy[index]!];
    setOrder(copy);
  }
  function toggleVisible(index: number) {
    setOrder(order.map((it, i) => (i === index ? { ...it, visible: !it.visible } : it)));
  }
  function setGroup(index: number, group: LeadFieldGroup) {
    setOrder(order.map((it, i) => (i === index ? { ...it, group } : it)));
  }
  function dropAt(index: number) {
    if (dragIndex === null || dragIndex === index) return;
    const copy = [...order];
    const [moved] = copy.splice(dragIndex, 1);
    copy.splice(index, 0, moved!);
    setOrder(copy);
    setDragIndex(null);
  }

  // Show each item under its group, but keep the global order positions.
  const indexed = order.map((item, index) => ({ item, index }));
  const sections = LEAD_FIELD_GROUPS.map((group) => ({
    group,
    entries: indexed.filter((e) => e.item.group === group),
  }));
  const visibleCount = order.filter((o) => o.visible).length;
  const preview = groupLeadFields(order);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[1fr_320px]">
        <div className="space-y-2">
          {sections.map(({ group, entries }) => {
            const isCollapsed = collapsed.has(group);
            return (
              <div key={group} className="rounded-xl border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((cur) => {
                      const next = new Set(cur);
                      if (next.has(group)) next.delete(group);
                      else next.add(group);
                      return next;
                    })
                  }
                  className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-2 text-left"
                  aria-expanded={!isCollapsed}
                >
                  <span className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <span className="text-slate-400">{isCollapsed ? "▸" : "▾"}</span>
                    {group}
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                      {entries.filter((e) => e.item.visible).length}/{entries.length}
                    </span>
                  </span>
                  <span className="text-[10px] text-muted-foreground">{isCollapsed ? "expand" : "collapse"}</span>
                </button>
                {isCollapsed ? null : (
                  <ul className="divide-y divide-slate-100">
                    {entries.length === 0 ? (
                      <li className="px-3 py-2 text-[11px] text-muted-foreground">No fields in this group.</li>
                    ) : null}
                    {entries.map(({ item, index }) => {
                      const meta = FIELD_META.get(item.id);
                      return (
                        <li
                          key={item.id}
                          draggable={canEdit}
                          onDragStart={() => setDragIndex(index)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => dropAt(index)}
                          onDragEnd={() => setDragIndex(null)}
                          className={cn(
                            "flex flex-wrap items-center gap-2 px-2.5 py-1.5",
                            dragIndex === index && "bg-blue-50",
                            !item.visible && "opacity-55",
                          )}
                        >
                          <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-300" aria-hidden />
                          <span className="w-6 shrink-0 text-center text-[10px] font-bold text-slate-400">{index + 1}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-slate-800">{meta?.label ?? `Field ${item.id}`}</span>
                            <span className="block truncate text-[10px] text-slate-400">{meta?.short ?? ""}</span>
                          </span>
                          <select
                            value={item.group}
                            disabled={!canEdit}
                            onChange={(e) => setGroup(index, e.target.value as LeadFieldGroup)}
                            className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-semibold text-slate-700"
                            aria-label={`Group for ${meta?.label ?? item.id}`}
                          >
                            {LEAD_FIELD_GROUPS.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!canEdit || index === 0}
                            onClick={() => move(index, -1)}
                            className="rounded-md border border-slate-200 p-1 text-slate-600 disabled:opacity-30"
                            aria-label={`Move ${meta?.label ?? "field"} up`}
                          >
                            <ArrowUp className="h-3 w-3" aria-hidden />
                          </button>
                          <button
                            type="button"
                            disabled={!canEdit || index === order.length - 1}
                            onClick={() => move(index, 1)}
                            className="rounded-md border border-slate-200 p-1 text-slate-600 disabled:opacity-30"
                            aria-label={`Move ${meta?.label ?? "field"} down`}
                          >
                            <ArrowDown className="h-3 w-3" aria-hidden />
                          </button>
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => toggleVisible(index)}
                            aria-pressed={item.visible}
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-bold",
                              item.visible
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-slate-200 bg-slate-50 text-slate-500",
                            )}
                          >
                            {item.visible ? <Eye className="h-3 w-3" aria-hidden /> : <EyeOff className="h-3 w-3" aria-hidden />}
                            {item.visible ? "Visible" : "Hidden"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>

        {/* live preview of the resulting Open Lead order */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Open Lead preview</p>
          <div className="space-y-2">
            {preview.length === 0 ? <p className="text-[11px] text-muted-foreground">Every field is hidden — turn at least one back on.</p> : null}
            {preview.map((sec, i) => (
              <section key={`${sec.group}-${i}`} className="rounded-lg border border-slate-200 bg-white p-2">
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">{sec.group}</p>
                <ol className="space-y-1">
                  {sec.items.map((it) => (
                    <li key={it.id} className="flex items-center gap-1.5 text-[11px] text-slate-700">
                      <span className="w-4 text-right text-[10px] font-bold text-slate-400">{it.id}</span>
                      <span className="truncate">{FIELD_META.get(it.id)?.label ?? `Field ${it.id}`}</span>
                      <span className="ml-auto text-[10px] text-slate-400">—</span>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canEdit || busy || !dirty}
          onClick={() => void onSave(JSON.stringify(order))}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Save className="h-3.5 w-3.5" aria-hidden />}
          Save field order &amp; grouping
        </button>
        {dirty && canEdit ? (
          <button type="button" onClick={() => setOrder(parseLeadFieldOrder(value))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">
            Discard changes
          </button>
        ) : null}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => setOrder(parseLeadFieldOrder(""))}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40"
        >
          Reset to default
        </button>
        <span className="text-[11px] text-muted-foreground">
          {visibleCount} of 15 fields visible · agents see this exact order and grouping in <strong>Open Lead</strong>
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 4) Prospect info order builder (17 fields, drag + ↑/↓ + visible)     */
/* ------------------------------------------------------------------ */

const PROSPECT_META = new Map(PROSPECT_INFO_FIELDS.map((f) => [f.id, f]));

export function ProspectInfoOrderBuilder({
  value,
  canEdit,
  busy,
  onSave,
}: {
  value: string;
  canEdit: boolean;
  busy: boolean;
  onSave: (next: string) => Promise<void>;
}) {
  const saved = useMemo(() => JSON.stringify(parseProspectInfoOrder(value)), [value]);
  const [order, setOrder] = useState<ProspectFieldOrderItem[]>(() => parseProspectInfoOrder(value));
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  useEffect(() => setOrder(parseProspectInfoOrder(value)), [value]);

  const dirty = JSON.stringify(order) !== saved;

  function move(index: number, dir: -1 | 1) {
    const next = index + dir;
    if (next < 0 || next >= order.length) return;
    const copy = [...order];
    [copy[index], copy[next]] = [copy[next]!, copy[index]!];
    setOrder(copy);
  }
  function toggleVisible(index: number) {
    setOrder(order.map((it, i) => (i === index ? { ...it, visible: !it.visible } : it)));
  }
  function dropAt(index: number) {
    if (dragIndex === null || dragIndex === index) return;
    const copy = [...order];
    const [moved] = copy.splice(dragIndex, 1);
    copy.splice(index, 0, moved!);
    setOrder(copy);
    setDragIndex(null);
  }

  const visibleCount = order.filter((o) => o.visible).length;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[1fr_320px]">
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {order.map((item, index) => {
            const meta = PROSPECT_META.get(item.id);
            if (!meta) return null;
            return (
              <li
                key={`prospect-${item.id}`}
                draggable={canEdit}
                onDragStart={() => setDragIndex(index)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => dropAt(index)}
                onDragEnd={() => setDragIndex(null)}
                className={cn(
                  "flex flex-wrap items-center gap-2 px-2.5 py-1.5",
                  dragIndex === index && "bg-blue-50",
                  !item.visible && "opacity-55",
                )}
              >
                <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-300" aria-hidden />
                <span className="w-6 shrink-0 text-center text-[10px] font-bold text-slate-400">{index + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-slate-800">{meta.label}</span>
                  <span className="block truncate text-[10px] text-slate-400">policy: {meta.policyKey}</span>
                </span>
                <button
                  type="button"
                  disabled={!canEdit || index === 0}
                  onClick={() => move(index, -1)}
                  className="rounded-md border border-slate-200 p-1 text-slate-600 disabled:opacity-30"
                  aria-label={`Move ${meta.label} up`}
                >
                  <ArrowUp className="h-3 w-3" aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={!canEdit || index === order.length - 1}
                  onClick={() => move(index, 1)}
                  className="rounded-md border border-slate-200 p-1 text-slate-600 disabled:opacity-30"
                  aria-label={`Move ${meta.label} down`}
                >
                  <ArrowDown className="h-3 w-3" aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleVisible(index)}
                  aria-pressed={item.visible}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-bold",
                    item.visible
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-slate-200 bg-slate-50 text-slate-500",
                  )}
                >
                  {item.visible ? <Eye className="h-3 w-3" aria-hidden /> : <EyeOff className="h-3 w-3" aria-hidden />}
                  {item.visible ? "Visible" : "Hidden"}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Prospect info preview</p>
          <div className="rounded-lg border border-slate-200 bg-white p-2">
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Prospect info</p>
            <div className="grid grid-cols-2 gap-1.5">
              {order
                .filter((o) => o.visible)
                .map((o) => (
                  <span
                    key={`pv-${o.id}`}
                    className="truncate rounded-md border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10px] font-semibold text-slate-700"
                  >
                    {PROSPECT_META.get(o.id)?.label ?? `Field ${o.id}`}
                  </span>
                ))}
            </div>
            {visibleCount === 0 ? <p className="text-[11px] text-muted-foreground">Every Prospect info field is hidden.</p> : null}
          </div>
          <p className="mt-1.5 text-[10px] text-muted-foreground">
            Rendered in <code className="rounded bg-slate-200 px-0.5">Open Lead → Prospect info</code> in exactly this order.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canEdit || busy || !dirty}
          onClick={() => void onSave(JSON.stringify(order))}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Save className="h-3.5 w-3.5" aria-hidden />}
          Save Prospect info order
        </button>
        {dirty && canEdit ? (
          <button type="button" onClick={() => setOrder(parseProspectInfoOrder(value))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">
            Discard changes
          </button>
        ) : null}
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => setOrder(parseProspectInfoOrder(""))}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40"
        >
          Reset to default
        </button>
        <span className="text-[11px] text-muted-foreground">
          {visibleCount} of {PROSPECT_INFO_FIELDS.length} Prospect info fields visible
        </span>
      </div>
    </div>
  );
}
