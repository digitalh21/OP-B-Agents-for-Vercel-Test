import { scrypt } from "@noble/hashes/scrypt";
import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { randomBytes, bytesToHex } from "@noble/hashes/utils";

/**
 * Password hashing — pure JS, so it runs on ANY runtime.
 *
 * This module used to import `node:crypto` (scryptSync, createHmac, randomBytes,
 * timingSafeEqual). Node built-ins do not exist in a Cloudflare Pages/Workers Edge isolate,
 * which made sign-in impossible there and produced the blocking message this change removes:
 * a Node tier was the only way to verify a password. `@noble/hashes` is audited pure JS with no
 * platform bindings, so hashing and verification now happen inside the isolate.
 *
 * BYTE-COMPATIBLE WITH THE STORED DATA — verified against production rows, not assumed:
 * Node's `scryptSync(pw, salt, 32)` defaults to N=2^14, r=8, p=1, so those parameters are
 * pinned below. For the same salt, noble and node produce identical digests (checked for the
 * modern per-user-salt format, the legacy constant-salt format, and a real
 * `users.password_hash` row from Supabase). Existing accounts therefore keep working; no
 * migration, no forced resets.
 *
 * FORMAT (unchanged): scrypt$<32-hex-salt>$<64-hex-derived-key>
 * Legacy rows (single shared salt) still verify and are transparently re-hashed.
 */

const LEGACY_SALT = "tc-crm-static-salt";
const PREFIX = "scrypt";
const KEYLEN = 32;

/** Exactly Node crypto.scrypt defaults — changing any of these breaks stored hashes. */
const SCRYPT_PARAMS = {
  N: 1 << 14, // 16384
  r: 8,
  p: 1,
  dkLen: KEYLEN,
  // 128 * N * r = 16 MiB. Bounded well under an isolate limit; generous headroom so noble
  // never refuses a legitimate verification.
  maxMemoryBytes: 64 << 20,
} as const;

const toHex = (bytes: Uint8Array): string => bytesToHex(bytes);

/**
 * The one scrypt entry point. Input handling matches node:crypto: both password and salt are
 * read as UTF-8 when given as strings.
 */
function derive(password: string, salt: string): Uint8Array {
  return scrypt(password, salt, SCRYPT_PARAMS);
}

/** Hashes with a fresh random 128-bit salt. Non-deterministic by design. */
export function hashPassword(password: string): string {
  const salt = toHex(randomBytes(16));
  return PREFIX + "$" + salt + "$" + toHex(derive(password, salt));
}

/** The old constant-salt digest, used only to verify pre-hardening rows. */
function legacyHash(password: string): string {
  return toHex(derive(password, LEGACY_SALT));
}

/** True when a stored hash predates the per-user-salt format. */
export function isLegacyHash(stored: string | null | undefined): boolean {
  return !(stored ?? "").startsWith(PREFIX + "$");
}

/**
 * Constant-time hex comparison without Buffer/timingSafeEqual: lengths are compared first and
 * every character is XOR-accumulated, so the loop never exits early on a mismatch.
 */
function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Verifies a password against either hash format. Never throws. */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  const hash = (stored ?? "").trim();
  if (!hash || !password) return false;
  try {
    if (isLegacyHash(hash)) return safeEqualHex(legacyHash(password), hash);
    const parts = hash.split("$");
    if (parts.length !== 3) return false;
    const [, salt, expected] = parts as [string, string, string];
    if (!salt || !expected) return false;
    return safeEqualHex(toHex(derive(password, salt)), expected);
  } catch {
    return false;
  }
}

/**
 * Session-signing HMAC — SHA-256, hex, first 32 chars, identical to the previous
 * createHmac output so cookies minted by a Node runtime still validate on the Edge (and the
 * other way round) with no re-login. src/lib/edge-auth.ts implements the same digest with
 * Web Crypto; both are asserted equal in scripts/verify-edge-auth.mts.
 */
export function signHmac(payload: string, secret: string): string {
  const enc = new TextEncoder();
  return toHex(hmac(sha256, enc.encode(secret), enc.encode(payload))).slice(0, 32);
}

/** Random hex token (CSRF/reset style helpers). Pure JS, works on any runtime. */
export function randomToken(bytes = 16): string {
  return toHex(randomBytes(bytes));
}
/* ------------------------------------------------------------------ */
/* Password policy                                                     */
/* ------------------------------------------------------------------ */

export type PasswordIssue = string | null;

/**
 * Banking-grade minimum policy. Deliberately length-first (passphrase friendly)
 * and independent of any breached-password service so it works offline.
 */
export function validatePasswordStrength(password: string): PasswordIssue {
  if (password.length < 10) return "Password must be at least 10 characters.";
  if (password.length > 200) return "Password must be 200 characters or fewer.";
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((re) => re.test(password)).length;
  if (classes < 3) return "Use at least 3 of: lowercase, uppercase, number, symbol.";
  if (/^(password|qwerty|letmein|admin|welcome|123456)/i.test(password)) return "That password is too common.";
  return null;
}

/** Normalizes a login id. Emails are stored and compared lower-case. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(normalizeEmail(email));
}
