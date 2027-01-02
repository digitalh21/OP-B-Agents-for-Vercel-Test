import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { profiles, users } from "@/db/schema";
import { signHmac } from "@/lib/password";

// Re-exported from the pure (Next-free) module so CLI scripts like
// src/db/seed.ts can hash/verify without importing next/headers.
export { hashPassword, verifyPassword } from "@/lib/password";

export const SESSION_COOKIE = "tc_session";

/**
 * Session signing secret — sourced ONLY from AUTH_SECRET.
 *
 * There is deliberately no hardcoded production fallback: a placeholder secret
 * would let anyone forge a session cookie for any user id. In production a
 * missing/short secret fails loudly at sign/verify time instead of silently
 * degrading to a known value. Local development keeps a per-process random
 * secret so `npm run dev` works before .env is filled in (it is not a
 * credential — it is generated fresh and never valid across restarts).
 */
const DEV_SECRET = `dev-only-${crypto.randomUUID()}`;

function sessionSecret(): string {
  const raw = (process.env.AUTH_SECRET ?? "").trim();
  if (raw.length >= 16) return raw;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "AUTH_SECRET is missing or shorter than 16 characters. Refusing to sign session cookies with a placeholder — set AUTH_SECRET in the environment.",
    );
  }
  return DEV_SECRET;
}

export type Role = "ADMIN" | "HR" | "MANAGER" | "AGENT";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  primaryNicheId: number | null;
};

function sign(payload: string) {
  return signHmac(payload, sessionSecret());
}

export function encodeSession(userId: string) {
  const payload = `${userId}.${Date.now()}`;
  return `${payload}.${sign(payload)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Coerces an untrusted value (JSON body / query string) into a user UUID,
 * or null when the value is not a well-formed UUID.
 * Replaces the old `Number(body.userId)` pattern now that ids are UUIDs.
 */
export function asUserId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return UUID_RE.test(v) ? v : null;
}

export function decodeSession(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [id, ts, sig] = parts;
  if (sign(`${id}.${ts}`) !== sig) return null;
  // user ids are UUID strings now — reject anything else instead of Number() parsing
  return UUID_RE.test(id) ? id : null;
}

const USER_COLUMNS = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  phone: users.phone,
  primaryNicheId: users.primaryNicheId,
  isActive: users.isActive,
};

type UserRow = {
  id: string;
  name: string;
  email: string;
  role: string;
  phone: string | null;
  primaryNicheId: number | null;
  isActive: boolean;
};

const toSessionUser = (r: UserRow): SessionUser => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role as Role,
  phone: r.phone,
  primaryNicheId: r.primaryNicheId,
});

/* ------------------------------------------------------------------ */
/* Login bypass (direct console access)                                */
/* ------------------------------------------------------------------ */

const BYPASS_ROLES: Role[] = ["ADMIN", "HR", "MANAGER", "AGENT"];

/**
 * The role granted without credentials, or null when the bypass is disabled.
 *
 * Enable with AUTH_BYPASS_ROLE=ADMIN (optionally AUTH_BYPASS_EMAIL to pick a
 * specific account). Every request then resolves to that identity, so the app
 * layout, all pages and all API routes open directly — no login form, no
 * cookie. Leave the variable UNSET in production; the signed-cookie check stays
 * the only way in, and nothing about it is weakened when the bypass is off.
 */
export function bypassRole(): Role | null {
  const raw = (process.env.AUTH_BYPASS_ROLE ?? "").trim().toUpperCase();
  return (BYPASS_ROLES as string[]).includes(raw) ? (raw as Role) : null;
}

/** Synthetic id used only when the bypass is on and no real row can be loaded. */
const BYPASS_ID = "00000000-0000-4000-8000-0000000000ad";

/**
 * Resolves the bypass identity.
 *
 * A REAL row of that role is preferred so every join, wallet balance, quota,
 * ownership check and audit log behaves exactly as it does for a normal login.
 * Only when the database is unreachable, or holds no user with that role, does
 * it fall back to a synthetic identity — which still renders the console shell
 * rather than an error page.
 */
async function bypassUser(role: Role): Promise<SessionUser> {
  const wantedEmail = (process.env.AUTH_BYPASS_EMAIL ?? "").trim().toLowerCase();
  try {
    // 1. the exact account named by AUTH_BYPASS_EMAIL, if it exists with this role
    if (wantedEmail) {
      const [named] = await db
        .select(USER_COLUMNS)
        .from(users)
        .where(and(eq(users.role, role), eq(users.email, wantedEmail)))
        .limit(1);
      if (named) return toSessionUser(named);
    }
    // 2. otherwise ANY real user with the role. This matters: a synthetic id has
    //    no row in `users`, so every profile/agent/quota query 404s and the
    //    console renders empty. Only fall through to (3) when the role genuinely
    //    has no account yet.
    const [any] = await db.select(USER_COLUMNS).from(users).where(eq(users.role, role)).limit(1);
    if (any) return toSessionUser(any);
  } catch {
    // database unreachable — fall through to the synthetic identity
  }
  return {
    id: BYPASS_ID,
    name: `${role[0]}${role.slice(1).toLowerCase()} · direct access`,
    email: wantedEmail || `direct-access@${role.toLowerCase()}.local`,
    role,
    phone: null,
    primaryNicheId: null,
  };
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const userId = decodeSession(store.get(SESSION_COOKIE)?.value);
  if (userId) {
    try {
      const [row] = await db.select(USER_COLUMNS).from(users).where(eq(users.id, userId)).limit(1);
      // A real, active session always wins over the bypass.
      if (row && row.isActive) return toSessionUser(row);
    } catch {
      // database unreachable — fall through so the bypass can still render
    }
  }

  const role = bypassRole();
  if (!role) return null;
  return bypassUser(role);
}

export const STAFF_ROLES: Role[] = ["ADMIN", "HR", "MANAGER"];

export function isStaff(role: Role | string) {
  return STAFF_ROLES.includes(role as Role);
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new HttpError(401, "Not authenticated");
  return user;
}

export async function requireStaff(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isStaff(user.role)) throw new HttpError(403, "Staff access required");
  return user;
}

export async function requireRole(roles: Role[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!roles.includes(user.role)) throw new HttpError(403, "Insufficient permissions");
  return user;
}

export async function setSessionCookie(userId: string) {
  const store = await cookies();
  store.set(SESSION_COOKIE, encodeSession(userId), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

/* ------------------------------------------------------------------ */
/* Secure management impersonation ("Switch as User" / View as Agent)  */
/* ------------------------------------------------------------------ */

export const IMPERSONATOR_COOKIE = "tc_impersonator";

/**
 * Stores the ORIGINAL staff user's id in a signed cookie while the session
 * cookie is swapped to the impersonated account. HMAC-signed, httpOnly.
 */
export async function setImpersonatorCookie(staffUserId: string) {
  const store = await cookies();
  const payload = `${staffUserId}.${Date.now()}`;
  store.set(IMPERSONATOR_COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12, // 12h hard cap for any impersonation session
  });
}

/** Returns the original staff user id when impersonating, else null. */
export async function getImpersonatorId(): Promise<string | null> {
  const store = await cookies();
  return decodeSession(store.get(IMPERSONATOR_COOKIE)?.value);
}

export async function clearImpersonatorCookie() {
  const store = await cookies();
  store.delete(IMPERSONATOR_COOKIE);
}

export async function getOrgPosition(userId: string): Promise<string | null> {
  try {
    const [row] = await db
      .select({ profileRole: profiles.role, orgLevel: users.orgLevel })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1);
    return row?.profileRole ?? row?.orgLevel ?? null;
  } catch {
    return null;
  }
}

/** Server-component guard: staff-only pages bounce agents back to the agent console. */
export async function requireStaffPage(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!isStaff(user.role)) redirect("/agent");
  return user;
}

/** Server-component guard: agent-only pages bounce staff to the pipeline. */
export async function requireAgentPage(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "AGENT") redirect("/pipeline");
  return user;
}
