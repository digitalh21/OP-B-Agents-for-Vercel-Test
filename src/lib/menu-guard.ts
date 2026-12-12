import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { getPublicFlags } from "@/lib/settings";
import { canSeeMenu, fallbackRoute } from "@/lib/menu-visibility";

/**
 * Server-side route guard for the Role Menu & Route Visibility Matrix.
 *
 * Hiding a sidebar link is not enforcement — typing the URL would still work, and
 * a client-side redirect serves the page's HTML first. This runs inside the page's
 * own server component, BEFORE anything renders, so a hidden route returns a
 * redirect with no content leaked.
 *
 * It reads the ACTIVE session role, so it applies identically while an Admin is
 * using "Switch as User": preview an agent and the agent's restrictions are real,
 * not cosmetic.
 *
 * Usage — one line in each page, after its existing auth guard:
 *   await requireMenuAccess("/pipeline");
 */
export async function requireMenuAccess(href: string): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const flags = await getPublicFlags();
  if (canSeeMenu(href, user.role, flags.menuVisibility)) return;

  // Never bounce to a route that is itself hidden, and never bounce away from the
  // pinned escape hatch.
  const target = fallbackRoute(user.role, flags.menuVisibility);
  redirect(target === href ? "/login" : target);
}
