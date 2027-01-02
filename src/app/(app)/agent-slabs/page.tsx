import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Agent Slabs & Quotas merged into the unified Agents & HR hub (tab 2). */
export default async function AgentSlabsPage() {
  await requireStaffPage();
  await requireMenuAccess("agent-slabs");
  redirect("/agents?tab=compensation");
}
