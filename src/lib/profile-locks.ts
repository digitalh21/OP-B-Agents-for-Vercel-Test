import { sql } from "drizzle-orm";
import { db } from "@/db";
import { profiles } from "@/db/schema";

/**
 * "Approve & Lock" for every profile section.
 *
 * The payout/bank section already had this (users.payout_locked). The same
 * mechanism is extended to Contact Numbers, KYC Documents and Qualification &
 * Marksheets, with the lock flags stored on `profiles` (one row per user).
 *
 * Rule: once Management/Admin approves & locks a section, those fields are
 * strictly read-only for the user. Only staff can unlock, edit, or move the
 * status back to Pending / Reupload. Enforcement is SERVER-SIDE in
 * PATCH /api/agent/profile — the disabled inputs in the UI are cosmetic.
 */

/** Status vocabulary requested for the three new sections. */
export const SECTION_STATUSES = ["Pending", "Approved", "Rejected", "Reupload"] as const;
export type SectionStatus = (typeof SECTION_STATUSES)[number];

export type LockableSection = "contact" | "kyc" | "qualification" | "payout";

/**
 * `users.kyc_status` predates this feature and uses a different vocabulary that
 * the rest of the app already reads (NOT_SUBMITTED / UNDER_REVIEW / APPROVED /
 * REJECTED / REUPLOAD). It stays the single source of truth for KYC state — the
 * two vocabularies are mapped here rather than duplicated into a second column.
 */
const KYC_TO_SECTION: Record<string, SectionStatus> = {
  NOT_SUBMITTED: "Pending",
  UNDER_REVIEW: "Pending",
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  REUPLOAD: "Reupload",
};
const SECTION_TO_KYC: Record<SectionStatus, string> = {
  Pending: "UNDER_REVIEW",
  Approved: "APPROVED",
  Rejected: "REJECTED",
  Reupload: "REUPLOAD",
};

export function kycToSectionStatus(raw: string | null | undefined): SectionStatus {
  return KYC_TO_SECTION[(raw ?? "").toUpperCase()] ?? "Pending";
}
export function sectionStatusToKyc(status: SectionStatus): string {
  return SECTION_TO_KYC[status] ?? "UNDER_REVIEW";
}

/** Normalizes any spelling ("pending", "PENDING", "under_review") to the vocabulary. */
export function normalizeSectionStatus(raw: unknown): SectionStatus | null {
  const v = String(raw ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!v) return null;
  if (v === "pending" || v === "underreview" || v === "notsubmitted") return "Pending";
  if (v === "approved") return "Approved";
  if (v === "rejected") return "Rejected";
  if (v === "reupload" || v === "reuploadrequested") return "Reupload";
  return null;
}

/** Which user-facing fields each lock governs. */
export const SECTION_FIELDS: Record<LockableSection, string[]> = {
  contact: ["phone", "altPhone", "guardianPhone"],
  kyc: ["kycAadhaarUrl", "kycMarksheetUrl", "kycPhotoUrl", "kycPanUrl"],
  qualification: ["qualification", "qualificationDocUrl"],
  payout: ["bankName", "bankAccount", "bankIfsc", "upiId"],
};

/** Reverse lookup: field -> the section whose lock governs it. */
export function sectionForField(field: string): LockableSection | null {
  for (const section of Object.keys(SECTION_FIELDS) as LockableSection[]) {
    if (SECTION_FIELDS[section].includes(field)) return section;
  }
  return null;
}

export type ProfileExtras = {
  userId: string;
  customUserId: string | null;
  companyEmail: string | null;
  idCardEmail: "company" | "personal";
  bio: string | null;
  avatarUrl: string | null;
  contact: { locked: boolean; status: SectionStatus; lockedBy: string | null; lockedAt: string | null };
  kyc: { locked: boolean; lockedBy: string | null; lockedAt: string | null };
  qualification: {
    locked: boolean;
    status: SectionStatus;
    docUrl: string | null;
    lockedBy: string | null;
    lockedAt: string | null;
  };
};

/** Creates the profile row on first touch so the lock columns always exist. */
export async function ensureProfileRow(userId: string): Promise<void> {
  await db
    .insert(profiles)
    .values({ userId })
    .onConflictDoNothing();
}

/** Reads the lock/ID/email extras for a user (creates the row if missing). */
export async function getProfileExtras(userId: string): Promise<ProfileExtras | null> {
  await ensureProfileRow(userId);
  const [row] = await db.select().from(profiles).where(sql`${profiles.userId} = ${userId}::uuid`).limit(1);
  if (!row) return null;
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    userId: row.userId,
    customUserId: row.customUserId,
    companyEmail: row.companyEmail,
    idCardEmail: row.idCardEmail === "personal" ? "personal" : "company",
    bio: row.bio,
    avatarUrl: row.avatarUrl,
    contact: {
      locked: Boolean(row.contactLocked),
      status: normalizeSectionStatus(row.contactStatus) ?? "Pending",
      lockedBy: row.contactLockedBy,
      lockedAt: iso(row.contactLockedAt),
    },
    kyc: { locked: Boolean(row.kycLocked), lockedBy: row.kycLockedBy, lockedAt: iso(row.kycLockedAt) },
    qualification: {
      locked: Boolean(row.qualificationLocked),
      status: normalizeSectionStatus(row.qualificationStatus) ?? "Pending",
      docUrl: row.qualificationDocUrl,
      lockedBy: row.qualificationLockedBy,
      lockedAt: iso(row.qualificationLockedAt),
    },
  };
}

/**
 * Lock/unlock payload for one section. Only staff may call this; the caller is
 * responsible for the authorization check and for writing the audit rows.
 */
export function sectionLockPatch(
  section: Exclude<LockableSection, "payout">,
  locked: boolean,
  actorId: string,
  status?: SectionStatus | null,
): Record<string, unknown> {
  const now = locked ? new Date() : null;
  switch (section) {
    case "contact":
      return {
        contactLocked: locked,
        contactLockedBy: locked ? actorId : null,
        contactLockedAt: now,
        ...(status ? { contactStatus: status } : {}),
      };
    case "kyc":
      return { kycLocked: locked, kycLockedBy: locked ? actorId : null, kycLockedAt: now };
    case "qualification":
      return {
        qualificationLocked: locked,
        qualificationLockedBy: locked ? actorId : null,
        qualificationLockedAt: now,
        ...(status ? { qualificationStatus: status } : {}),
      };
  }
}

/** Mints the next free short display ID (AGS-1001, AGS-1002, ...). */
export async function nextCustomUserId(): Promise<string> {
  const r = await db.execute<{ n: number }>(sql`
    select coalesce(max(nullif(regexp_replace("custom_user_id", '[^0-9]', '', 'g'), '')::int), 1000) + 1 as n
    from "profiles" where "custom_user_id" ~ '^AGS-[0-9]+$'
  `);
  const n = Number(r.rows[0]?.n ?? 1001);
  return `AGS-${Number.isFinite(n) && n > 1000 ? n : 1001}`;
}

/** True when a custom ID is free (or already belongs to this user). */
export async function isCustomUserIdFree(code: string, userId?: string | null): Promise<boolean> {
  const rows = await db
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(sql`${profiles.customUserId} = ${code}`)
    .limit(1);
  if (rows.length === 0) return true;
  return Boolean(userId && rows[0]?.userId === userId);
}

/** Display ID with a safe fallback so the ID card never shows a raw UUID. */
export function displayUserId(customUserId: string | null | undefined, uuid: string): string {
  const c = (customUserId ?? "").trim();
  if (c) return c;
  // Deterministic short fallback derived from the UUID until an Admin sets one.
  return `AGS-${uuid.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}
