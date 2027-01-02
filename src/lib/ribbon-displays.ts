/**
 * Ribbon Display lifecycle model (client-safe).
 *
 * One `ribbon_displays` row drives the site-wide Top Ribbon. This module owns
 * the shared vocabulary (statuses, schedule modes, templates, gradient list)
 * and the deterministic `isRibbonLive()` / `ribbonMatchesDevice()` checks so
 * the Admin panel and the runtime renderer can never disagree.
 */
import { GRADIENT_PRESETS, type GradientPreset } from "@/lib/ui-config";

export type RibbonStatus = "scheduled" | "running" | "paused" | "completed";
export type RibbonScheduleMode = "immediate" | "range" | "multi_date" | "drip";
export type RibbonMode = "dismissible" | "sticky_peek";

export const RIBBON_STATUSES: Array<{ value: RibbonStatus; label: string }> = [
  { value: "scheduled", label: "Scheduled" },
  { value: "running", label: "Running" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Completed" },
];

export const RIBBON_SCHEDULE_MODES: Array<{ value: RibbonScheduleMode; label: string; hint: string }> = [
  { value: "immediate", label: "Immediate start", hint: "Live right away until it is completed." },
  { value: "range", label: "Single date range", hint: "Shown between a start and an end date." },
  { value: "multi_date", label: "Multi-date selector", hint: "Shown on each picked calendar date." },
  { value: "drip", label: "Drip / recurring", hint: "Repeats on the chosen weekdays." },
];

export const RIBBON_ROLES: Array<{ value: string; label: string }> = [
  { value: "ALL", label: "All Roles" },
  { value: "ADMIN", label: "Super Admin" },
  { value: "MANAGER", label: "Sales Manager" },
  { value: "HR", label: "HR Manager" },
  { value: "TEAM_LEAD", label: "Team Lead" },
  { value: "AGENT", label: "Agent" },
];

export const RIBBON_DEVICES: Array<{ value: string; label: string }> = [
  { value: "all", label: "All devices" },
  { value: "mobile", label: "Mobile" },
  { value: "tablet", label: "Tablet" },
  { value: "laptop", label: "Laptop" },
  { value: "desktop", label: "Desktop" },
];

export const WEEKDAYS: Array<{ value: number; label: string }> = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

/** 50+ gradient presets for the ribbon (the shared catalogue). */
export const RIBBON_GRADIENTS: GradientPreset[] = GRADIENT_PRESETS;

/** Ready-made ribbon templates (one click fills the whole form). */
export type RibbonTemplate = {
  id: string;
  name: string;
  title: string;
  message: string;
  gradient: string;
  mode: RibbonMode;
  linkLabel: string;
  linkUrl: string;
  status: RibbonStatus;
  scheduleMode: RibbonScheduleMode;
};

export const RIBBON_TEMPLATES: RibbonTemplate[] = [
  { id: "maintenance", name: "System Maintenance", title: "Scheduled maintenance", message: "We are performing scheduled maintenance — some screens may be slow until 06:00 IST.", gradient: "deep_space", mode: "sticky_peek", linkLabel: "Status", linkUrl: "/about", status: "running", scheduleMode: "immediate" },
  { id: "urgent", name: "Urgent Announcement", title: "Important update", message: "Please save your work — the CRM will refresh in 5 minutes.", gradient: "lava_red", mode: "dismissible", linkLabel: "", linkUrl: "", status: "running", scheduleMode: "immediate" },
  { id: "target", name: "Monthly Target Push", title: "Monthly target push", message: "Close 5 more deals before the 30th to unlock the next commission slab!", gradient: "royal_gold", mode: "dismissible", linkLabel: "Open My Leads", linkUrl: "/agent", status: "running", scheduleMode: "range" },
  { id: "holiday", name: "Holiday Notice", title: "Holiday notice", message: "The office is closed on Monday for the public holiday. Telecalling resumes Tuesday 10 AM.", gradient: "sunset_glow", mode: "sticky_peek", linkLabel: "", linkUrl: "", status: "scheduled", scheduleMode: "range" },
  { id: "feature", name: "New Feature Launch", title: "New feature is live", message: "Lead changes now save instantly with a live progress bar — take a look.", gradient: "cyber_neon", mode: "dismissible", linkLabel: "What's new", linkUrl: "/about", status: "running", scheduleMode: "immediate" },
  { id: "payout", name: "Payment / Payout Update", title: "Payout cycle updated", message: "Weekly payouts now process every Friday. Check your wallet for the latest status.", gradient: "emerald_mint", mode: "dismissible", linkLabel: "My Wallet", linkUrl: "/agent/earnings", status: "running", scheduleMode: "immediate" },
  { id: "training", name: "Training Reminder", title: "Training at 4 PM", message: "Mandatory product training starts at 4:00 PM in the conference room.", gradient: "violet_flux", mode: "dismissible", linkLabel: "SAP", linkUrl: "/sap", status: "scheduled", scheduleMode: "drip" },
  { id: "sync", name: "Server Sync Live", title: "Live sync", message: "Auto-sync is running every 60 seconds — your views refresh automatically.", gradient: "ocean_depth", mode: "sticky_peek", linkLabel: "", linkUrl: "", status: "running", scheduleMode: "immediate" },
  { id: "policy", name: "Policy Update", title: "Policy update", message: "The read-only policy has changed. Review the updated SOP before your next call.", gradient: "midnight_iris", mode: "dismissible", linkLabel: "Read policy", linkUrl: "/sap", status: "running", scheduleMode: "range" },
  { id: "celebration", name: "Celebration Banner", title: "Team milestone 🎉", message: "We just crossed 1,000 closed leads — thank you for an incredible quarter!", gradient: "candy_pop", mode: "dismissible", linkLabel: "", linkUrl: "", status: "running", scheduleMode: "immediate" },
];

export type RibbonDrip = {
  weekdays?: number[];
  interval?: number;
  unit?: "days" | "hours";
  oncePerSession?: boolean;
  everyDay?: boolean;
};

export type RibbonRow = {
  id: number;
  title: string;
  message: string;
  mode: RibbonMode;
  status: RibbonStatus;
  scheduleMode: RibbonScheduleMode;
  startAt: string | null;
  endAt: string | null;
  dates: string[];
  drip: RibbonDrip;
  roles: string[];
  devices: string[];
  gradientId: string | null;
  bgFrom: string;
  bgTo: string;
  textColor: string;
  linkLabel: string;
  linkUrl: string;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
};

const isOneOf = <T extends string>(v: unknown, list: readonly T[]): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v);

export const isRibbonStatus = (v: unknown): v is RibbonStatus =>
  isOneOf(v, ["scheduled", "running", "paused", "completed"]);
export const isRibbonScheduleMode = (v: unknown): v is RibbonScheduleMode =>
  isOneOf(v, ["immediate", "range", "multi_date", "drip"]);
export const isRibbonMode = (v: unknown): v is RibbonMode => isOneOf(v, ["dismissible", "sticky_peek"]);

/** YYYY-MM-DD in the viewer's local time. */
export function localDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Is this display live at `now`?
 * `paused` / `completed` are never live; `running` and in-window `scheduled`
 * are. The schedule mode decides the window.
 */
export function isRibbonLive(ribbon: Pick<RibbonRow, "status" | "scheduleMode" | "startAt" | "endAt" | "dates" | "drip">, now: Date = new Date()): boolean {
  if (ribbon.status === "paused" || ribbon.status === "completed") return false;
  const t = now.getTime();
  const start = ribbon.startAt ? new Date(ribbon.startAt).getTime() : NaN;
  const end = ribbon.endAt ? new Date(ribbon.endAt).getTime() : NaN;
  if (Number.isFinite(start) && t < start) return false;
  if (Number.isFinite(end) && t > end) return false;

  switch (ribbon.scheduleMode) {
    case "multi_date": {
      const list = Array.isArray(ribbon.dates) ? ribbon.dates : [];
      return list.includes(localDateKey(now));
    }
    case "drip": {
      const drip = (ribbon.drip ?? {}) as RibbonDrip;
      if (drip.everyDay !== false && (!Array.isArray(drip.weekdays) || drip.weekdays.length === 0)) return true;
      const weekdays = Array.isArray(drip.weekdays) ? drip.weekdays : [];
      return weekdays.includes(now.getDay());
    }
    case "range":
    case "immediate":
    default:
      return true;
  }
}

/** Does this display target the viewer's role? */
export function ribbonMatchesRole(ribbon: Pick<RibbonRow, "roles">, role: string | null | undefined, orgLevel?: string | null): boolean {
  const list = Array.isArray(ribbon.roles) && ribbon.roles.length > 0 ? ribbon.roles : ["ALL"];
  if (list.includes("ALL")) return true;
  const r = String(role ?? "").toUpperCase();
  const o = String(orgLevel ?? "").toUpperCase();
  if (list.includes(r)) return true;
  if (r === "ADMIN" && list.includes("SUPER_ADMIN")) return true;
  if (o === "TEAM_LEAD" && list.includes("TEAM_LEAD")) return true;
  if (r === "MANAGER" && list.includes("TEAM_LEAD")) return true;
  return false;
}

/** Does this display target the viewer's device bucket? */
export function ribbonMatchesDevice(ribbon: Pick<RibbonRow, "devices">, device: string): boolean {
  const list = Array.isArray(ribbon.devices) && ribbon.devices.length > 0 ? ribbon.devices : ["all"];
  return list.includes("all") || list.includes(device);
}

/** Session dismissal key for one display (used by the dismissible mode). */
export const ribbonDismissKey = (id: number) => `ags-ribbon-dismissed-${id}`;
