#!/usr/bin/env node
/**
 * verify-bundle.mjs — Cloudflare Pages Functions size gate.
 *
 * next-on-pages enforces a hard AGGREGATE limit: the sum of every generated Pages Function
 * must stay under 25 MiB (their message: "Generated Pages Functions bundle size (…) is over
 * the limit of 25.0 MiB"). Two things drive it, and this script reports both so a regression
 * is caught in CI rather than at deploy time:
 *
 *   • the NUMBER of dynamic routes — each emitted .func.js carries Next's server runtime,
 *     measured here at ~1.1-1.7 MiB per function regardless of how small the route is
 *     (a prerendered route costs 0 KiB: _not-found/_global-error prove it);
 *   • duplicated shared code — every .func directory also shipped an index.js.map about the
 *     size of its index.js until server source maps were disabled in next.config.ts.
 *
 * Usage:  node scripts/verify-bundle.mjs [path/to/.vercel/output/functions] [--budget 25]
 */
import { readdirSync, statSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : ".vercel/output/functions";
const budgetIdx = process.argv.indexOf("--budget");
const budgetMiB = budgetIdx > 0 ? Number(process.argv[budgetIdx + 1]) : 25;

if (!existsSync(dir)) {
  console.error(`✗ ${dir} not found. Run:  CF_PAGES=1 npx @cloudflare/next-on-pages@1`);
  process.exit(1);
}

let total = 0;
let maps = 0;
const funcs = [];
for (const entry of readdirSync(dir)) {
  if (!entry.endsWith(".func")) continue;
  const full = join(dir, entry);
  let size = 0;
  let mapSize = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const s = statSync(p).size;
        size += s;
        if (p.endsWith(".map")) mapSize += s;
      }
    }
  };
  walk(full);
  let runtime = "edge";
  try {
    runtime = /runtime["']?\s*[:=]\s*["']?edge/.test(readFileSync(join(full, ".next-on-pages-compat-star-entry.js"), "utf8")) ? "edge" : runtime;
  } catch { /* informational only */ }
  total += size;
  maps += mapSize;
  funcs.push({ name: entry.replace(/\.func$/, ""), size, mapSize, runtime });
}

funcs.sort((a, b) => b.size - a.size);
const MiB = (n) => (n / 1024 / 1024).toFixed(1);

console.log(`Pages Functions: ${funcs.length} emitted, ${MiB(total)} MiB total (budget ${budgetMiB} MiB)`);
console.log(`source maps inside functions: ${MiB(maps)} MiB${maps > 0 ? "  <- disable via config.devtool = false" : ""}`);
console.log(`average per function: ${MiB(total / Math.max(1, funcs.length))} MiB`);
console.log("\nlargest:");
for (const f of funcs.slice(0, 10)) console.log(`  ${MiB(f.size).padStart(5)} MiB  ${f.name}`);

const over = total / 1024 / 1024 > budgetMiB;
if (over) {
  console.log(`\n✗ over budget by ${MiB(total - budgetMiB * 1024 * 1024)} MiB.`);
  console.log(`  With a ~${MiB(total / Math.max(1, funcs.length))} MiB framework floor per dynamic route, staying under ${budgetMiB} MiB`);
  console.log(`  needs at most ~${Math.floor((budgetMiB * 1024 * 1024) / (total / Math.max(1, funcs.length)))} dynamic routes.`);
  console.log("  Levers, in order of effect:");
  console.log("    1. prerender (0 KiB) or client-render routes instead of SSR-ing each one;");
  console.log("    2. serve static pages via Cloudflare assets (no function at all);");
  console.log("    3. deploy the Workers target (@opennextjs/cloudflare + Hyperdrive), which");
  console.log("       shares chunks and is not bound by the Pages Functions aggregate cap.");
} else {
  console.log(`\n✓ within budget (${MiB(total)} / ${budgetMiB} MiB)`);
}
process.exit(over ? 1 : 0);
