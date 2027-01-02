#!/usr/bin/env node
/**
 * verify-no-blocking-guard.mjs — the console may never tell a user to go configure a host.
 *
 * Guards against the reintroduction of the Cloudflare Pages blocking banner:
 *
 *   "This host does not expose /api/internal/**. On Cloudflare Pages the Node workers are
 *    parked: set INTERNAL_ORIGIN to a Node deployment, or deploy the Workers target (…)."
 *
 * That text (and its code `node_tier_unavailable`) was returned by the catch-all whenever a
 * request touched /api/internal/** on Pages, so the console showed an instruction instead of
 * data. The behaviour that replaces it is: resolve the read Edge-natively from Supabase REST /
 * Turso, and otherwise answer a plain 404 — with a silent single-hop ceiling so a mis-set
 * INTERNAL_ORIGIN still cannot loop the isolate into an OOM.
 *
 * Usage: node scripts/verify-no-blocking-guard.mjs
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BANNED = [
  "does not expose /api/internal",
  "node workers are parked",
  "node_tier_unavailable",
  "INTERNAL_ORIGIN to a Node deployment",
  "Set INTERNAL_ORIGIN, or deploy the Workers target",
  "cannot verify scrypt passwords",
  "sign in through the Node/Workers deployment",
];

const files = [];
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|js|mjs|cjs|json|md)$/.test(e.name)) files.push(p);
  }
})("src");
files.push("README.md", "wrangler.jsonc", "open-next.config.ts");

const hits = [];
for (const f of files) {
  let text;
  try {
    text = readFileSync(f, "utf8");
  } catch {
    continue;
  }
  for (const phrase of BANNED) {
    if (text.includes(phrase)) hits.push(`${f}: "${phrase}"`);
  }
}

/* structural expectations */
const ca = readFileSync(join("src", "app", "api", "[...path]", "route.ts"), "utf8");
const checks = [
  ["catch-all resolves /api/internal Edge-natively instead of refusing", /if \(WORKER_PATH\.test\(pathname\)\) \{[\s\S]{0,240}serveEdgeNative\(request\)/.test(ca)],
  ["catch-all has no configuration instructions in any response", !/Set INTERNAL_ORIGIN|Workers target/.test(ca)],
  ["catch-all keeps the silent single-hop ceiling", ca.includes("x-ags-proxy-hop")],
  ["catch-all answers a plain 404 when unhandled", ca.includes('error: "Not found"')],
];

const fb = readFileSync(join("src", "lib", "edge-read-fallback.ts"), "utf8").replace(/\\\//g, "/");
const covered = ["request-counts", "notifications", "decision-notices", "ribbon-displays", "my-leads", "leads", "tickets", "agent/profile", "niches", "approvals", "commission", "pipeline/counts"];
for (const route of covered) {
  checks.push([`edge reader covers /api/${route}`, fb.includes(route)]);
}
checks.push(["edge reader refuses non-GET unless allowlisted", fb.includes("WRITE_SPECS")]);

const bridge = readFileSync(join("src", "lib", "edge-bridge.ts"), "utf8");
checks.push(["proxyToNode short-circuits without a network hop", /if \(!nodeTierAvailable\(\) && path\.startsWith\("\/api\/internal\/"\)\) return edgeNativeUnavailable\(\);/.test(bridge)]);
checks.push(["sentinel is terse", bridge.includes('code: "edge_native"')]);

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
}
if (hits.length) {
  console.log(`\nFAIL  ${hits.length} banned blocking phrase(s) still present:`);
  for (const h of hits) console.log("      " + h);
  failed += hits.length;
} else {
  console.log("\nPASS  no blocking/instruction text anywhere in src, README or deploy config");
}

console.log(`\n${checks.length - failed}/${checks.length} anti-blocking checks passed`);
process.exit(failed ? 1 : 0);
