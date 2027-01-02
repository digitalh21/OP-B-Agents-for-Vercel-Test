import { AutomationPanel } from "@/components/staff/automation-panel";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function AutomationPage() {
  await requireStaffPage();
  await requireMenuAccess("automation");
  return <AutomationPanel />;
}
