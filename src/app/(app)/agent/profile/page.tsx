import { AgentProfileView } from "@/components/agent/agent-profile-view";
import { ReportingLine } from "@/components/shared/reporting-line";
import { requireAgentPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function AgentProfilePage() {
  await requireAgentPage();
  await requireMenuAccess("agent-profile");
  return (
    <div className="space-y-3">
      {/* Only the reporting levels the Admin made visible appear here. */}
      <div className="px-3 pt-3 sm:px-4 lg:px-6">
        <ReportingLine />
      </div>
      <AgentProfileView />
    </div>
  );
}
