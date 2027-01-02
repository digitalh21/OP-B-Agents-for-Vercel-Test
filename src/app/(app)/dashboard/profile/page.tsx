import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Testing alias: /dashboard/profile -> Agent Profile & KYC. */
export default async function DashboardProfilePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await requireMenuAccess("dashboard-profile");
  // staff get their own profile context via the shared view
  redirect(user.role === "AGENT" ? "/agent/profile" : `/agents/${user.id}`);
}
