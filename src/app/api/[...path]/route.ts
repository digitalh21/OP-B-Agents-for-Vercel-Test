/**
 * /api/[...path] — ONE Edge dispatcher for every route without its own handler.
 *
 * History: each public API path used to have its own route.ts with the same three lines
 * (import proxyToNode, build the worker path, export the verbs). @cloudflare/next-on-pages
 * emits a separate .func.js per route and inlines the shared module graph into every one, so
 * those 62 near-identical handlers replicated the runtime 62 times across the Pages bundle.
 * They are consolidated here.
 *
 * Data resolution, in order:
 *   1. /api/internal/** is answered HERE — by the Edge reader (Supabase REST / Turso) when this
 *      runtime has no Node tier, otherwise by a plain 404. It is never re-forwarded, because
 *      re-prefixing that path re-enters this handler and each hop held a request open until the
 *      isolate ran out of memory.
 *   2. Any other GET, when no Node tier exists, is served from the Edge reader.
 *   3. Otherwise the request is forwarded to the Node worker through proxyToNode(), preserving
 *      method, query, cookies, binary-safe body and the response including Set-Cookie.
 *
 * No route here emits configuration instructions or a blocking banner: callers either get data
 * or a normal JSON error they can render inline.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { nodeTierAvailable, proxyToNode } from "@/lib/edge-bridge";
import { edgeReadFallback } from "@/lib/edge-read-fallback";

const WORKER_PATH = /^\/api\/internal\//;
const HOP_HEADER = "x-ags-proxy-hop";

function pathnameOf(request: Request): string {
  try {
    return new URL(request.url).pathname;
  } catch {
    return "/api";
  }
}

/** /api/leads/29 -> /api/internal/pg/leads/29 (dynamic segments travel in the pathname). */
const workerPath = (request: Request) => "/api/internal/pg" + pathnameOf(request).replace(/^\/api/, "");

function json(status: number, body: Record<string, unknown>, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extraHeaders },
  });
}

/** Marks a forwarded request so a mis-set INTERNAL_ORIGIN cannot create a proxy chain. */
function withHopHeader(request: Request): Request {
  try {
    const headers = new Headers(request.headers);
    headers.set(HOP_HEADER, "1");
    return new Request(request.url, { method: request.method, headers, body: request.body });
  } catch {
    return request;
  }
}

/** The same Edge-native answer, shaped like every other API response. */
async function serveEdgeNative(request: Request): Promise<Response | null> {
  const native = await edgeReadFallback(request);
  if (!native) return null;
  return json(native.status, native.body, { "x-ags-data-source": "edge-native" });
}

async function dispatch(request: Request): Promise<Response> {
  const pathname = pathnameOf(request);

  // 1. worker namespace: resolve here, never re-forward (silent loop break).
  if (WORKER_PATH.test(pathname)) {
    const native = await serveEdgeNative(request);
    return native ?? json(404, { ok: false, error: "Not found" });
  }

  // 2. no Node tier on this runtime: serve the allowlisted reads from Supabase / Turso.
  if (!nodeTierAvailable()) {
    const native = await serveEdgeNative(request);
    if (native) return native;
  }

  // 3. single-hop ceiling, whatever the route table looks like.
  if (Number(request.headers.get(HOP_HEADER) ?? "0") >= 1) {
    return json(508, { ok: false, error: "Hop limit" });
  }

  return proxyToNode(request, workerPath(request));
}

export const GET = (request: Request) => dispatch(request);
export const POST = (request: Request) => dispatch(request);
export const PATCH = (request: Request) => dispatch(request);
export const PUT = (request: Request) => dispatch(request);
export const DELETE = (request: Request) => dispatch(request);
export const HEAD = (request: Request) => dispatch(request);
export const OPTIONS = (request: Request) =>
  new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, PUT, DELETE, OPTIONS" } });
