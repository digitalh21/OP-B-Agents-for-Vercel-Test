import { AgentConsole } from "@/components/agent/agent-console";
import { requireAgentPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function AgentDashboardPage() {
  await requireAgentPage();
  await requireMenuAccess("agent");
  return <AgentConsole />;
}
