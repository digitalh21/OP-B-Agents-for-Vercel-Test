/**
 * Canonical environment access — ONE source of truth for client, server and API
 * routes.
 *
 * Design rules (deliberately strict):
 *
 *  1. NO silent derivation. If NEXT_PUBLIC_SUPABASE_URL is not a URL, it is
 *     reported as misconfigured rather than quietly rebuilt from DATABASE_URL.
 *     Guessing hides broken configuration; this project shipped for weeks with a
 *     publishable KEY pasted into the URL slot and nothing complained.
 *  2. NO overrides. There is no DATABASE_URL_OVERRIDE and no fallback database.
 *     The app always talks to the live Supabase project.
 *  3. Aliases are accepted at the edge (SUPABASE_DB_URL, B2_APPLICATION_KEY,
 *     B2_BUCKET_NAME) so a variable set under either name works, but the
 *     canonical name is what gets reported.
 *  4. Nothing here ever returns a secret value — only presence, shape and
 *     derived hosts, so the report is safe to render in the Admin panel.
 *
 * Dependency-free: no Node built-ins and no imports, so it is safe to import
 * from client components, server components and API routes alike.
 */

const ENV = typeof process !== "undefined" ? process.env : ({} as NodeJS.ProcessEnv);

/** First non-empty value, trimmed. Used for alias resolution only. */
function first(...values: Array<string | undefined>): string {
  for (const v of values) {
    const t = (v ?? "").trim();
    if (t) return t;
  }
  return "";
}

/** Strips surrounding quotes — .env values are often pasted with them. */
function unquote(v: string): string {
  return v.replace(/^["']|["']$/g, "").trim();
}

export function env(key: string, ...aliases: string[]): string {
  return unquote(first(ENV[key], ...aliases.map((a) => ENV[a])));
}

/* ------------------------------------------------------------------ */
/* Supabase                                                            */
/* ------------------------------------------------------------------ */

const SUPABASE_HOST_RE = /^([a-z0-9]+)\.supabase\.(co|com|net)$/i;
const KEYISH_RE = /^(sb_publishable_|sb_secret_|sk_live_|sk_test_|eyJ)/i;

/**
 * The project URL exactly as configured — null when absent or not a URL.
 * Never derived from anything else.
 */
export function supabaseProjectUrl(): string | null {
  const raw = env("NEXT_PUBLIC_SUPABASE_URL");
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    if (!SUPABASE_HOST_RE.test(u.hostname)) return null;
    return `${u.protocol}//${u.hostname}`;
  } catch {
    return null;
  }
}

/** Project ref parsed from the configured URL (not from DATABASE_URL). */
export function supabaseRef(): string | null {
  const url = supabaseProjectUrl();
  if (!url) return null;
  try {
    return SUPABASE_HOST_RE.exec(new URL(url).hostname)?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export function supabaseAnonKey(): string {
  return env("NEXT_PUBLIC_SUPABASE_ANON_KEY");
}

/** Server/admin only — never import this into a client component. */
export function supabaseServiceRoleKey(): string {
  return env("SUPABASE_SERVICE_ROLE_KEY");
}

/* ------------------------------------------------------------------ */
/* Postgres                                                            */
/* ------------------------------------------------------------------ */

/**
 * The connection string the app dials.
 *
 * DATABASE_URL is canonical; SUPABASE_DB_URL is accepted as an alias (some
 * platforms only let you set one of the two). `?pgbouncer=true` is stripped:
 * it is a Prisma-only hint and means nothing to node-postgres, which would
 * otherwise carry an unknown parameter into the client config.
 */
export function databaseUrl(): string {
  const raw = env("DATABASE_URL", "SUPABASE_DB_URL");
  return raw.replace(/([?&])pgbouncer=true(&|$)/i, (_m, p1: string, p2: string) => (p2 === "&" ? p1 : "")).replace(/[?&]$/, "");
}

/** Pooler tenant, e.g. "aws-0". Only an aws-N value is valid. */
export function poolerPrefix(): string {
  const raw = env("SUPABASE_POOLER_PREFIX").toLowerCase();
  return /^(aws-\d+)$/.test(raw) ? raw : "";
}

/** Pooler region, e.g. "ap-southeast-1". */
export function poolerRegion(): string {
  const raw = env("SUPABASE_POOLER_REGION").toLowerCase();
  return /^[a-z]{2}-[a-z]+-\d$/.test(raw) ? raw : "";
}

/**
 * Client pool size.
 *
 * PGPOOL_MAX=1 is a self-inflicted latency disaster against a remote pooler and
 * this project shipped with exactly that: every query costs a full
 * ap-southeast-1 round trip (~165 ms measured), so a pool of one serializes the
 * three parallel reads the app layout fires on every request. The value is
 * therefore floored at POOL_MIN and reported, never silently honoured.
 */
export const POOL_DEFAULT = 10;
/**
 * Floor raised from 4 to 8 after measuring intermittent 500s on /api/audit-logs
 * under concurrent load: that endpoint alone fans out to 4 parallel queries, so a
 * pool of 4 is exhausted by a single burst of two page loads and requests time out
 * on connectionTimeoutMillis. The platform injects PGPOOL_MAX=1, which is why the
 * floor matters at all. Supabase's pooler multiplexes server backends, so a larger
 * client pool is safe.
 */
export const POOL_MIN = 8;
export const POOL_MAX_CEILING = 30;

export function poolMax(): number {
  const n = Number.parseInt(env("PGPOOL_MAX") || String(POOL_DEFAULT), 10);
  if (!Number.isFinite(n) || n < 1) return POOL_DEFAULT;
  return Math.max(POOL_MIN, Math.min(n, POOL_MAX_CEILING));
}

/** True when PGPOOL_MAX was set below the floor and had to be raised. */
export function poolMaxWasFloored(): boolean {
  const n = Number.parseInt(env("PGPOOL_MAX") || "", 10);
  return Number.isFinite(n) && n >= 1 && n < POOL_MIN;
}

/* ------------------------------------------------------------------ */
/* Backblaze B2                                                        */
/* ------------------------------------------------------------------ */

const B2_REGION_RE = /^[a-z]{2}-[a-z]+-\d{3}$/i;
const DEFAULT_B2_REGION = "us-east-005";

export type B2Env = {
  keyId: string;
  appKey: string;
  bucket: string;
  /** Region as written in the env (may be a loose label like "US East"). */
  regionRaw: string;
  /** Region actually used for signing; the live b2_authorize_account response wins. */
  region: string;
  /** Public/CDN base, or null when absent or not a plausible absolute URL. */
  publicUrl: string | null;
  configured: boolean;
};

export function b2Env(): B2Env {
  const keyId = env("B2_KEY_ID");
  const appKey = env("B2_APP_KEY", "B2_APPLICATION_KEY");
  const bucket = env("B2_BUCKET", "B2_BUCKET_NAME");
  const regionRaw = env("B2_S3_REGION", "B2_REGION");
  return {
    keyId,
    appKey,
    bucket,
    regionRaw,
    region: B2_REGION_RE.test(regionRaw) ? regionRaw.toLowerCase() : DEFAULT_B2_REGION,
    publicUrl: normalizeB2PublicUrl(env("B2_PUBLIC_URL"), bucket),
    configured: Boolean(keyId && appKey && bucket),
  };
}

/**
 * A usable public base must be an absolute URL with a real host. Truncated
 * dashboard pastes such as "//backblazeb2.com" are rejected and reported, never
 * stored on a file record.
 */
function normalizeB2PublicUrl(raw: string, bucket: string): string | null {
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : raw.startsWith("//") ? `https:${raw}` : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    if (!u.hostname.includes(".") || u.hostname.split(".").length < 3) return null;
    const base = `${u.protocol}//${u.hostname}${u.pathname.replace(/\/+$/, "")}`;
    // The bare Backblaze download host needs the /file/<bucket> path to serve objects.
    if (/^f\d{3}\.backblazeb2\.com$/i.test(u.hostname) && !/\/file\/[^/]+/i.test(u.pathname)) {
      return bucket ? `${base}/file/${bucket}` : null;
    }
    if (/^(www\.)?backblazeb2\.com$/i.test(u.hostname)) return null;
    return base;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

export function authSecret(): string {
  return env("AUTH_SECRET");
}

/** Role granted without credentials (demo/preview). Empty string = disabled. */
export function authBypassRole(): string {
  const raw = env("AUTH_BYPASS_ROLE").toUpperCase();
  return ["ADMIN", "HR", "MANAGER", "AGENT"].includes(raw) ? raw : "";
}

/* ------------------------------------------------------------------ */
/* Validation report                                                   */
/* ------------------------------------------------------------------ */

export type VarState = "ok" | "missing" | "invalid";
export type VarReport = { key: string; state: VarState; shown: string; note: string | null };
export type EnvReport = {
  vars: VarReport[];
  /** Everything wrong, in plain language. Safe to render — never contains secrets. */
  problems: string[];
  supabase: { projectUrl: string | null; ref: string | null; anonKeySet: boolean; serviceRoleKeySet: boolean };
  database: { configured: boolean; poolerHost: string | null; poolerPrefix: string; poolerRegion: string; poolMax: number };
  b2: { configured: boolean; bucket: string | null; region: string; regionRaw: string; publicUrl: string | null };
  auth: { secretSet: boolean; secretStrong: boolean; bypassRole: string | null };
};

/** Short, non-secret preview so an admin can recognize a value. */
function preview(key: string, value: string): string {
  if (!value) return "";
  const secret = /(SECRET|KEY|PASSWORD|TOKEN|DATABASE_URL|DB_URL)/i.test(key);
  if (key === "DATABASE_URL" || key === "SUPABASE_DB_URL") {
    try {
      const u = new URL(value);
      return `${u.protocol}//${u.username}:••••@${u.host}${u.pathname}`;
    } catch {
      return "unparsable";
    }
  }
  if (!secret) return value;
  if (value.length <= 8) return "••••••";
  return `${value.slice(0, 4)}••••${value.slice(-2)}`;
}

/** Host a connection string points at, without exposing the password. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Audits every variable this app reads and reports missing/invalid entries.
 * Pure and synchronous — live reachability is measured separately by
 * src/lib/diagnostics.ts (which needs the database and network).
 */
export function validateEnv(): EnvReport {
  const vars: VarReport[] = [];
  const problems: string[] = [];

  const check = (key: string, value: string, validate: (v: string) => string | null, aliases: string[] = []) => {
    const label = aliases.length ? `${key} (or ${aliases.join(" / ")})` : key;
    if (!value) {
      vars.push({ key: label, state: "missing", shown: "", note: null });
      problems.push(`${key} is not set.`);
      return;
    }
    const note = validate(value);
    vars.push({ key: label, state: note ? "invalid" : "ok", shown: preview(key, value), note });
    if (note) problems.push(`${key}: ${note}`);
  };

  const projectUrl = env("NEXT_PUBLIC_SUPABASE_URL");
  check("NEXT_PUBLIC_SUPABASE_URL", projectUrl, (v) => {
    if (KEYISH_RE.test(v)) return "holds an API key, not a URL — expected https://<ref>.supabase.co";
    return supabaseProjectUrl() ? null : "not a valid https://<ref>.supabase.co URL";
  });

  const anon = supabaseAnonKey();
  check("NEXT_PUBLIC_SUPABASE_ANON_KEY", anon, (v) =>
    /^https?:\/\//i.test(v) ? "looks like a URL — the key and URL variables are swapped" : null,
  );
  check("SUPABASE_SERVICE_ROLE_KEY", supabaseServiceRoleKey(), (v) =>
    /^https?:\/\//i.test(v) ? "looks like a URL — expected a secret key" : null,
  );

  const dbUrl = databaseUrl();
  check("DATABASE_URL", dbUrl, (v) => {
    if (!/^postgres(ql)?:\/\//i.test(v)) return "not a postgres:// connection string";
    const host = hostOf(v.replace(/([?&])pgbouncer=true(&|$)/i, "$1"));
    if (!host) return "host could not be parsed";
    // db.<ref>.supabase.co is IPv6-only and unreachable from most networks.
    if (/^db\.[a-z0-9]+\.supabase\.co$/i.test(host)) {
      return `points at the IPv6-only direct host ${host} — use the pooler aws-0-<region>.pooler.supabase.com`;
    }
    return null;
  }, ["SUPABASE_DB_URL"]);

  check("SUPABASE_POOLER_PREFIX", env("SUPABASE_POOLER_PREFIX"), (v) =>
    poolerPrefix() ? null : `must be an aws-N tenant (e.g. aws-0) — got "${v.slice(0, 24)}"`,
  );
  check("SUPABASE_POOLER_REGION", env("SUPABASE_POOLER_REGION"), (v) =>
    poolerRegion() ? null : `must be a region slug (e.g. ap-southeast-1) — got "${v.slice(0, 24)}"`,
  );

  const secret = authSecret();
  check("AUTH_SECRET", secret, (v) => (v.length >= 16 ? null : "shorter than 16 characters — session signing refuses to start in production"));

  const b2 = b2Env();
  check("B2_KEY_ID", b2.keyId, () => null);
  check("B2_APP_KEY", b2.appKey, () => null, ["B2_APPLICATION_KEY"]);
  check("B2_BUCKET", b2.bucket, () => null, ["B2_BUCKET_NAME"]);
  const regionRaw = env("B2_S3_REGION", "B2_REGION");
  check("B2_S3_REGION", regionRaw, (v) =>
    B2_REGION_RE.test(v) ? null : `"${v}" is not a region slug — signing falls back to ${b2.region}, and b2_authorize_account is authoritative`,
  );
  const publicRaw = env("B2_PUBLIC_URL");
  check("B2_PUBLIC_URL", publicRaw, () =>
    b2.publicUrl ? null : "not a usable absolute URL — ignored, so stored files use the canonical B2 download URL",
  );

  if (poolMaxWasFloored()) {
    problems.push(
      `PGPOOL_MAX=${env("PGPOOL_MAX")} is below the safe floor of ${POOL_MIN} and was raised to ${poolMax()} — a small pool is exhausted by endpoints that fan out into parallel queries (e.g. /api/audit-logs runs 4), causing intermittent connection timeouts.`,
    );
  }

  const bypass = authBypassRole();
  if (bypass) {
    problems.push(`AUTH_BYPASS_ROLE=${bypass} is ACTIVE — every request is granted that role without credentials. Remove it for production.`);
  }
  if (env("DATABASE_URL_OVERRIDE")) {
    problems.push("DATABASE_URL_OVERRIDE is set but no longer read by this app — remove it to avoid confusion.");
  }

  return {
    vars,
    problems,
    supabase: {
      projectUrl: supabaseProjectUrl(),
      ref: supabaseRef(),
      anonKeySet: Boolean(anon),
      serviceRoleKeySet: Boolean(supabaseServiceRoleKey()),
    },
    database: {
      configured: Boolean(dbUrl),
      poolerHost: /^postgres/i.test(dbUrl) ? hostOf(dbUrl) : null,
      poolerPrefix: poolerPrefix() || "(invalid)",
      poolerRegion: poolerRegion() || "(invalid)",
      poolMax: poolMax(),
    },
    b2: {
      configured: b2.configured,
      bucket: b2.bucket || null,
      region: b2.region,
      regionRaw: b2.regionRaw || "(unset)",
      publicUrl: b2.publicUrl,
    },
    auth: { secretSet: Boolean(secret), secretStrong: secret.length >= 16, bypassRole: bypass || null },
  };
}
