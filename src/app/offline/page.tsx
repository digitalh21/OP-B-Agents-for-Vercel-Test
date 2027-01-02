export const runtime = 'edge';
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Offline — AGS CRM",
  robots: { index: false, follow: false },
};

/**
 * Static offline fallback (`/offline`). Precached by the service worker and
 * shown only when a navigation fails while the device has no connection — the
 * CRM's API routes are never served from cache, so this page never shows stale
 * lead data.
 */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-sm font-black text-white">
          AGS
        </span>
        <h1 className="mt-4 text-lg font-extrabold text-slate-900">You are offline</h1>
        <p className="mt-1 text-sm text-slate-500">
          AGS CRM needs a connection to load live leads, call notes and settings. Reconnect and try again — nothing you
          saved is lost.
        </p>
        <a
          href="/"
          className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white"
        >
          Try again
        </a>
      </div>
    </main>
  );
}
