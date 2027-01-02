import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/broadcasts -> Banners & Popup Broadcasts. */
export default async function DashboardBroadcastsPage() {
  await requireStaffPage();
  await requireMenuAccess("dashboard-broadcasts");
  redirect("/broadcasts");
}
