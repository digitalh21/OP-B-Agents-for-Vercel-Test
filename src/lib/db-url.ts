/**
 * DATABASE_URL hardening.
 *
 * Secrets sourced from dashboards/panels frequently arrive with an
 * UN-encoded password (raw '#' or '%' in the userinfo) — which breaks URL
 * parsing and kills the pg driver with opaque errors. Everything is
 * normalized here at connection time instead of trusting the env string.
 *
 * Percent-encoding rules applied:  # -> %23    % -> %25    @ -> %40
 * (full RFC-3986 userinfo encoding, idempotent for already-encoded values).
 */

/** Known-bad pooler host typos -> verified-good equivalent. */
const POOLER_HOST_FIXES: Record<string, string> = {
  // This project's Supabase tenant was verified live on the Singapore pooler;
  // the "ap-south-1" variant is a paste typo that Supabase answers with
  // "tenant/user not found".
  "aws-0-ap-south-1.pooler.supabase.com": "aws-0-ap-southeast-1.pooler.supabase.com",
};

/** Decode any valid %XX sequences (survives stray %), then re-encode fully. */
function normalizeSecretComponent(value: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // partially-encoded value (e.g. "T%Kze…#"): unescape only valid %XX pairs
    decoded = value.replace(/%([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  }
  return encodeURIComponent(decoded);
}

/**
 * Returns a DATABASE_URL guaranteed to be parseable:
 *  - trims stray whitespace/newlines from the paste
 *  - percent-encodes the user (rare) and password userinfo components
 *  - rewrites known-bad Supabase pooler hosts (see POOLER_HOST_FIXES)
 * Returns the input unchanged when it is empty or unrecognisable.
 */
export function sanitizeDatabaseUrl(raw: string | undefined | null): string {
  const s = (raw ?? "").trim();
  if (!s) return s;

  const lower = s.toLowerCase();
  const schemeIdx = lower.startsWith("postgresql://")
    ? "postgresql://".length
    : lower.startsWith("postgres://")
      ? "postgres://".length
      : lower.startsWith("postgresql+")
        ? s.indexOf("://") + 3
        : -1;
  if (schemeIdx < 3) return s;

  const scheme = s.slice(0, schemeIdx);
  const afterScheme = s.slice(schemeIdx);
  const slashIdx = afterScheme.indexOf("/");
  const userHost = slashIdx === -1 ? afterScheme : afterScheme.slice(0, slashIdx);
  const path = slashIdx === -1 ? "/postgres" : afterScheme.slice(slashIdx);

  const at = userHost.lastIndexOf("@");
  if (at === -1) return s;
  const userinfo = userHost.slice(0, at);
  let hostport = userHost.slice(at + 1);

  const colon = userinfo.indexOf(":");
  const user = colon === -1 ? userinfo : userinfo.slice(0, colon);
  const pass = colon === -1 ? "" : userinfo.slice(colon + 1);

  let encUser = user ? normalizeSecretComponent(user) : user;
  const encPass = pass ? normalizeSecretComponent(pass) : pass;

  const hostOnly = hostport.split(":")[0] ?? hostport;
  if (POOLER_HOST_FIXES[hostOnly]) {
    hostport = hostport.replace(hostOnly, POOLER_HOST_FIXES[hostOnly]!);
  }

  // Pooler hosts pasted with a non-"aws-N" first label (e.g. the project ref
  // instead of aws-0) can never resolve — normalize to the verified aws-0
  // tenant in the same region.
  const poolerHost = /^([^.]+)\.pooler\.supabase\.com$/i.exec(hostOnly);
  if (poolerHost && !/^aws-\d+-[a-z]{2}-[a-z]+-\d$/i.test(poolerHost[1]!)) {
    const regionPart = /-([a-z]{2}-[a-z]+-\d)$/i.exec(poolerHost[1]!);
    const region = regionPart ? regionPart[1]!.toLowerCase() : "ap-southeast-1";
    hostport = hostport.replace(hostOnly, `aws-0-${region}.pooler.supabase.com`);
  }

  // Supabase direct hosts (db.<ref>.supabase.co) resolve to IPv6 only, which
  // most hosting/sandbox networks cannot reach (ENETUNREACH). Route them via
  // the IPv4 session pooler (port 5432) with the "<user>.<ref>" username.
  const direct = /^db\.([a-z0-9]+)\.supabase\.co$/i.exec(hostOnly);
  if (direct) {
    const ref = direct[1]!.toLowerCase();
    // Validate region: must look like "ap-southeast-1", else use the verified default.
    const rawRegion = (process.env.SUPABASE_POOLER_REGION || "ap-southeast-1").trim().toLowerCase();
    const region = /^[a-z]{2}-[a-z]+-\d$/.test(rawRegion) ? rawRegion : "ap-southeast-1";
    // Validate prefix: the ONLY valid forms are "aws-0" / "aws-1" (optionally
    // pasted as a full pooler host). A common dashboard mistake is pasting the
    // project ref here — that produced ENOTFOUND hosts like
    // "<ref>-ap-southeast-1.pooler.supabase.com". Verified live for this
    // project: aws-0 tenant exists, aws-1 does not — so default to aws-0.
    const rawPrefix = (process.env.SUPABASE_POOLER_PREFIX || "aws-0").trim().toLowerCase();
    const prefixMatch = /(aws-\d+)/.exec(rawPrefix);
    const prefix = prefixMatch && rawPrefix !== ref ? prefixMatch[1]! : "aws-0";
    hostport = `${prefix}-${region}.pooler.supabase.com:5432`;
    if (!encUser.includes(".")) encUser = `${encUser || "postgres"}.${ref}`;
  }

  const creds = encPass ? `${encUser}:${encPass}` : encUser;
  return `${scheme}${creds}@${hostport}${path}`;
}

/** Parsed, sanitized target info for health reporting (never throws). */
export function describeDatabaseUrl(raw: string | undefined | null) {
  const s = sanitizeDatabaseUrl(raw);
  try {
    const u = new URL(s);
    const host = u.hostname;
    const isSupabase = /supabase\.(co|com|net)$/i.test(host) || /pooler.*supabase/i.test(host);
    return { host, isSupabase, database: u.pathname.replace(/^\//, ""), valid: true };
  } catch {
    return { host: "unconfigured", isSupabase: false, database: "", valid: false };
  }
}
