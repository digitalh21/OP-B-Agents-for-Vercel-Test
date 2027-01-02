export const runtime = "nodejs";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { bonuses, dailyActivity, dealApprovals, kycDocuments, leads, niches, profileActivityLogs, profiles, users, withdrawals } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { assertWritable } from "@/lib/read-only";
import { asUserId, requireUser, isStaff } from "@/lib/auth";
import { activityHistory, activityToday, activityTotals } from "@/lib/activity";
import { resolveAgentCommission, getDailyQuota } from "@/lib/commission";
import { getQuota, recentLeadOpens } from "@/lib/activity-tracking";
import { logAdminAudit, logProfileActivityBatch } from "@/lib/activity-log";
import { tursoConfigured } from "@/lib/turso";
import { listProfileActivity } from "@/lib/turso-audit";
import {
  SECTION_FIELDS,
  displayUserId,
  ensureProfileRow,
  getProfileExtras,
  isCustomUserIdFree,
  kycToSectionStatus,
  normalizeSectionStatus,
  sectionLockPatch,
  sectionStatusToKyc,
} from "@/lib/profile-locks";
import { isValidEmail, normalizeEmail } from "@/lib/password";

export const dynamic = "force-dynamic";

/**
 * Canonical KYC lifecycle states. REUPLOAD is the management-initiated "send it
 * back for fresh documents" state; PENDING is accepted as an alias of
 * UNDER_REVIEW so external tooling and the UI can use either name.
 */
const KYC_STATUSES = ["NOT_SUBMITTED", "PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "REUPLOAD"];

/**
 * GET /api/agent/profile
 * `?include=earnings` -> itemized commission + bonus breakdown
 * `?userId=`          -> staff viewing another agent's profile
 * `?view=<agentId>`   -> pipeline breakdown for that agent
 */
export async function GET(request: Request) {
  try {
    const viewer = await requireUser();
    const url = new URL(request.url);
    const include = url.searchParams.get("include") ?? "";
    // Accept EITHER a UUID or the unique short User ID slug (e.g. AGS-1003) so
    // profile links like /agents/AGS-1003 resolve to exactly one user.
    const rawUserId = (url.searchParams.get("userId") ?? "").trim();
    let targetId = asUserId(rawUserId) ?? viewer.id;
    if (rawUserId && !asUserId(rawUserId)) {
      try {
        // Accept the short User ID (AGS-1004) OR the shareable profile slug
        // (agent-one-024823) — both resolve to exactly one user.
        const [bySlug] = await db
          .select({ userId: profiles.userId })
          .from(profiles)
          .where(
            sql`upper(${profiles.customUserId}) = ${rawUserId.toUpperCase()} or lower(${profiles.profileSlug}) = ${rawUserId.toLowerCase()}`,
          )
          .limit(1);
        if (bySlug?.userId) targetId = bySlug.userId;
      } catch {
        /* slug lookup is best-effort — fall back to the viewer */
      }
    }

    // Hierarchy-aware profile visibility (top-down).
    if (targetId !== viewer.id) {
      if (!isStaff(viewer.role)) {
        return fail("You can only view your own profile", 403);
      }
      const { users: usersTable } = await import("@/db/schema");
      const [viewerRow] = await db.select({ role: usersTable.role, orgLevel: usersTable.orgLevel }).from(usersTable).where(eq(usersTable.id, viewer.id)).limit(1);
      const [targetRow] = await db.select({ role: usersTable.role, orgLevel: usersTable.orgLevel, reportingToId: usersTable.reportingToId }).from(usersTable).where(eq(usersTable.id, targetId)).limit(1);
      if (!targetRow) return fail("Profile not found", 404);
      const viewerOrg = String(viewerRow?.orgLevel ?? "").toUpperCase();
      const viewerIsTeamLead = viewerRow?.role === "MANAGER" && viewerOrg === "TEAM_LEAD";
      const targetIsTeamLead = targetRow.role === "MANAGER" && String(targetRow.orgLevel ?? "").toUpperCase() === "TEAM_LEAD";
      const isSuperAdmin = viewerRow?.role === "ADMIN";
      const isSalesManager = viewerRow?.role === "MANAGER" && !viewerIsTeamLead;
      const isHrManager = viewerRow?.role === "HR";
      let allowed = false;
      if (isSuperAdmin) allowed = true;
      else if (isSalesManager) allowed = ["HR", "MANAGER", "AGENT"].includes(targetRow.role);
      else if (isHrManager) allowed = targetIsTeamLead || targetRow.role === "AGENT";
      else if (viewerIsTeamLead) allowed = targetRow.role === "AGENT" && targetRow.reportingToId === viewer.id;
      if (!allowed) return fail("You do not have permission to view this profile", 403);
    }

    const [profile] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        altPhone: users.altPhone,
        guardianPhone: users.guardianPhone,
        role: users.role,
        avatarUrl: users.avatarUrl,
        qualification: users.qualification,
        aboutPerson: users.aboutPerson,
        badges: users.badges,
        walletTotal: users.walletTotal,
        walletPending: users.walletPending,
        walletApproved: users.walletApproved,
        commissionPerDeal: users.commissionPerDeal,
        bankName: users.bankName,
        bankAccount: users.bankAccount,
        bankIfsc: users.bankIfsc,
        upiId: users.upiId,
        payoutLocked: users.payoutLocked,
        payoutLockedBy: users.payoutLockedBy,
        payoutLockedAt: users.payoutLockedAt,
        kycStatus: users.kycStatus,
        kycAadhaarUrl: users.kycAadhaarUrl,
        kycMarksheetUrl: users.kycMarksheetUrl,
        kycPhotoUrl: users.kycPhotoUrl,
        kycPanUrl: users.kycPanUrl,
        activeSeconds: users.activeSeconds,
        primaryNicheId: users.primaryNicheId,
        nicheName: niches.name,
        isOnline: users.isOnline,
        isActive: users.isActive,
        dailyLeadLimit: users.dailyLeadLimit,
        dailyLeadQuota: users.dailyLeadQuota,
        createdAt: users.createdAt,
      })
      .from(users)
      .leftJoin(niches, eq(niches.id, users.primaryNicheId))
      .where(eq(users.id, targetId))
      .limit(1);

    if (!profile) return fail("Profile not found", 404);

    const payload: Record<string, unknown> = {
      profile,
      viewer: { id: viewer.id, role: viewer.role, isSelf: targetId === viewer.id, canManage: isStaff(viewer.role) },
      payoutLocked: Boolean(profile.payoutLocked),
    };

    /* ---- everything below is independent: fired as ONE parallel batch ----
       Each query costs a full ap-southeast-1 round trip (~165 ms measured), so
       awaiting these eight in sequence added roughly a second to every profile
       and agent-mirror render. None of them depends on another's result. */
    const [kycDocs, history, today, totals, dailyQuota, quota, leadOpens, pipeline, extras, activityRows] = await Promise.all([
      // KYC documents (supports up to 5 marksheets)
      db
        .select({
          id: kycDocuments.id,
          kind: kycDocuments.kind,
          fileName: kycDocuments.fileName,
          url: kycDocuments.url,
          verified: kycDocuments.verified,
          uploadedAt: kycDocuments.uploadedAt,
        })
        .from(kycDocuments)
        .where(eq(kycDocuments.userId, targetId))
        .orderBy(desc(kycDocuments.uploadedAt)),
      // daily activity snapshots
      activityHistory(targetId, 30),
      activityToday(targetId),
      activityTotals(targetId),
      getDailyQuota(targetId),
      // click quota + today's interaction counters (staff visibility)
      getQuota(targetId),
      recentLeadOpens(targetId, 15),
      // pipeline breakdown by stage
      db
        .select({ status: leads.status, value: sql<number>`count(*)::int` })
        .from(leads)
        .where(eq(leads.assignedAgentId, targetId))
        .groupBy(leads.status),
      // Section locks + short display ID + dual email (profiles side-table).
      getProfileExtras(targetId),
      // User-visible activity trail — read directly from Turso when configured
      // (staff also see hidden entries; the account owner never does).
      tursoConfigured()
        ? listProfileActivity(targetId, isStaff(viewer.role), 100)
            .then((rows) =>
              rows.map((r) => ({
                id: r.id,
                action: r.action,
                section: r.section,
                field: r.field,
                oldValue: r.oldValue,
                newValue: r.newValue,
                note: r.note,
                actorId: (r as { actorId?: string | null }).actorId ?? null,
                actorName: r.actorName,
                actorRole: r.actorRole,
                hidden: r.hidden,
                editedByAdmin: r.editedByAdmin,
                createdAt: r.createdAt,
              })),
            )
            .catch(() => [] as Array<Record<string, unknown>>)
        : db
            .select({
              id: profileActivityLogs.id,
              action: profileActivityLogs.action,
              section: profileActivityLogs.section,
              field: profileActivityLogs.field,
              oldValue: profileActivityLogs.oldValue,
              newValue: profileActivityLogs.newValue,
              note: profileActivityLogs.note,
              actorId: profileActivityLogs.actorId,
              actorName: profileActivityLogs.actorName,
              actorRole: profileActivityLogs.actorRole,
              hidden: profileActivityLogs.hidden,
              editedByAdmin: profileActivityLogs.editedByAdmin,
              createdAt: profileActivityLogs.createdAt,
            })
            .from(profileActivityLogs)
            .where(
              isStaff(viewer.role)
                ? eq(profileActivityLogs.userId, targetId)
                : sql`${profileActivityLogs.userId} = ${targetId} and ${profileActivityLogs.hidden} = false`,
            )
            .orderBy(desc(profileActivityLogs.createdAt), desc(profileActivityLogs.id))
            .limit(100),
    ]);

    payload.kycDocuments = kycDocs;
    payload.dailyActivity = history;
    payload.dailyLeadQuota = dailyQuota;
    payload.dailyLeadLimit = (profile as any).dailyLeadLimit ?? null;
    payload.quota = quota;
    payload.recentLeadOpens = leadOpens.map((o) => ({
      id: o.id,
      leadId: o.leadId,
      action: o.action,
      openedAt: o.openedAt,
      durationMs: o.durationMs,
      path: o.path,
    }));
    payload.activityToday = today;
    payload.activityTotals = totals;
    payload.pipeline = pipeline;

    /* ---- Approve & Lock state, short display ID and dual email ---- */
    payload.locks = extras
      ? {
          contact: extras.contact,
          kyc: { ...extras.kyc, status: kycToSectionStatus(profile.kycStatus) },
          qualification: extras.qualification,
          payout: {
            locked: Boolean(profile.payoutLocked),
            status: profile.payoutLocked ? "Approved" : "Pending",
            lockedBy: profile.payoutLockedBy,
            lockedAt: profile.payoutLockedAt ? profile.payoutLockedAt.toISOString() : null,
          },
        }
      : null;
    payload.customUserId = displayUserId(extras?.customUserId, targetId);
    // Shareable, unique profile URL: /profiles/<profileSlug>. Persisted in
    // profiles.profile_slug; generated deterministically when missing.
    let profileSlug: string | null = null;
    try {
      const [slugRow] = await db.select({ slug: profiles.profileSlug }).from(profiles).where(eq(profiles.userId, targetId)).limit(1);
      profileSlug = slugRow?.slug ?? null;
      if (!profileSlug) {
        const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, targetId)).limit(1);
        const { slugifyProfile } = await import("@/lib/profile-slug");
        profileSlug = slugifyProfile(u?.name ?? "user", targetId);
        await db.insert(profiles).values({ userId: targetId, profileSlug }).onConflictDoUpdate({ target: profiles.userId, set: { profileSlug } }).catch(() => undefined);
      }
    } catch {
      profileSlug = null;
    }
    payload.profileSlug = profileSlug;
    payload.companyEmail = extras?.companyEmail ?? null;
    /** Which address the Digital ID Card shows — Admin-controlled. */
    payload.idCardEmail = extras?.idCardEmail ?? "company";
    payload.activityLog = activityRows.map((r) => ({
      ...r,
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt ? String(r.createdAt) : null,
    }));

    if (include.includes("earnings")) {
      const [deals, bonusRows, payouts, commission] = await Promise.all([
        db
          .select({
            id: dealApprovals.id,
            leadId: dealApprovals.leadId,
            businessName: leads.businessName,
            leadName: leads.contactName,
            city: leads.city,
            amount: dealApprovals.amount,
            commission: dealApprovals.commission,
            slabLabel: dealApprovals.slabLabel,
            bonusAmount: dealApprovals.bonusAmount,
            status: dealApprovals.status,
            proofUrl: dealApprovals.proofUrl,
            rejectionReason: dealApprovals.rejectionReason,
            reviewNote: dealApprovals.reviewNote,
            decidedAt: dealApprovals.decidedAt,
            createdAt: dealApprovals.createdAt,
          })
          .from(dealApprovals)
          .innerJoin(leads, eq(leads.id, dealApprovals.leadId))
          .where(eq(dealApprovals.agentId, targetId))
          .orderBy(desc(dealApprovals.createdAt))
          .limit(100),
        db
          .select({
            id: bonuses.id,
            amount: bonuses.amount,
            title: bonuses.title,
            note: bonuses.note,
            status: bonuses.status,
            createdAt: bonuses.createdAt,
          })
          .from(bonuses)
          .where(eq(bonuses.userId, targetId))
          .orderBy(desc(bonuses.createdAt))
          .limit(50),
        db.select().from(withdrawals).where(eq(withdrawals.userId, targetId)).orderBy(desc(withdrawals.createdAt)).limit(50),
        resolveAgentCommission(targetId),
      ]);

      payload.earnings = deals;
      payload.bonuses = bonusRows;
      payload.payouts = payouts;
      payload.commission = commission;
      payload.earningsSummary = {
        approvedCommission: deals.filter((d) => d.status === "APPROVED").reduce((s, d) => s + Number(d.commission), 0),
        pendingCommission: deals.filter((d) => d.status === "PENDING").reduce((s, d) => s + Number(d.commission), 0),
        rejectedCommission: deals.filter((d) => d.status === "REJECTED").reduce((s, d) => s + Number(d.commission), 0),
        bonusTotal: bonusRows.filter((b) => b.status === "APPROVED").reduce((s, b) => s + Number(b.amount), 0),
        approvedCount: deals.filter((d) => d.status === "APPROVED").length,
      };
    }

    return ok(payload);
  } catch (error) {
    return handleError(error);
  }
}

/**
 * Updates a profile — with per-section "Approve & Lock" enforcement.
 *
 * Locks are enforced HERE, not in the UI: the disabled inputs on the agent side
 * are cosmetic. A locked Contact / KYC / Qualification / Payout section rejects
 * a non-staff write with 423 and a message telling the user to raise a support
 * request. Only staff may lock, unlock, move a section status back to Pending or
 * Reupload, or touch the Admin-only identity fields.
 *
 * Every accepted change writes field-level rows (old value -> new value, actor,
 * timestamp) to `profile_activity_logs`. When the actor is staff the same action
 * is ALSO written to the immutable `admin_audit_logs`.
 */
export async function PATCH(request: Request) {
  try {
    const user = await requireUser();
    // Read-only mode ("Disable Actions") blocks every mutation with a 403.
    const __readOnly = await assertWritable(user);
    if (__readOnly) return __readOnly;
    const body = (await request.json()) as Record<string, unknown>;
    const targetId = asUserId(body.userId) ?? user.id;
    const staff = isStaff(user.role);
    if (targetId !== user.id && !staff) return fail("Not permitted", 403);

    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) return fail("User not found", 404);

    const extras = await getProfileExtras(targetId);
    if (!extras) return fail("Profile could not be prepared", 500);

    const patch: Record<string, unknown> = {};
    const profilePatch: Record<string, unknown> = {};
    const changes: Array<{ section: string; field: string; oldValue: unknown; newValue: unknown }> = [];
    const actions = new Set<string>();
    let auditReason: string | null = null;

    const old = (key: string) => (target as unknown as Record<string, unknown>)[key];
    const take = (section: string, key: string, value: unknown, previous: unknown, action = "UPDATED") => {
      patch[key] = value;
      changes.push({ section, field: key, oldValue: previous, newValue: value });
      actions.add(action);
    };

    /* ---------------- lock gate ---------------- */
    const touched = (keys: string[]) => keys.some((k) => body[k] !== undefined);
    const blocked: string[] = [];
    if (extras.contact.locked && touched(SECTION_FIELDS.contact)) blocked.push("Contact Numbers");
    if (extras.kyc.locked && touched(SECTION_FIELDS.kyc)) blocked.push("KYC Documents");
    if (extras.qualification.locked && touched([...SECTION_FIELDS.qualification, "qualificationDocUrl"])) {
      blocked.push("Qualification & Marksheets");
    }
    if (target.payoutLocked && touched(SECTION_FIELDS.payout)) blocked.push("Bank / UPI");
    if (blocked.length && !staff) {
      return fail(
        `${blocked.join(", ")} has been Approved & Locked by Management and is read-only. Raise a support request if it needs to change.`,
        423,
      );
    }

    /* ---------------- payout / bank ---------------- */
    if (!(target.payoutLocked && !staff)) {
      for (const key of SECTION_FIELDS.payout) {
        if (typeof body[key] === "string") take("payout", key, body[key], old(key));
      }
    }

    /* ---------------- contact ---------------- */
    for (const key of ["phone", "altPhone", "guardianPhone"] as const) {
      if (typeof body[key] === "string") take("contact", key, body[key], old(key));
    }

    /* ---------------- qualification ---------------- */
    if (typeof body.qualification === "string") take("qualification", "qualification", body.qualification, old("qualification"));
    if (typeof body.qualificationDocUrl === "string" && body.qualificationDocUrl) {
      const nextDoc = String(body.qualificationDocUrl).slice(0, 900);
      profilePatch.qualificationDocUrl = nextDoc;
      changes.push({ section: "qualification", field: "qualificationDocUrl", oldValue: extras.qualification.docUrl, newValue: nextDoc });
      actions.add("SUBMITTED");
      if (!staff) profilePatch.qualificationStatus = "Pending";
    }

    /* ---------------- KYC documents ---------------- */
    if (typeof body.kycPhotoUrl === "string" && body.kycPhotoUrl) {
      take("kyc", "kycPhotoUrl", body.kycPhotoUrl, old("kycPhotoUrl"), "SUBMITTED");
      patch.avatarUrl = body.kycPhotoUrl;
      if (!staff) patch.kycStatus = "UNDER_REVIEW";
    }
    for (const key of ["kycAadhaarUrl", "kycMarksheetUrl", "kycPanUrl"] as const) {
      if (typeof body[key] === "string" && body[key]) {
        take("kyc", key, body[key], old(key), "SUBMITTED");
        if (!staff) patch.kycStatus = "UNDER_REVIEW";
      }
    }

    /* ---------------- staff-only ---------------- */
    if (staff) {
      if (typeof body.aboutPerson === "string") take("identity", "aboutPerson", body.aboutPerson, old("aboutPerson"));
      if (Array.isArray(body.badges)) {
        patch.badges = body.badges.map(String).slice(0, 12);
        changes.push({ section: "identity", field: "badges", oldValue: old("badges"), newValue: body.badges });
      }
      if (typeof body.kycStatus === "string") {
        const next = body.kycStatus.trim().toUpperCase().replace(/[\s-]+/g, "_");
        const alias = next === "PENDING" ? "UNDER_REVIEW" : next === "RE_UPLOAD" ? "REUPLOAD" : next;
        if (!KYC_STATUSES.includes(alias)) return fail(`Unknown KYC status "${body.kycStatus}"`, 422);
        take("kyc", "kycStatus", alias, old("kycStatus"), "STATUS_CHANGED");
      }
      if (typeof body.payoutLocked === "boolean") {
        patch.payoutLocked = body.payoutLocked;
        patch.payoutLockedBy = body.payoutLocked ? user.id : null;
        patch.payoutLockedAt = body.payoutLocked ? new Date() : null;
        changes.push({ section: "payout", field: "payoutLocked", oldValue: target.payoutLocked, newValue: body.payoutLocked });
        actions.add(body.payoutLocked ? "LOCKED" : "UNLOCKED");
      }
      if (body.commissionPerDeal !== undefined) take("identity", "commissionPerDeal", String(body.commissionPerDeal), old("commissionPerDeal"));
      if (typeof body.isActive === "boolean") take("account", "isActive", body.isActive, old("isActive"));

      /* ---- Approve & Lock controls for the three new sections ---- */
      for (const section of ["contact", "kyc", "qualification"] as const) {
        const lockKey = `${section}Locked`;
        const statusKey = `${section}Status`;
        if (typeof body[lockKey] === "boolean") {
          const locked = body[lockKey] as boolean;
          const requested = normalizeSectionStatus(body[statusKey]);
          const status = requested ?? (locked ? "Approved" : "Pending");
          Object.assign(profilePatch, sectionLockPatch(section, locked, user.id, status));
          if (section === "kyc") patch.kycStatus = sectionStatusToKyc(status);
          changes.push({ section, field: lockKey, oldValue: extras[section].locked, newValue: locked });
          actions.add(locked ? "LOCKED" : "UNLOCKED");
        } else if (body[statusKey] !== undefined && section !== "kyc") {
          const status = normalizeSectionStatus(body[statusKey]);
          if (!status) return fail(`Unknown ${section} status "${String(body[statusKey])}"`, 422);
          profilePatch[section === "contact" ? "contactStatus" : "qualificationStatus"] = status;
          changes.push({ section, field: statusKey, oldValue: extras[section].status, newValue: status });
          actions.add("STATUS_CHANGED");
        }
      }

      /* ---- Admin-only identity fields ---- */
      if (body.companyEmail !== undefined) {
        const raw = String(body.companyEmail ?? "").trim();
        if (raw && !isValidEmail(raw)) return fail("Company email is not a valid address", 422);
        profilePatch.companyEmail = raw ? normalizeEmail(raw) : null;
        changes.push({ section: "identity", field: "companyEmail", oldValue: extras.companyEmail, newValue: raw || null });
      }
      if (body.customUserId !== undefined) {
        const code = String(body.customUserId ?? "").trim().toUpperCase().slice(0, 32);
        if (code && !/^[A-Z0-9-]{3,32}$/.test(code)) {
          return fail("Custom User ID may only contain letters, numbers and dashes (3-32 characters)", 422);
        }
        if (code && !(await isCustomUserIdFree(code, targetId))) {
          return fail(`Custom User ID "${code}" is already assigned to someone else`, 409);
        }
        profilePatch.customUserId = code || null;
        changes.push({ section: "identity", field: "customUserId", oldValue: extras.customUserId, newValue: code || null });
        actions.add("ID_CHANGED");
      }
      if (body.idCardEmail === "personal" || body.idCardEmail === "company") {
        profilePatch.idCardEmail = body.idCardEmail;
        changes.push({ section: "identity", field: "idCardEmail", oldValue: extras.idCardEmail, newValue: body.idCardEmail });
      }

      /* ---- wallet balance override (money movement, strictly validated) ---- */
      for (const key of ["walletTotal", "walletPending", "walletApproved"] as const) {
        const raw = body[key];
        if (raw === undefined || raw === "") continue;
        const n = Number(raw);
        if (!Number.isFinite(n)) return fail(`${key} must be a number`, 422);
        if (n < 0) return fail(`${key} cannot be negative`, 422);
        if (n > 10_000_000) return fail(`${key} is implausibly large`, 422);
        patch[key] = (Math.round(n * 100) / 100).toFixed(2);
        changes.push({ section: "payout", field: key, oldValue: old(key), newValue: patch[key] });
      }
      const touchedMoney = ["walletTotal", "walletPending", "walletApproved"].some((k) => patch[k] !== undefined);
      if (touchedMoney && !(typeof body.reason === "string" && body.reason.trim().length >= 4)) {
        return fail("A reason (min 4 characters) is required to adjust an agent's balances", 422);
      }
      if (touchedMoney) auditReason = String(body.reason).trim().slice(0, 200);
    } else {
      const forbidden = [
        "companyEmail",
        "customUserId",
        "idCardEmail",
        "contactLocked",
        "contactStatus",
        "kycLocked",
        "kycStatus",
        "qualificationLocked",
        "qualificationStatus",
      ];
      const attempted = forbidden.filter((k) => body[k] !== undefined);
      if (attempted.length) return fail(`Only Admin or Management can change: ${attempted.join(", ")}`, 403);
    }

    if (Object.keys(patch).length === 0 && Object.keys(profilePatch).length === 0) return ok({ updated: false });

    if (Object.keys(patch).length > 0) await db.update(users).set(patch).where(eq(users.id, targetId));
    if (Object.keys(profilePatch).length > 0) {
      await ensureProfileRow(targetId);
      await db.update(profiles).set(profilePatch).where(sql`${profiles.userId} = ${targetId}::uuid`);
    }

    /* ---------------- dual audit trail ---------------- */
    const actor = { id: user.id, name: user.name, role: user.role };
    const actionLabel = actions.size === 1 ? [...actions][0]! : "UPDATED";
    await logProfileActivityBatch(
      changes.map((c) => ({
        userId: targetId,
        actor,
        action: actionLabel,
        section: c.section,
        field: c.field,
        oldValue: c.oldValue,
        newValue: c.newValue,
        note: auditReason ?? undefined,
      })),
    );

    if (staff) {
      await logAdminAudit({
        admin: actor,
        action: actionLabel === "UPDATED" ? "PROFILE_UPDATED" : `PROFILE_${actionLabel}`,
        targetType: "user",
        targetId,
        detail: `${target.name}: ${changes.map((c) => c.field).join(", ") || "no fields"}${auditReason ? ` — reason: ${auditReason}` : ""}`,
        meta: {
          selfService: targetId === user.id,
          fields: changes.map((c) => c.field),
          sections: [...new Set(changes.map((c) => c.section))],
          reason: auditReason ?? undefined,
        },
        request,
      });
    }

    await audit({
      actorId: user.id,
      actorRole: user.role,
      action: "PROFILE_UPDATED",
      detail: `${target.name}: ${Object.keys(patch).concat(Object.keys(profilePatch)).join(", ")}`,
      meta: { targetId, reason: auditReason ?? undefined },
    });

    return ok({
      updated: true,
      changed: changes.length,
      payoutLocked: (patch.payoutLocked as boolean | undefined) ?? target.payoutLocked,
      locks: {
        contact: (profilePatch.contactLocked as boolean | undefined) ?? extras.contact.locked,
        kyc: (profilePatch.kycLocked as boolean | undefined) ?? extras.kyc.locked,
        qualification: (profilePatch.qualificationLocked as boolean | undefined) ?? extras.qualification.locked,
      },
    });
  } catch (error) {
    return handleError(error);
  }
}

/** Withdrawal request (agent) — unchanged, still staff-approved. */
export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const body = (await request.json()) as { amount?: number; method?: string; destination?: string; proofUrl?: string };
    const amount = Number(body.amount ?? 0);
    const [me] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    if (!me) return fail("Profile missing", 404);
    if (amount <= 0) return fail("Enter a valid amount", 422);
    if (amount > Number(me.walletPending)) return fail("Amount exceeds pending balance", 422);

    const [row] = await db
      .insert(withdrawals)
      .values({
        userId: user.id,
        amount: String(amount),
        method: body.method ?? (me.upiId ? "UPI" : "BANK"),
        destination: body.destination ?? me.upiId ?? me.bankAccount,
        proofUrl: body.proofUrl ?? null,
        status: "PENDING",
      })
      .returning();
    await audit({ actorId: user.id, actorRole: user.role, action: "WITHDRAWAL_REQUESTED", detail: `₹${amount}` });
    return ok({ withdrawal: row });
  } catch (error) {
    return handleError(error);
  }
}

/** KYC document rows (marksheets etc.) — insert after upload. */
export async function PUT(request: Request) {
  try {
    const user = await requireUser();
    const body = (await request.json()) as { userId?: number; kind?: string; url?: string; fileName?: string; uploadId?: number };
    const targetId = asUserId(body.userId) ?? user.id;
    if (targetId !== user.id && !isStaff(user.role)) return fail("Not permitted", 403);
    if (!body.url || !body.kind) return fail("kind and url are required", 422);

    if (body.kind === "MARKSHEET") {
      const count = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(kycDocuments)
        .where(sql`${kycDocuments.userId} = ${targetId} and ${kycDocuments.kind} = 'MARKSHEET'`);
      if (Number(count[0]?.value ?? 0) >= 5) return fail("Maximum of 5 marksheet uploads reached", 409);
    }

    const [row] = await db
      .insert(kycDocuments)
      .values({
        userId: targetId,
        kind: body.kind.toUpperCase(),
        fileName: body.fileName ?? null,
        url: body.url,
        uploadId: body.uploadId ?? null,
      })
      .returning();

    await db.update(users).set({ kycStatus: "UNDER_REVIEW" }).where(eq(users.id, targetId));
    await audit({ actorId: user.id, actorRole: user.role, action: "KYC_UPLOADED", detail: body.kind });
    return ok({ document: row }, 201);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE() {
  return ok({ forbidden: true, message: "Delete operations are not exposed to any role here" }, 403);
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, POST, PUT, DELETE, OPTIONS" } });
}
