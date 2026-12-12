import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/approvals -> Approvals & Proof Review Center. */
export default async function DashboardApprovalsPage() {
  await requireStaffPage();
  await requireMenuAccess("dashboard-approvals");
  redirect("/approvals");
}
