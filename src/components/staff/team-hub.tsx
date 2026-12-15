"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Award, LayoutGrid, Network, ScrollText, SlidersHorizontal, Tags, Users } from "lucide-react";
import { AgentsAdmin } from "@/components/staff/agents-admin";
import { CommissionPanel } from "@/components/staff/commission-panel";
import { AgentSlabsPanel } from "@/components/staff/agent-slabs-panel";
import { OrgHierarchy } from "@/components/staff/org-hierarchy";
import { PlatformPagesManager } from "@/components/staff/platform-pages-manager";
import { NicheManagerPanel } from "@/components/staff/niche-manager-panel";
import { AuditTrail } from "@/components/staff/audit-trail";
import { TursoMigrationCard } from "@/components/staff/turso-migration-card";
import { cn } from "@/lib/utils";
import { isTeamTab, type TeamTab } from "@/lib/team-tabs";

export { isTeamTab };
export type { TeamTab };

/**
 * Agents & HR — one sidebar entry, seven tabs in this exact order:
 *
 *   1 Agents & HR          2 Commission & Bonus     3 Agent Slabs & Quotas
 *   4 Org Hierarchy & Tree 5 Platform Pages        6 Niche Manager
 *   7 Audit Trail (always last — logs + Turso offload & migration controls)
 *
 * The tab bar is URL-driven (?tab=…) via router.replace, so the active tab
 * survives a refresh and is shareable, while switching never reloads the page.
 */

const TABS: Array<{ key: TeamTab; label: string; icon: typeof Users; hint: string }> = [
  { key: "agents", label: "Agents & HR", icon: Users, hint: "Directory, status controls, roles and quick actions" },
  { key: "commission", label: "Commission & Bonus", icon: Award, hint: "Commission structures, bonus allocations and payout history" },
  { key: "slabs", label: "Agent Slabs & Quotas", icon: SlidersHorizontal, hint: "Performance slabs, daily click quotas and lead limits" },
  { key: "hierarchy", label: "Org Hierarchy & Tree", icon: Network, hint: "Visual reporting tree — drag cards or click one to change role and reporting manager" },
  { key: "pages", label: "Platform Pages & Menu Manager", icon: LayoutGrid, hint: "Drag pages to reorder the sidebar, rename, re-icon and control visibility" },
  { key: "niches", label: "Niche Manager", icon: Tags, hint: "Niches, colours and agent visibility" },
  { key: "audit", label: "Audit Trail", icon: ScrollText, hint: "Activity & audit logs plus the Turso storage offload and migration controls" },
];

export function TeamHub({ initialTab = "agents", viewerRole }: { initialTab?: TeamTab; viewerRole?: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<TeamTab>(isTeamTab(initialTab) ? initialTab : "agents");
  /** Bumped to force a remount, so a returning tab re-reads live Supabase. */
  const [nonce, setNonce] = useState(0);
  const canEdit = viewerRole === "ADMIN" || viewerRole === "HR";

  const select = useCallback(
    (next: TeamTab) => {
      setTab(next);
      router.replace(next === "agents" ? "/agents" : `/agents?tab=${next}`, { scroll: false });
    },
    [router],
  );

  return (
    <div>
      {/* ---- larger, clearer tab bar (7 tabs, Audit Trail last) ---- */}
      <div className="flex overflow-x-auto no-scrollbar border-b border-slate-200 bg-white px-3 pb-0.5 sm:px-4 lg:px-6">
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => select(t.key)}
              className={cn(
                "flex min-h-[44px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2.5 text-sm transition lg:flex-1 lg:basis-0",
                active
                  ? "border-blue-600 bg-blue-50/70 font-semibold text-blue-600"
                  : "border-transparent font-medium text-slate-600 hover:text-slate-900",
              )}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Section titles/subtitles now live at the top of each panel (consistent header). */}

      {/* Panels remount on change so cross-tab edits are always visible. */}
      <div key={`${tab}-${nonce}`} className={tab === "audit" || tab === "hierarchy" || tab === "pages" || tab === "niches" ? "p-3 sm:p-4 lg:p-6" : "p-3 sm:p-4 lg:p-6"}>
        {tab === "agents" ? <AgentsAdmin viewerRole={viewerRole} /> : null}
        {tab === "commission" ? <CommissionPanel /> : null}
        {tab === "slabs" ? <AgentSlabsPanel /> : null}
        {tab === "hierarchy" ? <OrgHierarchy /> : null}
        {tab === "pages" ? <PlatformPagesManager /> : null}
        {tab === "niches" ? <NicheManagerPanel /> : null}
        {tab === "audit" ? (
          <div className="space-y-3">
            {/* Turso Storage Offload & Migration lives with the audit logs. */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <TursoMigrationCard canEdit={canEdit} />
            </div>
            <AuditTrail />
          </div>
        ) : null}
      </div>
      <button type="button" className="sr-only" onClick={() => setNonce((n) => n + 1)} tabIndex={-1} aria-hidden="true">
        refresh
      </button>
    </div>
  );
}
