import { redirect } from "next/navigation";
import { ensureSeed, getSessionUser } from "@/lib/edge-page";
import { landingRoute } from "@/lib/rbac";


export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function Home() {
  await ensureSeed().catch(() => undefined);
  const user = await getSessionUser();
  redirect(user ? landingRoute(user.role) : "/login");
}
