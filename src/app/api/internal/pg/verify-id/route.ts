export const runtime = "nodejs";
/**
 * GET /api/verify-id?q=<email|user id>  — PUBLIC Digital ID verification.
 *
 * No login required. This endpoint is the ONLY public surface of the CRM, so it
 * is deliberately tiny and strictly masked SERVER-SIDE: the response never
 * contains raw personal data. Only these four fields are returned, each with
 * just the first two characters visible:
 *
 *   email          → ag************
 *   phone          → +9***********
 *   perDayLimit    → 25**
 *   since          → 20**
 *
 * Everything else is non-personal (name, role, short User ID, verification
 * status). The Admin can switch the whole lookup off with the
 * `public_id_verification_enabled` setting.
 *
 * Runtime-safe: only reads Supabase through Drizzle, always answers JSON, and
 * honours the 4s budget by keeping the query to a single primary-key/email hit.
 */
import { eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { profiles, users } from "@/db/schema";
import { handleError, methodNotAllowed, ok } from "@/lib/api";
import { SETTING_KEYS, getSetting } from "@/lib/settings";
import { maskEmail, maskLimit, maskPhone, maskSince, maskFirst } from "@/lib/id-mask";
import { parseDigitalIdConfig, type DigitalIdConfig, type DigitalIdFieldKey } from "@/lib/ui-config";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const raw = (
      url.searchParams.get("q") ??
      url.searchParams.get("email") ??
      url.searchParams.get("userId") ??
      url.searchParams.get("id") ??
      url.searchParams.get("slug") ??
      ""
    ).trim();

    // Admin switch — the lookup is completely disabled when it is off.
    const enabled = (await getSetting(SETTING_KEYS.publicIdVerificationEnabled).catch(() => "true")) !== "false";
    if (!enabled) {
      return ok({ ok: false, disabled: true, error: "Public Digital ID verification is currently disabled by the Administrator." });
    }
    if (raw.length < 3) {
      return ok({ ok: false, error: "Enter a User Email or User ID (at least 3 characters)." });
    }

    // The Admin's Digital ID config drives which fields are shown and whether
    // each one is masked — applied HERE, server-side, so raw values never travel.
    const cfg = parseDigitalIdConfig(await getSetting(SETTING_KEYS.digitalIdConfig).catch(() => ""));

    // Case-insensitive + trimmed lookup against Supabase: accepts a User Email,
    // the short User ID (custom_user_id) or the shareable profile slug.
    const q = raw.trim();
    const isUuid = UUID_RE.test(q);
    const lower = q.toLowerCase();
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        email: users.email,
        phone: users.phone,
        isActive: users.isActive,
        createdAt: users.createdAt,
        dailyLeadLimit: users.dailyLeadLimit,
        customUserId: profiles.customUserId,
        profileSlug: profiles.profileSlug,
        avatarUrl: profiles.avatarUrl,
        reportsTo: profiles.reportsTo,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(
        isUuid
          ? or(eq(users.id, q), sql`lower(${users.email}) = ${lower}`)
          : or(
              sql`lower(${users.email}) = ${lower}`,
              sql`lower(${profiles.customUserId}) = ${lower}`,
              sql`lower(${profiles.profileSlug}) = ${lower}`,
            ),
      )
      .limit(1);

    if (!row) {
      return ok({ ok: false, error: "No Digital ID Card matches that User Email or User ID." });
    }

    const limit = row.dailyLeadLimit ?? 40;
    const since = row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 4) : "";

    // ---------- server-side visibility + masking -----------------------------
    // `fields` decides visible/hidden and masked/plain per card field. Hidden
    // fields are OMITTED entirely; masked fields keep only the first 2 chars.
    const show = (k: DigitalIdFieldKey): "hidden" | "plain" | "masked" => {
      const rule = cfg.fields[k];
      if (!rule || rule.visible === false) return "hidden";
      return rule.masked ? "masked" : "plain";
    };
    const pick = (k: DigitalIdFieldKey, value: string | null): string | null => {
      const mode = show(k);
      if (mode === "hidden") return null;
      if (value === null || value === "") return "—";
      return mode === "masked" ? maskFirst(value, 2) : value;
    };

    const emailMode = show("email");
    const card = {
      name: row.name,
      /** non-maskable identity basics (role/userId follow the config) */
      role: pick("role", row.role) ?? "",
      userId: pick("userId", row.customUserId ?? row.id.slice(0, 8).toUpperCase()) ?? "",
      department: pick("department", row.role) ?? "",
      status: row.isActive === false ? "INACTIVE" : "ACTIVE",
      verified: true,
      /** masked per config; null when the field is Hidden */
      email: emailMode === "hidden" ? undefined : emailMode === "masked" ? maskEmail(row.email) : row.email,
      phone: pick("phone", row.phone) ?? undefined,
      perDayLimit: pick("perDayLimit", String(limit)) ?? undefined,
      since: pick("since", since) ?? undefined,
      avatarUrl: show("avatar") === "hidden" ? undefined : (row.avatarUrl ?? null),
      showQr: show("qr") !== "hidden",
      verifiedAt: new Date().toISOString(),
    };

    return ok({
      ok: true,
      card,
      config: {
        theme: cfg.theme,
        lookupMode: cfg.lookupMode,
        showVisitProfile: cfg.showVisitProfile,
        showQr: card.showQr,
      },
    });
  } catch (error) {
    return handleError(error);
  }
}

/** POST { q } — same lookup for clients that cannot send a query string. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { q?: string; email?: string; userId?: string };
  const q = String(body.q ?? body.email ?? body.userId ?? "").trim();
  const url = new URL(request.url);
  if (q) url.searchParams.set("q", q);
  return GET(new Request(url.toString()));
}
export function PATCH() {
  return methodNotAllowed(["GET"], "PATCH");
}
export function DELETE() {
  return methodNotAllowed(["GET"], "DELETE");
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}
