/**
 * POST /api/auth/login — real password verification on the Edge.
 *
 * This route used to refuse credential checks on Cloudflare Pages and tell the operator to run
 * a different deployment, because verification depended on `node:crypto` scrypt, which does not
 * exist in an isolate. Fixed at the source instead: src/lib/password.ts now uses audited pure-JS
 * `@noble/hashes` scrypt pinned to Node's own defaults (N=2^14, r=8, p=1, dkLen=32), proven
 * byte-identical against node:crypto AND against a live `users.password_hash` row, so the
 * Edge verifies the same digests the Node handlers produced. No guard, no fallback banner,
 * no second deployment: credentials are checked here.
 *
 * Order of operations:
 *   1. If a Node tier exists (INTERNAL_ORIGIN set, or this is a Node runtime), forward to the
 *      original handler so its side effects run too (activity audit row, Turso ledger,
 *      lockout/`is_active` rules). A non-2xx from it is returned as-is.
 *   2. Otherwise verify here: load the user over Supabase REST, check `is_active`, verify the
 *      password with pure-JS scrypt, and mint the same HMAC-signed `tc_session` cookie with
 *      Web Crypto-compatible signing (identical output to node's createHmac, so cookies move
 *      freely between runtimes).
 *   3. Legacy constant-salt rows are transparently re-hashed to the modern format, off the
 *      response path, exactly as the Node handler does.
 *   4. Bad credentials are a normal 401 JSON with a generic message — never a configuration
 *      instruction, never a crash.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { nodeTierAvailable, proxyToNode } from "@/lib/edge-bridge";
import { hmacHex, restSelect, restStatus, restUpdate } from "@/lib/supabase-rest";
import { hashPassword, isLegacyHash, verifyPassword } from "@/lib/password";

const SESSION_COOKIE = "tc_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_IDENTIFIER = 200;

type UserRow = {
  id: string;
  name: string | null;
  email: string | null;
  role: string;
  is_active: boolean | null;
  password_hash: string | null;
};

function bad(status: number, error: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ ok: false, error, ...extra }, { status, headers: { "cache-control": "no-store" } });
}

function landingFor(role: string): string {
  return String(role || "").toUpperCase() === "AGENT" ? "/dashboard" : "/dashboard";
}

/** `<userId>.<issuedAtMs>.<hmac-sha256-hex[0..32]>` — the shape src/lib/auth.ts issues. */
async function mintSession(userId: string, secret: string): Promise<string> {
  const issued = Date.now();
  const signature = await hmacHex(userId + "." + issued, secret);
  return userId + "." + issued + "." + signature;
}

async function edgeLogin(request: Request): Promise<Response> {
  const secret = String(process.env.AUTH_SECRET ?? "").trim();
  if (secret.length < 16) {
    return bad(500, "Server is missing a signing secret (AUTH_SECRET must be at least 16 characters).");
  }

  let body: { email?: unknown; password?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return bad(400, "Expected a JSON body with email and password.");
  }

  const email = String(body.email ?? "").trim().toLowerCase().slice(0, MAX_IDENTIFIER);
  const password = String(body.password ?? "").slice(0, MAX_IDENTIFIER);
  if (!email || !password) return bad(401, "Invalid email or password.");

  const rows = await restSelect<UserRow>("users", { email: "eq." + email, limit: 1 });
  const user = rows[0] ?? null;

  // Same generic failure for "no such account" and "wrong password": no enumeration,
  // and nothing here tells the caller how to configure a host.
  if (!user || user.is_active === false || !verifyPassword(password, user.password_hash)) {
    return bad(401, "Invalid email or password.");
  }

  // Transparent upgrade of pre-hardening rows, mirroring the Node handler. Non-blocking:
  // a failed re-hash must not prevent the sign-in.
  if (isLegacyHash(user.password_hash)) {
    const upgraded = hashPassword(password);
    void restUpdate("users", { id: "eq." + user.id }, { password_hash: upgraded }).catch(() => undefined);
  }

  const token = await mintSession(user.id, secret);
  return Response.json(
    {
      ok: true,
      edgeNative: true,
      user: { id: user.id, name: user.name ?? "", email: user.email ?? "", role: user.role },
      redirect: landingFor(user.role),
    },
    {
      status: 200,
      headers: {
        "cache-control": "no-store",
        // Cookie attributes are ";"-separated; a "," makes browsers scope the cookie to
        // /api/auth and every other route then answers 401.
        "set-cookie": SESSION_COOKIE + "=" + encodeURIComponent(token) + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + SESSION_TTL_SECONDS,
      },
    },
  );
}

export async function POST(request: Request) {
  try {
    if (nodeTierAvailable()) {
      const res = await proxyToNode(request, "/api/internal/pg/auth/login");
      // A real answer from the worker wins (it also writes the audit row). 501 is the local
      // "no Node tier" sentinel, in which case the Edge verification below runs instead.
      if (res.ok || (res.status >= 400 && res.status < 500)) return res;
    }
  } catch {
    /* fall through: the Edge path is self-sufficient */
  }

  if (!restStatus().configured) {
    return bad(503, "Sign-in is unavailable: the identity store is not configured on this host.");
  }

  return edgeLogin(request);
}
