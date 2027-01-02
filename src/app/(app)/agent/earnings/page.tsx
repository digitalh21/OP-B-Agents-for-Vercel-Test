import { AgentEarnings } from "@/components/agent/agent-earnings";
import { requireAgentPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function AgentEarningsPage() {
  await requireAgentPage();
  await requireMenuAccess("agent-earnings");
  return <AgentEarnings />;
}
