import { TicketDesk } from "@/components/shared/ticket-desk";
import { requireUser } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  // Both agents and staff land here; the desk adapts to the role.
  await requireUser();
  await requireMenuAccess("tickets");
  return <TicketDesk />;
}
