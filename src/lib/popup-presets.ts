/**
 * Site popup preset templates + visual themes.
 *
 * Dependency-free on purpose (no lucide, no React): it is imported by the Admin
 * Control Panel, by the MaintenanceGate that renders the popup, and by
 * src/lib/settings.ts on the server for validation. Icons are mapped from the
 * theme key inside the component so this module stays isomorphic.
 *
 * Selecting a preset fills popup_title / popup_message / popup_type /
 * popup_theme in the form — the Admin can still edit every word before saving.
 * Saving writes to `system_settings` in live Supabase (plus the
 * maintenance_title / maintenance_message aliases the schema already keeps).
 */

export const POPUP_TYPES = ["maintenance", "holiday", "greeting"] as const;
export type PopupType = (typeof POPUP_TYPES)[number];

/** Visual themes. `tone` is a Tailwind gradient used on the popup header. */
export const POPUP_THEME_KEYS = [
  "amber",
  "red",
  "blue",
  "indigo",
  "gold",
  "slate",
  "emerald",
  "purple",
] as const;
export type PopupTheme = (typeof POPUP_THEME_KEYS)[number];

export type PopupThemeMeta = {
  /** Human name shown in the Admin panel */
  label: string;
  /** Header gradient */
  tone: string;
  /** Badge variant used in the panel + preview */
  badge: "warn" | "danger" | "default" | "muted" | "success";
  /** Short uppercase eyebrow label rendered above the title */
  eyebrow: string;
};

export const POPUP_THEMES: Record<PopupTheme, PopupThemeMeta> = {
  amber: { label: "Amber / Warning", tone: "from-amber-500 to-orange-500", badge: "warn", eyebrow: "Maintenance" },
  red: { label: "Red / Alert", tone: "from-rose-600 to-red-600", badge: "danger", eyebrow: "Urgent notice" },
  blue: { label: "Blue / Info", tone: "from-blue-600 to-sky-500", badge: "default", eyebrow: "Announcement" },
  indigo: { label: "Indigo / Holiday", tone: "from-indigo-600 to-violet-600", badge: "default", eyebrow: "Holiday notice" },
  gold: { label: "Gold / Festive", tone: "from-amber-400 to-yellow-500", badge: "warn", eyebrow: "Festive wishes" },
  slate: { label: "Slate / Notice", tone: "from-slate-600 to-slate-800", badge: "muted", eyebrow: "Operations notice" },
  emerald: { label: "Emerald / Celebration", tone: "from-emerald-500 to-teal-600", badge: "success", eyebrow: "Team goals" },
  purple: { label: "Purple / Celebration", tone: "from-purple-600 to-fuchsia-600", badge: "default", eyebrow: "Appreciation" },
};

export type PopupPreset = {
  id: string;
  group: string;
  name: string;
  title: string;
  message: string;
  type: PopupType;
  theme: PopupTheme;
};

export const POPUP_PRESET_GROUPS = [
  "Maintenance & System Updates",
  "Holidays & Office Closures",
  "Team Greetings, Targets & Motivation",
] as const;

export const POPUP_PRESETS: PopupPreset[] = [
  /* ---------------- Maintenance & System Updates ---------------- */
  {
    id: "scheduled-maintenance",
    group: "Maintenance & System Updates",
    name: "Scheduled System Maintenance",
    title: "Scheduled System Maintenance",
    message:
      "We are upgrading our servers and database for faster performance. Portal access will resume shortly. Thank you for your patience.",
    type: "maintenance",
    theme: "amber",
  },
  {
    id: "emergency-security",
    group: "Maintenance & System Updates",
    name: "Emergency Security / Server Upgrade",
    title: "Urgent Security & Performance Upgrade",
    message:
      "Temporary maintenance is underway to apply critical security enhancements. All pending leads and payouts remain safely locked.",
    type: "maintenance",
    theme: "red",
  },
  {
    id: "feature-rollout",
    group: "Maintenance & System Updates",
    name: "New Feature Rollout Notice",
    title: "New CRM Features Live!",
    message:
      "We have rolled out faster lead pipelines, enhanced KYC tracking, and updated payout controls. Refresh your dashboard to explore.",
    type: "maintenance",
    theme: "blue",
  },

  /* ---------------- Holidays & Office Closures ---------------- */
  {
    id: "national-holiday",
    group: "Holidays & Office Closures",
    name: "Public / National Holiday Closure",
    title: "Office Closed — National Holiday",
    message:
      "Our operations and payout desk are closed today on account of the National Holiday. Lead submissions remain open and will be processed the next working day.",
    type: "holiday",
    theme: "indigo",
  },
  {
    id: "festival-holiday",
    group: "Holidays & Office Closures",
    name: "Festival Holiday (Sankranti / Diwali / Dussehra / Eid / Christmas)",
    title: "Warm Festive Wishes & Holiday Notice",
    message:
      "Wishing you and your family joy, prosperity, and success! Support and payout approvals will resume on the next business day.",
    type: "holiday",
    theme: "gold",
  },
  {
    id: "weekend-off",
    group: "Holidays & Office Closures",
    name: "Sunday / Weekend Maintenance & Off",
    title: "Weekend Operations Notice",
    message:
      "Payout verifications and KYC approvals are paused for the weekend and will resume Monday at 10:00 AM IST.",
    type: "holiday",
    theme: "slate",
  },

  /* ---------------- Team Greetings, Targets & Motivation ---------------- */
  {
    id: "month-end-sprint",
    group: "Team Greetings, Targets & Motivation",
    name: "Month-End Target & Bonus Boost",
    title: "Month-End Sprint — Extra Bonus Active!",
    message:
      "Close your pipeline deals before month-end to unlock higher slab commissions and instant performance bonuses. Keep pushing!",
    type: "greeting",
    theme: "emerald",
  },
  {
    id: "new-month-kickoff",
    group: "Team Greetings, Targets & Motivation",
    name: "New Month Kickoff Greeting",
    title: "Welcome to a Brand New Month!",
    message:
      "Fresh targets, new leads, and bigger payouts await. Check your assigned leads and start strong today!",
    type: "greeting",
    theme: "emerald",
  },
  {
    id: "milestone-appreciation",
    group: "Team Greetings, Targets & Motivation",
    name: "Milestone / Team Appreciation Greeting",
    title: "Thank You for Your Outstanding Performance!",
    message:
      "Congratulations to our top performers this week! Your dedication drives our growth. Check the Commission & Bonus tab for latest updates.",
    type: "greeting",
    theme: "purple",
  },
];

export function isPopupTheme(value: unknown): value is PopupTheme {
  return typeof value === "string" && (POPUP_THEME_KEYS as readonly string[]).includes(value);
}

export function isPopupType(value: unknown): value is PopupType {
  return typeof value === "string" && (POPUP_TYPES as readonly string[]).includes(value);
}

/** Resolves theme metadata, falling back to the popup type when unset. */
export function themeFor(theme: string | null | undefined, type: string | null | undefined): PopupTheme {
  if (isPopupTheme(theme)) return theme;
  // Sensible default per type so an existing popup keeps looking right after
  // the theme setting is introduced.
  if (type === "holiday") return "indigo";
  if (type === "greeting") return "emerald";
  return "amber";
}

/**
 * Broadcast display styles ("Type *"), shared by the scheduler, the template
 * editor and the "Use in Broadcast" popup so the wording is identical everywhere.
 * The value is what gets persisted as `broadcasts.broadcast_type`.
 */
export const BROADCAST_DISPLAY_STYLES = [
  { value: "strict_lock", label: "Strict Lock — full-screen lock until acknowledged" },
  { value: "management_lock", label: "Management Lock — lock + private agent comments" },
  { value: "dismissible_popup", label: "Dismissible Popup — modal with a Close button" },
  { value: "site_banner", label: "Site Banner — persistent strip on every page (tap opens modal)" },
] as const;

export type BroadcastDisplayStyle = (typeof BROADCAST_DISPLAY_STYLES)[number]["value"];

export function isBroadcastDisplayStyle(v: unknown): v is BroadcastDisplayStyle {
  return typeof v === "string" && BROADCAST_DISPLAY_STYLES.some((o) => o.value === v);
}
