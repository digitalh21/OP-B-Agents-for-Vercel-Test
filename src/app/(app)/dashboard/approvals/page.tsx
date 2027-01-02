import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/approvals -> Approvals & Proof Review Center. */
export default async function DashboardApprovalsPage() {
  await requireStaffPage();
  await requireMenuAccess("dashboard-approvals");
  redirect("/approvals");
}
