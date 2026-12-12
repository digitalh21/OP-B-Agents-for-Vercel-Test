import { AutomationPanel } from "@/components/staff/automation-panel";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function AutomationPage() {
  await requireStaffPage();
  await requireMenuAccess("automation");
  return <AutomationPanel />;
}
