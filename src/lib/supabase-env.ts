/**
 * Supabase environment resolution.
 *
 * Dashboard-pasted Supabase variables routinely arrive in the wrong shape. The
 * two failures seen live on this project:
 *
 *   1. NEXT_PUBLIC_SUPABASE_URL holding the *publishable key*
 *      ("sb_publishable_…") instead of "https://<ref>.supabase.co" — so
 *      `new URL()` throws and every REST/health check reports "unconfigured"
 *      even though the database itself connects fine.
 *   2. SUPABASE_POOLER_PREFIX holding the project ref instead of "aws-0".
 *
 * Rather than trusting the raw strings, this module derives the authoritative
 * project URL + ref (from the URL when it is valid, otherwise from
 * DATABASE_URL, whose host/username always carry the ref) and reports exactly
 * which variable was mis-pasted so the Admin Control Center can say so.
 *
 * Dependency-free and Node/Edge/browser safe — no imports.
 */

const KEYISH = /^(sb_publishable_|sb_secret_|sk_live_|sk_test_|eyJ)/i;

export type SupabaseEnv = {
  /** Authoritative project URL, e.g. https://<ref>.supabase.co — null when unknowable. */
  projectUrl: string | null;
  /** Project ref, e.g. "puagchegmnzanvbzfzxr". */
  projectRef: string | null;
  /** Where projectUrl came from. */
  source: "env" | "derived-from-database-url" | "missing";
  /** True when NEXT_PUBLIC_SUPABASE_URL is itself a parseable http(s) URL. */
  urlVarValid: boolean;
  /** Set when the URL variable looks like a key that was pasted into the wrong slot. */
  urlVarLooksLikeKey: boolean;
  /** True when the anon key variable holds something key-shaped. */
  anonKeySet: boolean;
  anonKeyLooksLikeUrl: boolean;
  serviceRoleKeySet: boolean;
  /** Pooler prefix as pasted, and the value actually used ("aws-0"/"aws-1"). */
  poolerPrefixRaw: string | null;
  poolerPrefixEffective: string;
  poolerPrefixValid: boolean;
  poolerRegion: string | null;
  poolerRegionValid: boolean;
  /** Human-readable problems, safe to show to an admin (never contains secrets). */
  issues: string[];
};

/** Extracts the project ref from a DATABASE_URL host or username. */
export function refFromDatabaseUrl(raw: string | undefined | null): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  // Strip the scheme by hand — the password may contain characters that make
  // `new URL()` throw before we ever get to the host.
  const afterScheme = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const slash = afterScheme.indexOf("/");
  const userHost = slash === -1 ? afterScheme : afterScheme.slice(0, slash);
  const at = userHost.lastIndexOf("@");
  const userinfo = at === -1 ? "" : userHost.slice(0, at);
  const hostport = at === -1 ? userHost : userHost.slice(at + 1);
  const host = hostport.split(":")[0]?.toLowerCase() ?? "";

  // Direct connection: db.<ref>.supabase.co
  const direct = /^db\.([a-z0-9]+)\.supabase\.(co|com|net)$/i.exec(host);
  if (direct?.[1]) return direct[1];
  // REST/API host pasted as the DB host: <ref>.supabase.co
  const rest = /^([a-z0-9]+)\.supabase\.(co|com|net)$/i.exec(host);
  if (rest?.[1] && rest[1] !== "db") return rest[1];
  // Session/transaction pooler: the ref lives in the username "postgres.<ref>"
  if (/pooler\.supabase\.com$/i.test(host)) {
    const user = userinfo.split(":")[0] ?? "";
    const dot = user.indexOf(".");
    if (dot > -1 && user.slice(dot + 1)) return user.slice(dot + 1).toLowerCase();
  }
  return null;
}

/** Normalizes a candidate project URL; returns null when it is not a URL. */
function asProjectUrl(raw: string | undefined | null): string | null {
  let v = (raw ?? "").trim();
  if (!v) return null;
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    if (!u.hostname.includes(".")) return null;
    return `${u.protocol}//${u.hostname.replace(/\.$/, "")}`;
  } catch {
    return null;
  }
}

/** Resolves the live Supabase environment, self-correcting mis-pasted values. */
export function resolveSupabaseEnv(env: NodeJS.ProcessEnv = process.env): SupabaseEnv {
  const rawUrl = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const rawAnon = (env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  const rawService = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

  const envUrl = asProjectUrl(rawUrl);
  const refFromDb = refFromDatabaseUrl(env.DATABASE_URL);
  const refFromEnvUrl = envUrl ? (/^([a-z0-9]+)\.supabase\./i.exec(new URL(envUrl).hostname)?.[1] ?? null) : null;

  const projectRef = refFromEnvUrl ?? refFromDb;
  const derivedUrl = projectRef ? `https://${projectRef}.supabase.co` : null;
  const projectUrl = envUrl ?? derivedUrl;
  const source: SupabaseEnv["source"] = envUrl ? "env" : derivedUrl ? "derived-from-database-url" : "missing";

  const urlVarLooksLikeKey = KEYISH.test(rawUrl);
  const urlVarValid = Boolean(envUrl) && !urlVarLooksLikeKey;

  const prefixRaw = (env.SUPABASE_POOLER_PREFIX ?? "").trim() || null;
  const prefixMatch = prefixRaw ? /(aws-\d+)/i.exec(prefixRaw) : null;
  // A ref pasted into the prefix slot can never resolve — only aws-N is valid.
  const prefixValid = Boolean(prefixMatch && prefixRaw && prefixMatch[1]!.toLowerCase() === prefixRaw.toLowerCase());
  const prefixEffective = prefixValid ? prefixMatch![1]!.toLowerCase() : "aws-0";

  const regionRaw = (env.SUPABASE_POOLER_REGION ?? "").trim() || null;
  const regionValid = Boolean(regionRaw && /^[a-z]{2}-[a-z]+-\d$/i.test(regionRaw));

  const issues: string[] = [];
  if (rawUrl && !urlVarValid) {
    issues.push(
      urlVarLooksLikeKey
        ? "NEXT_PUBLIC_SUPABASE_URL holds an API key, not a URL — expected https://<ref>.supabase.co. The app derives the project URL from DATABASE_URL instead."
        : `NEXT_PUBLIC_SUPABASE_URL is not a valid URL (${rawUrl.slice(0, 24)}…). The app derives the project URL from DATABASE_URL instead.`,
    );
  }
  if (!rawUrl) issues.push("NEXT_PUBLIC_SUPABASE_URL is not set.");
  if (!projectUrl) issues.push("Supabase project URL could not be determined from any variable.");
  if (rawAnon && !KEYISH.test(rawAnon) && /^https?:\/\//i.test(rawAnon)) {
    issues.push("NEXT_PUBLIC_SUPABASE_ANON_KEY looks like a URL — the key and URL variables may be swapped.");
  }
  if (!rawAnon) issues.push("NEXT_PUBLIC_SUPABASE_ANON_KEY is not set.");
  if (!rawService) issues.push("SUPABASE_SERVICE_ROLE_KEY is not set.");
  if (prefixRaw && !prefixValid) {
    issues.push(`SUPABASE_POOLER_PREFIX "${prefixRaw}" is not an aws-N tenant — using ${prefixEffective} (verified live).`);
  }
  if (regionRaw && !regionValid) issues.push(`SUPABASE_POOLER_REGION "${regionRaw}" is not a valid region slug.`);

  return {
    projectUrl,
    projectRef,
    source,
    urlVarValid,
    urlVarLooksLikeKey,
    anonKeySet: rawAnon.length > 0,
    anonKeyLooksLikeUrl: /^https?:\/\//i.test(rawAnon),
    serviceRoleKeySet: rawService.length > 0,
    poolerPrefixRaw: prefixRaw,
    poolerPrefixEffective: prefixEffective,
    poolerPrefixValid: prefixValid,
    poolerRegion: regionRaw,
    poolerRegionValid: regionRaw ? regionValid : true,
    issues,
  };
}
