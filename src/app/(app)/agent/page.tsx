import { AgentConsole } from "@/components/agent/agent-console";
import { requireAgentPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function AgentDashboardPage() {
  await requireAgentPage();
  await requireMenuAccess("agent");
  return <AgentConsole />;
}
