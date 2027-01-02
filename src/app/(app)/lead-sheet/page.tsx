import { redirect } from "next/navigation";
import { LeadManagementHub, type LeadHubTab, type LeadHubTabDef } from "@/components/staff/lead-management-hub";
import { getSessionUser, isStaff } from "@/lib/edge-page";
import { canSeeMenu, fallbackRoute, normalizeRole } from "@/lib/menu-visibility";
import { getPublicFlags } from "@/lib/edge-page";
import { canSeeLeadManagementHub } from "@/lib/rbac";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

const TAB_ORDER: LeadHubTab[] = ["research", "sheet", "pipeline"];

/**
 * Lead Management — the consolidated 3-tab hub (Research & Assign to SYS ·
 * Lead Sheet · Lead Pipeline).
 *
 * Visibility comes from ONE place: the Role Menu & Route Visibility Matrix
 * (`system_settings.role_menu_visibility`). Each tab has its own matrix row, so
 * a role can be granted any combination of the three:
 *   /research   → Tab 1 (staff only — the standalone page has the same rule)
 *   /lead-sheet → Tab 2 (also the hub's own route)
 *   /pipeline   → Tab 3 (staff only)
 *
 * A role that can open NONE of the tabs is redirected to its fallback route —
 * the same behaviour the old single-tab page had, but evaluated per tab. The
 * guard lives here (server-side, before anything renders) and is mirrored by
 * GET /api/my-leads for the Lead Sheet tab.
 */
export default async function LeadManagementPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const flags = await getPublicFlags();
  const visibility = flags.menuVisibility;
  const role = normalizeRole(user.role);
  const staff = isStaff(user.role);

  const allowed: Record<LeadHubTab, boolean> = {
    research: staff && canSeeMenu("/research", role, visibility),
    sheet: canSeeMenu("/lead-sheet", role, visibility),
    pipeline: staff && canSeeMenu("/pipeline", role, visibility),
  };

  const LABELS: Record<LeadHubTab, { label: string; hint: string }> = {
    research: { label: "Research & Assign to SYS", hint: "Staging, verification & assignment" },
    sheet: { label: "Lead Sheet", hint: "Master lead spreadsheet" },
    pipeline: { label: "Lead Pipeline", hint: "Kanban board & data table" },
  };

  const tabs: LeadHubTabDef[] = TAB_ORDER.filter((key) => allowed[key]).map((key) => ({
    key,
    label: LABELS[key].label,
    hint: LABELS[key].hint,
  }));

  // Nothing reachable at all → send the role to its landing route. When the
  // dedicated hub row is granted we still render the page, which then explains
  // that no individual tab is enabled (no dead-end redirect loop).
  if (!canSeeLeadManagementHub(role, visibility)) redirect(fallbackRoute(role, visibility));

  const sp = (await searchParams) ?? {};
  const rawTab = typeof sp.tab === "string" ? sp.tab : Array.isArray(sp.tab) ? sp.tab[0] : undefined;
  const rawView = typeof sp.view === "string" ? sp.view : Array.isArray(sp.view) ? sp.view[0] : undefined;

  // ?tab=… wins when it is one of the tabs this role may open; otherwise land on
  // the Lead Sheet (the hub's namesake) or the first tab that is available.
  const requested = TAB_ORDER.find((key) => key === rawTab && allowed[key]);
  const initialTab: LeadHubTab = requested ?? (allowed.sheet ? "sheet" : (tabs[0]?.key ?? "sheet"));
  const initialView: "board" | "table" = rawView === "table" ? "table" : "board";

  return (
    <LeadManagementHub
      role={user.role}
      viewer={{ id: user.id, role: user.role }}
      tabs={tabs}
      initialTab={initialTab}
      initialView={initialView}
    />
  );
}
