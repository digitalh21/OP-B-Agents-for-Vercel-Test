/**
 * Role vocabulary and role-list parsing.
 *
 * Dependency-free on purpose: it is imported by client components (the Admin
 * Control Panel toggles, the Leadsheet, the app shell) as well as by server code.
 * Importing these from `@/lib/settings` instead would drag `@/db` — and with it
 * the Node-only `pg` driver (dns/fs/net) — into the browser bundle.
 */

/** Canonical role names, in the order the Admin Control Panel lists them. */
export const APP_ROLES = ["ADMIN", "MANAGER", "HR", "AGENT"] as const;
export type AppRole = (typeof APP_ROLES)[number];

/**
 * Parses a role list into canonical APP_ROLES order.
 *
 * Accepts BOTH storage shapes, because the setting is written as CSV by the Admin
 * Control Panel but may legitimately arrive as a JSON array (the spec allows
 * JSONB/TEXT[]) from a migration or companion tooling:
 *
 *   "ADMIN,MANAGER"            -> ["ADMIN","MANAGER"]
 *   '["ADMIN","MANAGER"]'      -> ["ADMIN","MANAGER"]
 *   '["ADMIN", "HR"]'          -> ["ADMIN","HR"]      (whitespace tolerant)
 *   ""                         -> []                  (explicitly hidden from all)
 *
 * Unknown tokens are dropped rather than rejected, and an empty result is a real
 * state ("hidden from every role"), never an error.
 */
export function parseRoleList(raw: string | undefined | null): string[] {
  const v = (raw ?? "").trim();
  if (!v) return [];

  let parts: string[];
  if (v.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(v);
      parts = Array.isArray(parsed) ? parsed.map(String) : [String(parsed)];
    } catch {
      // Malformed JSON array — recover by stripping the brackets and splitting.
      parts = v.replace(/^\[|\]$/g, "").split(",");
    }
  } else {
    parts = v.split(",");
  }

  const wanted = parts
    .map((r) => r.trim().replace(/^["']|["']$/g, "").toUpperCase())
    .filter((r) => (APP_ROLES as readonly string[]).includes(r));
  // de-duplicate while preserving the canonical order
  return APP_ROLES.filter((r) => wanted.includes(r)) as unknown as string[];
}

/** True when a raw setting value is a well-formed role list (CSV or JSON array). */
export function isValidRoleList(raw: string): boolean {
  const v = (raw ?? "").trim();
  if (v === "") return true; // "hidden from everyone" is a legitimate choice
  if (v.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(v);
      if (!Array.isArray(parsed)) return false;
    } catch {
      return false;
    }
  }
  const tokens = v
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((r) => r.trim().replace(/^["']|["']$/g, "").toUpperCase())
    .filter(Boolean);
  return tokens.length > 0 && parseRoleList(v).length === new Set(tokens).size;
}
