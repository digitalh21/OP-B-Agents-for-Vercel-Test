import { redirect } from "next/navigation";
import { ResearchWorkspace } from "@/components/staff/research-workspace";
import { getSessionUser, isStaff } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/**
 * "Research and Assign to SYS" — the staging workspace.
 *
 * Staff-only (ADMIN / HR / MANAGER). Promoting a lead into the live `leads`
 * table and pre-assigning it to an agent are management actions, so agents never
 * reach this page; the nav item is filtered by role and /api/research-leads
 * enforces the same rule server-side.
 */
export default async function ResearchAndAssignPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await requireMenuAccess("research");
  if (!isStaff(user.role)) redirect("/dashboard");
  return <ResearchWorkspace viewer={{ id: user.id, role: user.role }} />;
}
