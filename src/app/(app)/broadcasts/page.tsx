import { BroadcastsPanel } from "@/components/staff/broadcasts-panel";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Banners & Popups — one segmented page: Broadcasts | Templates | Scheduled & Drip. */
export default async function BroadcastsPage() {
  await requireStaffPage();
  await requireMenuAccess("broadcasts");
  return <BroadcastsPanel />;
}
