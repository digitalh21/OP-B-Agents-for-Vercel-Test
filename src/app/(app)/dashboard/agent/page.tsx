import { AgentConsole } from "@/components/agent/agent-console";
import { requireAgentPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/agent -> Agent workspace. */
export default async function DashboardAgentPage() {
  await requireAgentPage();
  await requireMenuAccess("dashboard-agent");
  return <AgentConsole />;
}
