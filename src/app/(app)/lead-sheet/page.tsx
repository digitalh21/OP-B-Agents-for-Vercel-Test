import { redirect } from "next/navigation";
import { LeadSheet } from "@/components/agent/lead-sheet";
import { getSessionUser } from "@/lib/auth";
import { canSeeMenu, normalizeRole } from "@/lib/menu-visibility";
import { getPublicFlags } from "@/lib/settings";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/**
 * Leadsheet — visibility comes from ONE place: the Role Menu Visibility Matrix
 * (`system_settings.role_menu_visibility`). The guard is enforced HERE (not just
 * by hiding the nav link) and again in GET /api/my-leads, so the page cannot be
 * reached by typing the URL when the Admin has revoked the role.
 */
export default async function LeadSheetPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await requireMenuAccess("lead-sheet");
  const flags = await getPublicFlags();
  // The role_menu_visibility matrix governs the Leadsheet — menu toggle, page
  // guard and API guard all read the same setting for the ACTIVE session role.
  if (!canSeeMenu("/lead-sheet", normalizeRole(user.role), flags.menuVisibility)) redirect("/dashboard");
  return <LeadSheet role={user.role} />;
}
