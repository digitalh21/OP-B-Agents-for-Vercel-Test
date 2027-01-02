#!/usr/bin/env node
/**
 * verify-null-safety.mjs — keeps "Cannot read properties of null (reading 'error')" out.
 * --------------------------------------------------------------------------------------
 * That crash had three origins, all of them avoidable statically:
 *
 *   1. `await res.json()` on a Response that may be empty or an HTML error page → the
 *      await throws, the catch-less caller keeps a `null`, then reads `.error`.
 *   2. A route answering a failure with a PLAIN TEXT body (`new Response("Unauthorized",
 *      { status: 401 })`) — a client cannot read `.error` off "Unauthorized".
 *   3. `Response.json(null)` / `ok(null)` — a valid but useless body that every
 *      `payload.error` / `payload.rows` reader then dereferences.
 *
 * This asserts none of them exist, and that `src/lib/safe-json.ts` (the single contract)
 * still guarantees a non-null payload. Run it before every deploy:
 *
 *   node scripts/verify-null-safety.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = "src";
const files = [];
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(p)) files.push(p);
  }
})(SRC);

const RESPONSE_VARS = new Set(["res", "res2", "r", "response", "resp", "sys", "d", "apiRes", "uploadRes", "listRes"]);
const REQUEST_VARS = new Set(["request", "req", "ctx", "event", "body", "payload", "form", "formData", "init"]);
const problems = [];

for (const f of files) {
  const rawSrc = readFileSync(f, "utf8");
  /* strip comments before scanning: this file itself documents the crash it prevents */
  const src = rawSrc.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");
  const lines = src.split("\n");

  lines.forEach((line, i) => {
    /* 1. direct response .json() — server request bodies are legitimately parsed this way */
    for (const m of line.matchAll(/(?:await\s+)?([A-Za-z_$][\w$]*)\.json\(\)/g)) {
      const v = m[1];
      if (REQUEST_VARS.has(v)) continue;
      if (!RESPONSE_VARS.has(v) && !/\.then\(/.test(line)) continue;
      if (line.includes("safeJson")) continue;
      problems.push(`${relative(".", f)}:${i + 1}  raw ${v}.json() — use safeJson(${v}) so an empty/HTML body cannot become null`);
    }

    /* 2. plain-text failure bodies */
    const textErr = line.match(/new Response\(\s*"([^"]{1,140})",\s*\{[^}]*status:\s*[45]\d\d/);
    if (textErr) problems.push(`${relative(".", f)}:${i + 1}  text error body "${textErr[1]}" — return Response.json({ ok:false, error }) instead`);

    /* 3. explicitly null JSON payloads */
    if (/NextResponse\.json\(\s*null|Response\.json\(\s*null/.test(line)) {
      problems.push(`${relative(".", f)}:${i + 1}  Response.json(null) — clients dereference payload.error`);
    }

    /* 3b. .catch/.then chained onto the AWAITED safeJson value (it is not a promise) */
    if (/safeJson\\([^)]*\\)\\.catch/.test(line) || /safeJson\\([^)]*\\)\\.then/.test(line)) {
      problems.push(`${relative(".", f)}:${i + 1}  safeJson(...).catch/then on the awaited value - safeJson never rejects, drop the chain`);
    }
    /* 4. .error read on a variable that came straight from a .json() call in this file */
    if (/[A-Za-z_$][\w$]*\.error\s*[=?)]/.test(line) && !/[A-Za-z_$][\w$]*\?\.error/.test(line)) {
      const v = (line.match(/([A-Za-z_$][\w$]*)\.error/) || [])[1];
      if (v && /^(json|sj|payload|parsed|raw|bodyData)$/.test(v) && !/typeof|interface|type\s/.test(line)) {
        problems.push(`${relative(".", f)}:${i + 1}  unguarded ${v}.error — prefer ${v}?.error / errorText(${v})`);
      }
    }
  });
}

/* 5. the contract itself must not regress to returning null */
const contract = readFileSync(join(SRC, "lib", "safe-json.ts"), "utf8");
for (const required of ["export async function safeJson", "export async function safeJsonArray", "export function errorText", "export function asJsonObject"]) {
  if (!contract.includes(required)) problems.push(`src/lib/safe-json.ts missing ${required} — the null-payload contract depends on it`);
}
if (/return null as T/.test(contract)) problems.push("src/lib/safe-json.ts still returns null for an empty body — that is the original crash");

/* every route module must keep answering JSON: the shared helpers must stay in use */
const api = readFileSync(join(SRC, "lib", "api.ts"), "utf8");
for (const fn of ["export function ok", "export function fail", "export function handleError", "export function methodNotAllowed"]) {
  if (!api.includes(fn)) problems.push(`src/lib/api.ts missing ${fn}`);
}
if (!api.includes("data === null || data === undefined")) problems.push("src/lib/api.ts ok() no longer coerces null/undefined payloads");

if (problems.length) {
  console.error(`\n✗ null-safety violations: ${problems.length}`);
  for (const p of problems.slice(0, 60)) console.error("   " + p);
  process.exit(1);
}
console.log(`✓ null-safety OK — ${files.length} files: no raw response .json(), no text error bodies, no null payloads, safe-json contract intact`);
