import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Friendly alias: /announcement-management → the Announcement Management hub. */
export default function AnnouncementManagementAliasPage() {
  redirect("/announcements");
}
