let calls = 0;
const listeners: Record<string, ((e: any) => void)[]> = {};
(globalThis as any).location = { origin: "https://pages.example" };
(globalThis as any).CustomEvent = class { type: string; detail: unknown; constructor(t: string, i: any) { this.type = t; this.detail = i?.detail; } };
const doc: any = { visibilityState: "visible", addEventListener: (t: string, f: any) => ((listeners[t] ||= []).push(f)), removeEventListener: () => undefined, dispatchEvent: (e: any) => (listeners[e.type] || []).forEach((f) => f(e)) };
(globalThis as any).document = doc;
const win: any = {
  setTimeout, clearTimeout, setInterval, clearInterval,
  addEventListener: (t: string, f: any) => ((listeners[t] ||= []).push(f)),
  removeEventListener: () => undefined,
  dispatchEvent: (e: any) => (listeners[e.type] || []).forEach((f) => f(e)),
  fetch: async (input: any) => {
    calls++;
    await new Promise((r) => setTimeout(r, 15));
    return new Response(JSON.stringify({ staff: true, approvals: { total: 3 }, rows: [1, 2, 3] }), { status: 200, headers: { "content-type": "application/json" } });
  },
};
(globalThis as any).window = win;
const mod: any = await import("./src/lib/client-guard.ts");
mod.installFetchGuard();

// 5 concurrent identical GETs = the sidebar badge storm on one dashboard mount
const results = await Promise.all([1, 2, 3, 4, 5].map(() => win.fetch("/api/request-counts").then((r: Response) => r.text())));
const bodies = results.map((t: string) => (t ? JSON.parse(t) : null));
console.log("network calls:", calls);
console.log("bodies non-null:", bodies.filter(Boolean).length, "/ 5");
console.log("bodies identical:", new Set(results).size === 1);
console.log("sample:", JSON.stringify(bodies[0]), "| second:", JSON.stringify(bodies[1]));
const ok = calls === 1 && bodies.every((b) => b && b.approvals?.total === 3);
console.log(ok ? "PASS dedupe preserves body" : "FAIL dedupe returns empty bodies to callers");
process.exit(ok ? 0 : 1);
