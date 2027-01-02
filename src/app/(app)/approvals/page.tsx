import { ApprovalsCenter } from "@/components/staff/approvals-center";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  await requireStaffPage();
  await requireMenuAccess("approvals");
  return <ApprovalsCenter />;
}
