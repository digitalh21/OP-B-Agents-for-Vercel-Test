import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { bypassRole } from "@/lib/auth";
import { landingRoute } from "@/lib/rbac";

export const dynamic = "force-dynamic";

/**
 * Sign-in page.
 *
 * When AUTH_BYPASS_ROLE is set there is nothing to sign in for — every request
 * already resolves to that identity — so /login goes straight to the console
 * instead of showing a form that would only confuse a reviewer.
 */
export default async function LoginPage() {
  const role = bypassRole();
  if (role) redirect(landingRoute(role));
  return <LoginForm />;
}
