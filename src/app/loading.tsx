import { AgsStartup } from "@/components/ui/ags-loader";

/**
 * Route-level loading boundary (App Router).
 *
 * Without this file Next renders a blank document while a route resolves, which on a cold
 * Cloudflare Worker looks like a hung page. The brand loader keeps the viewport occupied and
 * announces the state for assistive tech (role="status" inside AgsStartup).
 */
export default function Loading() {
  return <AgsStartup />;
}
