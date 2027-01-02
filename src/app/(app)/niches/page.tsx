import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Niche Manager moved into Agents & HR (tab 6). This route redirects there. */
export default async function NichesPage() {
  await requireStaffPage();
  await requireMenuAccess("niches");
  redirect("/agents?tab=niches");
}
