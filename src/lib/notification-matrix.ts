/**
 * Master Notifications, Popups & Banners registry.
 *
 * ONE dependency-free module defines every notification event category and
 * every popup/banner channel in the CRM, together with the Admin role matrix
 * (`system_settings.notification_role_matrix`) and the delivery rule:
 *
 *     Global Master ON  AND  Role Enabled  AND  User Preference ON
 *
 * (critical channels — Strict Lock and Maintenance/Holiday/Greeting — are
 * system overrides and are not muted by a user preference).
 *
 * Client-safe: no DB, no React, no Node built-ins.
 */

export type MatrixRole = "SUPER_ADMIN" | "MANAGER" | "HR" | "TEAM_LEAD" | "AGENT";

export const MATRIX_ROLES: Array<{ key: MatrixRole; label: string; short: string }> = [
  { key: "SUPER_ADMIN", label: "Super Admin", short: "Admin" },
  { key: "MANAGER", label: "Sales Manager", short: "Sales" },
  { key: "HR", label: "HR Manager", short: "HR" },
  { key: "TEAM_LEAD", label: "Team Lead", short: "Lead" },
  { key: "AGENT", label: "Agent", short: "Agent" },
];

const ALL_ROLES: MatrixRole[] = MATRIX_ROLES.map((r) => r.key);
const MANAGERS: MatrixRole[] = ["SUPER_ADMIN", "MANAGER", "HR", "TEAM_LEAD"];

export type NotificationFeatureKind = "event" | "channel";

export type NotificationFeature = {
  key: string;
  label: string;
  description: string;
  kind: NotificationFeatureKind;
  /** Critical channels are system overrides: a user preference cannot mute them. */
  critical?: boolean;
  /** Default enabled roles (defaults to every role). */
  defaultRoles?: MatrixRole[];
};

export const NOTIFICATION_EVENTS: NotificationFeature[] = [
  { key: "lead_assigned", label: "Lead Assigned / Reassigned", description: "A lead is assigned or handed over to an agent.", kind: "event" },
  { key: "lead_returned", label: "Lead Returned to Research", description: "A lead goes back to the research pool for recycling.", kind: "event" },
  { key: "lead_status_updated", label: "Lead Status / Call Notes Updated", description: "Status changes and call notes saved from My Leads / Open Lead.", kind: "event" },
  { key: "payment_approval", label: "Payment Approval / Deal Closed", description: "Deal approvals, payment proofs and closed deals.", kind: "event" },
  { key: "lead_requests", label: "Lead Replacement / Correction Requests", description: "Replace-lead, correction and lead requests from agents.", kind: "event" },
  { key: "history_access", label: "History Access Requests", description: "Requests to read previous agents' notes on a lead.", kind: "event" },
  { key: "lead_error_reports", label: "Report Lead Error", description: "Wrong number / bad data reports raised by agents.", kind: "event" },
  { key: "cron_runs", label: "Cron / Auto-Assignment Runs", description: "Scheduled cleanup, auto-assignment and sync summaries.", kind: "event" },
  { key: "roadmap_updates", label: "Roadmap Status & Comments", description: "Roadmap item status changes and new comments.", kind: "event" },
  { key: "sap_published", label: "SAP Published / Mandatory Acknowledgement", description: "New SAP policies and mandatory acknowledgement reminders.", kind: "event" },
  { key: "helpdesk_replies", label: "Helpdesk / Support Ticket Replies", description: "Support ticket replies and status changes.", kind: "event" },
  { key: "commission_payouts", label: "Commission / Bonus / Payout Updates", description: "Commission credits, bonuses, withdrawals and payout decisions.", kind: "event" },
];

export const NOTIFICATION_CHANNELS: NotificationFeature[] = [
  { key: "popup_strict_lock", label: "Strict Lock Popups", description: "Blocking popups that must be acknowledged before work resumes.", kind: "channel", critical: true },
  { key: "popup_management_lock", label: "Management Lock Popups", description: "Blocking popups targeted at management roles.", kind: "channel", critical: true, defaultRoles: MANAGERS },
  { key: "popup_dismissible", label: "Dismissible Popups", description: "Announcements a user can close without acknowledging.", kind: "channel" },
  { key: "banner_site", label: "Site Banners", description: "Top-of-page banners shown across the CRM.", kind: "channel" },
  { key: "popup_maintenance", label: "Maintenance / Holiday / Greeting Popups", description: "The Admin Control Panel site popup (maintenance, holiday, greeting).", kind: "channel", critical: true },
  { key: "inapp_toast", label: "In-App Toast Alerts", description: "Transient toasts for live events.", kind: "channel" },
  { key: "header_bell", label: "Header Bell Dropdown", description: "The notification bell and its dropdown in the header.", kind: "channel" },
  { key: "badge_counter", label: "Sound / Badge Counter", description: "Unread badge counters and alert sound.", kind: "channel" },
];

export const NOTIFICATION_FEATURES: NotificationFeature[] = [...NOTIFICATION_EVENTS, ...NOTIFICATION_CHANNELS];

const FEATURE_BY_KEY = new Map(NOTIFICATION_FEATURES.map((f) => [f.key, f]));

export type NotificationFeatureState = { enabled: boolean; roles: MatrixRole[] };
export type NotificationRoleMatrix = Record<string, NotificationFeatureState>;

export const DEFAULT_NOTIFICATION_MATRIX: NotificationRoleMatrix = Object.fromEntries(
  NOTIFICATION_FEATURES.map((f) => [f.key, { enabled: true, roles: [...(f.defaultRoles ?? ALL_ROLES)] }]),
);

const isMatrixRole = (v: unknown): v is MatrixRole => typeof v === "string" && (ALL_ROLES as string[]).includes(v);

/**
 * Legacy / companion key aliases.
 * Another writer on the same Supabase row may use shorter feature ids (and a
 * `{ SUPER_ADMIN: true }` role map instead of an array). They are mapped onto
 * the canonical keys here so the matrix is always read completely, whichever
 * shape was written last.
 */
const KEY_ALIASES: Record<string, string> = {
  status_updates: "lead_status_updated",
  payment_deal: "payment_approval",
  replacement_correction: "lead_requests",
  lead_error: "lead_error_reports",
  cron_auto_assign: "cron_runs",
  roadmap: "roadmap_updates",
  sap_alerts: "sap_published",
  helpdesk: "helpdesk_replies",
  commission_payout: "commission_payouts",
  site_banners: "banner_site",
  toast_alerts: "inapp_toast",
  bell_dropdown: "header_bell",
  sound_badge: "badge_counter",
};

/** Reads the roles of one entry in either shape (array or `{ ROLE: boolean }`). */
function readRoles(value: unknown, fallback: MatrixRole[]): MatrixRole[] {
  if (Array.isArray(value)) {
    const list = value.filter(isMatrixRole);
    return list.length > 0 || value.length === 0 ? Array.from(new Set(list)) : [...fallback];
  }
  if (value && typeof value === "object") {
    const on = Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => v === true && isMatrixRole(k))
      .map(([k]) => k as MatrixRole);
    return Array.from(new Set(on));
  }
  return [...fallback];
}

/**
 * Tolerant parser: unknown keys are dropped, missing features fall back to
 * their default, invalid roles are ignored — the matrix ALWAYS covers every
 * feature exactly once.
 */
export function parseNotificationMatrix(raw: string | null | undefined): NotificationRoleMatrix {
  const out: NotificationRoleMatrix = {};
  for (const f of NOTIFICATION_FEATURES) out[f.key] = { ...DEFAULT_NOTIFICATION_MATRIX[f.key]!, roles: [...DEFAULT_NOTIFICATION_MATRIX[f.key]!.roles] };
  const text = (raw ?? "").trim();
  if (!text) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
  for (const [rawKey, value] of Object.entries(parsed as Record<string, unknown>)) {
    const key = FEATURE_BY_KEY.has(rawKey) ? rawKey : KEY_ALIASES[rawKey];
    if (!key || !FEATURE_BY_KEY.has(key) || !value || typeof value !== "object") continue;
    const rec = value as Record<string, unknown>;
    out[key] = {
      enabled: rec.enabled !== false,
      roles: readRoles(rec.roles, out[key]!.roles),
    };
  }
  return out;
}

export function serializeNotificationMatrix(matrix: NotificationRoleMatrix): string {
  const clean: NotificationRoleMatrix = {};
  for (const f of NOTIFICATION_FEATURES) {
    const entry = matrix[f.key] ?? DEFAULT_NOTIFICATION_MATRIX[f.key]!;
    clean[f.key] = { enabled: entry.enabled !== false, roles: entry.roles.filter(isMatrixRole) };
  }
  return JSON.stringify(clean);
}

/** Shape validation for the settings API (empty string = reset to defaults). */
export function isValidNotificationMatrix(raw: string): boolean {
  if (!raw || !raw.trim()) return true;
  if (raw.length > 12000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  for (const [rawKey, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!FEATURE_BY_KEY.has(rawKey) && !KEY_ALIASES[rawKey]) return false;
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const rec = value as Record<string, unknown>;
    if (typeof rec.enabled !== "boolean") return false;
    if (Array.isArray(rec.roles)) {
      if (!rec.roles.every(isMatrixRole)) return false;
    } else if (rec.roles && typeof rec.roles === "object") {
      // `{ SUPER_ADMIN: true, … }` map shape — keys must be known roles, values booleans
      for (const [role, on] of Object.entries(rec.roles as Record<string, unknown>)) {
        if (!isMatrixRole(role) || typeof on !== "boolean") return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Role resolution & delivery                                          */
/* ------------------------------------------------------------------ */

/** Which matrix columns apply to a session user. */
export function matrixRolesFor(role: string | null | undefined, orgLevel?: string | null): MatrixRole[] {
  const r = String(role ?? "").toUpperCase();
  const o = String(orgLevel ?? "").toUpperCase();
  const list: MatrixRole[] = [];
  if (r === "ADMIN") list.push("SUPER_ADMIN");
  else if (r === "HR") list.push("HR");
  else if (r === "MANAGER") list.push("MANAGER");
  else list.push("AGENT");
  if (o === "TEAM_LEAD" || o === "TEAMLEAD" || o === "SUPERVISOR") list.push("TEAM_LEAD");
  if (o === "SUPER_ADMIN") list.push("SUPER_ADMIN");
  return Array.from(new Set(list));
}

/** Global master switch AND at least one of the user's roles enabled. */
export function isFeatureEnabledForRole(
  matrix: NotificationRoleMatrix,
  key: string,
  role: string | null | undefined,
  orgLevel?: string | null,
): boolean {
  const entry = matrix[key] ?? DEFAULT_NOTIFICATION_MATRIX[key];
  if (!entry || entry.enabled === false) return false;
  const roles = matrixRolesFor(role, orgLevel);
  return roles.some((r) => entry.roles.includes(r));
}

/** Features a user may personally turn off (everything except critical channels). */
export function isUserToggleable(key: string): boolean {
  const f = FEATURE_BY_KEY.get(key);
  return Boolean(f) && !f!.critical;
}

/**
 * Final delivery decision for ONE feature to ONE user:
 *   Global ON  AND  Role enabled  AND  (critical OR user preference not off)
 */
export function resolveDelivery(input: {
  matrix: NotificationRoleMatrix;
  key: string;
  role: string | null | undefined;
  orgLevel?: string | null;
  userPrefs?: Record<string, boolean> | null;
}): boolean {
  if (!isFeatureEnabledForRole(input.matrix, input.key, input.role, input.orgLevel)) return false;
  const feature = FEATURE_BY_KEY.get(input.key);
  if (feature?.critical) return true;
  if (input.userPrefs && input.userPrefs[input.key] === false) return false;
  return true;
}

/** All features the Admin currently allows for a role (ceilings for user prefs). */
export function enabledFeaturesForRole(
  matrix: NotificationRoleMatrix,
  role: string | null | undefined,
  orgLevel?: string | null,
): NotificationFeature[] {
  return NOTIFICATION_FEATURES.filter((f) => isFeatureEnabledForRole(matrix, f.key, role, orgLevel));
}

/* ------------------------------------------------------------------ */
/* Event → feature mapping (used when filtering stored notifications)  */
/* ------------------------------------------------------------------ */

/** Maps a stored notification row (type + title) onto a matrix feature key. */
export function featureKeyForNotification(type: string | null | undefined, title: string | null | undefined): string | null {
  const t = `${type ?? ""} ${title ?? ""}`.toLowerCase();
  if (/strict lock|strict_lock/.test(t)) return "popup_strict_lock";
  if (/management lock|management_lock/.test(t)) return "popup_management_lock";
  if (/broadcast|banner|announce/.test(t)) return "banner_site";
  if (/assigned|assignment/.test(t)) return "lead_assigned";
  if (/returned|research/.test(t)) return "lead_returned";
  if (/status|call note|call report|notes/.test(t)) return "lead_status_updated";
  if (/payment|deal|approval/.test(t)) return "payment_approval";
  if (/replace|correction|lead request/.test(t)) return "lead_requests";
  if (/history access/.test(t)) return "history_access";
  if (/lead error|wrong number|report/.test(t)) return "lead_error_reports";
  if (/cron|cleanup|sync|auto-/.test(t)) return "cron_runs";
  if (/roadmap/.test(t)) return "roadmap_updates";
  if (/\bsap\b|policy|acknowledg/.test(t)) return "sap_published";
  if (/ticket|support|helpdesk/.test(t)) return "helpdesk_replies";
  if (/commission|bonus|payout|withdraw|wallet/.test(t)) return "commission_payouts";
  return null;
}
