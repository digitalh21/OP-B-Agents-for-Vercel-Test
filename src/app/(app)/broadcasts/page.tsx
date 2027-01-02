import { BroadcastsPanel } from "@/components/staff/broadcasts-panel";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Banners & Popups — one segmented page: Broadcasts | Templates | Scheduled & Drip. */
export default async function BroadcastsPage() {
  await requireStaffPage();
  await requireMenuAccess("broadcasts");
  return <BroadcastsPanel />;
}
