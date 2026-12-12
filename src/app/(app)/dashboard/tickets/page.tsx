import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/tickets -> Help Desk & Complaints. */
export default async function DashboardTicketsPage() {
  await requireUser();
  await requireMenuAccess("dashboard-tickets");
  redirect("/tickets");
}
