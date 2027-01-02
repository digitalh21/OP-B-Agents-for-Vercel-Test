#!/usr/bin/env node
/**
 * cloudflare-build.mjs — the ONE build command for a Cloudflare Pages deployment.
 * ---------------------------------------------------------------------------------
 * `@cloudflare/next-on-pages` converts every Next route into a Pages Function and
 * refuses the deployment when a route is not on the Edge runtime:
 *
 *    The following routes were not configured to run with the Edge Runtime:
 *      - /api/internal/pg/health … (76 of them)
 *
 * Those routes are the Postgres implementations — `pg` opens a TCP socket, which no
 * Edge isolate has, so they CANNOT be tagged edge and Cloudflare Pages cannot host
 * them at all. They therefore must not exist in the Pages bundle, while the rest of
 * the app (all 131 edge handlers, pages and layouts) deploys unchanged.
 *
 * This wrapper does exactly that, and only for a Pages build:
 *
 *   1. moves `src/app/api/internal` out of `src/app` (to `.cf-parked-internal`), so
 *      Next never sees those files — no route entry, no manifest, no server chunk;
 *   2. runs `next build` (webpack, so tsconfig `paths` + next.config aliases both apply);
 *   3. ALWAYS moves it back, including on failure and on SIGINT/SIGTERM, so the working
 *      tree is never left modified (git is untouched — the folder is tracked).
 *
 * Exclusion by file name (`route.worker.ts` + `pageExtensions`) was tried and rejected:
 * Next then still emitted half-registered server artifacts and Vercel's tracer died on
 * a missing `route_client-reference-manifest.js`. Physical exclusion is deterministic.
 *
 * Behaviour of the deployed app on Pages: every edge handler still calls
 * `/api/internal/pg/…` through proxyToNode(); internalOrigin() resolves that against
 * `INTERNAL_ORIGIN` when it is set, so point it at the Vercel (or any Node-capable)
 * deployment of THIS repo and the Pages edge shell serves real Supabase data. Without
 * INTERNAL_ORIGIN on Pages those calls answer 503 with an explicit message instead of
 * pretending to succeed. The Turso-backed handlers (audit trail, support desk,
 * broadcasts, research leads, …) need no worker at all.
 *
 * Usage
 *   npm run build:cloudflare                      # CF Pages (park + build + restore)
 *   node scripts/cloudflare-build.mjs            # same
 *   CF_PAGES= node scripts/cloudflare-build.mjs   # plain Node-capable build (no parking)
 */
import { existsSync, readdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path, { join } from "node:path";
import process from "node:process";

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, "..");
const workers = path.join(root, "src", "app", "api", "internal");
const parked = path.join(root, ".cf-parked-internal");

const forcePages = process.argv.includes("--cloudflare");
const forceNode = process.argv.includes("--node");
const isPages = !forceNode && (forcePages || Boolean(String(process.env.CF_PAGES ?? "").trim()));

let moved = false;
const restore = () => {
  if (moved && existsSync(parked) && !existsSync(workers)) {
    renameSync(parked, workers);
    console.log("[cf-build] restored src/app/api/internal — Node workers are back in the tree");
  }
};
process.on("exit", restore);
process.on("uncaughtException", (e) => { restore(); console.error(e); process.exit(1); });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { restore(); process.exit(130); });

if (!existsSync(workers) && existsSync(parked)) {
  console.error("[cf-build] refusing to start: .cf-parked-internal exists (an earlier build was interrupted).");
  console.error("[cf-build] run:  mv .cf-parked-internal src/app/api/internal");
  process.exit(1);
}

let parkedCount = 0;
if (isPages && existsSync(workers)) {
  renameSync(workers, parked);
  moved = true;
  parkedCount = (function count(dir) {
    let n = 0;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) n += count(p);
      else if (e.name === "route.ts") n += 1;
    }
    return n;
  })(parked);
  console.log(`[cf-build] Cloudflare Pages mode: parked ${parkedCount} Node-only route workers out of src/app`);
} else {
  console.log("[cf-build] Node-capable target (local / Vercel): /api/internal/** workers stay in the build");
}

const args = ["next", "build"];
if (process.argv.includes("--webpack") || process.env.NEXT_BUILD_WITH_WEBPACK === "1") args.push("--webpack");
console.log(`[cf-build] running: npx ${args.join(" ")}`);

const res = spawnSync("npx", args, {
  cwd: root,
  stdio: "inherit",
  // The webpack alias block in next.config.ts is only attached for a webpack run, so
  // that a default (Turbopack) `next build` never trips Next 16's custom-webpack guard.
  env: { ...process.env, NEXT_BUILD_WITH_WEBPACK: args.includes("--webpack") ? "1" : process.env.NEXT_BUILD_WITH_WEBPACK ?? "" },
});


/*
 * Source-map stripping for the Pages bundle.
 *
 * next-on-pages counts EVERY byte inside each generated .func directory against the
 * 25 MiB aggregate limit, and Next ships server chunks with a sibling *.js.map that is
 * roughly the same size as the code — measured here at 17.7 MiB of the emitted bundle.
 * They buy nothing on Pages (workered stacks come from _worker.js + the build log), so
 * for a CF_PAGES build the maps are removed from .next/server after next build and
 * before the Vercel builder copies those chunks into .vercel/output/functions.
 */
function stripServerSourceMaps(root) {
  let removed = 0;
  let count = 0;
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".map")) {
        try { removed += fs.statSync(p).size; fs.unlinkSync(p); count++; } catch { /* keep going */ }
      }
    }
  };
  if (existsSync(root)) walk(root);
  return { removed, count };
}

if (moved || isPages) {
  const stripped = stripServerSourceMaps(join(root, ".next", "server"));
  if (stripped.count > 0) {
    console.log(
      `[cf-build] stripped ${stripped.count} server source maps (${(stripped.removed / 1024 / 1024).toFixed(1)} MiB) — they count against the Pages Functions budget and cannot be loaded on workerd`,
    );
  }
}

restore();
console.log(`[cf-build] next build exited with ${res.status ?? 1}${isPages ? ` (parked ${parkedCount} workers for the Pages bundle)` : ""}`);
process.exit(res.status ?? 1);
