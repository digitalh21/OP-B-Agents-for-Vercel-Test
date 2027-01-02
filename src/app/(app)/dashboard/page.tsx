import { Dashboard } from "@/components/shared/dashboard";
import { requireUser } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  // Every role lands on the same summary view; the payload adapts to the role.
  await requireUser();
  await requireMenuAccess("dashboard");
  return <Dashboard />;
}
