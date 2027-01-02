export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { asUserId, isStaff, requireUser, type Role } from "@/lib/auth";
import { hashPassword, isValidEmail, normalizeEmail, validatePasswordStrength, verifyPassword } from "@/lib/password";
import { SETTING_KEYS, getSettings } from "@/lib/settings";
import { ensureTables } from "@/db/bootstrap";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Login credentials (Login ID / email + password).
 *
 * GET  -> the caller's credential state: which self-service changes the Admin
 *         Control Panel currently allows, whether the account still carries a
 *         legacy constant-salt hash, and (for staff) the target's state.
 * PATCH -> change credentials.
 *
 * Two distinct paths, because the Admin toggles govern USER self-service only:
 *
 *   1. SELF-SERVICE (no `userId`, or `userId` === own id)
 *      - blocked with 423 when allow_email_change / allow_password_change is OFF
 *      - ALWAYS requires the current password (proof of possession), including
 *        for an email-only change — otherwise a hijacked open session could
 *        move the Login ID and take the account over
 *
 *   2. MANAGEMENT RESET (`userId` = someone else, caller is ADMIN/HR/MANAGER)
 *      - the documented escape hatch: no current password required (the agent
 *        may not know it), and it is NOT blocked by the self-service toggles
 *      - an ADMIN-only actor may set a password; HR/MANAGER may set an email
 *      - every reset is audited and, when an email is changed, the account's
 *        KYC/payout state is left untouched
 *
 * Passwords are stored as scrypt$<random 128-bit salt>$<derived key> — see
 * src/lib/password.ts. The old constant-salt format is upgraded on write.
 */

type CredentialState = {
  email: string;
  allowEmailChange: boolean;
  allowPasswordChange: boolean;
  /** true while the stored hash predates per-user salting */
  legacyHash: boolean;
  /** true when the caller may reset this account's credentials without its password */
  canManage: boolean;
};

/** Reads the stored hash directly — it is never returned to a client. */
async function loadCredentialRow(userId: string) {
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

async function credentialState(userId: string, viewerRole: Role, allowEmail: boolean, allowPassword: boolean): Promise<CredentialState | null> {
  const row = await loadCredentialRow(userId);
  if (!row) return null;
  return {
    email: row.email,
    allowEmailChange: allowEmail,
    allowPasswordChange: allowPassword,
    legacyHash: !row.passwordHash.startsWith("scrypt$"),
    canManage: isStaff(viewerRole),
  };
}

export async function GET(request: Request) {
  try {
    await ensureTables();
    const viewer = await requireUser();
    const url = new URL(request.url);
    const targetId = asUserId(url.searchParams.get("userId")) ?? viewer.id;
    if (targetId !== viewer.id && !isStaff(viewer.role)) return fail("You can only view your own credentials", 403);

    const s = await getSettings();
    const state = await credentialState(
      targetId,
      viewer.role,
      s[SETTING_KEYS.allowEmailChange] === "true",
      s[SETTING_KEYS.allowPasswordChange] === "true",
    );
    if (!state) return fail("User not found", 404);
    return ok({ isSelf: targetId === viewer.id, credentials: state });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureTables();
    const actor = await requireUser();
    const body = (await request.json()) as {
      userId?: string;
      currentPassword?: string;
      email?: string;
      password?: string;
      reason?: string;
    };

    const requestedId = asUserId(body.userId);
    const isSelfService = !requestedId || requestedId === actor.id;
    const targetId = isSelfService ? actor.id : requestedId!;

    if (!isSelfService && !isStaff(actor.role)) {
      return fail("Only Admin, HR or Management can change another user's credentials", 403);
    }

    const target = await loadCredentialRow(targetId);
    if (!target) return fail("User not found", 404);

    const s = await getSettings();
    const allowEmail = s[SETTING_KEYS.allowEmailChange] === "true";
    const allowPassword = s[SETTING_KEYS.allowPasswordChange] === "true";

    const nextEmail = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    const wantsEmail = nextEmail.length > 0 && nextEmail !== target.email;
    const nextPassword = typeof body.password === "string" ? body.password : "";
    const wantsPassword = nextPassword.length > 0;

    if (!wantsEmail && !wantsPassword) return fail("Nothing to update", 422);

    /* ---- Admin Control Panel gates (self-service only) ---- */
    if (isSelfService) {
      if (wantsEmail && !allowEmail) {
        return fail("Login ID / email updates are locked by Administration. Contact Admin or HR.", 423);
      }
      if (wantsPassword && !allowPassword) {
        return fail("Password updates are locked by Administration. Contact Admin or HR.", 423);
      }
      // Proof of possession for BOTH kinds of change.
      const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
      if (!current) return fail("Enter your current password to confirm this change", 428);
      if (!verifyPassword(current, target.passwordHash)) return fail("Current password is incorrect", 401);
    } else {
      // Management reset: an explicit password may only be set by an ADMIN, so a
      // compromised HR/Manager session cannot silently take over an account.
      if (wantsPassword && actor.role !== "ADMIN") {
        return fail("Only an Administrator can set another user's password", 403);
      }
    }

    /* ---- validation ---- */
    if (wantsEmail) {
      if (!isValidEmail(nextEmail)) return fail("Enter a valid email address", 422);
      if (nextEmail.length > 180) return fail("Email is too long", 422);
      const [dupe] = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(eq(users.email, nextEmail))
        .limit(1);
      if (dupe && dupe.id !== targetId) {
        return fail(`That Login ID is already used by another account (${dupe.name})`, 409);
      }
    }

    if (wantsPassword) {
      const issue = validatePasswordStrength(nextPassword);
      if (issue) return fail(issue, 422);
      if (verifyPassword(nextPassword, target.passwordHash)) {
        return fail("New password must be different from the current one", 422);
      }
    }

    /* ---- apply ---- */
    const patch: Record<string, unknown> = {};
    if (wantsEmail) patch.email = nextEmail;
    if (wantsPassword) patch.passwordHash = hashPassword(nextPassword);

    await db.update(users).set(patch).where(eq(users.id, targetId));

    await audit({
      actorId: actor.id,
      actorRole: actor.role,
      action: wantsPassword && wantsEmail ? "CREDENTIALS_UPDATED" : wantsPassword ? "PASSWORD_CHANGED" : "LOGIN_ID_CHANGED",
      detail: isSelfService
        ? `${target.name} updated their own ${[wantsEmail && "Login ID", wantsPassword && "password"].filter(Boolean).join(" + ")}`
        : `${actor.role} reset ${[wantsEmail && "Login ID", wantsPassword && "password"].filter(Boolean).join(" + ")} for ${target.name}`,
      // Never log the secret or the full address — only what changed and why.
      meta: {
        targetId,
        selfService: isSelfService,
        emailChanged: wantsEmail,
        passwordChanged: wantsPassword,
        newEmailDomain: wantsEmail ? nextEmail.split("@")[1] ?? null : null,
        reason: isSelfService ? undefined : (body.reason ?? "").slice(0, 200) || undefined,
      },
    });

    return ok({
      updated: true,
      emailChanged: wantsEmail,
      passwordChanged: wantsPassword,
      email: wantsEmail ? nextEmail : target.email,
      // A self-service password change ends the current browser session's trust
      // in the old secret; the caller decides whether to re-authenticate.
      reauthRecommended: isSelfService && wantsPassword,
    });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
