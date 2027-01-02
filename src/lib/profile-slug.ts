/**
 * Shareable profile slugs (`/profiles/<slug>`).
 *
 * Deterministic: `<slugified name>-<first 6 of the user uuid>`, e.g.
 * `agent-one-024823`. Same input → same slug, so it can be regenerated on any
 * server without coordination and the database column `profiles.profile_slug`
 * (unique) is only a cache of that value.
 */
export function slugifyProfile(name: string | null | undefined, userId: string): string {
  const base = String(name ?? "user")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "user";
  const suffix = String(userId ?? "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toLowerCase() || "user";
  return `${base}-${suffix}`;
}

export const isProfileSlug = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v) && v.length >= 3 && v.length <= 60;
