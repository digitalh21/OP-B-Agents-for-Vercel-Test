import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Niche Manager moved into Agents & HR (tab 6). This route redirects there. */
export default async function NichesPage() {
  await requireStaffPage();
  await requireMenuAccess("niches");
  redirect("/agents?tab=niches");
}
