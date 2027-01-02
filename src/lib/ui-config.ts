/**
 * Admin-configurable UI settings (client-safe; no DB / Node imports).
 *
 *  - `digital_id_config`   → Digital ID Card & public verification behaviour
 *  - `top_ribbon_config`   → the site-wide Top Ribbon (Announcement Management)
 *  - `progress_bar_config` → the top browser load / progress bar
 *  - `toast_style_config`  → the toast / feedback presentation
 *
 * Every parser is tolerant: an empty / partial / unknown payload falls back to
 * the defaults field by field, so a stale value can never break the UI.
 */

/* ------------------------------------------------------------------ */
/* 1. Digital ID Card & verification                                  */
/* ------------------------------------------------------------------ */

export const DIGITAL_ID_FIELDS = [
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone Number" },
  { key: "perDayLimit", label: "Per Day Limit" },
  { key: "since", label: "Since" },
  { key: "role", label: "Role" },
  { key: "userId", label: "User ID" },
  { key: "qr", label: "QR Code" },
  { key: "avatar", label: "Avatar" },
  { key: "department", label: "Department" },
] as const;

export type DigitalIdFieldKey = (typeof DIGITAL_ID_FIELDS)[number]["key"];
export type DigitalIdFieldRule = { visible: boolean; masked: boolean };

export const DIGITAL_ID_THEMES = [
  { value: "executive_dark", label: "Executive Dark" },
  { value: "clean_slate", label: "Clean Slate" },
  { value: "emerald_pro", label: "Emerald Pro" },
  { value: "royal_indigo", label: "Royal Indigo" },
] as const;
export type DigitalIdTheme = (typeof DIGITAL_ID_THEMES)[number]["value"];

export type DigitalIdConfig = {
  theme: DigitalIdTheme;
  /** show the "Visit User Profile" slug button inside the card popup */
  showVisitProfile: boolean;
  /** default lookup mode hint shown on /verify-id */
  lookupMode: "email_or_user_id" | "email_only" | "user_id_only";
  fields: Record<DigitalIdFieldKey, DigitalIdFieldRule>;
};

export const DEFAULT_DIGITAL_ID_CONFIG: DigitalIdConfig = {
  theme: "royal_indigo",
  showVisitProfile: true,
  lookupMode: "email_or_user_id",
  fields: {
    email: { visible: true, masked: true },
    phone: { visible: true, masked: true },
    perDayLimit: { visible: true, masked: true },
    since: { visible: true, masked: true },
    role: { visible: true, masked: false },
    userId: { visible: true, masked: false },
    qr: { visible: true, masked: false },
    avatar: { visible: true, masked: false },
    department: { visible: true, masked: false },
  },
};

const isFieldKey = (v: unknown): v is DigitalIdFieldKey =>
  typeof v === "string" && DIGITAL_ID_FIELDS.some((f) => f.key === v);

export function isDigitalIdTheme(v: unknown): v is DigitalIdTheme {
  return typeof v === "string" && DIGITAL_ID_THEMES.some((t) => t.value === v);
}

export function parseDigitalIdConfig(raw: string | null | undefined): DigitalIdConfig {
  const out: DigitalIdConfig = {
    ...DEFAULT_DIGITAL_ID_CONFIG,
    fields: Object.fromEntries(
      DIGITAL_ID_FIELDS.map((f) => [f.key, { ...DEFAULT_DIGITAL_ID_CONFIG.fields[f.key] }]),
    ) as Record<DigitalIdFieldKey, DigitalIdFieldRule>,
  };
  if (!raw || !raw.trim()) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
  const rec = parsed as Record<string, unknown>;
  if (isDigitalIdTheme(rec.theme)) out.theme = rec.theme;
  if (typeof rec.showVisitProfile === "boolean") out.showVisitProfile = rec.showVisitProfile;
  // Tolerant lookupMode: accept common aliases written by other tooling.
  const lm = String(rec.lookupMode ?? "").trim().toLowerCase();
  if (["email_or_user_id", "email_or_id", "email_or_uid", "both", "any"].includes(lm)) out.lookupMode = "email_or_user_id";
  else if (["email_only", "email"].includes(lm)) out.lookupMode = "email_only";
  else if (["user_id_only", "user_id", "uid", "id"].includes(lm)) out.lookupMode = "user_id_only";
  if (rec.fields && typeof rec.fields === "object" && !Array.isArray(rec.fields)) {
    for (const [k, v] of Object.entries(rec.fields as Record<string, unknown>)) {
      if (!isFieldKey(k) || !v || typeof v !== "object") continue;
      const r = v as Record<string, unknown>;
      out.fields[k] = {
        visible: typeof r.visible === "boolean" ? r.visible : DEFAULT_DIGITAL_ID_CONFIG.fields[k].visible,
        masked: typeof r.masked === "boolean" ? r.masked : DEFAULT_DIGITAL_ID_CONFIG.fields[k].masked,
      };
    }
  }
  return out;
}

export function isValidDigitalIdConfig(raw: string): boolean {
  if (!raw || !raw.trim()) return true;
  if (raw.length > 6000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const rec = parsed as Record<string, unknown>;
  if (rec.theme !== undefined && !isDigitalIdTheme(rec.theme)) return false;
  if (rec.fields !== undefined) {
    if (!rec.fields || typeof rec.fields !== "object" || Array.isArray(rec.fields)) return false;
    for (const [k, v] of Object.entries(rec.fields as Record<string, unknown>)) {
      if (!isFieldKey(k) || !v || typeof v !== "object") return false;
      const r = v as Record<string, unknown>;
      if (typeof r.visible !== "boolean" || typeof r.masked !== "boolean") return false;
    }
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* 2. Top Ribbon                                                       */
/* ------------------------------------------------------------------ */

export type RibbonMode = "dismissible" | "sticky_peek";

export type TopRibbonConfig = {
  enabled: boolean;
  text: string;
  bg_color: string;
  text_color: string;
  mode: RibbonMode;
  link_label: string;
  link_url: string;
};

export const DEFAULT_RIBBON_CONFIG: TopRibbonConfig = {
  enabled: false,
  text: "Welcome to Auto Growth Systems — new release notes are available in About & Changelog.",
  bg_color: "#1d4ed8",
  text_color: "#ffffff",
  mode: "dismissible",
  link_label: "Read more",
  link_url: "/about",
};

const HEX = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;
const cleanText = (v: unknown, max: number, fallback: string) => {
  if (typeof v !== "string") return fallback;
  const t = v.trim();
  return t ? t.slice(0, max) : fallback;
};

export function parseRibbonConfig(raw: string | null | undefined): TopRibbonConfig {
  const d = { ...DEFAULT_RIBBON_CONFIG };
  if (!raw || !raw.trim()) return d;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return d;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return d;
  const r = parsed as Record<string, unknown>;
  return {
    enabled: r.enabled === true,
    text: cleanText(r.text, 300, d.text),
    bg_color: typeof r.bg_color === "string" && HEX.test(r.bg_color.trim()) ? r.bg_color.trim() : d.bg_color,
    text_color: typeof r.text_color === "string" && HEX.test(r.text_color.trim()) ? r.text_color.trim() : d.text_color,
    mode: r.mode === "sticky_peek" ? "sticky_peek" : "dismissible",
    link_label: cleanText(r.link_label, 60, d.link_label),
    link_url: cleanText(r.link_url, 300, d.link_url),
  };
}

export function isValidRibbonConfig(raw: string): boolean {
  if (!raw || !raw.trim()) return true;
  if (raw.length > 4000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const r = parsed as Record<string, unknown>;
  if (r.enabled !== undefined && typeof r.enabled !== "boolean") return false;
  if (r.text !== undefined && typeof r.text !== "string") return false;
  if (r.mode !== undefined && r.mode !== "dismissible" && r.mode !== "sticky_peek") return false;
  for (const k of ["bg_color", "text_color"]) {
    if (r[k] !== undefined && (typeof r[k] !== "string" || !HEX.test(String(r[k]).trim()))) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Shared gradient presets — used by the Ribbon, Progress Bar & the    */
/* Toast "Gradient Spectrums" group (50+ presets).                     */
/* ------------------------------------------------------------------ */

export type GradientPreset = { value: string; label: string; from: string; to: string; text: string };

const G = (value: string, label: string, from: string, to: string, text = "#ffffff"): GradientPreset => ({
  value,
  label,
  from,
  to,
  text,
});

export const GRADIENT_PRESETS: GradientPreset[] = [
  G("aurora", "Aurora", "#22d3ee", "#6366f1"),
  G("sunset_glow", "Sunset Glow", "#fb923c", "#db2777"),
  G("royal_indigo", "Royal Indigo", "#4338ca", "#7c3aed"),
  G("cyber_neon", "Cyber Neon", "#06b6d4", "#d946ef"),
  G("emerald_mint", "Emerald Mint", "#34d399", "#059669"),
  G("rose_gold", "Rose Gold", "#f9a8d4", "#f59e0b"),
  G("ocean_depth", "Ocean Depth", "#0c4a6e", "#0ea5e9"),
  G("solar_flare", "Solar Flare", "#fde047", "#ef4444"),
  G("violet_flux", "Violet Flux", "#a78bfa", "#4f46e5"),
  G("peach_coral", "Peach Coral", "#fdba74", "#fb7185"),
  G("berry_blast", "Berry Blast", "#ec4899", "#7e22ce"),
  G("lava_red", "Lava Red", "#f97316", "#b91c1c"),
  G("arctic_cyan", "Arctic Cyan", "#a5f3fc", "#0891b2"),
  G("gold_rush", "Gold Rush", "#fde68a", "#d97706"),
  G("midnight_iris", "Midnight Iris", "#1e1b4b", "#6d28d9"),
  G("matcha_mist", "Matcha Mist", "#bef264", "#15803d"),
  G("electric_lime", "Electric Lime", "#d9f99d", "#16a34a"),
  G("cotton_candy", "Cotton Candy", "#f9a8d4", "#93c5fd"),
  G("amber_dusk", "Amber Dusk", "#fbbf24", "#92400e"),
  G("sapphire_wave", "Sapphire Wave", "#1d4ed8", "#38bdf8"),
  G("crimson_edge", "Crimson Edge", "#e11d48", "#7f1d1d"),
  G("teal_pro", "Teal Pro", "#14b8a6", "#0f766e"),
  G("lavender_sky", "Lavender Sky", "#ddd6fe", "#7dd3fc"),
  G("forest_canopy", "Forest Canopy", "#166534", "#22c55e"),
  G("copper_wire", "Copper Wire", "#b45309", "#f59e0b"),
  G("ice_cyan", "Ice Cyan", "#67e8f9", "#0284c7"),
  G("galaxy", "Galaxy", "#312e81", "#c026d3"),
  G("mango_tango", "Mango Tango", "#fbbf24", "#f43f5e"),
  G("pacific", "Pacific", "#0e7490", "#1e3a8a"),
  G("watermelon", "Watermelon", "#4ade80", "#e11d48"),
  G("plum_night", "Plum Night", "#581c87", "#312e81"),
  G("orange_soda", "Orange Soda", "#fdba74", "#ea580c"),
  G("lagoon", "Lagoon", "#2dd4bf", "#1d4ed8"),
  G("flamingo", "Flamingo", "#fda4af", "#db2777"),
  G("deep_space", "Deep Space", "#020617", "#3b82f6"),
  G("honeycomb", "Honeycomb", "#fef08a", "#ca8a04", "#1c1917"),
  G("spring_bloom", "Spring Bloom", "#fbcfe8", "#34d399", "#0f172a"),
  G("steel_blue", "Steel Blue", "#64748b", "#1e293b"),
  G("candy_pop", "Candy Pop", "#f472b6", "#38bdf8"),
  G("ember", "Ember", "#b91c1c", "#f59e0b"),
  G("jade", "Jade", "#065f46", "#6ee7b7"),
  G("ultraviolet", "Ultraviolet", "#7c3aed", "#22d3ee"),
  G("apricot", "Apricot", "#fed7aa", "#fb923c", "#3b1d00"),
  G("sakura", "Sakura", "#fbcfe8", "#c084fc"),
  G("north_sea", "North Sea", "#0f172a", "#0ea5e9"),
  G("lime_sherbet", "Lime Sherbet", "#ecfccb", "#84cc16", "#1a2e05"),
  G("royal_gold", "Royal Gold", "#4c1d95", "#fbbf24"),
  G("bubblegum", "Bubblegum", "#f472b6", "#a855f7"),
  G("monsoon", "Monsoon", "#1e293b", "#64748b"),
  G("tangerine", "Tangerine", "#fb923c", "#facc15", "#3b1d00"),
  G("sea_glass", "Sea Glass", "#99f6e4", "#60a5fa"),
  G("dragonfruit", "Dragonfruit", "#c026d3", "#f43f5e"),
  G("slate_aurora", "Slate Aurora", "#0f172a", "#22d3ee"),
  G("sunrise", "Sunrise", "#fde68a", "#fb7185", "#422006"),
  G("cobalt_sky", "Cobalt Sky", "#1e40af", "#60a5fa"),
  G("wisteria", "Wisteria", "#c4b5fd", "#818cf8"),
];

const GRADIENT_BY_VALUE = new Map(GRADIENT_PRESETS.map((g) => [g.value, g]));

/** Look up one of the 50+ gradient presets (returns null for unknown ids). */
export function gradientPreset(value: string | null | undefined): GradientPreset | null {
  return GRADIENT_BY_VALUE.get(String(value ?? "").trim()) ?? null;
}

/* ------------------------------------------------------------------ */
/* 3. Progress bar — 52 themes in 5 groups + custom colours           */
/* ------------------------------------------------------------------ */

export type ProgressGroup = "Gradients" | "Solid & Executive" | "Animated & Effects" | "Glass & Minimal" | "Spectrum Gradients";

export type ProgressThemeSpec = {
  value: string;
  label: string;
  group: ProgressGroup;
  /** CSS `background` for the bar fill (a gradient or a solid colour). */
  fill: string;
  /** Colour used for the glow (null = no glow by default). */
  glow?: string;
  /** Animated effect rendered on top of the fill. */
  effect?: "striped" | "shimmer" | "pulse" | "tracer" | "segmented" | "dot" | "glitch" | "chrome" | null;
  /** CSS `background` for the track (defaults to transparent). */
  track?: string;
  /** Thin themes hide the glow even when one is configured. */
  thin?: boolean;
};

const P = (
  value: string,
  label: string,
  group: ProgressGroup,
  fill: string,
  extra: Partial<ProgressThemeSpec> = {},
): ProgressThemeSpec => ({ value, label, group, fill, ...extra });

/** The 16 extra spectrum themes appended to the original 36 (total 52). */
const SPECTRUM_PROGRESS: ProgressThemeSpec[] = [
  G("galaxy", "Galaxy", "#312e81", "#c026d3"),
  G("mango_tango", "Mango Tango", "#fbbf24", "#f43f5e"),
  G("pacific", "Pacific", "#0e7490", "#1e3a8a"),
  G("watermelon", "Watermelon", "#4ade80", "#e11d48"),
  G("plum_night", "Plum Night", "#581c87", "#312e81"),
  G("orange_soda", "Orange Soda", "#fdba74", "#ea580c"),
  G("lagoon", "Lagoon", "#2dd4bf", "#1d4ed8"),
  G("flamingo", "Flamingo", "#fda4af", "#db2777"),
  G("deep_space", "Deep Space", "#020617", "#3b82f6"),
  G("candy_pop", "Candy Pop", "#f472b6", "#38bdf8"),
  G("ember", "Ember", "#b91c1c", "#f59e0b"),
  G("jade", "Jade", "#065f46", "#6ee7b7"),
  G("ultraviolet", "Ultraviolet", "#7c3aed", "#22d3ee"),
  G("sakura", "Sakura", "#fbcfe8", "#c084fc"),
  G("dragonfruit", "Dragonfruit", "#c026d3", "#f43f5e"),
  G("sunrise", "Sunrise", "#fde68a", "#fb7185"),
].map((g) => P(`grad_${g.value}`, g.label, "Spectrum Gradients", `linear-gradient(90deg,${g.from},${g.to})`, { glow: g.to }));

export const PROGRESS_THEMES: ProgressThemeSpec[] = [
  /* ---- Gradients (1–10) ---- */
  P("aurora_beam", "Aurora Beam", "Gradients", "linear-gradient(90deg,#22d3ee,#3b82f6,#6366f1)", { glow: "#3b82f6" }),
  P("sunset_pulse", "Sunset Pulse", "Gradients", "linear-gradient(90deg,#fb923c,#f43f5e,#a855f7)", { glow: "#f43f5e" }),
  P("ocean_horizon", "Ocean Horizon", "Gradients", "linear-gradient(90deg,#0ea5e9,#0d9488,#22d3ee)", { glow: "#0ea5e9" }),
  P("neon_synth", "Neon Synth", "Gradients", "linear-gradient(90deg,#d946ef,#8b5cf6,#22d3ee)", { glow: "#d946ef" }),
  P("rose_gold", "Rose Gold", "Gradients", "linear-gradient(90deg,#f9a8d4,#f59e0b,#fda4af)", { glow: "#f59e0b" }),
  P("emerald_mint", "Emerald Mint", "Gradients", "linear-gradient(90deg,#34d399,#10b981,#a7f3d0)", { glow: "#10b981" }),
  P("violet_flux", "Violet Flux", "Gradients", "linear-gradient(90deg,#a78bfa,#7c3aed,#4f46e5)", { glow: "#7c3aed" }),
  P("solar_flare", "Solar Flare", "Gradients", "linear-gradient(90deg,#fde047,#f97316,#ef4444)", { glow: "#f97316" }),
  P("cyber_lime", "Cyber Lime", "Gradients", "linear-gradient(90deg,#a3e635,#22c55e,#14b8a6)", { glow: "#a3e635" }),
  P("berry_crush", "Berry Crush", "Gradients", "linear-gradient(90deg,#ec4899,#be185d,#7e22ce)", { glow: "#ec4899" }),

  /* ---- Solid & Executive (11–18) ---- */
  P("royal_indigo", "Royal Indigo", "Solid & Executive", "linear-gradient(90deg,#4338ca,#4338ca)", { glow: "#4338ca" }),
  P("crisp_cobalt", "Crisp Cobalt", "Solid & Executive", "linear-gradient(90deg,#2563eb,#2563eb)", { glow: "#2563eb" }),
  P("midnight_slate", "Midnight Slate", "Solid & Executive", "linear-gradient(90deg,#0f172a,#1e293b)"),
  P("ruby_alert", "Ruby Alert", "Solid & Executive", "linear-gradient(90deg,#dc2626,#b91c1c)", { glow: "#dc2626" }),
  P("amber_gold", "Amber Gold", "Solid & Executive", "linear-gradient(90deg,#f59e0b,#d97706)", { glow: "#f59e0b" }),
  P("teal_pro", "Teal Pro", "Solid & Executive", "linear-gradient(90deg,#0d9488,#0f766e)", { glow: "#0d9488" }),
  P("graphite_mono", "Graphite Mono", "Solid & Executive", "linear-gradient(90deg,#374151,#111827)"),
  P("crimson_edge", "Crimson Edge", "Solid & Executive", "linear-gradient(90deg,#e11d48,#9f1239)", { glow: "#e11d48" }),

  /* ---- Animated & Effects (19–27) ---- */
  P("segmented_steps", "Segmented Steps", "Animated & Effects", "linear-gradient(90deg,#2563eb,#60a5fa)", { effect: "segmented" }),
  P("striped_barber", "Striped Barber", "Animated & Effects", "linear-gradient(90deg,#0ea5e9,#6366f1)", { effect: "striped" }),
  P("shimmer_glow", "Shimmer Glow", "Animated & Effects", "linear-gradient(90deg,#fbbf24,#f59e0b,#fbbf24)", { glow: "#fbbf24", effect: "shimmer" }),
  P("laser_tracer", "Laser Tracer", "Animated & Effects", "linear-gradient(90deg,#22d3ee,#a5f3fc,#22d3ee)", { glow: "#22d3ee", effect: "tracer" }),
  P("comet_tail", "Comet Tail", "Animated & Effects", "linear-gradient(90deg,#6366f1,#c7d2fe)", { glow: "#818cf8", effect: "shimmer" }),
  P("dual_wave", "Dual-Wave", "Animated & Effects", "linear-gradient(90deg,#2dd4bf,#0ea5e9,#8b5cf6,#0ea5e9,#2dd4bf)", { glow: "#0ea5e9", effect: "tracer" }),
  P("pulse_dot", "Pulse Dot", "Animated & Effects", "linear-gradient(90deg,#f43f5e,#fb7185)", { glow: "#f43f5e", effect: "pulse" }),
  P("glitch_bar", "Glitch Bar", "Animated & Effects", "linear-gradient(90deg,#f0abfc,#22d3ee,#f0abfc)", { glow: "#e879f9", effect: "glitch" }),
  P("chrome_sheen", "Chrome Sheen", "Animated & Effects", "linear-gradient(90deg,#94a3b8,#e2e8f0,#94a3b8)", { effect: "chrome" }),

  /* ---- Glass & Minimal (28–36) ---- */
  P("frost_glass", "Frost Glass", "Glass & Minimal", "linear-gradient(90deg,rgba(148,163,184,0.55),rgba(226,232,240,0.85))", { track: "rgba(148,163,184,0.18)", effect: "shimmer" }),
  P("hairline_ultra", "Hairline Ultra", "Glass & Minimal", "linear-gradient(90deg,#111827,#111827)", { thin: true }),
  P("soft_pastel", "Soft Pastel", "Glass & Minimal", "linear-gradient(90deg,#c4b5fd,#fbcfe8,#bae6fd)", { thin: true }),
  P("neon_shadow", "Neon Shadow", "Glass & Minimal", "linear-gradient(90deg,#e879f9,#c026d3)", { glow: "#e879f9" }),
  P("carbon_rail", "Carbon Rail", "Glass & Minimal", "linear-gradient(90deg,#1f2937,#4b5563)", { track: "rgba(31,41,55,0.12)" }),
  P("cotton_candy", "Cotton Candy", "Glass & Minimal", "linear-gradient(90deg,#f9a8d4,#c4b5fd,#93c5fd)", { thin: true }),
  P("forest_canopy", "Forest Canopy", "Glass & Minimal", "linear-gradient(90deg,#166534,#22c55e)", { track: "rgba(22,101,52,0.12)" }),
  P("copper_wire", "Copper Wire", "Glass & Minimal", "linear-gradient(90deg,#b45309,#f59e0b,#b45309)", { thin: true }),
  P("ice_cyan", "Ice Cyan", "Glass & Minimal", "linear-gradient(90deg,#a5f3fc,#22d3ee)", { glow: "#67e8f9", thin: true }),

  /* ---- Spectrum Gradients (37–52) — generated from the 50+ presets ---- */
  ...SPECTRUM_PROGRESS,
];

/** Legacy ids that were stored before the catalogue grew. */
const PROGRESS_THEME_ALIASES: Record<string, string> = {
  gradient_beam: "aurora_beam",
  solid_brand: "crisp_cobalt",
  neon_pulse: "neon_shadow",
  minimal_slim: "hairline_ultra",
  segmented: "segmented_steps",
};

export type ProgressTheme = string;

export const PROGRESS_GROUPS: ProgressGroup[] = [
  "Gradients",
  "Solid & Executive",
  "Animated & Effects",
  "Glass & Minimal",
  "Spectrum Gradients",
];

export const PROGRESS_SIZES = [
  { value: 2, label: "2px" },
  { value: 3, label: "3px" },
  { value: 4, label: "4px" },
  { value: 5, label: "5px" },
  { value: 6, label: "6px" },
  { value: 8, label: "8px" },
] as const;

export type ProgressBarConfig = {
  enabled: boolean;
  theme: ProgressTheme;
  /** 2 … 8 px */
  height: number;
  /** Custom colours (empty string = use the theme's own colours). */
  primary: string;
  secondary: string;
  track: string;
  /** Glow intensity 0–100 (0 = no glow). */
  glow: number;
  /** Keep the bar visible at 100% after a refresh completes. */
  holdCompleted: boolean;
};

export const DEFAULT_PROGRESS_CONFIG: ProgressBarConfig = {
  enabled: true,
  theme: "aurora_beam",
  height: 3,
  primary: "",
  secondary: "",
  track: "",
  glow: 45,
  holdCompleted: true,
};

export function resolveProgressTheme(value: unknown): ProgressThemeSpec {
  const raw = String(value ?? "").trim();
  const mapped = PROGRESS_THEME_ALIASES[raw] ?? raw;
  return PROGRESS_THEMES.find((t) => t.value === mapped) ?? PROGRESS_THEMES[0]!;
}

export const isProgressTheme = (v: unknown): boolean => {
  const raw = String(v ?? "").trim();
  return PROGRESS_THEMES.some((t) => t.value === raw) || Object.prototype.hasOwnProperty.call(PROGRESS_THEME_ALIASES, raw);
};

/** Compatibility helper — a class for the animated effect (or empty). */
export function progressFillClass(theme: string): string {
  return effectClass(resolveProgressTheme(theme).effect);
}

function effectClass(effect: ProgressThemeSpec["effect"]): string {
  switch (effect) {
    case "striped":
      return "ags-prog-striped";
    case "shimmer":
      return "ags-prog-shimmer";
    case "pulse":
      return "ags-prog-pulse";
    case "tracer":
      return "ags-prog-tracer";
    case "segmented":
      return "ags-prog-segmented";
    case "dot":
      return "ags-prog-pulse";
    case "glitch":
      return "ags-prog-glitch";
    case "chrome":
      return "ags-prog-shimmer";
    default:
      return "";
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const h = String(hex ?? "").trim();
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(h);
  if (!m) return `rgba(59,130,246,${alpha})`;
  const v = m[1]!.length === 3 ? m[1]!.split("").map((c) => c + c).join("") : m[1]!;
  const r = parseInt(v.slice(0, 2), 16);
  const g = parseInt(v.slice(2, 4), 16);
  const bl = parseInt(v.slice(4, 6), 16);
  return `rgba(${r},${g},${bl},${alpha})`;
}

/** Everything the bar needs: fill background, track background, glow + effect. */
export function progressBarVisuals(cfg: ProgressBarConfig): {
  fill: string;
  track: string;
  height: number;
  effectClass: string;
  filter?: string;
  opacity?: number;
} {
  const theme = resolveProgressTheme(cfg.theme);
  const primary = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(cfg.primary) ? cfg.primary : "";
  const secondary = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(cfg.secondary) ? cfg.secondary : "";
  const track = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(cfg.track) ? cfg.track : (theme.track ?? "transparent");

  // A custom primary colour always wins; a secondary adds a gradient.
  const fill = primary
    ? secondary
      ? `linear-gradient(90deg, ${primary}, ${secondary})`
      : `linear-gradient(90deg, ${primary}, ${primary})`
    : theme.fill;

  const glowColor = primary || theme.glow || "";
  const glowStrength = Math.max(0, Math.min(100, Number(cfg.glow) || 0));
  const glow = glowColor && glowStrength > 0 && !theme.thin
    ? `drop-shadow(0 0 ${Math.round(glowStrength / 12)}px ${hexToRgba(glowColor, Math.min(0.9, glowStrength / 100))})`
    : undefined;

  const isGlass = /rgba\(/.test(fill);
  return {
    fill,
    track,
    height: Math.max(2, Math.min(8, Math.round(Number(cfg.height) || 3))),
    effectClass: effectClass(theme.effect),
    filter: glow,
    opacity: isGlass ? 0.95 : 1,
  };
}

export function parseProgressConfig(raw: string | null | undefined): ProgressBarConfig {
  const d = { ...DEFAULT_PROGRESS_CONFIG };
  if (!raw || !raw.trim()) return d;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return d;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return d;
  const r = parsed as Record<string, unknown>;
  const SIZE_ALIAS: Record<string, number> = { thin: 2, slim: 2, standard: 3, normal: 3, default: 3, bold: 5, thick: 5, chunky: 6, xl: 8 };
  const rawSize = typeof r.size === "string" ? SIZE_ALIAS[r.size.trim().toLowerCase()] : undefined;
  const h = Math.round(Number(r.height ?? rawSize));
  const themeSpec = resolveProgressTheme(r.theme);
  const glow = Number(r.glow);
  const color = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v.trim()) ? v.trim() : "");
  return {
    enabled: r.enabled !== false,
    theme: themeSpec.value,
    height: Number.isFinite(h) && h >= 2 && h <= 8 ? h : d.height,
    primary: color(r.primary),
    secondary: color(r.secondary),
    track: color(r.track),
    glow: Number.isFinite(glow) && glow >= 0 && glow <= 100 ? Math.round(glow) : d.glow,
    holdCompleted: r.holdCompleted !== false,
  };
}

export function isValidProgressConfig(raw: string): boolean {
  if (!raw || !raw.trim()) return true;
  if (raw.length > 3000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const r = parsed as Record<string, unknown>;
  if (r.enabled !== undefined && typeof r.enabled !== "boolean") return false;
  if (r.theme !== undefined && !isProgressTheme(r.theme)) return false;
  if (r.height !== undefined) {
    const h = Number(r.height);
    if (!Number.isFinite(h) || h < 2 || h > 8) return false;
  }
  if (r.holdCompleted !== undefined && typeof r.holdCompleted !== "boolean") return false;
  for (const k of ["primary", "secondary", "track"]) {
    if (r[k] !== undefined && r[k] !== "" && (typeof r[k] !== "string" || !HEX.test(String(r[k]).trim()))) return false;
  }
  if (r.glow !== undefined) {
    const g = Number(r.glow);
    if (!Number.isFinite(g) || g < 0 || g > 100) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* 4. Toast / feedback style — 90+ themes (incl. 55 gradient ones) in  */
/*    6 groups, 9 positions and PER-DEVICE overrides                   */
/* ------------------------------------------------------------------ */

export type ToastGroup =
  | "Glass & Floating"
  | "Pills & Chips"
  | "Cards & Ribbons"
  | "Console & Retro"
  | "Editorial & Pastel"
  | "Gradient Spectrums";

export type ToastThemeSpec = {
  value: string;
  label: string;
  group: ToastGroup;
  /** Base CSS for the toast surface. */
  background: string;
  color: string;
  border: string;
  radius: string;
  shadow: string;
  accent?: string;
  blur?: string;
  /** Optional accent bar position. */
  bar?: "left" | "top" | "none";
  titleColor?: string;
  descColor?: string;
  mono?: boolean;
  /** true for the gradient-spectrum themes (used for the swatch preview) */
  gradient?: { from: string; to: string };
};

const T = (
  value: string,
  label: string,
  group: ToastGroup,
  spec: Omit<ToastThemeSpec, "value" | "label" | "group">,
): ToastThemeSpec => ({ value, label, group, ...spec });

const SHADOW_LG = "0 16px 40px -16px rgba(15,23,42,0.35)";
const SHADOW_MD = "0 8px 24px -12px rgba(15,23,42,0.28)";

/** 55 gradient themes built from the shared gradient presets. */
const GRADIENT_TOAST_THEMES: ToastThemeSpec[] = GRADIENT_PRESETS.map((g) =>
  T(`grad_${g.value}`, g.label, "Gradient Spectrums", {
    background: `linear-gradient(90deg, ${g.from}, ${g.to})`,
    color: g.text,
    border: "transparent",
    radius: "16px",
    shadow: SHADOW_LG,
    descColor: g.text,
    bar: "none",
    gradient: { from: g.from, to: g.to },
  }),
);

export const TOAST_THEMES: ToastThemeSpec[] = [
  /* ---- Glass & Floating (1–8) ---- */
  T("frosted_glass", "Frosted Glass", "Glass & Floating", { background: "rgba(255,255,255,0.82)", color: "#0f172a", border: "rgba(255,255,255,0.75)", radius: "16px", shadow: SHADOW_LG, blur: "blur(16px)", descColor: "#475569" }),
  T("dark_blur", "Dark Blur", "Glass & Floating", { background: "rgba(15,23,42,0.82)", color: "#e2e8f0", border: "rgba(148,163,184,0.35)", radius: "16px", shadow: SHADOW_LG, blur: "blur(16px)", descColor: "#94a3b8" }),
  T("pearl_mist", "Pearl Mist", "Glass & Floating", { background: "linear-gradient(135deg,rgba(255,255,255,0.92),rgba(241,245,249,0.9))", color: "#1e293b", border: "rgba(226,232,240,0.9)", radius: "18px", shadow: SHADOW_MD, blur: "blur(12px)", descColor: "#64748b" }),
  T("prism_edge", "Prism Edge", "Glass & Floating", { background: "rgba(255,255,255,0.86)", color: "#0f172a", border: "transparent", radius: "16px", shadow: SHADOW_MD, blur: "blur(14px)", accent: "linear-gradient(90deg,#22d3ee,#a855f7,#f59e0b)", bar: "top", descColor: "#475569" }),
  T("smoked_card", "Smoked Card", "Glass & Floating", { background: "rgba(30,41,59,0.9)", color: "#f1f5f9", border: "rgba(71,85,105,0.6)", radius: "14px", shadow: SHADOW_LG, blur: "blur(10px)", descColor: "#94a3b8" }),
  T("sky_glass", "Sky Glass", "Glass & Floating", { background: "rgba(224,242,254,0.9)", color: "#0c4a6e", border: "rgba(125,211,252,0.8)", radius: "16px", shadow: SHADOW_MD, blur: "blur(14px)", descColor: "#0369a1" }),
  T("mint_glass", "Mint Glass", "Glass & Floating", { background: "rgba(209,250,229,0.9)", color: "#064e3b", border: "rgba(110,231,183,0.8)", radius: "16px", shadow: SHADOW_MD, blur: "blur(14px)", descColor: "#047857" }),
  T("rose_glass", "Rose Glass", "Glass & Floating", { background: "rgba(255,228,230,0.92)", color: "#881337", border: "rgba(253,164,175,0.85)", radius: "16px", shadow: SHADOW_MD, blur: "blur(14px)", descColor: "#be123c" }),

  /* ---- Pills & Chips (9–16) ---- */
  T("crisp_pill", "Crisp Pill", "Pills & Chips", { background: "#ffffff", color: "#0f172a", border: "#e2e8f0", radius: "999px", shadow: SHADOW_MD, descColor: "#64748b" }),
  T("neon_pill", "Neon Pill", "Pills & Chips", { background: "#0b1220", color: "#a5f3fc", border: "rgba(34,211,238,0.6)", radius: "999px", shadow: "0 0 22px -4px rgba(34,211,238,0.65)", descColor: "#67e8f9" }),
  T("soft_pill", "Soft Pill", "Pills & Chips", { background: "#f1f5f9", color: "#334155", border: "#e2e8f0", radius: "999px", shadow: "none", descColor: "#64748b" }),
  T("outline_pill", "Outline Pill", "Pills & Chips", { background: "transparent", color: "#0f172a", border: "#0f172a", radius: "999px", shadow: "none", descColor: "#475569" }),
  T("shadow_pill", "Shadow Pill", "Pills & Chips", { background: "#ffffff", color: "#0f172a", border: "transparent", radius: "999px", shadow: "0 18px 40px -12px rgba(15,23,42,0.45)", descColor: "#64748b" }),
  T("gradient_pill", "Gradient Pill", "Pills & Chips", { background: "linear-gradient(90deg,#6366f1,#ec4899)", color: "#ffffff", border: "transparent", radius: "999px", shadow: SHADOW_MD, descColor: "rgba(255,255,255,0.85)" }),
  T("dual_tone_pill", "Dual-Tone Pill", "Pills & Chips", { background: "#ffffff", color: "#0f172a", border: "#e2e8f0", radius: "999px", shadow: SHADOW_MD, accent: "#2563eb", bar: "left", descColor: "#64748b" }),
  T("compact_pill", "Compact Pill", "Pills & Chips", { background: "#111827", color: "#f9fafb", border: "transparent", radius: "999px", shadow: SHADOW_MD, descColor: "#9ca3af" }),

  /* ---- Cards & Ribbons (17–25) ---- */
  T("left_accent_card", "Left Accent Card", "Cards & Ribbons", { background: "#ffffff", color: "#0f172a", border: "#e2e8f0", radius: "12px", shadow: SHADOW_MD, accent: "#2563eb", bar: "left", descColor: "#64748b" }),
  T("top_bar_card", "Top Bar Card", "Cards & Ribbons", { background: "#ffffff", color: "#0f172a", border: "#e2e8f0", radius: "12px", shadow: SHADOW_MD, accent: "#10b981", bar: "top", descColor: "#64748b" }),
  T("elevated_sheet", "Elevated Sheet", "Cards & Ribbons", { background: "#ffffff", color: "#0f172a", border: "transparent", radius: "16px", shadow: "0 24px 60px -18px rgba(15,23,42,0.5)", descColor: "#64748b" }),
  T("bento_toast", "Bento Toast", "Cards & Ribbons", { background: "#f8fafc", color: "#0f172a", border: "#e2e8f0", radius: "22px", shadow: SHADOW_MD, descColor: "#64748b" }),
  T("ticket_strip", "Ticket Strip", "Cards & Ribbons", { background: "#ffffff", color: "#0f172a", border: "#cbd5e1", radius: "6px", shadow: "none", accent: "#f59e0b", bar: "left", descColor: "#475569" }),
  T("timeline_toast", "Timeline Toast", "Cards & Ribbons", { background: "#ffffff", color: "#0f172a", border: "#e2e8f0", radius: "10px", shadow: SHADOW_MD, accent: "#8b5cf6", bar: "left", descColor: "#64748b" }),
  T("floating_dock", "Floating Dock", "Cards & Ribbons", { background: "rgba(17,24,39,0.94)", color: "#f8fafc", border: "rgba(148,163,184,0.3)", radius: "18px", shadow: SHADOW_LG, descColor: "#94a3b8" }),
  T("bordered_box", "Bordered Box", "Cards & Ribbons", { background: "#ffffff", color: "#0f172a", border: "#94a3b8", radius: "4px", shadow: "none", descColor: "#64748b" }),
  T("split_badge", "Split Badge", "Cards & Ribbons", { background: "#ffffff", color: "#0f172a", border: "#e2e8f0", radius: "12px", shadow: SHADOW_MD, accent: "#ef4444", bar: "left", descColor: "#64748b" }),

  /* ---- Console & Retro (26–33) ---- */
  T("terminal_dark", "Terminal Dark", "Console & Retro", { background: "#0b1120", color: "#e2e8f0", border: "#1e293b", radius: "10px", shadow: SHADOW_LG, descColor: "#94a3b8", mono: true }),
  T("matrix_glow", "Matrix Glow", "Console & Retro", { background: "#03130a", color: "#86efac", border: "rgba(34,197,94,0.5)", radius: "8px", shadow: "0 0 22px -6px rgba(34,197,94,0.7)", descColor: "#4ade80", mono: true }),
  T("amber_crt", "Amber CRT", "Console & Retro", { background: "#1c1206", color: "#fcd34d", border: "rgba(245,158,11,0.5)", radius: "8px", shadow: "0 0 20px -6px rgba(245,158,11,0.6)", descColor: "#fbbf24", mono: true }),
  T("blueprint_grid", "Blueprint Grid", "Console & Retro", { background: "#0b2545", color: "#bfdbfe", border: "rgba(96,165,250,0.5)", radius: "6px", shadow: SHADOW_MD, descColor: "#93c5fd", mono: true }),
  T("dev_log", "Dev Log", "Console & Retro", { background: "#111827", color: "#d1d5db", border: "#374151", radius: "6px", shadow: SHADOW_MD, accent: "#22d3ee", bar: "left", descColor: "#9ca3af", mono: true }),
  T("mono_slate", "Mono Slate", "Console & Retro", { background: "#1e293b", color: "#cbd5e1", border: "#334155", radius: "10px", shadow: SHADOW_MD, descColor: "#94a3b8" }),
  T("radar_alert", "Radar Alert", "Console & Retro", { background: "#111827", color: "#fca5a5", border: "rgba(239,68,68,0.55)", radius: "8px", shadow: "0 0 20px -6px rgba(239,68,68,0.65)", descColor: "#f87171", mono: true }),
  T("cyber_hud", "Cyber HUD", "Console & Retro", { background: "rgba(8,47,73,0.95)", color: "#a5f3fc", border: "rgba(34,211,238,0.6)", radius: "4px", shadow: "0 0 24px -6px rgba(34,211,238,0.6)", descColor: "#67e8f9", mono: true }),

  /* ---- Editorial & Pastel (34–40) ---- */
  T("notion_clean", "Notion Clean", "Editorial & Pastel", { background: "#ffffff", color: "#1f2937", border: "#e5e7eb", radius: "8px", shadow: "0 2px 6px rgba(15,23,42,0.08)", descColor: "#6b7280" }),
  T("warm_paper", "Warm Paper", "Editorial & Pastel", { background: "#fdf6ec", color: "#432818", border: "#e7d7c1", radius: "10px", shadow: "0 6px 18px -10px rgba(67,40,24,0.4)", descColor: "#7f5539" }),
  T("lavender_soft", "Lavender Soft", "Editorial & Pastel", { background: "#f3f0ff", color: "#3730a3", border: "#ddd6fe", radius: "16px", shadow: "0 6px 18px -12px rgba(76,29,149,0.35)", descColor: "#6366f1" }),
  T("matcha_calm", "Matcha Calm", "Editorial & Pastel", { background: "#eef7ee", color: "#14532d", border: "#cde7cf", radius: "14px", shadow: "0 6px 18px -12px rgba(20,83,45,0.3)", descColor: "#3f6212" }),
  T("peach_cream", "Peach Cream", "Editorial & Pastel", { background: "#fff1e6", color: "#7c2d12", border: "#fed7aa", radius: "14px", shadow: "0 6px 18px -12px rgba(124,45,18,0.3)", descColor: "#c2410c" }),
  T("coral_pop", "Coral Pop", "Editorial & Pastel", { background: "#fff0ef", color: "#9f1239", border: "#fecdd3", radius: "16px", shadow: SHADOW_MD, accent: "#fb7185", bar: "left", descColor: "#be123c" }),
  T("sapphire_pro", "Sapphire Pro", "Editorial & Pastel", { background: "#eff6ff", color: "#1e3a8a", border: "#bfdbfe", radius: "12px", shadow: SHADOW_MD, accent: "#2563eb", bar: "left", descColor: "#1d4ed8" }),

  /* ---- Gradient Spectrums (41–95) — 55 gradient themes ---- */
  ...GRADIENT_TOAST_THEMES,
];

/** Legacy ids stored before the catalogue grew. */
const TOAST_THEME_ALIASES: Record<string, string> = {
  glass_floating: "frosted_glass",
  side_accent: "left_accent_card",
  dark_console: "terminal_dark",
  soft_pastel: "lavender_soft",
  minimal_bordered: "bordered_box",
};

export type ToastTheme = string;

export const TOAST_GROUPS: ToastGroup[] = [
  "Glass & Floating",
  "Pills & Chips",
  "Cards & Ribbons",
  "Console & Retro",
  "Editorial & Pastel",
  "Gradient Spectrums",
];

/** Full 3×3 placement grid, including the Middle row. */
export const TOAST_POSITIONS = [
  { value: "top-left", label: "Top Left" },
  { value: "top-center", label: "Top Center" },
  { value: "top-right", label: "Top Right" },
  { value: "middle-left", label: "Middle Left" },
  { value: "middle-center", label: "Middle Center" },
  { value: "middle-right", label: "Middle Right" },
  { value: "bottom-left", label: "Bottom Left" },
  { value: "bottom-center", label: "Bottom Center" },
  { value: "bottom-right", label: "Bottom Right" },
] as const;
export type ToastPosition = (typeof TOAST_POSITIONS)[number]["value"];

/** Sonner only knows top/bottom — the middle row is positioned with our CSS. */
export function sonnerPositionFor(position: ToastPosition): "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right" {
  switch (position) {
    case "top-left":
      return "top-left";
    case "top-center":
      return "top-center";
    case "top-right":
      return "top-right";
    case "middle-left":
      return "top-left";
    case "middle-center":
      return "top-center";
    case "middle-right":
      return "top-right";
    case "bottom-left":
      return "bottom-left";
    case "bottom-center":
      return "bottom-center";
    case "bottom-right":
    default:
      return "bottom-right";
  }
}

export function isMiddlePosition(position: string): boolean {
  return position.startsWith("middle-");
}

/* ---- per-device overrides ---- */

export type DeviceKey = "mobile" | "tablet" | "laptop" | "desktop";

export const DEVICE_KEYS: DeviceKey[] = ["mobile", "tablet", "laptop", "desktop"];

export const DEVICE_META: Record<DeviceKey, { label: string; range: string; hint: string }> = {
  mobile: { label: "Android / Mobile", range: "< 640px · 9:16", hint: "Portrait phones — compact toasts at the top or bottom edge." },
  tablet: { label: "Tablet", range: "640–1024px", hint: "Two-column layouts with comfortable touch spacing." },
  laptop: { label: "Laptop", range: "1024–1440px", hint: "High-density workspace with side panels." },
  desktop: { label: "Desktop", range: "> 1440px", hint: "Wide screens — used as the template for “Copy Desktop to All”." },
};

/** A per-device override. Empty string / 0 = inherit the global value. */
export type ToastDeviceOverride = {
  theme: string;
  position: string;
  background: string;
  text: string;
  accent: string;
  /** Auto-dismiss duration in ms (0 = inherit). */
  duration: number;
  /** "sm" | "md" | "lg" — visual size of the toast. */
  size: ToastSize;
};

export type ToastSize = "sm" | "md" | "lg";

export const TOAST_SIZES: Array<{ value: ToastSize; label: string }> = [
  { value: "sm", label: "Small" },
  { value: "md", label: "Medium" },
  { value: "lg", label: "Large" },
];

const EMPTY_DEVICE: ToastDeviceOverride = {
  theme: "",
  position: "",
  background: "",
  text: "",
  accent: "",
  duration: 0,
  size: "md",
};

export type ToastStyleConfig = {
  theme: ToastTheme;
  position: ToastPosition;
  /** show the small technical source tag (supabase / login / api) on a toast */
  showSourceTags: boolean;
  /** Custom colours (empty = use the theme's palette). */
  background: string;
  text: string;
  accent: string;
  iconTint: string;
  /** Auto-dismiss duration in ms (1500 … 12000). */
  duration: number;
  size: ToastSize;
  /** Per-device overrides — any field left empty inherits the global value. */
  devices: Record<DeviceKey, ToastDeviceOverride>;
};

export const DEFAULT_TOAST_CONFIG: ToastStyleConfig = {
  theme: "frosted_glass",
  position: "top-center",
  showSourceTags: false,
  background: "",
  text: "",
  accent: "",
  iconTint: "",
  duration: 3200,
  size: "md",
  devices: {
    mobile: { ...EMPTY_DEVICE },
    tablet: { ...EMPTY_DEVICE },
    laptop: { ...EMPTY_DEVICE },
    desktop: { ...EMPTY_DEVICE },
  },
};

/** Which device a viewport width belongs to (mobile < 640 < tablet < 1024 < laptop < 1440 < desktop). */
export function deviceKeyForWidth(width: number): DeviceKey {
  if (width < 640) return "mobile";
  if (width < 1024) return "tablet";
  if (width < 1440) return "laptop";
  return "desktop";
}

/** Merges the global toast config with one device's overrides. */
export function resolveToastForDevice(cfg: ToastStyleConfig, device: DeviceKey): ToastStyleConfig {
  const d = cfg.devices?.[device] ?? EMPTY_DEVICE;
  return {
    ...cfg,
    theme: d.theme || cfg.theme,
    position: (d.position || cfg.position) as ToastPosition,
    background: d.background || cfg.background,
    text: d.text || cfg.text,
    accent: d.accent || cfg.accent,
    duration: d.duration > 0 ? d.duration : cfg.duration,
    size: d.size || cfg.size,
    devices: cfg.devices,
  };
}

export function resolveToastTheme(value: unknown): ToastThemeSpec {
  const raw = String(value ?? "").trim();
  const mapped = TOAST_THEME_ALIASES[raw] ?? raw;
  return TOAST_THEMES.find((t) => t.value === mapped) ?? TOAST_THEMES[0]!;
}

export const isToastTheme = (v: unknown): boolean => {
  const raw = String(v ?? "").trim();
  return TOAST_THEMES.some((t) => t.value === raw) || Object.prototype.hasOwnProperty.call(TOAST_THEME_ALIASES, raw);
};
export const isToastPosition = (v: unknown): v is ToastPosition =>
  typeof v === "string" && TOAST_POSITIONS.some((t) => t.value === v);
export const isToastSize = (v: unknown): v is ToastSize => v === "sm" || v === "md" || v === "lg";

function parseDeviceOverride(value: unknown): ToastDeviceOverride {
  const base = { ...EMPTY_DEVICE };
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const r = value as Record<string, unknown>;
  const color = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v.trim()) ? v.trim() : "");
  const duration = Number(r.duration);
  return {
    theme: isToastTheme(r.theme) ? resolveToastTheme(r.theme).value : "",
    position: isToastPosition(r.position) ? r.position : "",
    background: color(r.background),
    text: color(r.text),
    accent: color(r.accent),
    duration: Number.isFinite(duration) && duration >= 1500 && duration <= 12000 ? Math.round(duration) : 0,
    size: isToastSize(r.size) ? r.size : "md",
  };
}

export function parseToastConfig(raw: string | null | undefined): ToastStyleConfig {
  const d: ToastStyleConfig = {
    ...DEFAULT_TOAST_CONFIG,
    devices: {
      mobile: { ...EMPTY_DEVICE },
      tablet: { ...EMPTY_DEVICE },
      laptop: { ...EMPTY_DEVICE },
      desktop: { ...EMPTY_DEVICE },
    },
  };
  if (!raw || !raw.trim()) return d;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return d;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return d;
  const r = parsed as Record<string, unknown>;
  const color = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v.trim()) ? v.trim() : "");
  const duration = Number(r.duration);
  const devices = { ...d.devices };
  if (r.devices && typeof r.devices === "object" && !Array.isArray(r.devices)) {
    for (const key of DEVICE_KEYS) {
      devices[key] = parseDeviceOverride((r.devices as Record<string, unknown>)[key]);
    }
  }
  return {
    theme: isToastTheme(r.theme) ? resolveToastTheme(r.theme).value : d.theme,
    position: isToastPosition(r.position) ? r.position : d.position,
    showSourceTags: r.showSourceTags === true,
    background: color(r.background),
    text: color(r.text),
    accent: color(r.accent),
    iconTint: color(r.iconTint),
    duration: Number.isFinite(duration) && duration >= 1500 && duration <= 12000 ? Math.round(duration) : d.duration,
    size: isToastSize(r.size) ? r.size : d.size,
    devices,
  };
}

export function isValidToastConfig(raw: string): boolean {
  if (!raw || !raw.trim()) return true;
  if (raw.length > 8000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const r = parsed as Record<string, unknown>;
  if (r.theme !== undefined && !isToastTheme(r.theme)) return false;
  if (r.position !== undefined && !isToastPosition(r.position)) return false;
  if (r.showSourceTags !== undefined && typeof r.showSourceTags !== "boolean") return false;
  if (r.size !== undefined && !isToastSize(r.size)) return false;
  for (const k of ["background", "text", "accent", "iconTint"]) {
    if (r[k] !== undefined && r[k] !== "" && (typeof r[k] !== "string" || !HEX.test(String(r[k]).trim()))) return false;
  }
  if (r.duration !== undefined) {
    const n = Number(r.duration);
    if (!Number.isFinite(n) || n < 1500 || n > 12000) return false;
  }
  if (r.devices !== undefined) {
    if (!r.devices || typeof r.devices !== "object" || Array.isArray(r.devices)) return false;
    for (const [key, val] of Object.entries(r.devices as Record<string, unknown>)) {
      if (!DEVICE_KEYS.includes(key as DeviceKey)) return false;
      if (!val || typeof val !== "object" || Array.isArray(val)) return false;
      const d = val as Record<string, unknown>;
      if (d.theme !== undefined && d.theme !== "" && !isToastTheme(d.theme)) return false;
      if (d.position !== undefined && d.position !== "" && !isToastPosition(d.position)) return false;
      if (d.size !== undefined && !isToastSize(d.size)) return false;
      if (d.duration !== undefined) {
        const n = Number(d.duration);
        if (!Number.isFinite(n) || n < 0 || n > 12000) return false;
      }
      for (const k of ["background", "text", "accent"]) {
        if (d[k] !== undefined && d[k] !== "" && (typeof d[k] !== "string" || !HEX.test(String(d[k]).trim()))) return false;
      }
    }
  }
  return true;
}

/** Font-size / padding per toast size. */
export function toastSizeStyle(size: ToastSize): React.CSSProperties {
  switch (size) {
    case "sm":
      return { fontSize: "12px", padding: "9px 12px", maxWidth: "min(320px, 92vw)" };
    case "lg":
      return { fontSize: "14px", padding: "14px 16px", maxWidth: "min(460px, 94vw)" };
    case "md":
    default:
      return { fontSize: "13px", padding: "12px 14px", maxWidth: "min(380px, 92vw)" };
  }
}

/** Everything sonner needs for one toast theme + the Admin's custom colours. */
export function toastThemeStyle(cfg: Pick<ToastStyleConfig, "theme" | "background" | "text" | "accent" | "iconTint" | "size">): {
  toast: React.CSSProperties;
  title: React.CSSProperties;
  description: React.CSSProperties;
  icon: React.CSSProperties;
  accent: string | undefined;
  bar: ToastThemeSpec["bar"];
  mono: boolean;
  radius: string;
} {
  const theme = resolveToastTheme(cfg.theme);
  const background = cfg.background || theme.background;
  const color = cfg.text || theme.color;
  const accent = cfg.accent || theme.accent;

  const toast: React.CSSProperties = {
    background,
    color,
    border: `1px solid ${accent && theme.bar === "left" ? accent : theme.border}`,
    borderRadius: theme.radius,
    boxShadow: theme.shadow,
    fontWeight: 600,
    ...toastSizeStyle(cfg.size ?? "md"),
    ...(theme.blur ? { backdropFilter: theme.blur, WebkitBackdropFilter: theme.blur } : {}),
    ...(theme.mono ? { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" } : {}),
  };
  const title: React.CSSProperties = { color, fontWeight: 700 };
  const description: React.CSSProperties = { color: theme.descColor ?? color, fontWeight: 500, opacity: 0.9 };
  const icon: React.CSSProperties = { color: cfg.iconTint || accent || color };

  return { toast, title, description, icon, accent, bar: theme.bar ?? "none", mono: Boolean(theme.mono), radius: theme.radius };
}

/** Compatibility helper — kept for callers that only need classes. */
export function toastClasses(theme: ToastTheme): { toast: string; title: string; description: string } {
  const t = resolveToastTheme(theme);
  return {
    toast: `ags-toast ${t.mono ? "font-mono" : ""}`.trim(),
    title: "font-bold",
    description: "font-medium",
  };
}

/**
 * Human-friendly text normaliser.
 *
 * Raw technical strings from Supabase / auth / API layers ("supabase",
 * "login", bare "submitted", "ok") are replaced with clean user-facing copy.
 */
export function humanizeFeedback(message: string | null | undefined, source?: string | null): string {
  const raw = String(message ?? "").trim();
  const lower = raw.toLowerCase();
  if (!raw) return "Done";
  if (lower === "supabase" || lower === "postgres" || lower === "database") return "Changes saved";
  if (lower === "login") return "Signed in successfully";
  if (lower === "logout") return "Signed out";
  if (lower === "submitted" || lower === "report submitted") return "Submitted successfully";
  if (lower === "ok" || lower === "success" || lower === "done") return "Done";
  if (lower === "failed" || lower === "error") return "Something went wrong — please try again";
  const src = String(source ?? "").trim();
  return src ? `${raw}` : raw;
}
