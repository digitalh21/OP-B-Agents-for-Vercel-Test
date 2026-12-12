import { LeadPipeline } from "@/components/staff/lead-pipeline";
import { PipelineBoard } from "@/components/staff/pipeline-board";
import { PipelineViewSwitch } from "@/components/staff/pipeline-view-switch";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  await requireStaffPage();
  await requireMenuAccess("pipeline");
  const view = (await searchParams).view === "table" ? "table" : "board";

  return (
    <div>
      <PipelineViewSwitch initial={view} />
      {view === "table" ? <LeadPipeline /> : <PipelineBoard />}
    </div>
  );
}
