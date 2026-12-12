import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/broadcasts -> Banners & Popup Broadcasts. */
export default async function DashboardBroadcastsPage() {
  await requireStaffPage();
  await requireMenuAccess("dashboard-broadcasts");
  redirect("/broadcasts");
}
