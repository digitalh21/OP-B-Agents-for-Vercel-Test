import { AgentEarnings } from "@/components/agent/agent-earnings";
import { requireAgentPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function AgentEarningsPage() {
  await requireAgentPage();
  await requireMenuAccess("agent-earnings");
  return <AgentEarnings />;
}
