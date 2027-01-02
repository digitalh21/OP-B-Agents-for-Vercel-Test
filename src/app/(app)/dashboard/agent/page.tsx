import { AgentConsole } from "@/components/agent/agent-console";
import { requireAgentPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/agent -> Agent workspace. */
export default async function DashboardAgentPage() {
  await requireAgentPage();
  await requireMenuAccess("dashboard-agent");
  return <AgentConsole />;
}
