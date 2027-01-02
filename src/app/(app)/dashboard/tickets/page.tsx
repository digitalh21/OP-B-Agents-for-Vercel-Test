import { redirect } from "next/navigation";
import { requireUser } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/tickets -> Help Desk & Complaints. */
export default async function DashboardTicketsPage() {
  await requireUser();
  await requireMenuAccess("dashboard-tickets");
  redirect("/tickets");
}
