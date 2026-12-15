import type { MetadataRoute } from "next";

/**
 * Web App Manifest — lets Android Chrome (and other installable browsers)
 * offer "Install app" so the CRM can be added to the home screen like a
 * native app. Served automatically by Next.js at /manifest.webmanifest.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Auto Growth Systems — Telecalling CRM & HR Suite",
    short_name: "AGS CRM",
    description:
      "Auto Growth Systems — enterprise telecalling CRM and HR suite with RBAC, a 1M-lead pipeline, approvals, payouts and KYC.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#ffffff",
    theme_color: "#1d4ed8",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
