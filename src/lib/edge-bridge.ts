/**
 * Bridge between the Edge route handlers and the Node runtime.
 *
 * Edge handlers cannot import `pg`, so anything that still belongs to
 * Supabase/Postgres (session lookup, B2 attachment validation, notifications,
 * decision notices) is delegated to `/api/internal/side-effects` — a normal
 * Node route that authenticates the caller with the same session cookie.
 *
 * When Turso is NOT configured the whole request is proxied untouched to the
 * Postgres implementation under `/api/internal/pg/*`, which keeps the app fully
 * functional before the Turso variables are set.
 */

const FORWARDED_HEADERS = ["cookie", "content-type", "user-agent", "x-forwarded-for", "x-real-ip"] as const;

/** Forwards the request (method, cookies, body) to a Node route on the same origin. */
export async function proxyToNode(request: Request, path: string): Promise<Response> {
  const url = new URL(path, request.url);
  url.search = new URL(request.url).search;
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const init: RequestInit = { method: request.method, headers, cache: "no-store", redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = await request.text();
  try {
    return await fetch(url, init);
  } catch (e) {
    return Response.json(
      { error: `Turso is not configured and the Postgres fallback could not be reached: ${e instanceof Error ? e.message : String(e)}` },
      { status: 503 },
    );
  }
}

export type BridgeResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

/** Calls one typed operation on the Node bridge. Never throws. */
export async function bridgeOp<T>(request: Request, op: string, payload?: unknown): Promise<BridgeResult<T>> {
  try {
    const url = new URL("/api/internal/side-effects", request.url);
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: request.headers.get("cookie") ?? "" },
      body: JSON.stringify({ op, payload }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    // The Node bridge returns its payload at the TOP LEVEL (e.g. { user }, { entries });
    // older callers expect it wrapped in { data }. Accept both shapes.
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & { data?: T; error?: string };
    if (!res.ok) return { ok: false, status: res.status, error: json.error ?? `Bridge call failed (${res.status})` };
    return { ok: true, data: (json.data ?? json) as T };
  } catch (e) {
    return { ok: false, status: 503, error: e instanceof Error ? e.message : String(e) };
  }
}
