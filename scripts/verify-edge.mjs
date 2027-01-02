#!/usr/bin/env node
/**
 * verify-edge.mjs — pre-flight check for Cloudflare Pages (@cloudflare/next-on-pages)
 * ---------------------------------------------------------------------------------
 * next-on-pages fails the whole deployment with:
 *
 *    ERROR: Failed to produce a Cloudflare Pages build from the project.
 *    The following routes were not configured to run with the Edge Runtime:
 *    - /some/route
 *    Please make sure that all your non-static routes export the following edge
 *    runtime route segment config: export const runtime = 'edge';
 *
 * and at runtime an Edge isolate has no TCP sockets / filesystem, so `pg`, `fs`,
 * `path`, `crypto`, `Buffer` etc. must never be reachable from an edge module.
 *
 * This script asserts BOTH, statically, in seconds, before you burn a CF build:
 *
 *   1. every dynamic src/app/**\/page.tsx and src/app/api/**\/route.ts exports
 *      runtime = 'edge'  — EXCEPT the Node workers under src/app/api/internal/**
 *      (documented below), which are the Postgres side the edge handlers proxy to.
 *   2. no edge module reaches a Node-only API anywhere in its server import graph
 *      ('use client' modules terminate the graph: they are browser bundles, and
 *      Next.js resolves their server imports as client references).
 *
 * Usage:   node scripts/verify-edge.mjs          (exit 1 on any violation)
 *          node scripts/verify-edge.mjs --list   (print the classified inventory)
 *
 * WHY src/app/api/internal/** is allowed to stay on the Node runtime:
 * the app's primary store is Supabase Postgres reached through `pg` (TCP). Cloudflare
 * Pages cannot host that, so every Postgres implementation was moved verbatim under
 * /api/internal/pg/** and the public /api/** path is now an Edge handler that forwards
 * the request to it (src/lib/edge-bridge.ts -> proxyToNode). Point INTERNAL_ORIGIN at
 * a Node-capable deployment of this same codebase (e.g. the Vercel preview, which is
 * where this project also runs) and the edge shell serves real data from Pages.
 * The Turso-backed handlers (/api/audit-logs, /api/support/tickets, /api/broadcasts,
 * …) need no worker at all: they speak HTTP to libSQL and only fall back to the bridge.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const SRC = join(ROOT, "src");
const LIST = process.argv.includes("--list");

const NODE_MODULES = /^(node:)?(pg|fs|path|os|net|tls|dns|crypto|stream|zlib|buffer|util|url|querystring|child_process|async_hooks|http|https|http2|worker_threads)$/;
const WORKER_PREFIX = "src/app/api/internal/";

const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
})(SRC);

const rel = (f) => relative(ROOT, f).split("\\").join("/");
const raw = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
const code = new Map(files.map((f) => [f, raw.get(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")]));

const isClient = (f) => /^\s*["']use client["']/.test(raw.get(f) ?? "");
const isWorker = (f) => rel(f).startsWith(WORKER_PREFIX);
const routeFiles = files.filter((f) => /src\/app\/.*(route\.ts|page\.tsx|layout\.tsx)$/.test(rel(f)));

const resolveSpec = (spec) => {
  if (!spec.startsWith("@/")) return null;
  const base = join(SRC, spec.slice(2));
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
};

/**
 * First Node-only API reachable from a module, ignoring client boundaries.
 * `import type` specifiers are skipped: the transpiler erases them, so a type-only
 * reference to a pg-importing module never reaches the Edge bundle.
 */
function nodeApi(file, seen = new Set(), stack = new Set()) {
  if (seen.has(file)) return null;
  seen.add(file);
  if (stack.has(file)) return null;
  stack.add(file);
  const src = code.get(file) ?? "";
  for (const m of src.matchAll(/from\s+["']([^"']+)["']/g)) {
    const spec = m[1];
    if (NODE_MODULES.test(spec)) return `${rel(file)} imports ${spec}`;
  }
  if (/\brequire\s*\(\s*["'](?:node:)?(pg|fs|path|crypto|net|os)["']/.test(src)) return `${rel(file)} requires a Node module`;
  if (/\bBuffer\.(from|alloc)\s*\(/.test(src) && /["']base64["']/.test(src)) return `${rel(file)} uses Buffer(base64)`;
  for (const m of src.matchAll(/import(?!\s+type)\s*(?:[^"']*?\s+)?from\s+["'](@\/[^"']+)["']/g)) {
    const target = resolveSpec(m[1]);
    if (!target) continue;
    if (isClient(target)) continue; // browser bundle — terminates the server graph
    const hit = nodeApi(target, seen, stack);
    if (hit) { stack.delete(file); return hit; }
  }
  stack.delete(file);
  return null;
}

const missing = [];
const nodeInEdge = [];
const workers = [];

for (const f of routeFiles) {
  const r = rel(f);
  const src = raw.get(f);
  const runtime = (src.match(/export const runtime\s*=\s*["']([\w-]+)["']/) || [])[1] ?? null;
  if (isWorker(f)) {
    if (runtime !== "nodejs") missing.push(`${r} — internal Node worker must export runtime = 'nodejs' (found ${runtime ?? "none"})`);
    workers.push(r);
    continue;
  }
  if (runtime !== "edge") {
    missing.push(`${r} — export const runtime = 'edge'  (found ${runtime ?? "none"})`);
    continue;
  }
  const hit = nodeApi(f);
  if (hit) nodeInEdge.push(`${r} — edge module reaches Node code: ${hit}`);
}

if (LIST) {
  console.log(`\nEdge routes/pages/layouts: ${routeFiles.length - workers.length}`);
  console.log(`Node workers (src/app/api/internal/**): ${workers.length}`);
  for (const w of workers) console.log(`  ${w}`);
}

const fail = missing.length + nodeInEdge.length > 0;
if (missing.length) {
  console.error(`\n✗ ${missing.length} route(s) not tagged for the Edge runtime:`);
  for (const m of missing) console.error(`    ${m}`);
}
if (nodeInEdge.length) {
  console.error(`\n✗ ${nodeInEdge.length} edge route(s) still reach a Node-only API:`);
  for (const m of nodeInEdge) console.error(`    ${m}`);
}
if (!fail) console.log(`\n✓ Cloudflare Pages pre-flight OK — ${routeFiles.length - workers.length} edge routes, ${workers.length} documented Node workers, zero Node APIs in the edge graph.`);
process.exit(fail ? 1 : 0);
