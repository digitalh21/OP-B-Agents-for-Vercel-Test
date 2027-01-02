import { redirect } from "next/navigation";
import { AgentsHub, type AgentsHubTab, type AgentsHubTabDef } from "@/components/staff/agents-hub";
import { getSessionUser, requireStaffPage } from "@/lib/edge-page";
import { canSeeMenu, fallbackRoute } from "@/lib/menu-visibility";
import { AGENTS_HUB_HREF, AGENTS_HUB_TABS, canSeeAgentsHub } from "@/lib/rbac";
import { getPublicFlags } from "@/lib/edge-page";
import { isTeamTab, toTeamTab, type TeamTab } from "@/lib/team-tabs";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

const HUB_TABS: AgentsHubTab[] = AGENTS_HUB_TABS.map((t) => t.key as AgentsHubTab);

/**
 * Agents & HR & Automation — the consolidated 2-tab hub
 * (Agents & HR · Automation / Cron).
 *
 * `/agents` stays the hub's route so EVERY existing deep link keeps working:
 *   ?tab=agents-hr     → hub tab 1 (the Agents & HR team hub)
 *   ?tab=automation    → hub tab 2 (Automation / Cron)
 *   ?tab=compensation | hierarchy | pages | niches | audit | agents
 *                      → hub tab 1 + that inner team tab (these are what the
 *                        /commission, /agent-slabs, /audit-logs and /niches
 *                        redirects and the old bookmarks use)
 *
 * Each tab keeps its OWN row in the Role Menu & Route Visibility Matrix
 * (`agents` + `automation`), so per-role access is unchanged; both are staff
 * only, exactly like their standalone pages.
 */
export default async function AgentsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireStaffPage();
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const flags = await getPublicFlags();
  const visibility = flags.menuVisibility;

  const meta: Record<AgentsHubTab, { href: string; label: string; hint: string }> = {
    "agents-hr": { href: "/agents", label: "Agents & HR", hint: "Team directory, payouts, hierarchy & audit" },
    automation: { href: "/automation", label: "Automation / Cron", hint: "Scheduled cleanup, auto-assign & sync" },
  };

  const tabs: AgentsHubTabDef[] = HUB_TABS.filter((key) => canSeeMenu(meta[key].href, user.role, visibility)).map((key) => ({
    key,
    label: meta[key].label,
    hint: meta[key].hint,
  }));

  // Nothing reachable at all → landing route. A hub-row-only grant keeps the page
  // up so the user sees the explanation panel instead of a redirect loop.
  if (tabs.length === 0 && !canSeeAgentsHub(user.role, visibility) && !canSeeMenu(AGENTS_HUB_HREF, user.role, visibility)) {
    redirect(fallbackRoute(user.role, visibility));
  }

  const sp = (await searchParams) ?? {};
  const rawTab = typeof sp.tab === "string" ? sp.tab : Array.isArray(sp.tab) ? sp.tab[0] : undefined;

  const hasAgentsTab = tabs.some((t) => t.key === "agents-hr");
  const hasAutomationTab = tabs.some((t) => t.key === "automation");

  // Legacy inner-tab deep links (?tab=compensation, ?tab=niches, …) resolve to
  // the Agents & HR hub tab with that inner panel preselected.
  let initialTab: AgentsHubTab = tabs[0]?.key ?? "agents-hr";
  let initialTeamTab: TeamTab = "agents";
  if (rawTab === "automation" && hasAutomationTab) {
    initialTab = "automation";
  } else if (rawTab === "agents-hr" && hasAgentsTab) {
    initialTab = "agents-hr";
  } else if (rawTab && isTeamTab(rawTab) && hasAgentsTab) {
    initialTab = "agents-hr";
    initialTeamTab = toTeamTab(rawTab);
  } else if (hasAgentsTab) {
    initialTab = "agents-hr";
  }

  return <AgentsHub tabs={tabs} initialTab={initialTab} initialTeamTab={initialTeamTab} viewerRole={user.role} />;
}
