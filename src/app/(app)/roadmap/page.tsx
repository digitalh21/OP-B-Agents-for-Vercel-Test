import { RoadmapPage } from "@/components/shared/roadmap-page";
import { getSessionUser } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";
import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await requireMenuAccess("roadmap");
  return <RoadmapPage />;
}
