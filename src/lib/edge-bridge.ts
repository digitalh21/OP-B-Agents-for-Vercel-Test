import { errorText, safeJson } from "@/lib/safe-json";

/**
 * Every response leaving an Edge proxy is guaranteed to carry a parseable JSON body.
 *
 * A client reading `{ ok:false, error }` is fine. A client reading the Vercel/Cloudflare
 * ingress 502 HTML page — or the 404 HTML of a Node worker that a Pages build parked —
 * makes `res.json()` throw `Unexpected token '<'`, and the caller then dies with
 * "Cannot read properties of null (reading 'error')". Statuses whose bodies are forbidden
 * by spec (204/205/304) and redirects pass through untouched.
 */
async function ensureJsonBody(res: Response, path: string): Promise<Response> {
  if (res.status === 204 || res.status === 205 || res.status === 304) return res;
  if (res.status >= 300 && res.status < 400) return res;
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("json")) return res;

  let snippet = "";
  try {
    snippet = (await res.text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  } catch {
    /* unreadable body — the synthesised payload below still stands */
  }

  const status = res.status || 502;
  const isWorker404 = status === 404 && path.indexOf("/api/internal/") === 0;
  const message = isWorker404
    ? "The Node worker route " + path + " is not deployed on this host. On Cloudflare Pages, set INTERNAL_ORIGIN to the Vercel/Node deployment of this repo."
    : "Upstream returned " + (type || "no content-type") + " instead of JSON" + (snippet ? ": " + snippet : " (empty body)");

  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  const allow = res.headers.get("allow");
  if (allow) headers.set("allow", allow);
  return new Response(JSON.stringify({ ok: false, error: message, status, path, upstreamType: type }), { status, headers });
}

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

const FORWARDED_HEADERS = ["cookie", "content-type", "user-agent", "x-forwarded-for", "x-real-ip", "authorization", "x-cron-secret", "x-request-id"] as const;

/**
 * Resolves the origin used by Edge handlers to call internal Node routes.
 * On Vercel / Cloudflare Edge the handlers are separate isolates, so the
 * incoming public origin is used. On a single self-hosted `next start` server
 * behind a reverse proxy (or token-gated preview ingress), `request.url` carries
 * the external Host header, which can fail loopback fetch or be rejected by the
 * ingress proxy — route directly to local loopback instead.
 */
export function internalOrigin(request: Request): string {
  // 1) Explicit override (used by self-hosted / reverse-proxy deployments).
  const explicit = (process.env.INTERNAL_ORIGIN ?? "").trim();
  if (explicit) {
    try {
      return new URL(explicit).origin;
    } catch {
      /* malformed override — fall through to the derived values below */
    }
  }

  // 2) The incoming request's own origin when it is already local.
  let incoming: URL | null = null;
  try {
    incoming = new URL(request.url);
  } catch {
    incoming = null;
  }
  if (incoming && (incoming.hostname === "127.0.0.1" || incoming.hostname === "localhost")) {
    return incoming.origin;
  }

  // 3) Serverless platforms (Vercel / Cloudflare Pages) run Edge and Node in
  //    separate isolates — the public origin is the only reachable one.
  //    Empty / whitespace values are treated as UNSET (CF_PAGES is often set to
  //    an empty string), so a mis-configured variable can never break the call.
  const onVercel = Boolean((process.env.VERCEL ?? "").trim());
  const onCfPages = Boolean((process.env.CF_PAGES ?? "").trim());
  if (!onVercel && !onCfPages) {
    // 4) Single self-hosted `next start`: route straight to loopback so a
    //    token-gated ingress / external Host header can never reject the fetch.
    const port = (process.env.PORT ?? "3000").trim() || "3000";
    return `http://127.0.0.1:${port}`;
  }
  if (incoming) return incoming.origin;

  // 5) Last resort — never throw.
  return `http://127.0.0.1:${(process.env.PORT ?? "3000").trim() || "3000"}`;
}

/** Forwards the request (method, cookies, body) to a Node route on the same origin. */
export async function proxyToNode(request: Request, path: string): Promise<Response> {
  // No Node tier means there is literally nothing to dial on this platform: answer locally
  // instead of paying a 404 round trip that turns into a blocking error in the UI.
  if (!nodeTierAvailable() && path.startsWith("/api/internal/")) return edgeNativeUnavailable();
  const url = new URL(path, internalOrigin(request));
  // `new URL(request.url)` can only throw for an unparseable request URL — guard
  // it so a malformed request answers JSON instead of a 500 stack.
  try {
    url.search = new URL(request.url).search;
  } catch {
    /* keep the path-only URL */
  }
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const init: RequestInit = { method: request.method, headers, cache: "no-store", redirect: "manual" };
  // Bodies are forwarded verbatim. JSON/text stays text; anything binary (multipart
  // uploads from /api/files, /api/upload) must NOT go through request.text(), which
  // would corrupt the bytes, so it travels across as an ArrayBuffer instead.
  if (request.method !== "GET" && request.method !== "HEAD") {
    const contentType = request.headers.get("content-type") ?? "";
    init.body = /json|text\/|x-www-form-urlencoded|\bxhtml|\bxml/i.test(contentType)
      ? await request.text()
      : await request.arrayBuffer();
  }
  try {
    return await ensureJsonBody(await fetch(url, init), path);
  } catch (e) {
    return Response.json(
      {
        ok: false,
        error: `Turso is not configured and the Postgres fallback could not be reached: ${e instanceof Error ? e.message : String(e)}`,
        status: 503,
        path,
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

/** True when the deployment advertises Cloudflare Pages (CF_PAGES may be an empty string). */
export function onCloudflarePages(): boolean {
  return Boolean(String(process.env.CF_PAGES ?? "").trim());
}

/**
 * Is a Node/Pgroxy tier actually reachable from this isolate?
 *
 * The Postgres implementations under /api/internal/** cannot run on the Edge runtime
 * (pg needs a TCP socket), so every proxy to them must FIRST establish that some Node host
 * exists. Rules:
 *   • INTERNAL_ORIGIN set            -> yes, that is the Node tier (Vercel, container, Worker);
 *   • not Cloudflare Pages           -> yes, same process (next start / Vercel Node runtime);
 *   • Cloudflare Pages, no override  -> NO. The workers are not in this bundle, so a fetch
 *     would only produce a 404 HTML round trip that the client then surfaces as a blocking
 *     error. Callers go Edge-native (Supabase PostgREST + Turso HTTP) instead.
 */
export function nodeTierAvailable(): boolean {
  if (String(process.env.INTERNAL_ORIGIN ?? "").trim()) return true;
  return !onCloudflarePages();
}

/**
 * The Edge-native signal. Returned instead of a failed proxy hop so callers can branch
 * on a stable code instead of parsing an error string.
 */
/**
 * A local sentinel, not an error the UI shows: returned instead of dialing a Node route that
 * this runtime does not contain. Callers treat it as "answer Edge-natively"; the body is
 * deliberately terse so nothing resembling a blocking instruction can reach the client.
 */
export function edgeNativeUnavailable(): Response {
  return Response.json(
    { ok: false, code: "edge_native", edgeNative: true },
    { status: 501, headers: { "cache-control": "no-store", "x-ags-edge-native": "1" } },
  );
}

export function isEdgeNativeFallback(res: Response): boolean {
  try {
    return res.status === 501 && res.headers.get("x-ags-edge-native") === "1";
  } catch {
    return false;
  }
}

export type BridgeResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

/** Calls one typed operation on the Node bridge. Never throws. */
export async function bridgeOp<T>(request: Request, op: string, payload?: unknown): Promise<BridgeResult<T>> {
  try {
    const url = new URL("/api/internal/side-effects", internalOrigin(request));
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: request.headers.get("cookie") ?? "" },
      body: JSON.stringify({ op, payload }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    // The Node bridge returns its payload at the TOP LEVEL (e.g. { user }, { entries });
    // older callers expect it wrapped in { data }. Accept both shapes.
    // safeJson() now guarantees an object and errorText() also understands array/scalar
    // payloads, so no `.error` read on this path can ever hit null.
    const json = (await safeJson(res)) as Record<string, unknown> & { data?: T; error?: string };
    if (!res.ok) return { ok: false, status: res.status, error: errorText(json, `Bridge call failed (${res.status})`) };
    return { ok: true, data: (json.data ?? json) as T };
  } catch (e) {
    return { ok: false, status: 503, error: e instanceof Error ? e.message : String(e) };
  }
}
