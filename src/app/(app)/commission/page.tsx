import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Commission & Bonus moved into the unified Team & Payouts hub (tab 2). */
export default async function CommissionPage() {
  await requireStaffPage();
  await requireMenuAccess("commission");
  redirect("/agents?tab=commission");
}
