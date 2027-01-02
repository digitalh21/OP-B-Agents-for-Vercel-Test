import { AboutPage } from "@/components/shared/about-page";
import { getSessionUser } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";
import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

const TABS = ["about", "sap", "roadmap"] as const;
type AboutTab = (typeof TABS)[number];

/**
 * `/about` — the "About & Changelog" hub, available to every signed-in role
 * (the menu matrix defaults the `about` entry to EVERYONE and it can still be
 * gated per role like any other menu).
 *
 * Three tabs — About | SAP | Roadmap — synced with `?tab=about|sap|roadmap`.
 * The tab is resolved on the SERVER so a refresh or deep-link renders the right
 * tab immediately (no flash), then the client keeps it in the URL as you switch.
 */
export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await requireMenuAccess("about");

  const sp = (await searchParams) ?? {};
  const raw = typeof sp.tab === "string" ? sp.tab : Array.isArray(sp.tab) ? sp.tab[0] : undefined;
  const initialTab: AboutTab = (TABS as readonly string[]).includes(String(raw)) ? (raw as AboutTab) : "about";

  return <AboutPage initialTab={initialTab} />;
}
