import type { Metadata } from "next";
import { VerifyIdForm } from "@/components/shared/verify-id-form";
import { getSetting } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Verify Digital ID Card — Auto Growth Systems",
  description: "Public verification of an Auto Growth Systems Digital ID Card. Personal details are always masked.",
  robots: { index: true, follow: true },
};

/**
 * PUBLIC Digital ID verification page — no login required.
 * It lives outside the `(app)` route group so the authenticated shell (and its
 * session guard) never wraps it. The lookup itself is masked server-side and
 * can be switched off by the Admin (`public_id_verification_enabled`).
 */
export default async function VerifyIdPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = (await searchParams) ?? {};
  const raw = typeof sp.q === "string" ? sp.q : Array.isArray(sp.q) ? sp.q[0] : "";
  const q = (raw ?? "").slice(0, 120);

  // Admin switch — when the public lookup is off we show a clean message and
  // never render the form (the API refuses the lookup as well).
  let enabled = true;
  try {
    enabled = (await getSetting("public_id_verification_enabled")) !== "false";
  } catch {
    enabled = true;
  }

  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-8">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-sm font-black text-white">
            AGS
          </span>
          <div className="min-w-0">
            <p className="text-sm font-extrabold leading-tight text-slate-900">Auto Growth Systems</p>
            <p className="text-[11px] text-slate-500">Telecalling CRM &amp; HR Suite</p>
          </div>
        </div>
        {enabled ? (
          <VerifyIdForm initialQuery={q} />
        ) : (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-center">
            <p className="text-sm font-extrabold text-amber-900">Verification is currently disabled</p>
            <p className="mt-1 text-[12px] leading-relaxed text-amber-800">
              Public Digital ID Card verification has been switched off by the Administrator. Please contact your
              manager or use the support desk inside the CRM.
            </p>
          </div>
        )}
        <p className="mt-6 text-center text-[11px] text-slate-400">
          <a href="/login" className="underline">
            Back to sign in
          </a>
        </p>
      </div>
    </main>
  );
}
