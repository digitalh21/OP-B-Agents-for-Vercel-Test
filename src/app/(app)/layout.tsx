export const runtime = "edge";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { SecurityGuard } from "@/components/shared/security-guard";
import { FeatureFlagsProvider } from "@/components/shared/feature-flags";
import { MaintenanceGate } from "@/components/shared/maintenance-gate";
import { edgeShellDetailed } from "@/lib/edge-page";

export const dynamic = "force-dynamic";

/**
 * The authenticated console shell.
 *
 * Renders on the Edge runtime (Cloudflare Pages / Vercel Edge), so it cannot open a
 * Postgres connection. The whole shell payload arrives in ONE call (edgeShellDetailed →
 * /api/internal/pg/edge-data → fn "shell"), and when that tier is not reachable — the
 * Cloudflare Pages case, where the /api/internal/** workers are parked — it resolves the
 * session, settings, nav and niches directly from Supabase PostgREST instead.
 *
 * The three outcomes are deliberately distinct, because conflating them is what produced
 * the production failure: an *anonymous* visitor is sent to /login, but an unreachable data
 * tier must NOT redirect (that was the /login ⇄ /dashboard 307 loop Cloudflare reports as
 * "This page couldn't load"). Unreachable renders a recovery screen with Retry / Sign out.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const outcome = await edgeShellDetailed().catch((e: unknown) => ({
    kind: "unreachable" as const,
    reason: e instanceof Error ? e.message : String(e),
  }));

  if (outcome.kind === "anon") redirect("/login");

  if (outcome.kind === "unreachable") {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-6">
        <div className="w-full max-w-lg rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
          <h1 className="text-base font-extrabold text-amber-900">The console could not reach the data tier</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Your session could not be loaded from Postgres or Supabase REST, so the app stopped short of
            redirecting you into a login loop.
          </p>
          <p className="mt-3 rounded-lg bg-slate-50 p-2 font-mono text-[11px] text-slate-500">
            {String(outcome.reason).slice(0, 240)}
          </p>
          <ol className="mt-3 space-y-1 text-[12px] text-slate-600">
            <li>
              1. On Cloudflare Pages, set <code className="rounded bg-slate-100 px-1">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
              <code className="rounded bg-slate-100 px-1">SUPABASE_SERVICE_ROLE_KEY</code> (Edge-native reads), or{" "}
              <code className="rounded bg-slate-100 px-1">INTERNAL_ORIGIN</code> pointing at a Node deployment.
            </li>
            <li>
              2. Make sure the schema is granted to the API roles — run{" "}
              <code className="rounded bg-slate-100 px-1">Admin → Sync Now</code>, or apply{" "}
              <code className="rounded bg-slate-100 px-1">supabase/migration.sql</code>.
            </li>
            <li>3. Retry below; nothing was lost, your work is cached in this browser.</li>
          </ol>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800"
            >
              Retry
            </button>
            <a
              href="/login"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100"
            >
              Sign in again
            </a>
          </div>
        </div>
      </main>
    );
  }

  const shell = outcome.shell;
  if (!shell?.user) redirect("/login");
  const { user, flags } = shell;

  return (
    /* SecurityGuard WRAPS the app: it provides the interaction context used
       by the live counter, the quota gate and the lead-open telemetry. */
    <FeatureFlagsProvider initial={flags}>
      <SecurityGuard role={user.role}>
        <MaintenanceGate role={user.role} bypass={Boolean(shell.impersonatorName)}>
          <AppShell
            user={{
              id: user.id,
              name: user.name,
              email: user.email,
              role: user.role,
              phone: user.phone,
              customUserId: shell.customUserId,
            }}
            niches={shell.niches}
            allTotal={shell.allTotal}
            navItems={shell.navItems}
            initialRequestCounts={shell.requestCounts}
            impersonator={shell.impersonatorName ? { name: shell.impersonatorName } : null}
          >
            {children}
          </AppShell>
        </MaintenanceGate>
      </SecurityGuard>
    </FeatureFlagsProvider>
  );
}
