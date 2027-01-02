import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/**
 * Legacy bookmark alias: `/lead-pipeline` is now Tab 3 of Lead Management.
 * Redirects to the hub with the pipeline tab preselected.
 */
export default function LegacyLeadPipelinePage() {
  redirect("/lead-sheet?tab=pipeline");
}
