import { TeamHub } from "@/components/staff/team-hub";
import { toTeamTab } from "@/lib/team-tabs";
import { requireStaffPage, getSessionUser } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/**
 * Team & Payouts Management.
 *
 * One sidebar entry replacing the former "Agents & HR", "Commission & Bonus" and
 * "Agent Slabs & Quotas" items. The active tab is read from ?tab= so links and
 * refreshes land on the right panel; /commission and /agent-slabs redirect here.
 */
export default async function AgentsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireStaffPage();
  await requireMenuAccess("agents");
  const me = user ?? (await getSessionUser());
  const { tab } = await searchParams;
  return <TeamHub initialTab={toTeamTab(tab)} viewerRole={me?.role} />;
}
