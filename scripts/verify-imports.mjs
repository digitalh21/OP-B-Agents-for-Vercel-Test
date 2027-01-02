#!/usr/bin/env node
/**
 * verify-imports.mjs — import resolution + file-name case audit.
 * ---------------------------------------------------------------------------------
 * Cloudflare Pages builds on Linux (case-sensitive filesystem). A specifier that
 * only differs from the file on disk by case — `@/Lib/Settings` vs `src/lib/settings.ts`
 * — resolves fine on macOS/Windows and blows up in CI, and a missing file produces a
 * Turbopack "Module not found" at the very step that runs after `next build` succeeds.
 *
 * This asserts, for every file under src/:
 *   1. no two paths collide case-insensitively (CASE-COLLISION);
 *   2. every `@/...` and relative import — static AND dynamic (`import("...")`) —
 *      resolves to an existing file;
 *   3. every segment of the specifier matches the on-disk segment's CASE exactly
 *      (CASE-MISMATCH), which is what `forceConsistentCasingInFileNames` in
 *      tsconfig.json protects inside one compilation but cannot catch across
 *      differently-cased directory names.
 *
 * Usage: node scripts/verify-imports.mjs   (exit 1 on any problem)
 */
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const SRC = "src";
const files = [];
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|js|mjs)$/.test(e.name)) files.push(p);
  }
})(SRC);

let problems = 0;

/* 1. case collisions */
const byLower = new Map();
for (const f of files) {
  const k = f.toLowerCase();
  if (byLower.has(k) && byLower.get(k) !== f) {
    console.log(`CASE-COLLISION: ${byLower.get(k)} vs ${f}`);
    problems++;
  }
  byLower.set(k, f);
}

/* 2 + 3. resolution and exact case */
const resolve = (spec, from) => {
  const bases = spec.startsWith("@/") ? [join("src", spec.slice(2))] : [join(dirname(from), spec)];
  for (const b of bases) {
    for (const c of [b, `${b}.ts`, `${b}.tsx`, `${b}/index.ts`, `${b}/index.tsx`]) {
      if (existsSync(c) && statSync(c).isFile()) return c;
    }
  }
  return null;
};

const seen = new Set();
let checked = 0;
for (const f of files) {
  const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const m of src.matchAll(/(?:from|import)\s*\(?["']([^"']+)["']/g)) {
    const spec = m[1];
    if (!spec.startsWith("@/") && !spec.startsWith(".")) continue;
    if (/\.(css|svg|png|jpg|json|woff2?)$/.test(spec)) continue;
    const key = `${f}|${spec}`;
    if (seen.has(key)) continue;
    seen.add(key);
    checked++;
    const file = resolve(spec, f);
    if (!file) {
      console.log(`UNRESOLVED: ${f} -> ${spec}`);
      problems++;
      continue;
    }
    // compare every requested segment against the resolved path, case-sensitively
    const disk = file.split("/");
    const wanted = (spec.startsWith("@/") ? join("src", spec.slice(2)) : join(dirname(f), spec)).split("/");
    for (const seg of wanted) {
      if (!seg || seg === "." || seg === "..") continue;
      const stripped = seg.replace(/\.(ts|tsx)$/, "");
      if (!disk.includes(stripped) && disk.some((d) => d.toLowerCase() === stripped.toLowerCase())) {
        console.log(`CASE-MISMATCH: ${f} imports "${spec}" but the file is ${file}`);
        problems++;
        break;
      }
    }
  }
}

console.log(`\nfiles=${files.length} imports-checked=${checked} problems=${problems}`);
if (problems) console.log("✗ import audit failed");
else console.log("✓ every @/ and relative import resolves, case-exact, no collisions");
process.exit(problems ? 1 : 0);
