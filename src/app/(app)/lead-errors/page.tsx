import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/**
 * Lead Error Submissions moved into the **Lead Submissions** module (rose tab).
 * The old URL keeps working and lands on that tab.
 */
export default async function LeadErrorsPage() {
  await requireStaffPage();
  await requireMenuAccess("lead-submissions");
  redirect("/lead-submissions?tab=leadErrors");
}
