"use client";

/**
 * Route-level error boundary (App Router).
 *
 * Without this file any throw inside a server component renders Next's bare
 * "This page couldn't load — A server error occurred. Reload to try again." with no way to
 * recover. This boundary keeps the shell usable: it reports what failed, offers a retry and
 * a sign-out (a stale session is the most common cause), and never imports Node APIs so it
 * renders on the Edge runtime too.
 */
import { useEffect } from "react";
import { AlertTriangle, RefreshCw, LogOut } from "lucide-react";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app-error]", error);
  }, [error]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-6">
      <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2 text-rose-700">
          <AlertTriangle className="h-5 w-5" />
          <h1 className="text-base font-extrabold">Something went wrong rendering this page</h1>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          {error?.message || "Unexpected server error."}
        </p>
        {error?.digest ? (
          <p className="mt-2 font-mono text-[11px] text-slate-400">ref: {error.digest}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800"
          >
            <RefreshCw className="h-4 w-4" /> Retry
          </button>
          <button
            type="button"
            onClick={() => {
              void fetch("/api/auth/logout", { method: "POST" }).finally(() => {
                window.location.href = "/login";
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            <LogOut className="h-4 w-4" /> Sign out and reload
          </button>
        </div>
      </div>
    </main>
  );
}
