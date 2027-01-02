/* Harness: proves the client guard's behaviour numerically under Node with a stubbed DOM. */
let networkCalls = 0;
let scenario = "ok";

(globalThis as any).location = { origin: "https://pages.example" };
const listeners: Record<string, ((e: any) => void)[]> = {};
(globalThis as any).CustomEvent = class { type: string; detail: unknown; constructor(t: string, i: any) { this.type = t; this.detail = i?.detail; } };
const doc: any = { visibilityState: "visible", addEventListener: (t: string, f: any) => ((listeners[t] ||= []).push(f)), removeEventListener: (t: string, f: any) => { listeners[t] = (listeners[t] || []).filter((x) => x !== f); }, dispatchEvent: (e: any) => (listeners[e.type] || []).forEach((f) => f(e)) };
(globalThis as any).document = doc;
const win: any = {
  setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval,
  addEventListener: (t: string, f: any) => ((listeners[t] ||= []).push(f)),
  removeEventListener: (t: string, f: any) => { listeners[t] = (listeners[t] || []).filter((x) => x !== f); },
  dispatchEvent: (e: any) => (listeners[e.type] || []).forEach((f) => f(e)),
  fetch: async (input: any) => {
    networkCalls++;
    const url = String(input);
    if (scenario === "network-error") throw new Error("connection reset");
    if (scenario === "500") return new Response(JSON.stringify({ error: "boom" }), { status: 500, headers: { "content-type": "application/json" } });
    if (scenario === "401") return new Response(JSON.stringify({ ok: false, error: "no session" }), { status: 401, headers: { "content-type": "application/json" } });
    if (scenario === "hang") return new Promise(() => undefined);
    if (scenario === "octet") return new Response("binary-ish", { status: 200, headers: { "content-type": "application/octet-stream" } });
    (globalThis as any).__urls = ((globalThis as any).__urls || []).concat(url);
    if (url.includes("/api/notifications")) { await new Promise((r) => setTimeout(r, 20)); }
    return new Response(JSON.stringify({ ok: true, rows: [], url }), { status: 200, headers: { "content-type": "application/json" } });
  },
};
(globalThis as any).window = win;
win.fetch = win.fetch;

const mod = await import("../src/lib/client-guard.ts");
const { guardedFetch, startPoll, getGuardStats, resetGuardStats, closeCircuit, circuitState, installFetchGuard, AUTH_LOST_EVENT } = mod as any;
installFetchGuard();

function installFetchGuardStub() { /* installed below via module call */ }
const results: string[] = [];
const check = (name: string, pass: boolean, detail: string) => results.push(`${pass ? "PASS" : "FAIL"}  ${name} — ${detail}`);

/* 1. dedupe 8 concurrent identical GETs */
resetGuardStats(); networkCalls = 0;
await Promise.all(Array.from({ length: 8 }, () => guardedFetch("/api/leads?pageSize=20")));
check("dedupe concurrent GET", networkCalls === 1, `${networkCalls} network calls for 8 concurrent identical GETs (was 8)`);

/* 2. TTL cache for sequential initial loads */
resetGuardStats(); networkCalls = 0;
for (let i = 0; i < 3; i++) await guardedFetch("/api/request-counts");
check("cache sequential GETs", networkCalls === 1, `${networkCalls} network call(s) for 3 sequential identical GETs within TTL, cacheHits=${getGuardStats().cacheHits}`);

/* 3. POSTs are never deduped/cached */
resetGuardStats(); networkCalls = 0;
await Promise.all([1, 2, 3].map(() => guardedFetch("/api/agent/track-time", { method: "POST", body: "{}" })));
check("POST not cached", networkCalls === 3, `${networkCalls} calls — writes must each reach the server`);

/* 4. hard retry cap = 1 on network failure */
scenario = "network-error"; resetGuardStats(); networkCalls = 0;
await guardedFetch("/api/leads").catch(() => undefined);
check("max 1 retry (GET, network error)", networkCalls === 2, `${networkCalls} attempts (1 + ${getGuardStats().retries} retry)`);
scenario = "network-error"; resetGuardStats(); networkCalls = 0;
await guardedFetch("/api/leads", { method: "POST", body: "{}" }).catch(() => undefined);
check("no retry for POST", networkCalls === 1, `${networkCalls} attempt — a retried write could double-insert`);

/* 5. 500 retried once, then circuit after repeats */
scenario = "500"; resetGuardStats(); networkCalls = 0;
for (let i = 0; i < 4; i++) { resetGuardStats(); await guardedFetch("/api/health?x=" + i, { cacheMs: 0 }); }
check("5xx capped at 1 retry", getGuardStats().retries <= 1, `retries per request = ${getGuardStats().retries}`);

/* 6. auth failure opens the circuit and silences further requests */
scenario = "401"; closeCircuit(); resetGuardStats(); networkCalls = 0;
let authLost = 0;
listeners[AUTH_LOST_EVENT] = listeners[AUTH_LOST_EVENT] || [];
win.addEventListener(AUTH_LOST_EVENT, () => { authLost++; });
await guardedFetch("/api/notifications");
const before = networkCalls;
for (let i = 0; i < 12; i++) await guardedFetch("/api/request-counts?i=" + i);
check("401 stops background polling", networkCalls === before && getGuardStats().blockedByCircuit === 12, `${networkCalls - before} extra network calls for 12 polls after the 401; blocked=${getGuardStats().blockedByCircuit}; event fired=${authLost}; circuit=${circuitState().open}`);

/* 7. startPoll is single-flight and pauses when hidden */
closeCircuit(); resetGuardStats(); networkCalls = 0;
let overlaps = 0, busy = false;
const stop = startPoll(async () => { if (busy) overlaps++; busy = true; await new Promise((r) => setTimeout(r, 40)); await guardedFetch("/api/notifications?p=1", { cacheMs: 0 }); busy = false; }, { everyMs: 5_000, immediate: true, jitter: false });
await Promise.all([0, 5, 10].map((d) => new Promise((r) => setTimeout(r, d))));
check("startPoll single-flight", overlaps === 0, `overlapping ticks = ${overlaps} (a slow tick never queues another request)`);
stop();

await new Promise((r) => setTimeout(r, 150));
doc.visibilityState = "hidden";
closeCircuit(); networkCalls = 0; (globalThis as any).__urls = [];
const stop2 = startPoll(async () => { await guardedFetch("/api/notifications?hidden=1", { cacheMs: 0 }); }, { everyMs: 5_000, immediate: true, jitter: false });
await new Promise((r) => setTimeout(r, 60));
const hiddenCalls = ((globalThis as any).__urls || []).filter((u: string) => u.includes("hidden=1")).length;
check("startPoll pauses when tab hidden", hiddenCalls === 0, `${hiddenCalls} calls to the hidden-scenario endpoint while document.hidden (vis=${doc.visibilityState})`);
stop2();


/* -------------------------------------------------------------------- */
/* Scenario: what one authenticated page view used to cost on Pages.    */
/* AppShell + FeatureFlags + RequestCounts + DecisionNotices + Tickets  */
/* + Broadcasts + ActivityTracker mount together and each fires several  */
/* overlapping GETs to the same endpoints; nav links prefetch 12 routes. */
/* -------------------------------------------------------------------- */
{
  scenario = "ok";
  closeCircuit();
  resetGuardStats();
  networkCalls = 0;
  (globalThis as any).__urls = [];

  const endpoints = [
    "/api/settings/public",
    "/api/request-counts",
    "/api/notifications",
    "/api/decision-notices",
    "/api/ribbon-displays",
    "/api/verify-id",
    "/api/me/performance-summary",
  ];
  // 7 components x 3 duplicate calls each (mount + autosync event + visibilitychange)
  const storm = Array.from({ length: 21 }, (_, i) => guardedFetch(endpoints[i % endpoints.length]));
  await Promise.all(storm);
  const unique = new Set(endpoints).size;
  check(
    "mount storm collapses to unique endpoints",
    networkCalls <= unique,
    `${networkCalls} network calls for 21 concurrent component fetches across ${unique} endpoints (was 21) — deduped=${getGuardStats().deduped}, cacheHits=${getGuardStats().cacheHits}`,
  );

  // and a second wave (the polls that fire right after) hits the TTL cache entirely
  resetGuardStats();
  networkCalls = 0;
  await Promise.all(endpoints.map((u) => guardedFetch(u)));
  check("follow-up wave served from cache", networkCalls === 0, `${networkCalls} network calls for a full repeat wave within the 4s TTL`);
}

/* Auth-expired tab: 30 timer ticks must produce zero requests. */
{
  scenario = "401";
  closeCircuit();
  resetGuardStats();
  networkCalls = 0;
  await guardedFetch("/api/notifications"); // the tick that discovers the expired session
  const after = networkCalls;
  for (let i = 0; i < 30; i++) await guardedFetch("/api/request-counts?tick=" + i, { cacheMs: 0 });
  check(
    "expired session silences 30 ticks",
    networkCalls - after <= 1 && getGuardStats().blockedByCircuit >= 29,
    `${networkCalls - after} request(s) escaped, ${getGuardStats().blockedByCircuit}/30 silenced after the 401 — no retry storm`,
  );
}
// (scenarios appended below print the final report)


/* Login must re-close the circuit (login-form uses router.replace + refresh, no reload). */
{
  scenario = "401";
  closeCircuit();
  resetGuardStats();
  networkCalls = 0;
  await guardedFetch("/api/notifications"); // session expired -> circuit opens
  const blockedBefore = getGuardStats().blockedByCircuit;
  scenario = "ok";
  await guardedFetch("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "a@b.c", password: "x" }) });
  networkCalls = 0;
  await guardedFetch("/api/request-counts?after-login=1", { cacheMs: 0 });
  check("successful login re-opens the circuit", networkCalls === 1, `after POST /api/auth/login the next GET ${networkCalls === 1 ? "reached the server" : "was still blocked"} (blocked earlier=${blockedBefore})`);
}

/* -------------------------------------------------------------------- */
/* Regression cover for the sidebar/dashboard stall ("..." forever).     */
/* The first guard build handed EMPTY bodies to deduplicated waiters, so */
/* 5 concurrent badge reads produced 1 payload and 4 `{}` results.       */
/* -------------------------------------------------------------------- */
{
  scenario = "ok";
  closeCircuit();
  resetGuardStats();
  networkCalls = 0;
  const texts = await Promise.all(
    Array.from({ length: 5 }, () => guardedFetch("/api/request-counts", { cacheMs: 0 }).then((r) => r.text())),
  );
  const parsed = texts.map((t) => {
    try { return JSON.parse(t); } catch { return null; }
  });
  check(
    "dedupe hands every waiter a full body",
    parsed.every((p) => p && typeof p === "object" && Object.keys(p).length > 0),
    `${parsed.filter((p) => p && Object.keys(p).length > 0).length}/5 waiters got a parseable payload; network=${networkCalls}`,
  );
  check(
    "deduped bodies are identical",
    new Set(texts).size === 1 && texts[0].includes("ok"),
    `distinct bodies=${new Set(texts).size}`,
  );
}

{
  scenario = "ok";
  closeCircuit();
  resetGuardStats();
  networkCalls = 0;
  await guardedFetch("/api/notifications?cachecheck=1");
  const again = await guardedFetch("/api/notifications?cachecheck=1");
  const body = await again.json();
  check("cache hit body is readable", !!body && Object.keys(body).length > 0 && networkCalls === 1, `body ok, network=${networkCalls}`);
}

/* A stalled Edge hop must not leave a spinner forever. */
{
  scenario = "hang";
  closeCircuit();
  resetGuardStats();
  const t0 = Date.now();
  let settled = "pending";
  try {
    await guardedFetch("/api/leads?hang=1", { cacheMs: 0, timeoutMs: 80 });
    settled = "resolved";
  } catch {
    settled = "rejected";
  }
  const elapsed = Date.now() - t0;
  check("hung request is bounded by timeout", settled === "rejected" && elapsed < 1_000, `settled=${settled} in ${elapsed}ms (never resolves forever)`);
  check("timeout is counted", getGuardStats().timeouts >= 1, `timeouts=${getGuardStats().timeouts}`);
}

/* The circuit must cool down: one 401 cannot freeze the UI permanently. */
{
  scenario = "401";
  closeCircuit();
  resetGuardStats();
  await guardedFetch("/api/notifications?circuit=1");
  const openNow = circuitState().open;
  await new Promise((r) => setTimeout(r, 30));
  // force: first load / explicit user action always passes even while open
  resetGuardStats();
  networkCalls = 0;
  await guardedFetch("/api/request-counts?forced=1", { cacheMs: 0, force: true });
  check(
    "force bypasses the circuit for first loads",
    openNow === true && networkCalls === 1,
    `circuit open=${openNow}, forced request reached network=${networkCalls}`,
  );
  scenario = "ok";
  closeCircuit();
}

/* Streams/binary must never be deduped or replayed from a snapshot. */
{
  scenario = "octet";
  closeCircuit();
  resetGuardStats();
  networkCalls = 0;
  const rs = await Promise.all([1, 2, 3].map(() => guardedFetch("/api/files/download?x=1", { cacheMs: 0 })));
  const nonEmpty = (await Promise.all(rs.map((r) => r.text()))).filter((t) => t.length > 0).length;
  check("non-JSON responses bypass dedupe/cache", networkCalls === 3 && nonEmpty === 3, `network=${networkCalls}, bodies with content=${nonEmpty}`);
  scenario = "ok";
}
console.log(results.join("\n"));
const failedFinal = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failedFinal}/${results.length} guard behaviours verified`);
process.exit(failedFinal ? 1 : 0);
