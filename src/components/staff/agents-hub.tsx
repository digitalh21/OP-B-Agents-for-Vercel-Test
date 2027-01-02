"use client";

import { useCallback, useEffect, useState } from "react";
import { Timer, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { TeamHub } from "@/components/staff/team-hub";
import { AutomationPanel } from "@/components/staff/automation-panel";
import { isTeamTab, type TeamTab } from "@/lib/team-tabs";
import { keepAliveStyle, useKeepAlive } from "@/lib/use-keep-alive";

export type AgentsHubTab = "agents-hr" | "automation";

export type AgentsHubTabDef = { key: AgentsHubTab; label: string; hint: string };

const TAB_META: Record<AgentsHubTab, { label: string; hint: string; icon: typeof Users }> = {
  "agents-hr": { label: "Agents & HR", hint: "Team directory, payouts, hierarchy & audit", icon: Users },
  automation: { label: "Automation / Cron", hint: "Scheduled cleanup, auto-assign & sync", icon: Timer },
};

/**
 * Agents & HR & Automation — a 2-tab hub that replaces the standalone sidebar
 * links for Agents & HR and Automation / Cron.
 *
 * `/agents` stays the hub's route so EVERY existing `/agents?tab=…` deep link
 * keeps working: the Team-hub's own tabs (compensation, hierarchy, pages,
 * niches, audit) are recognised as "Agents & HR tab + that inner tab", which is
 * exactly what the /commission, /agent-slabs, /audit-logs and /niches redirects
 * rely on. The hub itself owns the URL (`?tab=agents-hr|automation`, and the
 * inner Team tab is mirrored as `?tab=<team tab>`) so TeamHub runs in embedded
 * mode and never overwrites the hub's own tab param.
 */
export function AgentsHub({
  tabs,
  initialTab,
  initialTeamTab = "agents",
  viewerRole,
}: {
  tabs: AgentsHubTabDef[];
  initialTab: AgentsHubTab;
  /** Inner Agents & HR tab (from a legacy /agents?tab=… deep link). */
  initialTeamTab?: TeamTab;
  viewerRole?: string;
}) {
  const [tab, setTab] = useState<AgentsHubTab>(
    tabs.some((t) => t.key === initialTab) ? initialTab : (tabs[0]?.key ?? "agents-hr"),
  );
  const [teamTab, setTeamTab] = useState<TeamTab>(initialTeamTab);
  // Keep-alive: visited hub tabs stay mounted so switching back is instant.
  const { isVisited, markVisited } = useKeepAlive<AgentsHubTab>(tab);
  useEffect(() => {
    markVisited(tab);
  }, [tab, markVisited]);

  /** Mirrors the hub tab (+ the inner Agents & HR tab) into the URL. */
  const syncUrl = useCallback((nextTab: AgentsHubTab, nextTeam: TeamTab) => {
    try {
      const url = new URL(window.location.href);
      if (nextTab === "automation") url.searchParams.set("tab", "automation");
      else url.searchParams.set("tab", nextTeam === "agents" ? "agents-hr" : nextTeam);
      url.searchParams.delete("view");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* history unavailable — the tab still switches in memory */
    }
  }, []);

  function changeTab(next: AgentsHubTab) {
    if (!tabs.some((t) => t.key === next)) return;
    setTab(next);
    syncUrl(next, teamTab);
  }

  function changeTeamTab(next: TeamTab) {
    setTeamTab(next);
    if (tab === "agents-hr") syncUrl("agents-hr", next);
  }

  // Client-side deep links (?tab=automation | compensation | niches …).
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("tab");
    if (!fromUrl) return;
    if (fromUrl === "automation" && tabs.some((t) => t.key === "automation")) setTab("automation");
    else if (fromUrl === "agents-hr" && tabs.some((t) => t.key === "agents-hr")) setTab("agents-hr");
    else if (isTeamTab(fromUrl) && tabs.some((t) => t.key === "agents-hr")) {
      setTab("agents-hr");
      setTeamTab(fromUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (tabs.length === 0) {
    return (
      <div className="space-y-3 p-3 sm:p-4 lg:p-6">
        <div className="px-0.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Agents &amp; HR &amp; Automation</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-bold">No Agents &amp; HR &amp; Automation tab is enabled for your role</p>
          <p className="mt-1 text-xs">
            Ask an Administrator to grant <strong>Agents &amp; HR</strong> or <strong>Automation / Cron</strong> in Admin
            Control Panel → User Features → Role Menu &amp; Route Visibility Matrix.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Hub header + tab bar (the modules below keep their own page padding) */}
      <div className="px-3 pt-3 sm:px-4 lg:px-6">
        <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Agents &amp; HR &amp; Automation</p>
        <p className="text-[11px] text-muted-foreground">{tabs.map((t) => TAB_META[t.key].label).join(" · ")}</p>

        <div
          role="tablist"
          aria-label="Agents and HR and Automation sections"
          className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto pb-1 sm:grid sm:gap-2 sm:overflow-visible"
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
                id={`ah-tab-${t.key}`}
                aria-selected={active}
                aria-controls={`ah-tabpanel-${t.key}`}
                onClick={() => changeTab(t.key)}
                className={cn(
                  "flex shrink-0 flex-col gap-0.5 rounded-xl border px-3 py-2 text-left transition-colors sm:shrink",
                  active
                    ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                    : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50",
                )}
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap text-xs font-extrabold uppercase tracking-wide">
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />{" "}
                  <span className="sm:whitespace-normal">{t.label}</span>
                </span>
                <span className={cn("hidden text-[10px] font-medium sm:block", active ? "text-blue-100" : "text-muted-foreground")}>
                  {meta.hint}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Keep-alive panels — a visited tab stays mounted (hidden when inactive). */}
      {tabs.some((t) => t.key === "agents-hr") && isVisited("agents-hr") ? (
        <div role="tabpanel" id="ah-tabpanel-agents-hr" aria-labelledby="ah-tab-agents-hr" style={keepAliveStyle(tab === "agents-hr")}>
          <TeamHub embedded initialTab={teamTab} viewerRole={viewerRole} onTabChange={changeTeamTab} />
        </div>
      ) : null}

      {tabs.some((t) => t.key === "automation") && isVisited("automation") ? (
        <div role="tabpanel" id="ah-tabpanel-automation" aria-labelledby="ah-tab-automation" style={keepAliveStyle(tab === "automation")}>
          <AutomationPanel />
        </div>
      ) : null}
    </div>
  );
}
