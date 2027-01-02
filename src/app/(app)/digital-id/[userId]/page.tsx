import { redirect } from "next/navigation";
import { DigitalIdPage } from "@/components/shared/digital-id-page";
import { getSessionUser } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/**
 * Dedicated Digital ID Card page — the target of the "View Digital ID Card"
 * button in the user profile. Any signed-in user may open their own card;
 * management may open anyone's (enforced again by /api/digital-id/[userId]).
 */
export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { userId } = await params;
  return <DigitalIdPage userId={decodeURIComponent(userId)} />;
}
