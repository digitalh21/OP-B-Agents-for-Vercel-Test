import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Legacy bookmark alias: Banners & Popups is now Tab 1 of Announcement Management. */
export default function LegacyBannersPage() {
  redirect("/announcements?tab=banners");
}
