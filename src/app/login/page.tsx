import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { getSessionUser, previewMode } from "@/lib/edge-page";
import { landingRoute } from "@/lib/rbac";

export const runtime = "edge";

export const dynamic = "force-dynamic";

/**
 * Sign-in page.
 *
 * This page used to bounce straight to the console whenever AUTH_BYPASS_ROLE was set —
 * based on *configuration*, without checking that an identity could actually be resolved.
 * On Cloudflare Pages, where the Postgres workers are parked, the bypass identity could not
 * be resolved, so /login redirected to /dashboard and the console layout redirected back to
 * /login: an infinite 307 loop that Cloudflare surfaces as
 * "This page couldn't load — A server error occurred."
 *
 * It now redirects only when a session really resolved, and otherwise renders the form with
 * an explicit preview action.
 */
export default async function LoginPage() {
  const user = await getSessionUser().catch(() => null);
  if (user) redirect(landingRoute(user.role));
  return <LoginForm preview={previewMode()} />;
}
