import { Dashboard } from "@/components/shared/dashboard";
import { requireUser } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  // Every role lands on the same summary view; the payload adapts to the role.
  await requireUser();
  await requireMenuAccess("dashboard");
  return <Dashboard />;
}
