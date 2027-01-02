/**
 * Edge-safe session resolution for the Turso-backed routes.
 *
 * The Node routes keep using `getSessionUser()` (cookie + Postgres lookup).
 * Edge route handlers cannot import `pg`, so this module:
 *
 *   1. verifies the signed `tc_session` cookie with Web Crypto (same HMAC as
 *      src/lib/password.ts — no Node `crypto` import), then
 *   2. resolves the user row through whichever edge-reachable source exists:
 *        a. Supabase PostgREST (service-role key) — pure fetch, works on
 *           Cloudflare Pages and Vercel Edge with no Node runtime at all;
 *        b. the Node side-effect bridge (`/api/internal/side-effects`), which
 *           runs the exact same `getSessionUser()` as every other route.
 *
 * The user row is always read from the database, so role changes and
 * deactivated accounts take effect immediately — nothing is trusted from the
 * cookie beyond the user id.
 */

import { internalOrigin } from "@/lib/edge-bridge";
import { safeJson } from "@/lib/safe-json";

export type EdgeRole = "ADMIN" | "HR" | "MANAGER" | "AGENT";
export type EdgeUser = { id: string; name: string; email: string; role: EdgeRole };

export const SESSION_COOKIE = "tc_session";
export const isStaffRole = (role: string | null | undefined): boolean => role === "ADMIN" || role === "HR" || role === "MANAGER";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();

/** Same digest as `signHmac()` in src/lib/password.ts: HMAC-SHA256 hex, first 32 chars. */
async function sign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  let hex = "";
  for (const b of new Uint8Array(sig)) hex += b.toString(16).padStart(2, "0");
  return hex.slice(0, 32);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = part.slice(i + 1).trim();
    }
  }
  return out;
}

/** Returns the signed-in user id, or null when the cookie is absent/forged. */
export async function verifySessionCookie(request: Request): Promise<string | null> {
  const secret = (process.env.AUTH_SECRET ?? "").trim();
  if (secret.length < 16) return null;
  const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE];
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [id, ts, sig] = parts;
  if (!UUID_RE.test(id)) return null;
  return timingSafeEqual(await sign(`${id}.${ts}`, secret), sig) ? id : null;
}

/* ------------------------------------------------------------------ */
/* User lookup                                                         */
/* ------------------------------------------------------------------ */

function supabaseRest(): { base: string; key: string } | null {
  const raw = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!raw || !key) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return { base: `${u.protocol}//${u.host}`, key };
  } catch {
    return null;
  }
}

async function viaPostgrest(userId: string): Promise<EdgeUser | null> {
  const sb = supabaseRest();
  if (!sb) return null;
  try {
    const res = await fetch(
      `${sb.base}/rest/v1/users?id=eq.${encodeURIComponent(userId)}&select=id,name,email,role,is_active&limit=1`,
      { headers: { apikey: sb.key, Authorization: `Bearer ${sb.key}` }, cache: "no-store", signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return null;
    const rows = (await safeJson(res)) as Array<{ id: string; name: string | null; email: string | null; role: string; is_active: boolean | null }>;
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || row.is_active === false) return null;
    return { id: row.id, name: row.name ?? "", email: row.email ?? "", role: row.role as EdgeRole };
  } catch {
    return null;
  }
}

/** Same-origin call into the Node bridge, which runs the normal `getSessionUser()`. */
async function viaBridge(request: Request): Promise<EdgeUser | null> {
  try {
    const url = new URL("/api/internal/side-effects", internalOrigin(request));
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: request.headers.get("cookie") ?? "" },
      body: JSON.stringify({ op: "session" }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await safeJson(res)) as { user?: EdgeUser | null };
    return json.user ?? null;
  } catch {
    return null;
  }
}

/**
 * The authenticated user for an Edge request, or null.
 * `AUTH_BYPASS_ROLE` previews are resolved through the bridge, exactly as the
 * Node routes resolve them.
 */
export async function edgeSessionUser(request: Request): Promise<EdgeUser | null> {
  const userId = await verifySessionCookie(request);
  if (userId) {
    const viaRest = await viaPostgrest(userId);
    if (viaRest) return viaRest;
    return viaBridge(request);
  }
  const hasSessionCookie = Boolean(parseCookies(request.headers.get("cookie"))[SESSION_COOKIE]);
  if (hasSessionCookie || (process.env.AUTH_BYPASS_ROLE ?? "").trim()) {
    return viaBridge(request);
  }
  return null;
}
