export const runtime = "nodejs";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  agentSlabs,
  callLogs,
  crmLeads,
  dailyActivity,
  kycDocuments,
  // `leads` is the Drizzle export mapped to the physical pipeline_leads table.
  leads as pipelineLeads,
  niches,
  notifications,
  profileActivityLogs,
  profiles,
  timeLogs,
  users,
} from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { asUserId, requireStaff } from "@/lib/auth";
import { ensureSeed } from "@/lib/seed";
import { ensureTables } from "@/db/bootstrap";
import { getProfileExtras } from "@/lib/profile-locks";
import { logAdminAudit, logProfileActivity } from "@/lib/activity-log";
import { tursoConfigured, tursoRun } from "@/lib/turso";

/** Seniority order — mirrors ROLE_RANK in /api/auth/impersonate. */
const ROLE_RANK: Record<string, number> = { AGENT: 1, MANAGER: 2, HR: 3, ADMIN: 4 };

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureSeed();
    await requireStaff();
    const rows = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        role: users.role,
        isActive: users.isActive,
        isOnline: users.isOnline,
        lastSeenAt: users.lastSeenAt,
        activeSeconds: users.activeSeconds,
        nicheName: niches.name,
        nicheId: users.primaryNicheId,
        kycStatus: users.kycStatus,
        kycAadhaarUrl: users.kycAadhaarUrl,
        kycMarksheetUrl: users.kycMarksheetUrl,
        kycPhotoUrl: users.kycPhotoUrl,
        kycPanUrl: users.kycPanUrl,
        walletTotal: users.walletTotal,
        walletPending: users.walletPending,
        walletApproved: users.walletApproved,
        commissionPerDeal: users.commissionPerDeal,
        dailyClickQuota: users.dailyClickQuota,
        dailyLeadLimit: users.dailyLeadLimit,
        dailyLeadQuota: users.dailyLeadQuota,
        upiId: users.upiId,
        bankName: users.bankName,
        bankAccount: users.bankAccount,
        bankIfsc: users.bankIfsc,
        leadCount: sql<number>`(select count(*) from pipeline_leads pl where pl.assigned_agent_id = "users"."id")::int`,
        activeAssignedCount: sql<number>`(select count(*) from pipeline_leads pl where pl.assigned_agent_id = "users"."id" and coalesce(pl.archived_for_agent,false)=false and upper(coalesce(pl.status,'')) <> 'ARCHIVED')::int`,
        closedCount: sql<number>`(select count(*) from pipeline_leads pl where pl.assigned_agent_id = "users"."id" and pl.status = 'CLOSED')::int`,
        calls: sql<number>`(select count(*) from call_logs cl where cl.agent_id = "users"."id" and cl.status <> 'DIALING')::int`,
        talkSeconds: sql<number>`(select coalesce(sum(cl.duration_seconds),0) from call_logs cl where cl.agent_id = "users"."id")::int`,
        // Short display ID + company email for the directory, Find Profile and
        // the Delete confirmation phrase.
        customUserId: sql<string | null>`(select p.custom_user_id from profiles p where p.user_id = "users"."id" limit 1)`,
        companyEmail: sql<string | null>`(select p.company_email from profiles p where p.user_id = "users"."id" limit 1)`,
      })
      .from(users)
      .leftJoin(niches, eq(niches.id, users.primaryNicheId))
      .orderBy(users.role, users.name);

    const nicheRows = await db.select().from(niches).orderBy(niches.id);
    return ok({ rows, niches: nicheRows });
  } catch (error) {
    return handleError(error);
  }
}

/** HR/Admin agent management: KYC, wallet adjust, activate, role change */
export async function PATCH(request: Request) {
  try {
    const staff = await requireStaff();
    const body = (await request.json()) as Record<string, unknown>;
    const userId = asUserId(body.userId);
    if (!userId) return fail("userId is required", 422);

    const patch: Record<string, unknown> = {};
    if (typeof body.kycStatus === "string") patch.kycStatus = body.kycStatus.toUpperCase();
    if (typeof body.isActive === "boolean") patch.isActive = body.isActive;
    if (typeof body.isOnline === "boolean") patch.isOnline = body.isOnline;
    if (body.primaryNicheId !== undefined) patch.primaryNicheId = body.primaryNicheId ? Number(body.primaryNicheId) : null;
    if (body.commissionPerDeal !== undefined) patch.commissionPerDeal = String(body.commissionPerDeal);
    // Daily Click Quota allocation (null = unlimited, 0 = locked out)
    if (body.dailyClickQuota !== undefined) {
      patch.dailyClickQuota =
        body.dailyClickQuota === null || body.dailyClickQuota === ""
          ? null
          : Math.max(0, Math.min(100000, Math.floor(Number(body.dailyClickQuota))));
    }
    /* ---- manual bonus / deduction (custom amount + mandatory reason) ---- */
    let walletDelta = 0;
    let walletReason: string | null = null;
    if (body.walletAdjust !== undefined && Number(body.walletAdjust) !== 0) {
      walletDelta = Number(body.walletAdjust);
      if (!Number.isFinite(walletDelta)) return fail("Enter a valid amount", 422);
      // Rounded to paise and capped so a stray extra zero cannot wipe a wallet.
      walletDelta = Math.round(walletDelta * 100) / 100;
      if (Math.abs(walletDelta) > 1_000_000) return fail("Amount is implausibly large (max ₹10,00,000 per adjustment)", 422);
      const reason = String(body.reason ?? "").trim();
      if (reason.length < 4) return fail("A reason / remark (min 4 characters) is required to adjust a wallet", 422);
      walletReason = reason.slice(0, 200);
      patch.walletPending = sql`greatest(${users.walletPending} + ${walletDelta}, 0)`;
      patch.walletTotal = sql`greatest(${users.walletTotal} + ${walletDelta}, 0)`;
    }
    if (Object.keys(patch).length === 0) return fail("Nothing to update", 422);

    const [updated] = await db.update(users).set(patch).where(eq(users.id, userId)).returning({ id: users.id, name: users.name });
    if (!updated) return fail("User not found", 404);

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: walletDelta ? (walletDelta > 0 ? "WALLET_CREDIT" : "WALLET_DEBIT") : "USER_UPDATED",
      detail: walletDelta
        ? `${updated.name}: ${walletDelta > 0 ? "+" : ""}₹${walletDelta.toFixed(2)} — ${walletReason}`
        : `${updated.name}: ${Object.keys(patch).join(", ")}`,
      meta: { userId, walletDelta: walletDelta || undefined, reason: walletReason ?? undefined },
    });

    // Money movement is recorded in BOTH trails: the immutable admin trail and
    // the user-visible profile activity log, with the resulting balance.
    if (walletDelta) {
      const [after] = await db
        .select({ total: users.walletTotal, pending: users.walletPending })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      await logAdminAudit({
        admin: { id: staff.id, name: staff.name, role: staff.role },
        action: walletDelta > 0 ? "WALLET_CREDIT" : "WALLET_DEBIT",
        targetType: "user",
        targetId: userId,
        detail: `${walletDelta > 0 ? "Credited" : "Deducted"} ₹${Math.abs(walletDelta).toFixed(2)} ${walletDelta > 0 ? "to" : "from"} ${updated.name} — ${walletReason}`,
        meta: { amount: walletDelta, reason: walletReason, walletTotalAfter: after?.total ?? null, walletPendingAfter: after?.pending ?? null },
        request,
      });
      await logProfileActivity({
        userId,
        actor: { id: staff.id, name: staff.name, role: staff.role },
        action: walletDelta > 0 ? "BONUS_CREDITED" : "DEDUCTION_APPLIED",
        section: "payout",
        field: "walletTotal",
        oldValue: null,
        newValue: `${walletDelta > 0 ? "+" : "-"}₹${Math.abs(walletDelta).toFixed(2)}`,
        note: walletReason ?? undefined,
      });
    }

    return ok({ updated, walletDelta: walletDelta || undefined, reason: walletReason ?? undefined });
  }
  catch (error) {
    return handleError(error);
  }
}

/** Create a new agent / staff login (HR + Admin) */
export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    const body = (await request.json()) as Record<string, unknown>;
    const email = String(body.email ?? "").trim().toLowerCase();
    const name = String(body.name ?? "").trim();
    const role = String(body.role ?? "AGENT").toUpperCase();
    if (!email || !name) return fail("Name and email required", 422);
    if (!["AGENT", "MANAGER", "HR", "ADMIN"].includes(role)) return fail("Invalid role", 422);

    const existing = await db.select({ id: users.id }).from(users).where(inArray(users.email, [email])).limit(1);
    if (existing.length) return fail("Email already registered", 409);

    const { hashPassword } = await import("@/lib/auth");
    const [created] = await db
      .insert(users)
      .values({
        name,
        email,
        phone: body.phone ? String(body.phone) : null,
        role,
        passwordHash: hashPassword(String(body.password ?? "password123")),
        primaryNicheId: body.primaryNicheId ? Number(body.primaryNicheId) : null,
        commissionPerDeal: String(body.commissionPerDeal ?? 500),
      })
      .returning({ id: users.id, name: users.name, role: users.role });

    await audit({ actorId: staff.id, actorRole: staff.role, action: "USER_CREATED", detail: `${name} (${role})` });
    return ok({ created }, 201);
  } catch (error) {
    return handleError(error);
  }
}

/**
 * DELETE /api/agents?id=<uuid>&confirm=<DELETE | custom user id>
 *
 * Admin/Management account removal.
 *
 * There is no Supabase Auth in this application — credentials live in
 * public.users (scrypt hash) and sessions are HMAC cookies — so removal is a
 * Postgres operation, not an Admin Auth API call. The service-role key is not
 * used and cannot be: there are no auth.users records to delete.
 *
 * Two outcomes, chosen automatically so financial history is never destroyed and
 * no foreign key can crash:
 *
 *   HARD DELETE — only when the user has NO deal approvals, withdrawals, bonuses
 *                 or tickets. Personal rows (profile, KYC documents, slabs,
 *                 activity/click/session telemetry, staged research, notifications)
 *                 are removed first, then the user.
 *   ARCHIVE     — when business history exists. Leads are unassigned, the account
 *                 is deactivated and its identity is anonymised, while deals,
 *                 payouts and tickets stay intact for reporting.
 *
 * Leads are unassigned in BOTH lead tables (the strict `leads` sheet and the
 * `pipeline_leads` board) before anything else, so no row keeps pointing at a
 * user who no longer exists.
 *
 * The confirmation phrase is validated SERVER-SIDE — the modal is not the gate.
 * Every outcome is written to the immutable admin_audit_logs.
 */
export async function DELETE(request: Request) {
  try {
    await ensureTables();
    const admin = await requireStaff();
    if (admin.role !== "ADMIN" && admin.role !== "MANAGER" && admin.role !== "HR") {
      return fail("Only Admin or Management can delete an account", 403);
    }

    const url = new URL(request.url);
    const targetId = asUserId(url.searchParams.get("id"));
    if (!targetId) return fail("id is required", 422);
    if (targetId === admin.id) return fail("You cannot delete your own account", 422);

    const confirm = (url.searchParams.get("confirm") ?? "").trim();

    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) return fail("User not found", 404);

    const extras = await getProfileExtras(targetId);
    const customId = extras?.customUserId ?? "";
    // Exactly what the modal demands: the literal word DELETE, or the Custom ID.
    const confirmed = confirm === "DELETE" || (customId.length > 0 && confirm.toUpperCase() === customId.toUpperCase());
    if (!confirmed) {
      return fail(`Type DELETE or the Custom User ID (${customId || "not set"}) to confirm`, 428);
    }

    // Rank guard: never delete an account that outranks you.
    const rank = (r: string) => ROLE_RANK[r] ?? 0;
    if (rank(target.role) > rank(admin.role)) {
      return fail(`You cannot delete a ${target.role} account — it outranks your ${admin.role} role`, 403);
    }

    /* ---- 1. release their work: unassign in BOTH lead tables ---- */
    await db.update(crmLeads).set({ assignedAgentId: null }).where(eq(crmLeads.assignedAgentId, targetId));
    await db
      .update(pipelineLeads)
      .set({ assignedAgentId: null })
      .where(sql`${pipelineLeads.assignedAgentId} = ${targetId}::uuid`);

    /* ---- 2. does real business history exist? ---- */
    const [history] = await db
      .select({
        deals: sql<number>`(select count(*)::int from deal_approvals where agent_id = ${targetId}::uuid)`,
        payouts: sql<number>`(select count(*)::int from withdrawals where user_id = ${targetId}::uuid)`,
        bonuses: sql<number>`(select count(*)::int from bonuses where user_id = ${targetId}::uuid)`,
        tickets: sql<number>`(select count(*)::int from tickets where user_id = ${targetId}::uuid)`,
      })
      .from(users)
      .where(eq(users.id, targetId));

    const dependent = Number(history?.deals ?? 0) + Number(history?.payouts ?? 0) + Number(history?.bonuses ?? 0) + Number(history?.tickets ?? 0);
    const actor = { id: admin.id, name: admin.name, role: admin.role };

    if (dependent === 0) {
      /* ---- HARD DELETE: personal rows first, then the user ---- */
      await db.delete(kycDocuments).where(eq(kycDocuments.userId, targetId));
      await db.delete(agentSlabs).where(sql`${agentSlabs.userId} = ${targetId}::uuid`);
      await db.delete(dailyActivity).where(sql`${dailyActivity.userId} = ${targetId}::uuid`);
      await db.delete(timeLogs).where(sql`${timeLogs.userId} = ${targetId}::uuid`);
      await db.delete(notifications).where(sql`${notifications.targetUserId} = ${targetId}::uuid`);
      if (tursoConfigured()) {
        try {
          await tursoRun({
            sql: `DELETE FROM turso_audit_logs WHERE entity_id = ? AND id LIKE 'profile_activity_logs:%'`,
            args: [targetId],
          });
        } catch (e) {
          console.error("[agents] Turso profile-activity purge failed", e instanceof Error ? e.message : e);
        }
      } else {
        await db.delete(profileActivityLogs).where(eq(profileActivityLogs.userId, targetId));
      }
      await db.delete(profiles).where(sql`${profiles.userId} = ${targetId}::uuid`);
      await db.delete(users).where(eq(users.id, targetId));

      await logAdminAudit({
        admin: actor,
        action: "USER_DELETED",
        targetType: "user",
        targetId,
        detail: `Permanently deleted ${target.name} (${target.email}, ${target.role}, ${customId || "no custom ID"}) — no deal, payout, bonus or ticket history existed`,
        meta: { email: target.email, role: target.role, customUserId: customId, mode: "hard-delete", leadsUnassigned: true },
        request,
      });
      await audit({ actorId: admin.id, actorRole: admin.role, action: "USER_DELETED", detail: `${target.name} (${target.email}) deleted`, meta: { targetId, mode: "hard-delete" } });
      return ok({ deleted: true, mode: "hard-delete", name: target.name, leadsUnassigned: true });
    }

    /* ---- ARCHIVE: keep financial history, remove the identity ---- */
    await db
      .update(users)
      .set({
        isActive: false,
        isOnline: false,
        name: "Deleted User",
        // Freed so the address can be reused; the original is preserved in the
        // immutable admin trail rather than in a live, sign-in-able row.
        email: `deleted+${targetId.slice(0, 8)}@archived.invalid`,
        passwordHash: `archived-${Date.now()}`,
        phone: null,
        altPhone: null,
        guardianPhone: null,
        avatarUrl: null,
        bankName: null,
        bankAccount: null,
        bankIfsc: null,
        upiId: null,
        kycAadhaarUrl: null,
        kycMarksheetUrl: null,
        kycPhotoUrl: null,
        kycPanUrl: null,
        kycStatus: "REJECTED",
        payoutLocked: true,
        payoutLockedBy: admin.id,
        payoutLockedAt: new Date(),
      })
      .where(eq(users.id, targetId));
    await db.delete(kycDocuments).where(eq(kycDocuments.userId, targetId));
    await db.delete(profiles).where(sql`${profiles.userId} = ${targetId}::uuid`);

    await logAdminAudit({
      admin: actor,
      action: "USER_ARCHIVED",
      targetType: "user",
      targetId,
      detail: `Archived ${target.name} (${target.email}, ${target.role}, ${customId || "no custom ID"}) — ${dependent} dependent record(s) retained: ${JSON.stringify(history)}`,
      meta: {
        originalEmail: target.email,
        originalName: target.name,
        role: target.role,
        customUserId: customId,
        mode: "archive",
        leadsUnassigned: true,
        history,
      },
      request,
    });
    await audit({
      actorId: admin.id,
      actorRole: admin.role,
      action: "USER_ARCHIVED",
      detail: `${target.name} archived (${dependent} history records retained)`,
      meta: { targetId, mode: "archive", history },
    });

    return ok({
      deleted: false,
      archived: true,
      mode: "archive",
      name: target.name,
      leadsUnassigned: true,
      retained: history,
      reason: `${dependent} deal / payout / bonus / ticket record(s) depend on this account, so it was archived and anonymised instead of deleted. Financial history stays intact for reporting.`,
    });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, POST, DELETE, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "POST", "PATCH", "DELETE"], req?.method);
}
