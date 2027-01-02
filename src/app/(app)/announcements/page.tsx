import { redirect } from "next/navigation";
import { AnnouncementHub, type AnnouncementTab, type AnnouncementTabDef } from "@/components/staff/announcement-hub";
import { getSessionUser, isStaff } from "@/lib/edge-page";
import { canSeeMenu, fallbackRoute } from "@/lib/menu-visibility";
import { ANNOUNCEMENT_HUB_HREF, ANNOUNCEMENT_TABS, canSeeAnnouncementHub } from "@/lib/rbac";
import { getPublicFlags } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

// Same order as rbac ANNOUNCEMENT_TABS (single source for the matrix hrefs).
const TAB_ORDER: AnnouncementTab[] = ANNOUNCEMENT_TABS.map((t) => t.key as AnnouncementTab);

/**
 * Announcement Management — the consolidated 3-tab hub
 * (Banners & Popups · Notifications · File Manager).
 *
 * Visibility comes from ONE place: the Role Menu & Route Visibility Matrix
 * (`system_settings.role_menu_visibility`). Each tab keeps its OWN row, so the
 * per-role access is exactly what it was before the consolidation:
 *   /broadcasts    → Banners & Popups  (staff only, like its standalone page)
 *   /notifications → Notifications     (every role)
 *   /files         → File Manager      (staff only)
 *
 * A role that can open none of the tabs is redirected to its fallback route —
 * unless the hub row itself was granted, in which case the page explains that no
 * tab is enabled instead of bouncing.
 */
export default async function AnnouncementManagementPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const flags = await getPublicFlags();
  const visibility = flags.menuVisibility;
  const staff = isStaff(user.role);

  const meta: Record<AnnouncementTab, { href: string; label: string; hint: string; staffOnly: boolean }> = {
    banners: { href: "/broadcasts", label: "Banners & Popups", hint: "Broadcasts, templates & schedules", staffOnly: true },
    notifications: { href: "/notifications", label: "Notifications", hint: "Your alerts & notification settings", staffOnly: false },
    files: { href: "/files", label: "File Manager", hint: "Uploaded proofs, screenshots & documents", staffOnly: true },
    // Ribbon Display is the site-wide top ribbon; it follows the same gate as the
    // Banners & Popups tab (staff, or an explicit hub-row grant).
    ribbon: { href: "/broadcasts", label: "Ribbon Display", hint: "Site-wide top ribbon message & colours", staffOnly: true },
  };

  const tabs: AnnouncementTabDef[] = TAB_ORDER.filter((key) => {
    const m = meta[key];
    if (m.staffOnly && !staff) return false;
    return canSeeMenu(m.href, user.role, visibility) || canSeeMenu(ANNOUNCEMENT_HUB_HREF, user.role, visibility);
  }).map((key) => ({ key, label: meta[key].label, hint: meta[key].hint }));

  // Nothing reachable at all → landing route (the hub row alone keeps the page up
  // so the user gets an explanation rather than a redirect loop).
  if (tabs.length === 0 && !canSeeAnnouncementHub(user.role, visibility)) {
    redirect(fallbackRoute(user.role, visibility));
  }
  if (tabs.length === 0 && !canSeeMenu(ANNOUNCEMENT_HUB_HREF, user.role, visibility)) {
    redirect(fallbackRoute(user.role, visibility));
  }

  const sp = (await searchParams) ?? {};
  const rawTab = typeof sp.tab === "string" ? sp.tab : Array.isArray(sp.tab) ? sp.tab[0] : undefined;
  const requested = TAB_ORDER.find((key) => key === rawTab && tabs.some((t) => t.key === key));
  // No ?tab= → open the hub's first available tab (Banners & Popups for staff,
  // Notifications for an agent who only has that tab).
  const initialTab: AnnouncementTab = requested ?? (tabs[0]?.key ?? "notifications");

  const canEdit = user.role === "ADMIN" || user.role === "HR";
  return <AnnouncementHub tabs={tabs} initialTab={initialTab} canEdit={canEdit} />;
}
