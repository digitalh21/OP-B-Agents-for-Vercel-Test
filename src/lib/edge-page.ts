/**
 * Edge-safe data layer for SERVER COMPONENTS (pages + layouts).
 *
 * Cloudflare Pages (via @cloudflare/next-on-pages) only runs the Edge runtime, so
 * every `page.tsx` / `layout.tsx` that renders on the server must be tagged
 * `export const runtime = 'edge'`. A page render cannot import `pg` — the whole
 * point of this module is that it offers the SAME function names the pages already
 * call (`getSessionUser`, `requireStaffPage`, `requireMenuAccess`, `getSettings`,
 * `getPublicFlags`, …) but resolves them over `fetch` instead of over a socket:
 *
 *   1. `/api/internal/pg/edge-data` — the Node worker that runs the ORIGINAL
 *      Postgres functions, so an edge render returns byte-identical payloads to a
 *      Node render (no second implementation to drift).
 *   2. `edgeSessionUser()` (Web Crypto cookie + Supabase PostgREST) as a fallback
 *      when no Node worker is reachable, so the guard layer still works on a
 *      pure-edge deployment.
 *
 * Type-only imports (`import type`, `import("…")` in type position) are erased by
 * the compiler, so referencing the Node modules for their types never drags `pg`
 * into the edge bundle.
 *
 * Everything here is fetch/Headers/TextEncoder only: no `fs`, no `path`, no `pg`.
 */
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { edgeSessionUser, isStaffRole, SESSION_COOKIE, verifySessionCookie } from "@/lib/edge-auth";
import { internalOrigin, nodeTierAvailable } from "@/lib/edge-bridge";
import { safeJson } from "@/lib/safe-json";
import { canSeeMenu, fallbackRoute } from "@/lib/menu-visibility";

/* ------------------------------------------------------------------ */
/* Types — taken from the Node implementations so both runtimes agree  */
/* ------------------------------------------------------------------ */

/** Exactly what `getSessionUser()` returns on the Node runtime. */
export type PageUser = NonNullable<Awaited<ReturnType<typeof import("@/lib/auth").getSessionUser>>>;
export type PageFlags = Awaited<ReturnType<typeof import("@/lib/settings").getPublicFlags>>;
export type PageSettings = Awaited<ReturnType<typeof import("@/lib/settings").getSettings>>;
export type PageDiagnostics = Awaited<ReturnType<typeof import("@/lib/diagnostics").getDiagnostics>>;
export type PageFieldPolicy = Awaited<ReturnType<typeof import("@/lib/field-visibility").getFieldPolicy>>;
/** One round trip for the whole console shell (see /api/internal/pg/edge-data). */
export type PageShell = {
  user: PageUser | null;
  impersonatorId: string | null;
  impersonatorName: string | null;
  customUserId: string | null;
  niches: Awaited<ReturnType<typeof import("@/lib/queries").nichesForRole>>["visible"];
  allTotal: number;
  flags: PageFlags;
  requestCounts: Awaited<ReturnType<typeof import("@/lib/request-counts-db").requestCountsFor>> | null;
  navItems: ReturnType<typeof import("@/lib/nav-layout").applyNavLayout>;
};

export const STAFF_ROLES = ["ADMIN", "HR", "MANAGER"] as const;

/** Pure — safe to call anywhere. */
export function isStaff(role: string | null | undefined): boolean {
  return isStaffRole(role);
}

/** Pure env probe (same semantics as `bypassRole()` in src/lib/auth.ts). */
export function bypassRole(): "ADMIN" | "HR" | "MANAGER" | "AGENT" | null {
  const raw = String(process.env.AUTH_BYPASS_ROLE ?? "").trim().toUpperCase();
  return raw === "ADMIN" || raw === "HR" || raw === "MANAGER" || raw === "AGENT" ? raw : null;
}

/* ------------------------------------------------------------------ */
/* Request reconstruction for server components                        */
/* ------------------------------------------------------------------ */

/**
 * Server components get the request as `headers()`/`cookies()`, not as a Request.
 * `edgeSessionUser()` and `internalOrigin()` both take a Request, so rebuild one
 * from the in-flight headers (proto + host + cookie). Never throws: a missing
 * host header degrades to the loopback origin, which is what a self-hosted
 * `next start` would use anyway.
 */
export async function edgeRequest(path = "/_server-component"): Promise<Request> {
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "127.0.0.1:3000";
  const proto = (h.get("x-forwarded-proto") || "http").split(",")[0].trim() || "http";
  const store = await cookies();
  const cookie = store.getAll().map((c) => `${c.name}=${encodeURIComponent(String(c.value))}`).join("; ");
  const fallback = `${proto}://${host}${path}`;
  let url = fallback;
  try {
    // internalOrigin() decides where the Node worker lives (override / CF / loopback).
    url = new URL(path, internalOrigin(new Request(fallback, { headers: cookie ? { cookie } : undefined }))).toString();
    url = `${new URL(fallback).origin}${path}`;
  } catch {
    url = fallback;
  }
  return new Request(url, { headers: cookie ? { cookie } : undefined });
}

/** Bridge origin for the current render (loopback locally, public origin on CF). */
async function bridgeBase(): Promise<string> {
  try {
    return internalOrigin(await edgeRequest());
  } catch {
    return `http://127.0.0.1:${String(process.env.PORT ?? "3000").trim() || "3000"}`;
  }
}

/* ------------------------------------------------------------------ */
/* The bridge call                                                     */
/* ------------------------------------------------------------------ */

const TIMEOUT_MS = 10_000;

/**
 * Calls one allowlisted Node function. Returns null on any failure — every
 * caller below has a sensible degradation path (redirect to /login, empty nav,
 * zero counts) so a cold or missing worker can never turn a page into a 500.
 */
/** In-flight bridge calls, so a render that asks twice pays one Edge -> Node request. */
const bridgeInflight = new Map<string, Promise<unknown>>();

async function edgeCall<T>(fn: string, args: unknown[] = []): Promise<T | null> {
  // Cloudflare Pages has no /api/internal/** in this bundle. Returning null immediately lets
  // every caller fall through to its Edge-native Supabase/Turso path, instead of surfacing a
  // "the worker route was unreachable error during the first render.
  if (!nodeTierAvailable()) return null;
  const key = `${fn}:${JSON.stringify(args ?? [])}`;
  const existing = bridgeInflight.get(key);
  if (existing) return existing as Promise<T | null>;
  const run = async (): Promise<T | null> => {
  try {
    const base = await bridgeBase();
    const store = await cookies();
    const cookie = store.getAll().map((c) => `${c.name}=${String(c.value)}`).join("; ");
    const res = await fetch(new URL("/api/internal/pg/edge-data", base), {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ fn, args }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await safeJson(res)) as { data?: T; error?: string };
    return json && "data" in json ? (json.data as T) : null;
  } catch {
    return null;
  }
  };
  const call = run().finally(() => bridgeInflight.delete(key));
  bridgeInflight.set(key, call);
  return call;
}

/* ------------------------------------------------------------------ */
/* Per-render memo                                                     */
/* ------------------------------------------------------------------ */

/**
 * A page routinely asks for the same payload twice (`requireStaffPage()` and then
 * `getPublicFlags()`); on a remote worker that is a duplicated ~200 ms round trip
 * inside one render. Keyed by the caller's cookie so two users never share an
 * entry, with a short TTL so a page render still sees fresh data.
 */
const TTL_MS = 5_000;
const MAX_ENTRIES = 60;
const memo = new Map<string, { at: number; value: unknown }>();

async function memoized<T>(key: string, load: () => Promise<T | null>): Promise<T | null> {
  let ck = key;
  try {
    const store = await cookies();
    ck = `${store.get(SESSION_COOKIE)?.value ?? "anon"}|${key}`;
  } catch {
    /* outside a request context — no memo */
  }
  const hit = memo.get(ck);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T | null;
  const value = await load();
  if (value !== null) {
    if (memo.size > MAX_ENTRIES) memo.clear();
    memo.set(ck, { at: Date.now(), value });
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* Session guards (drop-in replacements for src/lib/auth.ts)           */
/* ------------------------------------------------------------------ */

/** Signed-in user, or null. Bridge first (identical row), edge cookie/REST second. */
export async function getSessionUser(): Promise<PageUser | null> {
  const viaWorker = await memoized<PageUser>("sessionUser", () => edgeCall<PageUser>("sessionUser"));
  if (viaWorker) return viaWorker;
  const fallback = await edgeSessionUser(await edgeRequest().catch(() => new Request("http://127.0.0.1:3000/_edge")));
  if (fallback) return { ...fallback, phone: null, primaryNicheId: null } as unknown as PageUser;
  /* last resort: resolve the identity straight from Supabase over HTTP (Edge-native) */
  try {
    const id = await getUserId();
    if (id) {
      const { restUserById } = await import("@/lib/supabase-rest");
      const u = await restUserById(id);
      if (u) return { id: u.id, name: u.name ?? "", email: u.email, role: u.role, phone: u.phone ?? null, primaryNicheId: null } as unknown as PageUser;
    }
    if (previewMode()) {
      const role = String(process.env.AUTH_BYPASS_ROLE ?? "").trim().toUpperCase();
      const { restSelect } = await import("@/lib/supabase-rest");
      const rows = await restSelect<{ id: string; name: string; email: string; role: string; phone: string | null }>("users", { role: "eq." + role, limit: 1 });
      const u = rows[0];
      if (u) return { id: u.id, name: u.name ?? "", email: u.email, role: u.role as never, phone: u.phone ?? null, primaryNicheId: null } as unknown as PageUser;
    }
  } catch {
    /* the caller decides how to degrade */
  }
  return null;
}

/** Server-component guard: any signed-in role. */
export async function requireUser(): Promise<PageUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

/** Staff-only page: agents bounce to the agent console (same as Node version). */
export async function requireStaffPage(): Promise<PageUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!isStaff(user.role)) redirect("/agent");
  return user;
}

/** Agent-only page: staff bounce to the pipeline. */
export async function requireAgentPage(): Promise<PageUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "AGENT") redirect("/pipeline");
  return user;
}

export const requireStaff = requireStaffPage;

/** Signed-in user id or null — no database call at all (Web Crypto only). */
export async function getUserId(): Promise<string | null> {
  try {
    return await verifySessionCookie(await edgeRequest());
  } catch {
    return null;
  }
}

/** The staff id behind "Switch as User", read straight from the signed cookie. */
export async function getImpersonatorId(): Promise<string | null> {
  try {
    const store = await cookies();
    const raw = store.get("tc_impersonator")?.value;
    if (!raw) return null;
    // Only the id part is needed here; the layout re-checks it against the worker.
    const [id] = raw.split(".");
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id ?? "") ? id : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Settings / flags (drop-in replacements for src/lib/settings.ts)     */
/* ------------------------------------------------------------------ */

export async function getSettings(): Promise<PageSettings> {
  const data = await memoized<PageSettings>("settings", () => edgeCall<PageSettings>("settings"));
  if (data) return data;
  // Edge-native: read system_settings over Supabase REST. Fail open to {} so every page
  // still applies its own documented DEFAULT_* constants.
  try {
    const { restSettings } = await import("@/lib/supabase-rest");
    const rows = await restSettings();
    if (rows.length > 0) {
      const map: Record<string, string> = {};
      for (const r of rows) map[r.key] = r.value ?? "";
      return map as unknown as PageSettings;
    }
  } catch {
    /* fall through */
  }
  return {} as PageSettings;
}

export async function getSetting(key: string): Promise<string> {
  const data = await edgeCall<string>(`setting`, [key]);
  return typeof data === "string" ? data : "";
}

export async function getPublicFlags(viewer?: { id: string; role: string }): Promise<PageFlags> {
  const key = `flags:${viewer?.id ?? "anon"}`;
  const data = await memoized<PageFlags>(key, () => edgeCall<PageFlags>("publicFlags", [viewer ?? null]));
  if (data) return data;
  // Edge-native flags: identical payload, built by the same pure parsers from REST rows.
  try {
    const { restPublicFlags } = await import("@/lib/supabase-rest");
    const flags = await restPublicFlags({ role: viewer?.role ?? null });
    if (flags && typeof flags === "object") return flags as unknown as PageFlags;
  } catch {
    /* fall through to the permissive empty object */
  }
  return {} as PageFlags;
}

export async function getDiagnostics(): Promise<PageDiagnostics | null> {
  return edgeCall<PageDiagnostics>("diagnostics");
}

export async function getFieldPolicy(): Promise<PageFieldPolicy> {
  const data = await edgeCall<PageFieldPolicy>("fieldPolicy");
  return data ?? ({} as PageFieldPolicy);
}

/**
 * The Postgres schema bootstrap is the Node worker's job — every edge call lands
 * on a worker route that calls `ensureTables()` itself, so the page render does
 * not have to (and cannot) run DDL.
 */
export async function ensureSeed(): Promise<void> {
  await edgeCall("ensureTables");
}

/* ------------------------------------------------------------------ */
/* Menu access (drop-in replacement for src/lib/menu-guard.ts)         */
/* ------------------------------------------------------------------ */

/**
 * Route Matrix guard for an edge page. Uses the very same pure helpers as the
 * Node version (`canSeeMenu` / `fallbackRoute` from src/lib/menu-visibility.ts,
 * which is dependency-free) — only the flags payload arrives over fetch.
 */
export async function requireMenuAccess(href: string): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const flags = await getPublicFlags();
  // No flags at all means the worker was unreachable: do not lock anyone out of
  // a page the sidebar already links to.
  if (!flags || !Object.keys(flags).length) return;
  if (canSeeMenu(href, user.role, flags.menuVisibility)) return;
  const target = fallbackRoute(user.role, flags.menuVisibility);
  redirect(target === href ? "/login" : target);
}

/* ------------------------------------------------------------------ */
/* Console shell + public profile reads                                */
/* ------------------------------------------------------------------ */

/**
 * Everything `(app)/layout.tsx` needs, in ONE request to the Node worker.
 * Returns null when there is no session (the layout redirects to /login).
 */
export async function edgeShell(): Promise<PageShell | null> {
  const shell = await memoized<PageShell>("shell", () => edgeCall<PageShell>("shell"));
  if (shell?.user) return shell;
  const user = await getSessionUser();
  if (!user) return null;
  const flags = await getPublicFlags({ id: user.id, role: user.role });
  return {
    user,
    impersonatorId: null,
    impersonatorName: null,
    customUserId: null,
    niches: [] as never[],
    allTotal: 0,
    flags,
    requestCounts: null as PageShell["requestCounts"],
    navItems: [] as PageShell["navItems"],
  } as PageShell;
}

/** `/profiles/[slug]` — the public digital profile card. */
export async function publicProfileBySlug<T>(slug: string): Promise<T | null> {
  return edgeCall<T>("publicProfileBySlug", [slug]);
}

/** Settings keys the public verifier page reads (mirrors SETTING_KEYS). */
export const PUBLIC_SETTING_KEYS = {
  verifyIdEnabled: "verify_id_enabled",
  verifyPublicNote: "verify_public_note",
} as const;

/* ------------------------------------------------------------------ */
/* Cloudflare-native fallbacks (Supabase PostgREST, no Node tier)      */
/* ------------------------------------------------------------------ */

/** True when the deployment advertises a preview identity (AUTH_BYPASS_ROLE). */
export function previewMode(): boolean {
  return Boolean(String(process.env.AUTH_BYPASS_ROLE ?? "").trim());
}

export type ShellOutcome =
  | { kind: "ok"; shell: PageShell }
  | { kind: "anon" }
  | { kind: "unreachable"; reason: string };

/**
 * The console shell without a Node runtime.
 *
 * `edgeShell()` alone cannot tell "signed out" from "data tier unreachable", and conflating
 * those two is what produced the /login ⇄ /dashboard 307 loop on Pages: an unresolvable
 * session redirected to /login, while /login (bypass configured) redirected back here.
 * This returns an explicit status so the layout can render a recovery screen instead of
 * bouncing forever.
 */
export async function edgeShellDetailed(): Promise<ShellOutcome> {
  const viaWorker = await memoized<PageShell>("shell", () => edgeCall<PageShell>("shell"));
  if (viaWorker?.user) return { kind: "ok", shell: viaWorker };

  const cookieId = await getUserId();
  if (!cookieId && !previewMode()) return { kind: "anon" };

  try {
    const { restPublicFlags, restUserById, restSelect, restStatus } = await import("@/lib/supabase-rest");
    const { navForRole } = await import("@/lib/rbac");
    const { applyNavLayout } = await import("@/lib/nav-layout");
    const { normalizeRole } = await import("@/lib/menu-visibility");

    let user = await getUserId().then((id) => (id ? restUserById(id) : null));
    if (!user && previewMode()) {
      const role = String(process.env.AUTH_BYPASS_ROLE ?? "").trim().toUpperCase();
      const rows = await restSelect<{ id: string; name: string; email: string; role: string; is_active: boolean | null; phone: string | null }>(
        "users",
        { role: `eq.${role}`, order: "created_at.asc", limit: 1 },
      );
      user = rows[0] ?? null;
    }
    if (!user) return { kind: "anon" };

    const flagsRaw = await restPublicFlags({ role: user.role });
    const flags = flagsRaw as unknown as PageFlags;
    const flagsAny = flagsRaw as unknown as { menuVisibility?: unknown; navLayout?: unknown };
    const niches = await restSelect<never>("niches", { order: "name.asc", limit: 200 }).catch(() => [] as never[]);
    const navItems = applyNavLayout(
      navForRole(normalizeRole(user.role) as never, { menuVisibility: flagsAny.menuVisibility as never }).map((n: { href: string; label: string; icon: string; badge?: string }) => ({
        href: n.href,
        label: n.label,
        icon: n.icon,
        badge: n.badge,
      })),
      flagsAny.navLayout as never,
    );

    return {
      kind: "ok",
      shell: {
        user: { id: user.id, name: user.name ?? "", email: user.email, role: user.role, phone: user.phone ?? null, primaryNicheId: null } as unknown as PageUser,
        impersonatorId: null,
        impersonatorName: null,
        customUserId: null,
        niches: niches as never,
        allTotal: 0,
        flags,
        requestCounts: null,
        navItems: navItems as never,
      },
    };
  } catch (e) {
    const status = await restStatusSafe();
    return { kind: "unreachable", reason: `${e instanceof Error ? e.message : String(e)}${status ? ` · rest:${status}` : ""}` };
  }
}

async function restStatusSafe(): Promise<string | null> {
  try {
    const { restStatus } = await import("@/lib/supabase-rest");
    const s = restStatus();
    return s.configured ? `configured@${s.host}` : s.reason ?? "not configured";
  } catch {
    return null;
  }
}
