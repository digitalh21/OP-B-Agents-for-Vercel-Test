export const runtime = 'edge';
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { PwaProvider } from "@/components/pwa/pwa-provider";
import { AppToaster } from "@/components/shared/app-toaster";
import "./globals.css";

export const metadata: Metadata = {
  title: "Auto Growth Systems — Telecalling CRM & HR Suite",
  description:
    "Auto Growth Systems — enterprise telecalling CRM and HR suite with RBAC, a 1M-lead pipeline, approvals, payouts and KYC.",
  applicationName: "AGS CRM",
  // Explicit link to the static PWA manifest (public/manifest.json). The file is
  // a plain static asset so it stays cacheable by the service worker and by any
  // CDN, and it is the single source of icons, theme colour and display mode.
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "AGS CRM",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icons/icon-180.png", sizes: "180x180", type: "image/png" }],
    shortcut: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  formatDetection: { telephone: false },
  other: {
    // Android Chrome "Add to Home Screen" hints.
    "mobile-web-app-capable": "yes",
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-status-bar-style": "default",
    "apple-mobile-web-app-title": "AGS CRM",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#1d4ed8" },
    { media: "(prefers-color-scheme: dark)", color: "#0f172a" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // NO dynamic API here (no cookies()/headers(), no settings read). A single dynamic
  // call in the root layout makes every route below it — including Next's internal
  // /_not-found, which has no userland file to tag — a Node-runtime render, and
  // @cloudflare/next-on-pages then refuses the whole Pages deployment. The toast theme
  // is applied by <AppToaster> from its localStorage cache and refreshed live by the
  // in-app flag poll (ags-toast-style), so nothing is lost.
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* restore the saved palette before first paint (Day / Dark / Grown) */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("ags-theme")||"day";if(t!=="day"&&t!=="dark"&&t!=="grown")t="day";document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme="day";}`,
          }}
        />
      </head>
      <body className="antialiased">
        <PwaProvider>{children}</PwaProvider>
        <AppToaster />
      </body>
    </html>
  );
}
