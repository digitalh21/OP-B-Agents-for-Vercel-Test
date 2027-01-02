/**
 * Role & User-Based Read-Only Mode ("Disable Actions").
 *
 * Client-safe vocabulary + the single evaluation function used by the API
 * guard, the Admin panel and the in-app banner, so "read-only" can never be
 * interpreted two different ways.
 */
export type RestrictionScope = "ROLE" | "USER";
export type RestrictionStatus = "ACTIVE" | "SCHEDULED" | "COMPLETED";

/** Matrix roles that can be restricted. Super Admin can NEVER be locked out. */
export const RESTRICTABLE_ROLES: Array<{ value: string; label: string }> = [
  { value: "MANAGER", label: "Sales Manager" },
  { value: "HR", label: "HR Manager" },
  { value: "TEAM_LEAD", label: "Team Lead" },
  { value: "AGENT", label: "Agent" },
];

export const RESTRICTED_ROLE_KEYS = RESTRICTABLE_ROLES.map((r) => r.value);

export const RESTRICTION_STATUSES: Array<{ value: RestrictionStatus; label: string }> = [
  { value: "ACTIVE", label: "Active" },
  { value: "SCHEDULED", label: "Scheduled for disable actions" },
  { value: "COMPLETED", label: "Completed" },
];

export const READ_ONLY_MESSAGE = "Read-only mode is active for your account/role.";

export type RestrictionRule = {
  id: number;
  scope: RestrictionScope;
  role: string | null;
  userId: string | null;
  userLabel?: string | null;
  status: RestrictionStatus;
  startAt: string | null;
  endAt: string | null;
  reason: string;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RestrictionEvent = {
  id: number;
  restrictionId: number | null;
  targetLabel: string;
  status: string;
  scheduleStart: string | null;
  scheduleEnd: string | null;
  reason: string;
  changedByName: string | null;
  createdAt: string;
};

export const isScope = (v: unknown): v is RestrictionScope => v === "ROLE" || v === "USER";
export const isRestrictionStatus = (v: unknown): v is RestrictionStatus =>
  v === "ACTIVE" || v === "SCHEDULED" || v === "COMPLETED";

const ts = (v: string | null | undefined) => {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
};

/**
 * Is this rule in force at `now`?
 *
 *  ACTIVE    → in force (until endAt passes, if one is set)
 *  SCHEDULED → in force only inside [startAt, endAt]
 *  COMPLETED → never
 *
 * A rule with an endAt in the past is finished, whatever its stored status.
 */
export function restrictionApplies(rule: Pick<RestrictionRule, "status" | "startAt" | "endAt">, now: number = Date.now()): boolean {
  if (rule.status === "COMPLETED") return false;
  const start = ts(rule.startAt);
  const end = ts(rule.endAt);
  if (end !== null && now >= end) return false;
  if (rule.status === "SCHEDULED") return start !== null && now >= start;
  if (start !== null && now < start) return false;
  return true;
}

/** Does this rule target the given session identity? Super Admin is exempt. */
export function ruleTargets(
  rule: Pick<RestrictionRule, "scope" | "role" | "userId">,
  who: { userId?: string | null; role?: string | null },
): boolean {
  const role = String(who.role ?? "").toUpperCase();
  if (role === "ADMIN") return false; // never lock out Super Admin
  if (rule.scope === "USER") return Boolean(rule.userId && who.userId && rule.userId === who.userId);
  if (!rule.role) return false;
  // ADMIN sessions map to the SUPER_ADMIN column in the matrix; a MANAGER
  // session also covers a TEAM_LEAD rule (team leads are managers in RBAC).
  const target = rule.role.toUpperCase();
  if (role === target) return true;
  if (role === "MANAGER" && target === "TEAM_LEAD") return true;
  return false;
}

/** The active rule for this identity, or null. */
export function activeRestrictionFor<T extends Pick<RestrictionRule, "status" | "startAt" | "endAt" | "scope" | "role" | "userId">>(
  rules: T[],
  who: { userId?: string | null; role?: string | null },
  now: number = Date.now(),
): T | null {
  for (const rule of rules) {
    if (!restrictionApplies(rule, now)) continue;
    if (ruleTargets(rule, who)) return rule;
  }
  return null;
}

export function ruleTargetLabel(rule: Pick<RestrictionRule, "scope" | "role" | "userId" | "userLabel">): string {
  if (rule.scope === "USER") return `User · ${rule.userLabel ?? rule.userId ?? "unknown"}`;
  return `Role · ${RESTRICTABLE_ROLES.find((r) => r.value === rule.role)?.label ?? rule.role ?? "—"}`;
}
