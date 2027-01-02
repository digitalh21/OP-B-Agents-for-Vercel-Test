import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Legacy bookmark alias: File Manager is now Tab 3 of Announcement Management. */
export default function LegacyFileManagerPage() {
  redirect("/announcements?tab=files");
}
