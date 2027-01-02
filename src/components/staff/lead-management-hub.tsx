"use client";

import { useCallback, useEffect, useState } from "react";
import { Kanban, FlaskConical, Table2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { LeadSheet } from "@/components/agent/lead-sheet";
import { ResearchWorkspace } from "@/components/staff/research-workspace";
import { LeadPipeline } from "@/components/staff/lead-pipeline";
import { PipelineBoard } from "@/components/staff/pipeline-board";
import { PipelineViewSwitch } from "@/components/staff/pipeline-view-switch";
import { keepAliveStyle, useKeepAlive } from "@/lib/use-keep-alive";

export type LeadHubTab = "research" | "sheet" | "pipeline";

export type LeadHubTabDef = { key: LeadHubTab; label: string; hint: string };

const TAB_META: Record<LeadHubTab, { label: string; hint: string; icon: typeof Table2 }> = {
  research: { label: "Research & Assign to SYS", hint: "Staging, verification & assignment", icon: FlaskConical },
  sheet: { label: "Lead Sheet", hint: "Master lead spreadsheet", icon: Table2 },
  pipeline: { label: "Lead Pipeline", hint: "Kanban board & data table", icon: Kanban },
};

/**
 * Lead Management — a 3-tab hub that replaces the standalone sidebar links for
 * Research & Assign to SYS, the Lead Sheet and the Lead Pipeline.
 *
 * Each tab renders the EXACT existing module untouched (same components, same
 * fetches, same filters/actions); the hub only adds the tab bar on top. Which
 * tabs exist is decided on the SERVER from the Role Menu & Route Visibility
 * Matrix, and the active tab lives in `?tab=research|sheet|pipeline` so a
 * refresh or a bookmark lands on the same tab.
 */
export function LeadManagementHub({
  role,
  viewer,
  tabs,
  initialTab,
  initialView = "board",
}: {
  role: string;
  viewer: { id: string; role: string };
  /** Only the tabs this role may open, already ordered. */
  tabs: LeadHubTabDef[];
  initialTab: LeadHubTab;
  initialView?: "board" | "table";
}) {
  const [tab, setTab] = useState<LeadHubTab>(
    tabs.some((t) => t.key === initialTab) ? initialTab : (tabs[0]?.key ?? "sheet"),
  );
  // Keep-alive: visited tabs stay mounted so switching back is instant.
  const { isVisited, markVisited } = useKeepAlive<LeadHubTab>(tab);
  useEffect(() => {
    markVisited(tab);
  }, [tab, markVisited]);
  const [view, setView] = useState<"board" | "table">(initialView);

  /** Mirrors the active tab (+ pipeline view) into the URL without navigating. */
  const syncUrl = useCallback((nextTab: LeadHubTab, nextView: "board" | "table") => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      if (nextTab === "pipeline") url.searchParams.set("view", nextView);
      else url.searchParams.delete("view");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* history unavailable — the tab still switches in memory */
    }
  }, []);

  function changeTab(next: LeadHubTab) {
    if (!tabs.some((t) => t.key === next)) return;
    setTab(next);
    syncUrl(next, view);
  }

  function changeView(next: "board" | "table") {
    setView(next);
    syncUrl("pipeline", next);
  }

  // Client-side deep links (e.g. navigating to /lead-sheet?tab=pipeline from
  // another page) — the server already resolved the first paint.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    const v = sp.get("view");
    if (t === "research" || t === "sheet" || t === "pipeline") {
      if (tabs.some((x) => x.key === t)) setTab(t);
    }
    if (v === "table" || v === "board" || v === "kanban") setView(v === "table" ? "table" : "board");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hub reachable but no tab granted for this role — explain instead of a blank page.
  if (tabs.length === 0) {
    return (
      <div className="space-y-3 p-3 sm:p-4 lg:p-6">
        <div className="px-0.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Lead Management</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-bold">No Lead Management tab is enabled for your role</p>
          <p className="mt-1 text-xs">
            Ask an Administrator to grant at least one of <strong>Research &amp; Assign to SYS</strong>,{" "}
            <strong>Lead Sheet</strong> or <strong>Lead Pipeline</strong> in Admin Control Panel → User Features →
            Role Menu &amp; Route Visibility Matrix.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-3 sm:p-4 lg:p-6">
      {/* Slim hub header + tab bar */}
      <div className="px-0.5">
        <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Lead Management</p>
        <p className="text-[11px] text-muted-foreground">
          {tabs.map((t) => TAB_META[t.key].label).join(" · ")}
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Lead Management sections"
        className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:grid sm:gap-2 sm:overflow-visible"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, tabs.length)}, minmax(0, 1fr))` }}
      >
        {tabs.map((t) => {
          const meta = TAB_META[t.key];
          const Icon = meta.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`lead-tab-${t.key}`}
              aria-selected={active}
              aria-controls={`lead-tabpanel-${t.key}`}
              onClick={() => changeTab(t.key)}
              className={cn(
                "flex shrink-0 flex-col gap-0.5 rounded-xl border px-3 py-2 text-left transition-colors sm:shrink",
                active
                  ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                  : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50",
              )}
            >
              <span className="flex items-center gap-1.5 whitespace-nowrap text-xs font-extrabold uppercase tracking-wide">
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden /> <span className="sm:whitespace-normal">{t.label}</span>
              </span>
              <span className={cn("hidden text-[10px] font-medium sm:block", active ? "text-blue-100" : "text-muted-foreground")}>
                {meta.hint}
              </span>
            </button>
          );
        })}
      </div>

      {/* Keep-alive panels — a visited tab stays mounted (hidden when inactive). */}
      {tabs.some((t) => t.key === "research") && isVisited("research") ? (
        <div role="tabpanel" id="lead-tabpanel-research" aria-labelledby="lead-tab-research" style={keepAliveStyle(tab === "research")}>
          <ResearchWorkspace viewer={viewer} />
        </div>
      ) : null}

      {tabs.some((t) => t.key === "sheet") && isVisited("sheet") ? (
        <div role="tabpanel" id="lead-tabpanel-sheet" aria-labelledby="lead-tab-sheet" style={keepAliveStyle(tab === "sheet")}>
          <LeadSheet role={role} />
        </div>
      ) : null}

      {tabs.some((t) => t.key === "pipeline") && isVisited("pipeline") ? (
        <div role="tabpanel" id="lead-tabpanel-pipeline" aria-labelledby="lead-tab-pipeline" style={keepAliveStyle(tab === "pipeline")}>
          <PipelineViewSwitch view={view} onChange={changeView} />
          {view === "table" ? <LeadPipeline /> : <PipelineBoard />}
        </div>
      ) : null}
    </div>
  );
}
