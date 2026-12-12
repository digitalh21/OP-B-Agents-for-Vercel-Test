import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Password hashing (pure — no Next.js imports, so CLI scripts can use it too).
 *
 * HARDENED FORMAT:  scrypt$<32-hex-salt>$<64-hex-derived-key>
 *
 * The original scheme hashed every password with one shared constant salt
 * ("tc-crm-static-salt"), so two users with the same password stored the SAME
 * hash — a precomputed table for that single salt cracks every account at once,
 * and a leak reveals which users share passwords. That is not acceptable for a
 * system holding bank/UPI details.
 *
 * Each password now gets a 128-bit random salt. Legacy rows are still accepted
 * on verify (so nobody is locked out) and are transparently re-hashed by the
 * login route and by any password change — see `isLegacyHash`.
 */

const LEGACY_SALT = "tc-crm-static-salt";
const PREFIX = "scrypt";
const KEYLEN = 32;

/** Hashes with a fresh random salt. Non-deterministic by design. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${PREFIX}$${salt}$${scryptSync(password, salt, KEYLEN).toString("hex")}`;
}

/** The old constant-salt digest, used only to verify pre-hardening rows. */
function legacyHash(password: string): string {
  return scryptSync(password, LEGACY_SALT, KEYLEN).toString("hex");
}

/** True when a stored hash predates the per-user-salt format. */
export function isLegacyHash(stored: string | null | undefined): boolean {
  return !(stored ?? "").startsWith(`${PREFIX}$`);
}

/** Constant-time hex comparison (length-checked before timingSafeEqual). */
function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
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
    return safeEqualHex(scryptSync(password, salt, KEYLEN).toString("hex"), expected);
  } catch {
    return false;
  }
}

export function signHmac(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("hex").slice(0, 32);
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
