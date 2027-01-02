import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Commission & Bonus merged into the unified Agents & HR hub (tab 2). */
export default async function CommissionPage() {
  await requireStaffPage();
  await requireMenuAccess("commission");
  redirect("/agents?tab=compensation");
}
