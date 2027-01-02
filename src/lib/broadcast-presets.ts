/**
 * Curated preset broadcast/template library (25+).
 * Used by the UI "Load Preset Template" picker and by the idempotent Supabase seed.
 */

export type PresetCategory =
  | "Maintenance"
  | "Holiday"
  | "Greeting"
  | "Target & Slab Push"
  | "KYC & Compliance"
  | "Speed-to-Lead"
  | "QA & Call Hygiene"
  | "Payout & Commission"
  | "Weekend Prep"
  | "Urgent Policy"
  | "Performance & Earnings";

export type PresetThemeKey = string;

export type PresetTypeKey =
  | "dismissible_popup"
  | "strict_lock"
  | "management_lock"
  | "site_banner"
  | "toast_card"
  | "slide_in_notice";

export type BroadcastPreset = {
  key: string;
  category: PresetCategory;
  title: string;
  body: string;
  theme: PresetThemeKey;
  type: PresetTypeKey;
  kind: "POPUP" | "BANNER";
  displayFormat: "TEXT" | "IMAGE" | "AUDIO" | "VIDEO";
  mode: "SINGLE" | "MULTI_DATE" | "DRIP" | "WEEKLY";
};

export type ThemeOption = { value: string; label: string; hint: string; header: string; eyebrow: string; cardRing: string; swatch: string };

export const THEME_OPTIONS: ThemeOption[] = [
  // Blues
  { value: "royal_blue", label: "Royal Blue", hint: "Default bold announcement", header: "bg-[#1d4ed8]", eyebrow: "text-blue-200", cardRing: "border-blue-200", swatch: "#1d4ed8" },
  { value: "ocean_blue", label: "Ocean Blue", hint: "Deep ocean gradient", header: "bg-gradient-to-r from-blue-700 to-cyan-600", eyebrow: "text-cyan-100", cardRing: "border-cyan-200", swatch: "#0e7490" },
  { value: "sky_blue", label: "Sky Blue", hint: "Light and friendly", header: "bg-sky-500", eyebrow: "text-sky-100", cardRing: "border-sky-200", swatch: "#0ea5e9" },
  { value: "midnight_blue", label: "Midnight Blue", hint: "Executive dark blue", header: "bg-[#1e3a8a]", eyebrow: "text-blue-200", cardRing: "border-blue-300", swatch: "#1e3a8a" },
  { value: "azure_wave", label: "Azure Wave", hint: "Blue to indigo wave", header: "bg-gradient-to-r from-blue-600 to-indigo-600", eyebrow: "text-indigo-100", cardRing: "border-indigo-200", swatch: "#4f46e5" },
  { value: "steel_blue", label: "Steel Blue", hint: "Professional steel", header: "bg-slate-600", eyebrow: "text-slate-200", cardRing: "border-slate-300", swatch: "#475569" },
  // Greens
  { value: "emerald_celebration", label: "Emerald Celebration", hint: "Wins and milestones", header: "bg-emerald-600", eyebrow: "text-emerald-100", cardRing: "border-emerald-200", swatch: "#059669" },
  { value: "forest_green", label: "Forest Green", hint: "Deep natural green", header: "bg-green-700", eyebrow: "text-green-100", cardRing: "border-green-200", swatch: "#15803d" },
  { value: "mint_fresh", label: "Mint Fresh", hint: "Fresh mint gradient", header: "bg-gradient-to-r from-emerald-500 to-teal-400", eyebrow: "text-teal-50", cardRing: "border-teal-200", swatch: "#14b8a6" },
  { value: "lime_energy", label: "Lime Energy", hint: "High energy lime", header: "bg-lime-600", eyebrow: "text-lime-100", cardRing: "border-lime-200", swatch: "#65a30d" },
  { value: "jade_success", label: "Jade Success", hint: "Success and approval", header: "bg-gradient-to-r from-green-600 to-emerald-500", eyebrow: "text-emerald-100", cardRing: "border-emerald-200", swatch: "#10b981" },
  // Teals
  { value: "teal_onboarding", label: "Teal Onboarding", hint: "Welcome and onboarding", header: "bg-teal-600", eyebrow: "text-teal-100", cardRing: "border-teal-200", swatch: "#0d9488" },
  { value: "aqua_breeze", label: "Aqua Breeze", hint: "Calm aqua gradient", header: "bg-gradient-to-r from-teal-500 to-cyan-500", eyebrow: "text-cyan-50", cardRing: "border-cyan-200", swatch: "#06b6d4" },
  { value: "deep_teal", label: "Deep Teal", hint: "Serious teal", header: "bg-teal-800", eyebrow: "text-teal-100", cardRing: "border-teal-300", swatch: "#115e59" },
  // Purples / Indigos
  { value: "indigo_drip", label: "Indigo Drip", hint: "Sequences and coaching", header: "bg-indigo-600", eyebrow: "text-indigo-100", cardRing: "border-indigo-200", swatch: "#4f46e5" },
  { value: "violet_premium", label: "Violet Premium", hint: "Premium violet", header: "bg-violet-600", eyebrow: "text-violet-100", cardRing: "border-violet-200", swatch: "#7c3aed" },
  { value: "purple_royal", label: "Purple Royal", hint: "Royal purple gradient", header: "bg-gradient-to-r from-purple-700 to-violet-600", eyebrow: "text-violet-100", cardRing: "border-purple-200", swatch: "#7e22ce" },
  { value: "lavender_soft", label: "Lavender Soft", hint: "Soft lavender", header: "bg-purple-500", eyebrow: "text-purple-100", cardRing: "border-purple-200", swatch: "#a855f7" },
  { value: "grape_bold", label: "Grape Bold", hint: "Bold grape", header: "bg-fuchsia-700", eyebrow: "text-fuchsia-100", cardRing: "border-fuchsia-200", swatch: "#a21caf" },
  { value: "plum_deep", label: "Plum Deep", hint: "Deep plum gradient", header: "bg-gradient-to-r from-fuchsia-700 to-purple-700", eyebrow: "text-purple-100", cardRing: "border-purple-200", swatch: "#9333ea" },
  // Reds / Roses
  { value: "rose_urgent", label: "Rose Urgent", hint: "Urgent policy / critical", header: "bg-rose-600", eyebrow: "text-rose-100", cardRing: "border-rose-200", swatch: "#e11d48" },
  { value: "red_alert", label: "Red Alert", hint: "Critical alert", header: "bg-red-600", eyebrow: "text-red-100", cardRing: "border-red-200", swatch: "#dc2626" },
  { value: "crimson_bold", label: "Crimson Bold", hint: "Bold crimson gradient", header: "bg-gradient-to-r from-red-700 to-rose-600", eyebrow: "text-rose-100", cardRing: "border-rose-200", swatch: "#be123c" },
  { value: "coral_warm", label: "Coral Warm", hint: "Warm coral", header: "bg-orange-500", eyebrow: "text-orange-100", cardRing: "border-orange-200", swatch: "#f97316" },
  { value: "ruby_notice", label: "Ruby Notice", hint: "Important notice", header: "bg-rose-700", eyebrow: "text-rose-100", cardRing: "border-rose-300", swatch: "#be123c" },
  // Ambers / Oranges / Yellows
  { value: "amber_maintenance", label: "Amber Maintenance", hint: "Maintenance and cautions", header: "bg-amber-500", eyebrow: "text-amber-100", cardRing: "border-amber-200", swatch: "#f59e0b" },
  { value: "orange_action", label: "Orange Action", hint: "Action required", header: "bg-orange-600", eyebrow: "text-orange-100", cardRing: "border-orange-200", swatch: "#ea580c" },
  { value: "sunset_glow", label: "Sunset Glow", hint: "Warm sunset gradient", header: "bg-gradient-to-r from-orange-500 to-rose-500", eyebrow: "text-orange-50", cardRing: "border-orange-200", swatch: "#fb7185" },
  { value: "gold_premium", label: "Gold Premium", hint: "Premium gold", header: "bg-yellow-600", eyebrow: "text-yellow-100", cardRing: "border-yellow-200", swatch: "#ca8a04" },
  { value: "honey_warm", label: "Honey Warm", hint: "Warm honey", header: "bg-amber-600", eyebrow: "text-amber-100", cardRing: "border-amber-200", swatch: "#d97706" },
  { value: "tangerine_pop", label: "Tangerine Pop", hint: "Bright tangerine", header: "bg-gradient-to-r from-amber-500 to-orange-500", eyebrow: "text-amber-50", cardRing: "border-amber-200", swatch: "#f59e0b" },
  // Neutrals / Darks
  { value: "slate_minimal", label: "Slate Minimal", hint: "Neutral informational", header: "bg-slate-700", eyebrow: "text-slate-200", cardRing: "border-slate-200", swatch: "#334155" },
  { value: "graphite_dark", label: "Graphite Dark", hint: "Dark graphite", header: "bg-gray-800", eyebrow: "text-gray-200", cardRing: "border-gray-300", swatch: "#1f2937" },
  { value: "zinc_clean", label: "Zinc Clean", hint: "Clean zinc", header: "bg-zinc-600", eyebrow: "text-zinc-200", cardRing: "border-zinc-200", swatch: "#52525b" },
  { value: "stone_warm", label: "Stone Warm", hint: "Warm stone", header: "bg-stone-600", eyebrow: "text-stone-200", cardRing: "border-stone-200", swatch: "#57534e" },
  { value: "charcoal_pro", label: "Charcoal Pro", hint: "Professional charcoal", header: "bg-neutral-800", eyebrow: "text-neutral-200", cardRing: "border-neutral-300", swatch: "#262626" },
  // Pinks
  { value: "pink_bright", label: "Pink Bright", hint: "Bright and friendly", header: "bg-pink-600", eyebrow: "text-pink-100", cardRing: "border-pink-200", swatch: "#db2777" },
  { value: "rose_gold", label: "Rose Gold", hint: "Elegant rose gold", header: "bg-gradient-to-r from-rose-500 to-pink-500", eyebrow: "text-pink-50", cardRing: "border-pink-200", swatch: "#ec4899" },
  { value: "hot_pink", label: "Hot Pink", hint: "Bold hot pink", header: "bg-pink-500", eyebrow: "text-pink-100", cardRing: "border-pink-200", swatch: "#ec4899" },
  // Gradients / Special
  { value: "ocean_sunset", label: "Ocean Sunset", hint: "Blue to orange gradient", header: "bg-gradient-to-r from-blue-600 to-orange-500", eyebrow: "text-blue-100", cardRing: "border-blue-200", swatch: "#3b82f6" },
  { value: "aurora", label: "Aurora", hint: "Green to blue aurora", header: "bg-gradient-to-r from-emerald-500 to-blue-600", eyebrow: "text-emerald-100", cardRing: "border-emerald-200", swatch: "#10b981" },
  { value: "cosmic", label: "Cosmic", hint: "Purple to pink cosmic", header: "bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-500", eyebrow: "text-purple-100", cardRing: "border-purple-200", swatch: "#8b5cf6" },
  { value: "fire", label: "Fire", hint: "Red to amber fire", header: "bg-gradient-to-r from-red-600 via-orange-500 to-amber-400", eyebrow: "text-orange-100", cardRing: "border-orange-200", swatch: "#ef4444" },
  { value: "ice", label: "Ice", hint: "Cool ice gradient", header: "bg-gradient-to-r from-cyan-500 to-blue-500", eyebrow: "text-cyan-100", cardRing: "border-cyan-200", swatch: "#06b6d4" },
  { value: "forest_mist", label: "Forest Mist", hint: "Green to teal mist", header: "bg-gradient-to-r from-green-700 to-teal-600", eyebrow: "text-green-100", cardRing: "border-green-200", swatch: "#0f766e" },
  { value: "berry", label: "Berry", hint: "Berry gradient", header: "bg-gradient-to-r from-pink-600 to-rose-600", eyebrow: "text-pink-100", cardRing: "border-pink-200", swatch: "#e11d48" },
  { value: "midnight_purple", label: "Midnight Purple", hint: "Dark purple", header: "bg-gradient-to-r from-slate-900 to-purple-900", eyebrow: "text-purple-200", cardRing: "border-purple-300", swatch: "#581c87" },
  { value: "ocean_deep", label: "Ocean Deep", hint: "Deep ocean gradient", header: "bg-gradient-to-r from-slate-900 to-blue-800", eyebrow: "text-blue-200", cardRing: "border-blue-300", swatch: "#1e40af" },
  { value: "emerald_night", label: "Emerald Night", hint: "Dark emerald", header: "bg-gradient-to-r from-slate-900 to-emerald-800", eyebrow: "text-emerald-200", cardRing: "border-emerald-300", swatch: "#065f46" },
  { value: "copper", label: "Copper", hint: "Warm copper", header: "bg-gradient-to-r from-amber-700 to-orange-600", eyebrow: "text-amber-100", cardRing: "border-amber-200", swatch: "#b45309" },
  { value: "royal_gold", label: "Royal Gold", hint: "Blue and gold", header: "bg-gradient-to-r from-blue-800 to-amber-500", eyebrow: "text-amber-100", cardRing: "border-amber-200", swatch: "#1e40af" },
  { value: "neon_lime", label: "Neon Lime", hint: "Vibrant lime", header: "bg-gradient-to-r from-lime-500 to-green-500", eyebrow: "text-lime-50", cardRing: "border-lime-200", swatch: "#84cc16" },
  { value: "electric_blue", label: "Electric Blue", hint: "Electric blue gradient", header: "bg-gradient-to-r from-blue-500 to-violet-500", eyebrow: "text-blue-100", cardRing: "border-blue-200", swatch: "#6366f1" },
  { value: "candy", label: "Candy", hint: "Playful candy", header: "bg-gradient-to-r from-pink-500 to-violet-500", eyebrow: "text-pink-100", cardRing: "border-pink-200", swatch: "#d946ef" },
  { value: "mango", label: "Mango", hint: "Mango gradient", header: "bg-gradient-to-r from-yellow-500 to-orange-500", eyebrow: "text-yellow-50", cardRing: "border-yellow-200", swatch: "#eab308" },
];

export const TYPE_OPTIONS: Array<{ value: PresetTypeKey; label: string; broadcastType: string; kind: "POPUP" | "BANNER" }> = [
  { value: "strict_lock", label: "Strict Lock — full-screen lock until acknowledged", broadcastType: "strict_lock", kind: "POPUP" },
  { value: "management_lock", label: "Management Lock — lock + private agent comments", broadcastType: "management_lock", kind: "POPUP" },
  { value: "dismissible_popup", label: "Dismissible Popup — modal with a Close button", broadcastType: "dismissible_popup", kind: "POPUP" },
  { value: "site_banner", label: "Site Banner — persistent strip on every page (tap opens modal)", broadcastType: "site_banner", kind: "BANNER" },
];

export const THEME_LABEL: Record<string, string> = Object.fromEntries(THEME_OPTIONS.map((o) => [o.value, o.label]));
export const TYPE_LABEL: Record<string, string> = Object.fromEntries(TYPE_OPTIONS.map((o) => [o.value, o.label]));

export function resolveTypeOption(value?: string | null) {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "toast_card" || v === "slide_in_notice") return TYPE_OPTIONS.find((o) => o.value === "dismissible_popup")!;
  if (v === "management_lock") return TYPE_OPTIONS.find((o) => o.value === "management_lock")!;
  if (v === "mandatory_lock_popup" || v === "strict_lock") return TYPE_OPTIONS.find((o) => o.value === "strict_lock")!;
  if (v === "top_banner" || v === "site_banner") return TYPE_OPTIONS.find((o) => o.value === "site_banner")!;
  return TYPE_OPTIONS.find((o) => o.value === v || o.broadcastType === v || o.label.toLowerCase() === v) ?? TYPE_OPTIONS.find((o) => o.value === "dismissible_popup")!;
}

export function getThemeOption(value?: string | null): ThemeOption {
  const v = (value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return THEME_OPTIONS.find((o) => o.value === v) ?? THEME_OPTIONS[0];
}

export function resolveThemeValue(value?: string | null): string {
  return getThemeOption(value).value;
}

export const LABEL_BADGE_OPTIONS = [
  "ANNOUNCEMENT",
  "UPDATE",
  "NEW FEATURE",
  "IMPORTANT ALERT",
  "URGENT ACTION",
  "REMINDER",
  "MAINTENANCE",
  "HOLIDAY NOTICE",
  "GREETING",
  "POLICY CHANGE",
  "COMPLIANCE & KYC",
  "TARGET & SLAB PUSH",
  "CONTEST & BONUS",
  "PAYOUT NOTICE",
  "TRAINING SESSION",
  "SPEED-TO-LEAD",
  "QA & HYGIENE",
  "WEEKEND PREP",
  "CELEBRATION",
  "SYSTEM NOTICE",
] as const;

export type LabelBadge = (typeof LABEL_BADGE_OPTIONS)[number];

export const BROADCAST_PRESETS: BroadcastPreset[] = [
  // Maintenance
  { key: "maint-scheduled", category: "Maintenance", title: "Scheduled Maintenance Tonight", body: "We’ll be performing scheduled maintenance tonight. Please save your work and log out before the maintenance window begins. Services will resume as soon as the update is complete.", theme: "amber_maintenance", type: "site_banner", kind: "BANNER", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "maint-complete", category: "Maintenance", title: "Maintenance Complete — You’re Good to Go", body: "The scheduled maintenance is complete and all systems are running normally. Thank you for your patience. Please refresh your page if you notice anything unusual.", theme: "emerald_celebration", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "maint-urgent", category: "Maintenance", title: "Urgent: Temporary Service Interruption", body: "We’re experiencing a temporary service interruption. Our team is actively working on it. Please avoid submitting duplicate records until this message is cleared.", theme: "rose_urgent", type: "strict_lock", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // Holiday
  { key: "holiday-office-closed", category: "Holiday", title: "Holiday Notice — Office Closed", body: "Our office will be closed for the upcoming holiday. Please wrap up your follow-ups today and schedule callbacks for the next working day. Happy holidays!", theme: "emerald_celebration", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "holiday-festival", category: "Holiday", title: "Festival Greetings from Auto Growth Systems", body: "Wishing you and your family a joyful festival filled with happiness and prosperity. Thank you for the energy you bring to the team every day!", theme: "emerald_celebration", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "holiday-shift", category: "Holiday", title: "Holiday Shift Timing Update", body: "Holiday shift timings have been updated. Please check your roster and be online at the revised reporting time. Reach out to your manager if you have a conflict.", theme: "amber_maintenance", type: "site_banner", kind: "BANNER", displayFormat: "TEXT", mode: "SINGLE" },

  // Greeting
  { key: "greet-morning", category: "Greeting", title: "Good Morning, Team — Let’s Win Today", body: "Good morning! Start your day by clearing yesterday’s callbacks, prioritizing hot leads, and logging every outcome. Small consistent actions create big results.", theme: "royal_blue", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "greet-welcome", category: "Greeting", title: "Welcome to Auto Growth Systems", body: "Welcome aboard! Your lead console, dialer, and profile are ready. Complete your KYC, review your assigned leads, and reach out to your manager for any help getting started.", theme: "teal_onboarding", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "greet-shoutout", category: "Greeting", title: "Team Shout-Out — Great Work!", body: "A big shout-out to the team for the effort this week. Your consistency is moving the numbers. Keep the momentum going and support each other on tough calls.", theme: "emerald_celebration", type: "toast_card", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // Target & Slab Push
  { key: "target-daily", category: "Target & Slab Push", title: "Daily Target Reminder", body: "Today’s focus: hit your call quota, move fresh leads to first touch, and close at least one pending follow-up. Log every outcome so your progress counts.", theme: "royal_blue", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "target-slab", category: "Target & Slab Push", title: "Weekly Target & Slab Milestone Push", body: "Weekly check-in: you are one tier away from the next slab. Six closes moves you to Silver Performer (15% commission plus a Rs 2,500 bonus and a 75-click quota). Review your CALLBACK and NO_RESPONSE tabs first — those convert fastest.", theme: "royal_blue", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "target-eod", category: "Target & Slab Push", title: "End-of-Day Push — Close the Loop", body: "We’re in the final stretch for today. Revisit your warm leads, confirm callbacks for tomorrow, and update every lead status before you log off.", theme: "indigo_drip", type: "slide_in_notice", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // KYC & Compliance
  { key: "kyc-pending", category: "KYC & Compliance", title: "KYC Documents Pending — Action Required", body: "Your KYC is incomplete. Please upload your Aadhaar, PAN, and bank details from your profile so payouts and approvals are not delayed. This is mandatory.", theme: "amber_maintenance", type: "strict_lock", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "kyc-verified", category: "KYC & Compliance", title: "KYC Verified Successfully", body: "Your KYC documents have been verified. You’re all set for payouts and full account access. Thank you for completing this on time.", theme: "emerald_celebration", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "compliance-policy", category: "KYC & Compliance", title: "Compliance Reminder — Follow the Approved Script", body: "Please follow the approved calling script and do not make unverified promises to leads. All calls and notes must be logged accurately in the CRM.", theme: "rose_urgent", type: "strict_lock", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // Speed-to-Lead
  { key: "speed-first-touch", category: "Speed-to-Lead", title: "Speed-to-Lead: First Touch Within 5 Minutes", body: "New leads convert best when contacted fast. Aim for first touch within 5 minutes of assignment. Call, then WhatsApp, then log the outcome.", theme: "royal_blue", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "speed-fresh-batch", category: "Speed-to-Lead", title: "Fresh Lead Batch Assigned", body: "A new batch of leads has been assigned to you. Prioritize fresh leads now and make your first touch while intent is high. Update statuses in real time.", theme: "teal_onboarding", type: "toast_card", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "speed-callback", category: "Speed-to-Lead", title: "Callback Due — Don’t Miss the Window", body: "You have callbacks due. Reaching out on time builds trust and improves conversions. Open your callbacks and complete them before the next batch.", theme: "amber_maintenance", type: "slide_in_notice", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // QA & Call Hygiene
  { key: "qa-hygiene", category: "QA & Call Hygiene", title: "Call Hygiene Reminder — Log Every Outcome", body: "Every call must end with a clear status, note, and next step. Accurate logging protects your commission and helps the team follow up correctly.", theme: "slate_minimal", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "qa-recording", category: "QA & Call Hygiene", title: "Quality Check — Calls Are Reviewed", body: "Reminder: calls and CRM activity are reviewed for quality and compliance. Be professional, confirm details, and never pressure a lead.", theme: "rose_urgent", type: "site_banner", kind: "BANNER", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "qa-disposition", category: "QA & Call Hygiene", title: "Disposition Accuracy Matters", body: "Please use the correct disposition for every lead. Wrong statuses create confusion and delay payouts. When in doubt, ask your team lead before saving.", theme: "indigo_drip", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // Payout & Commission
  { key: "payout-processed", category: "Payout & Commission", title: "Payout Processed — Check Your Wallet", body: "Your payout has been processed. Please check your wallet/bank details and report any discrepancy to support within 24 hours.", theme: "emerald_celebration", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "payout-cutoff", category: "Payout & Commission", title: "Payout Cutoff Reminder", body: "Payout cutoff is approaching. Make sure your approved deals are submitted and your KYC/bank details are correct to avoid delays.", theme: "amber_maintenance", type: "site_banner", kind: "BANNER", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "payout-commission", category: "Payout & Commission", title: "Commission Update — Keep Closing", body: "Your commissions are calculated based on approved conversions. Keep your pipeline clean, follow up on warm leads, and lock in more wins this cycle.", theme: "royal_blue", type: "toast_card", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // Weekend Prep
  { key: "weekend-wrap", category: "Weekend Prep", title: "Weekend Prep — Wrap Up Your Pipeline", body: "Before the weekend, clear pending callbacks, update lead statuses, and schedule Monday follow-ups. A clean pipeline means a fast start next week.", theme: "indigo_drip", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "weekend-roster", category: "Weekend Prep", title: "Weekend Roster & Coverage", body: "Weekend coverage is scheduled. Please confirm your slot and ensure handoffs are documented so no lead goes cold over the weekend.", theme: "slate_minimal", type: "site_banner", kind: "BANNER", displayFormat: "TEXT", mode: "SINGLE" },

  // Urgent Policy
  { key: "urgent-policy", category: "Urgent Policy", title: "Urgent Policy Update — Read & Acknowledge", body: "An important policy update has been issued. Please read it carefully and follow the new process immediately. Non-compliance may affect payouts and access.", theme: "rose_urgent", type: "strict_lock", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "urgent-security", category: "Urgent Policy", title: "Security Alert — Do Not Share Credentials", body: "Never share your login, OTP, or lead data outside approved systems. Report any suspicious activity to management immediately.", theme: "rose_urgent", type: "strict_lock", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },

  // Performance & Earnings (personalized placeholders)
  { key: "perf-day", category: "Performance & Earnings", title: "Your Daily Activity & Performance — {{day}}", body: "Hi {{user_name}}, here is your performance for {{day}}.\n\nActive time: {{active_time}}\nLeads touched: {{leads_touched}}\nStatus changes: {{status_changes}}\nDeals closed: {{deals_closed}}\nCalls made: {{calls_count}}\n\nKeep pushing — every quality touch moves your numbers forward.", theme: "royal_blue", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "perf-week", category: "Performance & Earnings", title: "Your Weekly Performance Summary", body: "Hi {{user_name}}, here is your performance for This Week.\n\nActive time: {{active_time}}\nLeads touched: {{leads_touched}}\nStatus changes: {{status_changes}}\nDeals closed: {{deals_closed}}\nCalls made: {{calls_count}}\n\nGreat consistency builds big results — review your callbacks and finish strong.", theme: "indigo_drip", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "perf-month", category: "Performance & Earnings", title: "Your Monthly Performance Summary", body: "Hi {{user_name}}, here is your performance for This Month.\n\nActive time: {{active_time}}\nLeads touched: {{leads_touched}}\nStatus changes: {{status_changes}}\nDeals closed: {{deals_closed}}\nCalls made: {{calls_count}}\n\nYour monthly effort is what drives your slab and payout growth.", theme: "slate_minimal", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "earn-day", category: "Performance & Earnings", title: "Your Earnings Summary — Today", body: "Hi {{user_name}}, here is your earnings snapshot.\n\nEarned today: {{earned_today}}\nEarned this week: {{earned_week}}\nEarned this month: {{earned_month}}\n\nKeep converting quality leads — every approved deal adds to your total.", theme: "emerald_celebration", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "earn-week", category: "Performance & Earnings", title: "Your Earnings Summary — This Week", body: "Hi {{user_name}}, here is your weekly earnings snapshot.\n\nEarned today: {{earned_today}}\nEarned this week: {{earned_week}}\nEarned this month: {{earned_month}}\n\nStrong week — push a few more closes to level up your slab.", theme: "emerald_celebration", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
  { key: "earn-month", category: "Performance & Earnings", title: "Your Earnings Summary — This Month", body: "Hi {{user_name}}, here is your monthly earnings snapshot.\n\nEarned today: {{earned_today}}\nEarned this week: {{earned_week}}\nEarned this month: {{earned_month}}\n\nYour month-to-date earnings reflect your approved conversions. Keep the momentum going!", theme: "royal_blue", type: "dismissible_popup", kind: "POPUP", displayFormat: "TEXT", mode: "SINGLE" },
];

export const BROADCAST_PRESET_CATEGORIES: PresetCategory[] = [
  "Maintenance",
  "Holiday",
  "Greeting",
  "Target & Slab Push",
  "KYC & Compliance",
  "Speed-to-Lead",
  "QA & Call Hygiene",
  "Payout & Commission",
  "Weekend Prep",
  "Urgent Policy",
  "Performance & Earnings",
];
