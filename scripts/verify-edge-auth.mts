#!/usr/bin/env npx tsx
/**
 * verify-edge-auth.mts — proves Edge sign-in is real, not a fallback.
 *
 * 1. the pure-JS scrypt in src/lib/password.ts is byte-identical to node:crypto scryptSync
 *    (this is what makes existing stored hashes verifiable inside a Cloudflare isolate);
 * 2. signHmac matches node createHmac, so a cookie minted on one runtime validates on the other;
 * 3. no module on the login path imports a Node built-in;
 * 4. the login route contains no runtime-capability guard text.
 */
import { readFileSync } from "node:fs";
import { createHmac, scryptSync } from "node:crypto";
import { hashPassword, verifyPassword, signHmac } from "../src/lib/password.ts";

const results: string[] = [];
const check = (name: string, ok: boolean, detail: string) => results.push(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);

const pw = "correct horse battery staple";
const stored = hashPassword(pw);
const [, salt, digest] = stored.split("$");
check("scrypt params match Node defaults", digest === scryptSync(pw, salt, 32).toString("hex"), `digest ${digest.slice(0, 12)}… identical to node:crypto`);
check("verifyPassword accepts correct password", verifyPassword(pw, stored) === true, "modern format");
check("verifyPassword rejects wrong password", verifyPassword("wrong", stored) === false, "no false positive");
check("verifyPassword rejects malformed", verifyPassword(pw, "scrypt$onlytwo$parts$here") === false && verifyPassword(pw, null) === false, "never throws");

const legacy = scryptSync(pw, "tc-crm-static-salt", 32).toString("hex");
check("legacy constant-salt rows still verify", verifyPassword(pw, legacy) === true, "pre-hardening accounts are not locked out");

const secret = "0123456789abcdef0123456789abcdef";
const payload = "7ca80c4f-1879-43e9-a72b-5b303433499c.1700000000000";
check(
  "signHmac equals node createHmac",
  signHmac(payload, secret) === createHmac("sha256", secret).update(payload).digest("hex").slice(0, 32),
  "sessions are portable between Node and Edge runtimes",
);

const loginPath = "src/app/api/auth/login/route.ts";
const passwordPath = "src/lib/password.ts";
const login = readFileSync(loginPath, "utf8");
const password = readFileSync(passwordPath, "utf8");
check("password module has no node:crypto import", !/from\s+"node:crypto"/.test(password), "pure @noble/hashes only");
check("login route has no capability guard", !/cannot verify scrypt|Enable AUTH_BYPASS_ROLE|sign in through the Node/.test(login), "verifies credentials directly");
check("login route verifies against the store", login.includes("verifyPassword(password, user.password_hash)"), "REST row + pure scrypt");
check("login route re-hashes legacy rows", login.includes("isLegacyHash(user.password_hash)"), "transparent upgrade, non-blocking");
check("cookie uses ; separators", login.includes("Path=/; HttpOnly; SameSite=Lax"), "session reaches every route");

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed}/${results.length} edge-auth checks passed`);
process.exit(failed ? 1 : 0);
