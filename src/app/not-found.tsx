export const runtime = "edge";

/**
 * `/404` — the App Router not-found boundary.
 *
 * Next.js synthesises an internal `/_not-found` route for every App Router project.
 * When no userland `not-found.tsx` exists, that route is rendered by Next's own
 * built-in page on the **Node** runtime, and `@cloudflare/next-on-pages` then aborts
 * the whole deployment with:
 *
 *      The following routes were not configured to run with the Edge Runtime:
 *        - /_not-found
 *
 * There is no file to tag in that case. Providing this component makes `/_not-found`
 * a route of OUR app, so the `export const runtime = "edge"` above applies to it and the
 * Pages build is fully Edge. It stays a Server Component (no "use client" directive) —
 * nothing here reads cookies, the database or Node APIs, so it renders identically on
 * Pages, Vercel and `next start`.
 */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-6">
      <div className="w-full max-w-md text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-base font-black text-white">
          AGS
        </span>
        <p className="mt-5 text-5xl font-black tracking-tight text-slate-900">404</p>
        <h1 className="mt-2 text-lg font-extrabold text-slate-900">This page does not exist</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          The link may be out of date, or the route was hidden for your role in
          Admin → Role &amp; Menu Visibility. Everything else is still one click away.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <a
            href="/dashboard"
            className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-800"
          >
            Go to Dashboard
          </a>
          <a
            href="/login"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-100"
          >
            Sign in
          </a>
          <a
            href="/verify-id"
            className="rounded-xl px-4 py-2 text-sm font-bold text-slate-500 underline transition hover:text-slate-700"
          >
            Verify a Digital ID
          </a>
        </div>
      </div>
    </main>
  );
}
