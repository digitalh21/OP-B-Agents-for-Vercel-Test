"use client";
/**
 * client-guard.ts — one choke point for every same-origin `/api/` call in the browser.
 * --------------------------------------------------------------------------------------
 * Two production problems are solved here, and the second one was caused by the first draft
 * of this file, so the contract is written down explicitly:
 *
 *  (1) Request storms. Mounting the console started ~20 pollers, every Edge route also
 *      proxied to a Node worker, nav links prefetch, and a signed-out tab retried forever —
 *      20-50 requests per refresh on Cloudflare Pages.
 *
 *  (2) The badge/dashboard regression ("..." on every sidebar item, counters stuck at 0,
 *      "refreshing counters..." forever). The first version deduplicated concurrent GETs by
 *      handing waiters `cloneWithBody(res, res.clone().body ? "" : "")` — an EMPTY body. Only
 *      the initiator got the payload; every other caller parsed `{}`, so sidebar badges lost
 *      their numbers and counters never settled. Measured: 5 concurrent identical GETs →
 *      1 body, 4 empty. That must never regress, and `scripts/verify-client-guard.mts` now
 *      asserts a deduped caller receives the SAME parsed JSON as the initiator.
 *
 * Design:
 *   • dedupe joins an in-flight GET and replays a **serialisable snapshot** (status, headers,
 *     text) so all callers get identical bodies; only JSON responses are deduped/cached, so
 *     streamed/binary reads (file downloads, exports) always go straight to the network;
 *   • every guarded request carries a hard timeout (6.5 s default) so a hung edge hop can
 *     never leave a component spinning forever;
 *   • AT MOST ONE retry, GET-only, network/5xx only — never writes, never 401/403;
 *   • an auth circuit silences BACKGROUND polling after a 401/403, but it now COOLS DOWN and
 *     closes on its own, and first loads always pass — so one transient 401 can no longer
 *     freeze the whole UI at "...".
 *
 * Scoped to /api/ paths only: Next's own RSC/asset traffic is untouched. SSR-safe no-ops.
 */

type GuardStats = {
  requests: number;
  deduped: number;
  cacheHits: number;
  retries: number;
  timeouts: number;
  blockedByCircuit: number;
  authFailures: number;
};

const stats: GuardStats = {
  requests: 0,
  deduped: 0,
  cacheHits: 0,
  retries: 0,
  timeouts: 0,
  blockedByCircuit: 0,
  authFailures: 0,
};

export function getGuardStats(): Readonly<GuardStats> {
  return { ...stats };
}

export function resetGuardStats(): void {
  stats.requests = 0;
  stats.deduped = 0;
  stats.cacheHits = 0;
  stats.retries = 0;
  stats.timeouts = 0;
  stats.blockedByCircuit = 0;
  stats.authFailures = 0;
}

/* ------------------------------------------------------------------ */
/* Tunables                                                            */
/* ------------------------------------------------------------------ */

/** Hard cap per request: a stalled Edge hop must not leave a spinner forever. */
export const DEFAULT_TIMEOUT_MS = 6_500;
/** Freshness window for a deduplicated initial-load GET. */
export const DEFAULT_GET_TTL_MS = 4_000;
/** HARD retry limit: one, ever, GET only. */
export const MAX_RETRIES = 1;
/** The circuit silences background traffic, then lets the app try again on its own. */
export const CIRCUIT_COOLDOWN_MS = 20_000;
const MAX_CACHE_ENTRIES = 80;

/* ------------------------------------------------------------------ */
/* Auth / degradation circuit                                          */
/* ------------------------------------------------------------------ */

export const AUTH_LOST_EVENT = "ags-auth-lost";
export const CIRCUIT_EVENT = "ags-circuit";

let circuitOpen = false;
let circuitOpenedAt = 0;
let consecutiveServerErrors = 0;
let lastReason = "";
let cooldownTimer: ReturnType<typeof setTimeout> | null = null;

export function circuitState(): { open: boolean; reason: string } {
  if (circuitOpen && Date.now() - circuitOpenedAt > CIRCUIT_COOLDOWN_MS) closeCircuit();
  return { open: circuitOpen, reason: lastReason };
}

function emit(detail: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CIRCUIT_EVENT, { detail }));
}

function openCircuit(reason: string): void {
  if (circuitOpen) return;
  circuitOpen = true;
  circuitOpenedAt = Date.now();
  lastReason = reason;
  emit({ open: true, reason });
  window?.dispatchEvent(new CustomEvent(AUTH_LOST_EVENT, { detail: { reason } }));
  // Auto-recover: a single transient 401/503 must not freeze the UI at "..." forever.
  if (cooldownTimer) clearTimeout(cooldownTimer);
  cooldownTimer = setTimeout(() => closeCircuit(), CIRCUIT_COOLDOWN_MS);
}

export function closeCircuit(): void {
  if (!circuitOpen) return;
  circuitOpen = false;
  lastReason = "";
  consecutiveServerErrors = 0;
  if (cooldownTimer) {
    clearTimeout(cooldownTimer);
    cooldownTimer = null;
  }
  emit({ open: false, reason: "" });
}

/* ------------------------------------------------------------------ */
/* Snapshot cache / dedupe                                             */
/* ------------------------------------------------------------------ */

type Snapshot = {
  status: number;
  statusText: string;
  headers: [string, string][];
  text: string;
  at: number;
};

type Outcome = { kind: "snapshot"; snapshot: Snapshot } | { kind: "live"; res: Response };

const cache = new Map<string, Snapshot>();
const inflight = new Map<string, Promise<Outcome>>();

function replay(snapshot: Snapshot): Response {
  return new Response(snapshot.text, {
    status: snapshot.status,
    statusText: snapshot.statusText,
    headers: snapshot.headers,
  });
}

/** Collapse an outcome into a Response a caller can read exactly once. */
function toResponse(outcome: Outcome): Response {
  return outcome.kind === "snapshot" ? replay(outcome.snapshot) : outcome.res;
}

function isJsonish(res: Response): boolean {
  try {
    return (res.headers.get("content-type") ?? "").includes("json");
  } catch {
    return false;
  }
}

async function snapshotOf(res: Response): Promise<Snapshot | null> {
  try {
    const text = await res.clone().text();
    const headers: [string, string][] = [];
    res.headers.forEach((value, key) => headers.push([key, value]));
    return { status: res.status, statusText: res.statusText, headers, text, at: Date.now() };
  } catch {
    return null;
  }
}

function cacheKey(input: RequestInfo | URL, init?: RequestInit): string | null {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "GET" && method !== "HEAD") return null;
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
  return method + " " + url;
}

function pruneCache(now: number): void {
  for (const [k, v] of cache) if (now - v.at > DEFAULT_GET_TTL_MS) cache.delete(k);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
}

/* ------------------------------------------------------------------ */
/* Install                                                             */
/* ------------------------------------------------------------------ */

let installed = false;
let nativeFetch: typeof fetch | null = null;

export function isGuardInstalled(): boolean {
  return installed;
}

/**
 * Installs the guard once per document (idempotent, SSR-safe). Scoped to /api/ so Next's own
 * RSC prefetches, static assets and third-party calls pass straight through.
 */
export function installFetchGuard(): void {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;
  nativeFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    guardedFetch(input, init)) as typeof fetch;
}

function resolveNative(): typeof fetch | null {
  if (nativeFetch) return nativeFetch;
  if (typeof window !== "undefined" && typeof window.fetch === "function") return window.fetch.bind(window);
  if (typeof globalThis.fetch === "function") return globalThis.fetch.bind(globalThis) as typeof fetch;
  return null;
}

function isApiPath(input: RequestInfo | URL): boolean {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
  if (/^https?:/i.test(url)) {
    try {
      const u = new URL(url);
      if (typeof location !== "undefined" && u.origin !== location.origin) return false;
      return u.pathname.startsWith("/api/");
    } catch {
      return false;
    }
  }
  return url.startsWith("/api/") || url.startsWith("./api/");
}

export type GuardedFetchInit = RequestInit & {
  /** 0 disables the cache for this call. */
  cacheMs?: number;
  /** Bypass the auth circuit — used by first loads and explicit user actions. */
  force?: boolean;
  /** Per-request timeout override. */
  timeoutMs?: number;
};

/**
 * The guarded fetch.
 *
 * Every caller — initiator, deduplicated waiter, cache hit — receives a full, independently
 * readable Response reconstructed from one snapshot. That invariant is what the badge
 * regression broke (waiters got empty bodies) and scripts/verify-client-guard.mts now asserts
 * it. Only JSON payloads are snapshotted: streamed/binary answers (file downloads, CSV export)
 * are handed back as the live Response, because replaying a consumed body would corrupt them.
 */
export async function guardedFetch(input: RequestInfo | URL, init?: GuardedFetchInit): Promise<Response> {
  const send = resolveNative();
  if (!send || typeof window === "undefined" || !isApiPath(input)) {
    return send ? send(input as RequestInfo, init) : Promise.reject(new Error("fetch is unavailable"));
  }

  const opts = { ...(init ?? {}) } as GuardedFetchInit;
  const cacheMs = opts.cacheMs ?? DEFAULT_GET_TTL_MS;
  const force = opts.force === true;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  delete opts.cacheMs;
  delete opts.force;
  delete opts.timeoutMs;

  const key = cacheKey(input, opts);
  const now = Date.now();

  if (key && cacheMs > 0) {
    const hit = cache.get(key);
    if (hit && now - hit.at <= cacheMs) {
      stats.cacheHits++;
      return replay(hit);
    }
    const pending = inflight.get(key);
    if (pending) {
      stats.deduped++;
      // Join the in-flight read. A JSON payload is replayed identically; if the leader turned
      // out to be a stream, this waiter performs its own read rather than getting an empty body.
      return pending.then((outcome) =>
        outcome.kind === "snapshot" ? replay(outcome.snapshot) : performOnce(send, input, opts, timeoutMs).then(toResponse),
      );
    }
  }

  if (circuitOpen && !force) {
    // Signed-out / degraded: settle locally so timers stop costing requests. The shape is a
    // normal response, so callers clear their loading state instead of spinning on "...".
    stats.blockedByCircuit++;
    return Response.json(
      { ok: false, paused: true, error: lastReason || "Session unavailable — background requests paused", status: 401 },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  if (!key) {
    // Writes are never deduped or cached: each must reach the server exactly once per user
    // action, and its response body must survive intact.
    return performOnce(send, input, opts, timeoutMs).then(toResponse);
  }

  const promise = performOnce(send, input, opts, timeoutMs);
  inflight.set(key, promise);
  const outcome = await promise.finally(() => inflight.delete(key));
  if (outcome.kind === "live") return outcome.res;
  if (cacheMs > 0) {
    pruneCache(Date.now());
    cache.set(key, outcome.snapshot);
  }
  return replay(outcome.snapshot);
}

/**
 * One bounded attempt sequence: at most MAX_RETRIES retries, a hard timeout that is RACED
 * (so a fetch that ignores AbortSignal can never hang the caller), and the auth circuit rules.
 */
async function performOnce(
  send: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs: number,
): Promise<Outcome> {
  // Retries are reserved for idempotent reads. Replaying a POST/PUT/PATCH after a timeout or a
  // 5xx can duplicate rows (ticket creation, lead submissions), and a write that timed out may
  // already have committed server-side — so a write is attempted exactly once and the caller
  // decides what to do with the error.
  const method = String(
    (init.method ?? (typeof input !== "string" && !(input instanceof URL) ? input.method : "GET")) ?? "GET",
  ).toUpperCase();
  const idempotent = method === "GET" || method === "HEAD";
  let attempts = 0;
  for (;;) {
    stats.requests++;
    const controller = new AbortController();
    let timedOut = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    /*
     * The deadline is raced rather than only wired to the abort signal: aborting depends on
     * the underlying fetch honouring `signal`. Anything that does not (proxy shim, polyfilled
     * fetch, stalled socket) would leave the await pending forever — the literal
     * "refreshing counters... / Loading dashboard... " failure. Racing guarantees a settle.
     */
    const timeout = new Promise<never>((_, reject) => {
      deadline = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch {
          /* best effort */
        }
        reject(new Error("Request timed out after " + timeoutMs + "ms"));
      }, timeoutMs);
    });

    let res: Response;
    try {
      res = await Promise.race([send(input as RequestInfo, { ...init, signal: controller.signal }), timeout]);
    } catch (e) {
      if (deadline) clearTimeout(deadline);
      if (timedOut) stats.timeouts++;
      if (idempotent && attempts < MAX_RETRIES) {
        attempts++;
        stats.retries++;
        continue;
      }
      throw e;
    }
    if (deadline) clearTimeout(deadline);

    if (res.status === 401 || res.status === 403) {
      stats.authFailures++;
      openCircuit(res.status === 401 ? "Session expired or missing (401)" : "Not permitted for this role (403)");
    } else if (res.status >= 500) {
      consecutiveServerErrors++;
      if (idempotent && attempts < MAX_RETRIES && consecutiveServerErrors <= 3) {
        attempts++;
        stats.retries++;
        continue;
      }
      if (consecutiveServerErrors >= 3) openCircuit("Endpoint failing repeatedly (HTTP " + res.status + ")");
    } else {
      consecutiveServerErrors = 0;
    }

    if (!isJsonish(res)) return { kind: "live", res };
    const snapshot = await snapshotOf(res);
    if (!snapshot) return { kind: "live", res };
    return { kind: "snapshot", snapshot };
  }
}

/* ------------------------------------------------------------------ */
/* Poll scheduler                                                      */
/* ------------------------------------------------------------------ */

export type PollOptions = {
  everyMs: number;
  immediate?: boolean;
  pauseWhenHidden?: boolean;
  pauseWhenDegraded?: boolean;
  maxConsecutiveFailures?: number;
  jitter?: boolean;
  label?: string;
};

const livePolls = new Set<{ paused: boolean }>();

export function stopAllPolls(): void {
  for (const p of livePolls) p.paused = true;
}

/**
 * Network polling with single flight, hidden-tab pause, circuit awareness, jitter and a
 * failure ceiling — replacing the raw setInterval loops that multiplied the request storm.
 */
export function startPoll(task: () => Promise<unknown> | unknown, options: PollOptions): () => void {
  if (typeof window === "undefined") return () => undefined;

  const everyMs = Math.max(5_000, Math.floor(options.everyMs) || 15_000);
  const pauseWhenHidden = options.pauseWhenHidden !== false;
  const pauseWhenDegraded = options.pauseWhenDegraded !== false;
  const maxFail = options.maxConsecutiveFailures ?? 3;
  let failures = 0;
  let running = false;
  let stopped = false;

  const handle = { paused: false };
  livePolls.add(handle);

  const tick = async () => {
    if (stopped || handle.paused) return;
    if (pauseWhenHidden && typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (pauseWhenDegraded && circuitState().open) return;
    if (running) return;
    running = true;
    try {
      await task();
      failures = 0;
    } catch {
      failures++;
      if (failures >= maxFail) handle.paused = true;
    } finally {
      running = false;
    }
  };

  const delay = options.jitter === false ? 0 : Math.floor(Math.random() * Math.min(2_000, everyMs / 4));
  const first = window.setTimeout(() => void tick(), delay);
  const timer = window.setInterval(() => void tick(), everyMs);
  if (options.immediate === false) window.clearTimeout(first);

  const onVisibility = () => {
    if (document.visibilityState === "visible" && !handle.paused && !stopped) void tick();
  };
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    stopped = true;
    window.clearTimeout(first);
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    livePolls.delete(handle);
  };
}
