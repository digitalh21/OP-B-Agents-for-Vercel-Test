"use client";

import { useCallback, useState, useEffect,} from "react";
import { useRouter } from "next/navigation";
import { LayoutGrid, Network, ScrollText, SlidersHorizontal, Tags, Users } from "lucide-react";
import { AgentsAdmin } from "@/components/staff/agents-admin";
import { CommissionPanel } from "@/components/staff/commission-panel";
import { AgentSlabsPanel } from "@/components/staff/agent-slabs-panel";
import { OrgHierarchy } from "@/components/staff/org-hierarchy";
import { AdminWidgetTree } from "@/components/staff/admin-widget-tree";
import { PlatformPagesManager } from "@/components/staff/platform-pages-manager";
import { NicheManagerPanel } from "@/components/staff/niche-manager-panel";
import { AuditTrail } from "@/components/staff/audit-trail";
import { TursoMigrationCard } from "@/components/staff/turso-migration-card";
import { cn } from "@/lib/utils";
import { isTeamTab, type TeamTab } from "@/lib/team-tabs";

export { isTeamTab };
export type { TeamTab };

/**
 * Agents & HR — one sidebar entry, six tabs in this exact order:
 *
 *   1 Agents & HR
 *   2 Agent Slabs & Quotas, Commission & Bonus (merged)
 *   3 Org Hierarchy & Tree
 *   4 Platform Pages & Menu Manager
 *   5 Niche Manager
 *   6 Audit Trail (always last)
 *
 * The tab bar is URL-driven (?tab=…) via router.replace, so the active tab
 * survives a refresh and is shareable, while switching never reloads the page.
 */

const TABS: Array<{ key: TeamTab; label: string; icon: typeof Users; hint: string }> = [
  { key: "agents", label: "Agents & HR", icon: Users, hint: "Directory, status controls, roles and quick actions" },
  { key: "compensation", label: "Agent Slabs & Quotas, Commission & Bonus", icon: SlidersHorizontal, hint: "Performance slabs, quotas, commission structures, bonuses and payout history" },
  { key: "hierarchy", label: "Org Hierarchy & Tree", icon: Network, hint: "Visual reporting tree — drag cards or click one to change role and reporting manager" },
  { key: "admin-tree", label: "Admin Panel Tree", icon: Network, hint: "Drag Admin Control Panel widgets between tabs, reorder or hide them — saved and applied live" },
  { key: "pages", label: "Platform Pages & Menu Manager", icon: LayoutGrid, hint: "Drag pages to reorder the sidebar, rename, re-icon and control visibility" },
  { key: "niches", label: "Niche Manager", icon: Tags, hint: "Niches, colours and agent visibility" },
  { key: "audit", label: "Audit Trail", icon: ScrollText, hint: "Activity & audit logs plus the Turso storage offload and migration controls" },
];

export function TeamHub({
  initialTab = "agents",
  viewerRole,
  embedded = false,
  onTabChange,
}: {
  initialTab?: TeamTab;
  viewerRole?: string;
  /**
   * Embedded inside the Agents & HR & Automation hub: the host owns the URL, so
   * this component must NOT call router.replace (it would overwrite the hub's
   * own `?tab=agents-hr|automation` param). The host mirrors the inner tab into
   * the URL through `onTabChange` instead.
   */
  embedded?: boolean;
  onTabChange?: (next: TeamTab) => void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TeamTab>(isTeamTab(initialTab) ? initialTab : "agents");
  /** Bumped to force a remount, so a returning tab re-reads live Supabase. */
  const [nonce, setNonce] = useState(0);
  const canEdit = viewerRole === "ADMIN" || viewerRole === "HR";

  // The host may deep-link a different inner tab (e.g. /agents?tab=compensation
  // from the /commission redirect) — follow it without touching the hub tab.
  useEffect(() => {
    if (isTeamTab(initialTab) && initialTab !== tab) setTab(initialTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);

  const select = useCallback(
    (next: TeamTab) => {
      setTab(next);
      if (embedded) {
        onTabChange?.(next);
        return;
      }
      router.replace(next === "agents" ? "/agents" : `/agents?tab=${next}`, { scroll: false });
    },
    [router, embedded, onTabChange],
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
      <div key={`${tab}-${nonce}`} className="p-3 sm:p-4 lg:p-6">
        {tab === "agents" ? <AgentsAdmin viewerRole={viewerRole} /> : null}
        {tab === "compensation" ? (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Agent Slabs &amp; Quotas</p>
                <p className="mt-0.5 text-xs text-slate-500">Performance slabs, daily click quotas and lead limits.</p>
              </div>
              <div className="p-1 sm:p-2">
                <AgentSlabsPanel />
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Commission &amp; Bonus</p>
                <p className="mt-0.5 text-xs text-slate-500">Commission structures, bonus allocations and payout history.</p>
              </div>
              <div className="p-1 sm:p-2">
                <CommissionPanel />
              </div>
            </div>
          </div>
        ) : null}
        {tab === "hierarchy" ? <OrgHierarchy /> : null}
        {tab === "admin-tree" ? <AdminWidgetTree /> : null}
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
