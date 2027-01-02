import { SystemControlPanel } from "@/components/staff/system-control-panel";
import { ensureSeed, getDiagnostics, getFieldPolicy, getSettings, requireMenuAccess, requireStaffPage } from "@/lib/edge-page";




export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireStaffPage();
  await requireMenuAccess("settings");
  await ensureSeed().catch(() => undefined);
  const canEdit = staff.role === "ADMIN" || staff.role === "HR";
  const isAdmin = staff.role === "ADMIN";
  // Server-render everything so it paints immediately (no client round trip).
  const [policy, settings, diagnostics] = await Promise.all([
    getFieldPolicy(),
    getSettings(),
    isAdmin ? getDiagnostics() : Promise.resolve(null),
  ]);
  // The active tab is remembered in the URL (?tab=…) — read it on the server so
  // a refresh / deep-link renders the right tab straight away (no flash).
  const sp = (await searchParams) ?? {};
  const tabParam = typeof sp.tab === "string" ? sp.tab : Array.isArray(sp.tab) ? sp.tab[0] : undefined;
  const initialTab = ["database-env", "migrations", "user-features", "lead-features"].includes(String(tabParam))
    ? (tabParam as "database-env" | "migrations" | "user-features" | "lead-features")
    : "database-env";

  return (
    <SystemControlPanel
      initialTab={initialTab}
      initialSettings={settings}
      initialDiagnostics={diagnostics}
      canEdit={canEdit}
      isAdmin={isAdmin}
      initialPolicy={policy}
      viewerRole={staff.role}
    />
  );
}
