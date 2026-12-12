import { LeadSubmissions } from "@/components/staff/lead-submissions";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/**
 * Lead Submissions — the six colour-coded request queues:
 * Corrections · Lead Requests · Replace Leads · History Access ·
 * Lead Error Submissions · Support and Request.
 */
export default async function LeadSubmissionsPage() {
  await requireStaffPage();
  await requireMenuAccess("lead-submissions");
  return <LeadSubmissions />;
}
