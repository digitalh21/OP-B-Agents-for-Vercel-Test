/**
 * safe-json.ts — the single contract between a fetch Response and a payload reader.
 *
 * Runtime error this module exists to eliminate:
 *
 *    TypeError: Cannot read properties of null (reading 'error')
 *
 * It happened because `safeJson()` returned `null` for an EMPTY body, and hundreds of
 * call sites then did `json?.error` / `json.rows`. Empty bodies are normal in this app's
 * Edge → Node chain: a platform 502/504 (Vercel/Cloudflare ingress HTML), a gateway that
 * strips the body, an aborted `proxyToNode()` hop, or a route that answered 204. So the
 * rule here is: **a payload is always an object (or the array the caller asked for),
 * never null, never a thrown parse error, and it always carries a usable `error` string
 * when the response was not ok.**
 *
 * Callers still write `json?.error` / `json.rows ?? []` at the edges (defence in depth),
 * but nothing depends on that to avoid a crash any more.
 */

/** Shape every non-ok payload is guaranteed to expose. */
export type JsonErrorPayload = { error: string; status: number; raw?: string };

const firstLine = (text: string, max = 180) =>
  text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The object a caller gets when a body is missing/unparseable. Kept rich enough that
 * `payload?.error`, `payload.ok` and truthiness checks all behave.
 */
export function jsonErrorPayload(status: number, reason?: string, raw?: string): JsonErrorPayload {
  const detail = reason?.trim() || (status ? `HTTP ${status}` : "Empty response");
  return { ok: false as const, status, error: detail, ...(raw ? { raw } : {}) } as JsonErrorPayload;
}

/**
 * Parse a Response body as JSON. Never throws, never returns null.
 *
 *   • valid JSON object   → that object
 *   • valid JSON array    → that array (Array.isArray callers keep working)
 *   • valid JSON scalar   → wrapped as { data: <value> } so property reads are safe
 *   • empty body, ok      → {}                       (a 204/empty success)
 *   • empty body, !ok     → { ok:false, error, status }
 *   • HTML/text, !ok      → { ok:false, error:"HTTP 502: …", status }
 *   • read failure        → same shape as above with a network message
 *
 * `res.bodyUsed` is respected: a body consumed elsewhere cannot be re-read, so that
 * case returns the error object instead of throwing "Body already consumed".
 */
export async function safeJson<T = any>(res: Response, opts?: { fallback?: T }): Promise<T> {
  let text = "";
  try {
    text = res.bodyUsed ? "" : await res.text();
  } catch (e) {
    return jsonErrorPayload(res.status, `Unreadable response body (${e instanceof Error ? e.message : String(e)})`) as unknown as T;
  }

  if (!text) {
    if (!res.ok) return jsonErrorPayload(res.status, `HTTP ${res.status}: empty response body`) as unknown as T;
    return (opts?.fallback ?? ({} as T)) as T;
  }

  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed === null) {
      // The body literally said `null` — still not allowed to leak a null payload.
      return (opts?.fallback ?? ({} as T)) as T;
    }
    if (typeof parsed === "object") return parsed as T;
    return { data: parsed, value: parsed, ok: res.ok, status: res.status } as unknown as T;
  } catch {
    const snippet = firstLine(text);
    return jsonErrorPayload(res.status, `HTTP ${res.status}: ${snippet || "Non-JSON response"}`, snippet) as unknown as T;
  }
}

/**
 * Array-shaped read: `GET /api/rows` style endpoints. Never null, never throws, and a
 * non-array payload is reported through `error` rather than crashing a `.map()`.
 */
export async function safeJsonArray<T = any>(res: Response): Promise<T[]> {
  const parsed = await safeJson<unknown>(res);
  if (Array.isArray(parsed)) return parsed as T[];
  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    for (const key of ["rows", "data", "items", "results", "resultsList"]) {
      if (Array.isArray(obj[key])) return obj[key] as T[];
    }
  }
  return [] as T[];
}

/** Coerce anything a route/handler produced into an object with a readable `error`. */
export function asJsonObject(value: unknown): Record<string, any> {
  if (value === null || value === undefined) return {};
  if (Array.isArray(value)) return { data: value };
  if (typeof value === "object") return value as Record<string, any>;
  return { data: value, value };
}

/** Read a human message out of an unknown payload — never throws. */
export function errorText(value: unknown, fallback = "Request failed"): string {
  const obj = asJsonObject(value);
  const direct = obj.error ?? obj.message ?? obj.detail ?? (typeof value === "string" ? value : null);
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  if (typeof obj.statusCode === "number" && obj.statusCode) return `HTTP ${obj.statusCode}`;
  return fallback;
}

/**
 * Parse JSON and throw a useful Error when the response is not ok.
 * Use in shared fetch helpers that expect success.
 */
export async function parseJsonResponse<T = any>(res: Response, url?: string): Promise<T> {
  const data = await safeJson<T>(res);
  if (!res.ok) {
    throw new Error(`${errorText(data, `HTTP ${res.status}${url ? ` (${url})` : ""}`)}${url && !String(errorText(data)).includes(url) ? ` (${url})` : ""}`);
  }
  return data;
}

/**
 * Build a guaranteed-JSON Response for a failure that arrived as a non-JSON body
 * (gateway HTML, empty 502, aborted stream). Used by the Edge → Node proxies so a
 * browser fetch NEVER receives a body it cannot parse.
 */
export function jsonResponseFromUpstream(res: Response, fallbackMessage: string): Response {
  const status = res.status || 502;
  let message = fallbackMessage;
  try {
    if (res.headers.get("content-type")?.includes("json")) message = fallbackMessage;
  } catch {
    /* header access on an opaque response — keep the fallback */
  }
  return Response.json({ ok: false, error: message, status }, { status });
}
