import { ApprovalsCenter } from "@/components/staff/approvals-center";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  await requireStaffPage();
  await requireMenuAccess("approvals");
  return <ApprovalsCenter />;
}
