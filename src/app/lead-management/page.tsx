import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Friendly alias: `/lead-management` → the Lead Management hub. */
export default function LeadManagementAliasPage() {
  redirect("/lead-sheet");
}
