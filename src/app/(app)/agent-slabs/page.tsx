import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Agent Slabs & Quotas moved into the unified Team & Payouts hub (tab 3). */
export default async function AgentSlabsPage() {
  await requireStaffPage();
  await requireMenuAccess("agent-slabs");
  redirect("/agents?tab=slabs");
}
