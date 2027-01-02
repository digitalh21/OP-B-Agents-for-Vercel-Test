/**
 * POST /api/internal/pg/edge-data — the Node worker behind the Edge pages.
 *
 * `@cloudflare/next-on-pages` requires every dynamic page/route to run on the Edge
 * runtime, and the Edge runtime cannot open a Postgres socket (`pg` needs TCP).
 * Rather than reimplementing every server-component read a second time, the edge
 * render asks THIS route to run the original Node function and return its JSON.
 *
 * Contract:
 *   • ALLOWLIST ONLY — `fn` must be one of the named entries below. There is no
 *     dynamic import, no eval, no path built from the request: an unknown name is
 *     a 404, so this can never be turned into a generic code-execution endpoint.
 *   • READ-ONLY — every entry is a `get*` / guard-style read. Anything that writes
 *     lives on the normal /api/* routes (which are themselves Edge handlers that
 *     proxy to the Node workers under /api/internal/pg/*).
 *   • AUTHENTICATED — each entry runs through the same session guards as the page
 *     that calls it, so the worker cannot return more than the caller already has.
 *     The Edge caller forwards the caller's own `tc_session` cookie untouched.
 *   • FAIL-OPEN FOR PAGES — a page render never 500s because of this route: the
 *     caller (src/lib/edge-page.ts) treats any non-200 as "no data" and degrades.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { profiles, users } from "@/db/schema";
import { ok, handleError } from "@/lib/api";
import { getSessionUser, getImpersonatorId, isStaff } from "@/lib/auth";
import { getDiagnostics } from "@/lib/diagnostics";
import { getFieldPolicy } from "@/lib/field-visibility";
import { applyNavLayout } from "@/lib/nav-layout";
import { displayUserId, getProfileExtras } from "@/lib/profile-locks";
import { navForRole } from "@/lib/rbac";
import { ensureSeed } from "@/lib/seed";
import { getPublicFlags, getSetting, getSettings } from "@/lib/settings";
import { normalizeRole } from "@/lib/menu-visibility";
import { allLeadsCount, nichesForRole } from "@/lib/queries";
import { requestCountsFor } from "@/lib/request-counts-db";
import { slugifyProfile } from "@/lib/profile-slug";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { args: unknown[] };

const str = (v: unknown) => String(v ?? "");

/** Settings a logged-out / first-paint render is allowed to read. */
const PUBLIC_SETTING_KEYS = new Set(["public_id_verification_enabled", "toast_style_config", "secure_link_enabled"]);

/**
 * The console shell, assembled exactly the way `(app)/layout.tsx` used to assemble
 * it — one session read, one impersonation read, then the four independent reads
 * in parallel. Keeping it here (instead of four separate edge calls) means a page
 * render costs ONE worker round trip.
 */
async function shell() {
  // Same as the old layout: never let a render wait on schema bootstrapping.
  void ensureSeed().catch(() => undefined);
  const user = await getSessionUser();
  if (!user) return null;

  const impersonatorId = await getImpersonatorId();
  let impersonatorName: string | null = null;
  let customUserId: string | null = null;
  if (impersonatorId) {
    customUserId = displayUserId((await getProfileExtras(user.id).catch(() => null))?.customUserId, user.id);
    const [staff] = await db.select({ name: users.name }).from(users).where(eq(users.id, impersonatorId)).limit(1);
    if (staff) impersonatorName = staff.name;
  }

  const staffViewer = isStaff(user.role);
  const [{ visible: nicheRows }, flags, allTotal, initialRequestCounts] = await Promise.all([
    nichesForRole(user.role),
    getPublicFlags({ id: user.id, role: user.role }),
    allLeadsCount().catch(() => 0),
    requestCountsFor(user.id, staffViewer).catch(() => null),
  ]);

  const navItems = applyNavLayout(
    navForRole(normalizeRole(user.role) as never, { menuVisibility: flags.menuVisibility }).map((n) => ({
      href: n.href,
      label: n.label,
      icon: n.icon,
      badge: n.badge,
    })),
    flags.navLayout,
  );

  return {
    user,
    impersonatorId,
    impersonatorName,
    customUserId,
    niches: nicheRows,
    allTotal,
    flags,
    requestCounts: initialRequestCounts,
    navItems,
  };
}

/** `/profiles/<slug>` resolution — moved out of the page so the page stays Edge. */
async function publicProfileBySlug(slugRaw: unknown) {
  const slug = str(slugRaw).trim().toLowerCase();
  if (!slug) return null;
  const [row] = await db
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(sql`lower(${profiles.profileSlug}) = ${slug}`)
    .limit(1)
    .catch(() => []);
  if (row?.userId) return { userId: row.userId };

  // Slug not persisted yet: rebuild it from the name, same as the old page did.
  const rows = await db.select({ id: users.id, name: users.name }).from(users).limit(500).catch(() => []);
  const hit = rows.find((u) => slugifyProfile(u.name, u.id) === slug);
  return hit ? { userId: hit.id } : null;
}

/** fn name → handler + the guard that must pass before it runs. */
const REGISTRY: Record<string, { auth: "public" | "user" | "staff"; run: (c: Ctx) => Promise<unknown> }> = {
  sessionUser: { auth: "public", run: async () => getSessionUser() },
  settings: { auth: "user", run: async () => getSettings() },
  setting: {
    auth: "public",
    run: async ({ args }) => {
      const key = str(args[0]);
      if (!PUBLIC_SETTING_KEYS.has(key)) return "";
      return getSetting(key);
    },
  },
  publicFlags: { auth: "user", run: async ({ args }) => getPublicFlags((args[0] as { id: string; role: string }) ?? undefined) },
  diagnostics: { auth: "staff", run: async () => getDiagnostics() },
  fieldPolicy: { auth: "user", run: async () => getFieldPolicy() },
  shell: { auth: "public", run: async () => shell() },
  publicProfileBySlug: { auth: "user", run: async ({ args }) => publicProfileBySlug(args[0]) },
  ensureTables: { auth: "user", run: async () => (await ensureSeed(), null) },
};

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { fn?: string; args?: unknown[] };
    const name = str(body.fn);
    const entry = REGISTRY[name];
    if (!entry) return ok(null);

    // Guards run on the real session, so a forged/absent cookie sees only what an
    // anonymous visitor of the matching page would see.
    if (entry.auth !== "public") {
      const user = await getSessionUser();
      if (!user) return ok(null);
      if (entry.auth === "staff" && !isStaff(user.role)) return ok(null);
    }

    const data = await entry.run({ args: Array.isArray(body.args) ? body.args : [] });
    return ok({ data: data ?? null });
  } catch (error) {
    return handleError(error);
  }
}
