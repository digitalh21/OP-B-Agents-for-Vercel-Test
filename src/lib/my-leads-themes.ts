/**
 * Design system for the Agent workspace (Admin Control Panel driven).
 *
 *  - 25 My Leads workspace styles  -> `agent_leads_layout_style`
 *  - 10 Open Lead detail themes    -> `agent_open_lead_theme`
 *  - 15-field order/grouping model -> `agent_lead_field_order`
 *
 * Client-safe (no DB, no React, no Node built-ins) so the Admin pickers, the
 * live previews and the agent workspace all read the exact same definitions.
 */

/* ------------------------------------------------------------------ */
/* Tokens                                                              */
/* ------------------------------------------------------------------ */

export type MyLeadsTokens = {
  /** page background */
  page: string;
  /** card / panel surface */
  card: string;
  /** secondary surface (inner blocks) */
  inset: string;
  /** border colour for cards, chips and dividers */
  border: string;
  /** primary text */
  text: string;
  /** secondary text */
  muted: string;
  /** small chip surface */
  chip: string;
  /** primary button */
  accent: string;
  /** corner radius for cards */
  radius: string;
  /** shadow for cards */
  shadow: string;
  /** true for dark palettes (pills, inputs and forms flip to dark) */
  dark: boolean;
  /** optional font / tracking twist */
  typography: string;
};

const LIGHT: MyLeadsTokens = {
  page: "bg-slate-50",
  card: "border border-slate-200 bg-white",
  inset: "bg-slate-50",
  border: "border-slate-200",
  text: "text-slate-900",
  muted: "text-slate-500",
  chip: "bg-slate-100 text-slate-600",
  accent: "bg-blue-600 text-white",
  radius: "rounded-2xl",
  shadow: "shadow-sm",
  dark: false,
  typography: "",
};

const tok = (overrides: Partial<MyLeadsTokens>): MyLeadsTokens => ({ ...LIGHT, ...overrides });

/* ------------------------------------------------------------------ */
/* 25 workspace styles                                                 */
/* ------------------------------------------------------------------ */

export type MyLeadsFamily =
  | "split"
  | "table"
  | "dense"
  | "focus"
  | "kanban"
  | "cards"
  | "masonry"
  | "feed"
  | "list"
  | "stacked"
  | "float"
  | "sheet"
  | "glass";

export type AgentLeadsLayoutStyle =
  | "classic_split"
  | "compact_table"
  | "focus_dialer"
  | "kanban_pipeline"
  | "modern_cards"
  | "dark_midnight"
  | "mobile_bottom_sheet"
  | "minimal_glass"
  | "high_contrast_call_center"
  | "soft_pastel_saas"
  | "emerald_growth_desk"
  | "royal_indigo_pro"
  | "warm_amber_dialer"
  | "slate_monochrome_ultra"
  | "cyber_neon_dark"
  | "compact_list_kpi_ribbon"
  | "two_column_masonry_cards"
  | "ticket_style_feed"
  | "spreadsheet_dense_pro"
  | "split_top_detail_bottom"
  | "floating_action_cards"
  | "clean_notion_workspace"
  | "corporate_blue_enterprise"
  | "sunset_gradient_modern"
  | "ultra_clean_minimalist";

export type MyLeadsStyle = {
  value: AgentLeadsLayoutStyle;
  label: string;
  description: string;
  family: MyLeadsFamily;
  tokens: MyLeadsTokens;
};

const DARK: Partial<MyLeadsTokens> = {
  page: "bg-slate-950",
  card: "border border-slate-800 bg-slate-900",
  inset: "bg-slate-950",
  border: "border-slate-800",
  text: "text-slate-100",
  muted: "text-slate-400",
  chip: "bg-slate-800 text-slate-300",
  accent: "bg-blue-600 text-white",
  shadow: "shadow-none",
  dark: true,
};

export const MY_LEADS_STYLES: MyLeadsStyle[] = [
  {
    value: "classic_split",
    label: "Classic Split Desk",
    description: "2-column lead list + right detail workspace, tightened and polished.",
    family: "split",
    tokens: tok({}),
  },
  {
    value: "compact_table",
    label: "Compact CRM Table + Drawer",
    description: "Dense CRM table; a row opens a right-side drawer with all 15 fields.",
    family: "table",
    tokens: tok({}),
  },
  {
    value: "focus_dialer",
    label: "Focus Dialer Mode",
    description: "One lead full width: Call Now, WhatsApp, status, close amount, Next lead.",
    family: "focus",
    tokens: tok({}),
  },
  {
    value: "kanban_pipeline",
    label: "Kanban Pipeline Board",
    description: "Status columns from New to Reject with click-to-open detail.",
    family: "kanban",
    tokens: tok({}),
  },
  {
    value: "modern_cards",
    label: "Modern Card Grid",
    description: "Clean visual cards with rating/reviews pills and expandable details.",
    family: "cards",
    tokens: tok({}),
  },
  {
    value: "dark_midnight",
    label: "Dark Midnight Console",
    description: "High-contrast dark workspace built for long telecalling shifts.",
    family: "split",
    tokens: tok({ ...DARK }),
  },
  {
    value: "mobile_bottom_sheet",
    label: "Mobile-First Bottom Sheet",
    description: "Thumb-friendly cards, floating Call/WhatsApp bar, slide-up sheet.",
    family: "sheet",
    tokens: tok({ radius: "rounded-2xl" }),
  },
  {
    value: "minimal_glass",
    label: "Minimal Glass Executive",
    description: "Airy frosted-glass cards, soft slate borders, crisp typography.",
    family: "glass",
    tokens: tok({
      page: "bg-gradient-to-br from-slate-50 via-white to-blue-50/50",
      card: "border border-white/70 bg-white/70 backdrop-blur-xl ring-1 ring-slate-200/60",
      inset: "bg-white/60",
      shadow: "shadow-sm",
    }),
  },
  {
    value: "high_contrast_call_center",
    label: "High-Contrast Call Center",
    description: "Call-floor readability: pure black surfaces with signal-yellow accents.",
    family: "split",
    tokens: tok({
      ...DARK,
      page: "bg-black",
      card: "border-2 border-yellow-400/70 bg-neutral-950",
      inset: "bg-neutral-900",
      border: "border-yellow-400/40",
      text: "text-yellow-50",
      muted: "text-yellow-200/70",
      chip: "bg-yellow-400/15 text-yellow-200",
      accent: "bg-yellow-400 text-black",
      radius: "rounded-lg",
      typography: "font-semibold",
    }),
  },
  {
    value: "soft_pastel_saas",
    label: "Soft Pastel SaaS",
    description: "Rounded pastel cards on a lilac canvas with gentle pink accents.",
    family: "cards",
    tokens: tok({
      page: "bg-gradient-to-br from-violet-50 via-pink-50 to-sky-50",
      card: "border border-pink-100 bg-white/90",
      inset: "bg-pink-50/60",
      border: "border-pink-100",
      text: "text-slate-800",
      muted: "text-slate-500",
      chip: "bg-violet-100 text-violet-700",
      accent: "bg-violet-500 text-white",
      radius: "rounded-3xl",
    }),
  },
  {
    value: "emerald_growth_desk",
    label: "Emerald Growth Desk",
    description: "Split desk in a calm emerald palette with growth-green CTAs.",
    family: "split",
    tokens: tok({
      page: "bg-emerald-50/60",
      card: "border border-emerald-200 bg-white",
      inset: "bg-emerald-50/70",
      border: "border-emerald-200",
      text: "text-emerald-950",
      muted: "text-emerald-700/70",
      chip: "bg-emerald-100 text-emerald-700",
      accent: "bg-emerald-600 text-white",
    }),
  },
  {
    value: "royal_indigo_pro",
    label: "Royal Indigo Pro",
    description: "Confident indigo split workspace with deep borders and crisp cards.",
    family: "split",
    tokens: tok({
      page: "bg-indigo-50/70",
      card: "border border-indigo-200 bg-white",
      inset: "bg-indigo-50",
      border: "border-indigo-200",
      text: "text-indigo-950",
      muted: "text-indigo-700/70",
      chip: "bg-indigo-100 text-indigo-700",
      accent: "bg-indigo-600 text-white",
      radius: "rounded-xl",
    }),
  },
  {
    value: "warm_amber_dialer",
    label: "Warm Amber Dialer",
    description: "Focus dialer in warm amber tones for high-volume calling shifts.",
    family: "focus",
    tokens: tok({
      page: "bg-amber-50",
      card: "border border-amber-300 bg-white",
      inset: "bg-amber-50",
      border: "border-amber-300",
      text: "text-amber-950",
      muted: "text-amber-800/70",
      chip: "bg-amber-100 text-amber-800",
      accent: "bg-amber-500 text-black",
      radius: "rounded-xl",
    }),
  },
  {
    value: "slate_monochrome_ultra",
    label: "Slate Monochrome Ultra",
    description: "Zero-colour monochrome list — maximum signal, minimum noise.",
    family: "list",
    tokens: tok({
      page: "bg-white",
      card: "border border-slate-300 bg-white",
      inset: "bg-slate-100",
      border: "border-slate-300",
      text: "text-slate-950",
      muted: "text-slate-600",
      chip: "bg-slate-200 text-slate-700",
      accent: "bg-slate-900 text-white",
      radius: "rounded-md",
      shadow: "shadow-none",
      typography: "tracking-tight",
    }),
  },
  {
    value: "cyber_neon_dark",
    label: "Cyber Neon Dark",
    description: "Neon-on-black card grid with cyan accents and glowing borders.",
    family: "cards",
    tokens: tok({
      ...DARK,
      page: "bg-[#070b16]",
      card: "border border-cyan-500/40 bg-[#0b1220]",
      inset: "bg-[#070b16]",
      border: "border-cyan-500/30",
      text: "text-cyan-50",
      muted: "text-cyan-200/60",
      chip: "bg-cyan-500/15 text-cyan-200",
      accent: "bg-fuchsia-500 text-white",
      radius: "rounded-xl",
      typography: "font-medium tracking-tight",
    }),
  },
  {
    value: "compact_list_kpi_ribbon",
    label: "Compact List + Top KPI Ribbon",
    description: "Top KPI ribbon with a tight single-column lead list underneath.",
    family: "list",
    tokens: tok({ radius: "rounded-xl" }),
  },
  {
    value: "two_column_masonry_cards",
    label: "Two-Column Masonry Cards",
    description: "Masonry columns of varying-height cards that pack the screen tightly.",
    family: "masonry",
    tokens: tok({ radius: "rounded-2xl" }),
  },
  {
    value: "ticket_style_feed",
    label: "Ticket-Style Feed",
    description: "Chronological support-ticket feed with status stripes and timestamps.",
    family: "feed",
    tokens: tok({ page: "bg-slate-100/70", radius: "rounded-lg", shadow: "shadow-sm" }),
  },
  {
    value: "spreadsheet_dense_pro",
    label: "Spreadsheet Dense Pro",
    description: "Excel-grade grid: 15 columns, sticky header, keyboard-dense rows.",
    family: "dense",
    tokens: tok({ page: "bg-white", radius: "rounded-md", shadow: "shadow-none", inset: "bg-slate-100" }),
  },
  {
    value: "split_top_detail_bottom",
    label: "Split-Top / Detail-Bottom",
    description: "Horizontal lead rail on top, full detail workspace below it.",
    family: "stacked",
    tokens: tok({ radius: "rounded-xl" }),
  },
  {
    value: "floating_action_cards",
    label: "Floating Action Cards",
    description: "Cards with round floating Call / WhatsApp buttons pinned bottom-right.",
    family: "float",
    tokens: tok({ page: "bg-slate-100", radius: "rounded-3xl", shadow: "shadow-lg" }),
  },
  {
    value: "clean_notion_workspace",
    label: "Clean Notion Workspace",
    description: "Notion-like rows: hairline dividers, monospace meta, zero chrome.",
    family: "list",
    tokens: tok({
      page: "bg-white",
      card: "border border-slate-200 bg-white",
      inset: "bg-slate-50",
      border: "border-slate-200",
      text: "text-slate-800",
      muted: "text-slate-500",
      chip: "bg-slate-100 text-slate-600",
      accent: "bg-slate-800 text-white",
      radius: "rounded-lg",
      shadow: "shadow-none",
    }),
  },
  {
    value: "corporate_blue_enterprise",
    label: "Corporate Blue Enterprise",
    description: "Enterprise table: navy header bar, blue rules, dense column set.",
    family: "table",
    tokens: tok({
      page: "bg-blue-50/40",
      card: "border border-blue-300 bg-white",
      inset: "bg-blue-50",
      border: "border-blue-200",
      text: "text-slate-900",
      muted: "text-slate-500",
      chip: "bg-blue-100 text-blue-800",
      accent: "bg-blue-800 text-white",
      radius: "rounded-md",
      shadow: "shadow-none",
    }),
  },
  {
    value: "sunset_gradient_modern",
    label: "Sunset Gradient Modern",
    description: "Warm sunset gradient canvas with bright white modern cards.",
    family: "cards",
    tokens: tok({
      page: "bg-gradient-to-br from-orange-100 via-rose-50 to-amber-50",
      card: "border border-orange-200 bg-white",
      inset: "bg-orange-50",
      border: "border-orange-200",
      text: "text-slate-900",
      muted: "text-orange-900/60",
      chip: "bg-orange-100 text-orange-800",
      accent: "bg-gradient-to-r from-orange-500 to-rose-500 text-white",
      radius: "rounded-2xl",
    }),
  },
  {
    value: "ultra_clean_minimalist",
    label: "Ultra-Clean Minimalist",
    description: "Whitespace-first minimalist list: no borders, no shadows, pure type.",
    family: "list",
    tokens: tok({
      page: "bg-white",
      card: "border-0 bg-white",
      inset: "bg-slate-50",
      border: "border-slate-100",
      text: "text-slate-900",
      muted: "text-slate-400",
      chip: "bg-slate-100 text-slate-500",
      accent: "bg-slate-900 text-white",
      radius: "rounded-none",
      shadow: "shadow-none",
      typography: "font-light",
    }),
  },
];

export const AGENT_LEADS_LAYOUT_STYLES = MY_LEADS_STYLES.map((s) => ({
  value: s.value,
  label: s.label,
  description: s.description,
}));

export function isAgentLeadsLayoutStyle(value: string): value is AgentLeadsLayoutStyle {
  return MY_LEADS_STYLES.some((s) => s.value === value);
}

export function myLeadsStyle(value: string | null | undefined): MyLeadsStyle {
  return MY_LEADS_STYLES.find((s) => s.value === value) ?? MY_LEADS_STYLES[0]!;
}

/** Short preview swatch (used by the Admin 25-style grid). */
export function styleSwatch(value: string): { bg: string; fg: string; accent: string; radius: string } {
  const t = myLeadsStyle(value).tokens;
  return { bg: t.page, fg: t.text, accent: t.accent, radius: t.radius };
}

/* ------------------------------------------------------------------ */
/* 10 Open Lead (detail) themes                                        */
/* ------------------------------------------------------------------ */

export type OpenLeadThemeId =
  | "clean_tabbed"
  | "bento_grid"
  | "drawer_compact"
  | "dark_focus"
  | "card_stacked"
  | "sticky_call_bar"
  | "corporate_table"
  | "soft_glass"
  | "split_panel"
  | "timeline_first";

export type OpenLeadTheme = {
  value: OpenLeadThemeId;
  label: string;
  description: string;
  /** modal surface */
  surface: string;
  /** inner section surface */
  panel: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  radius: string;
  dark: boolean;
  /** sticky bottom Call / WhatsApp / Submit bar */
  stickyBar: boolean;
  /** two-column bento layout on desktop */
  twoColumn: boolean;
  /** sticky section nav ("tabs" that jump to each block) */
  sectionNav: boolean;
  /** tighter spacing and smaller type */
  dense: boolean;
  /** bring the call history / notes block to the top */
  notesFirst: boolean;
  /** header strip styled like a table header */
  tableHeader: boolean;
};

const OL_LIGHT = {
  surface: "bg-white",
  panel: "border border-slate-200 bg-white",
  border: "border-slate-200",
  text: "text-slate-900",
  muted: "text-slate-500",
  accent: "bg-blue-600 text-white",
  radius: "rounded-xl",
  dark: false,
  stickyBar: false,
  twoColumn: false,
  sectionNav: false,
  dense: false,
  notesFirst: false,
  tableHeader: false,
};

const ol = (id: OpenLeadThemeId, label: string, description: string, o: Partial<OpenLeadTheme>): OpenLeadTheme => ({
  value: id,
  label,
  description,
  ...OL_LIGHT,
  ...o,
});

export const OPEN_LEAD_THEMES: OpenLeadTheme[] = [
  ol("clean_tabbed", "Clean Tabbed Detail", "Sticky section tabs jump between Info, Status, Notes and History.", {
    sectionNav: true,
    radius: "rounded-xl",
  }),
  ol("bento_grid", "2-Column Bento Grid", "All 15 fields in a bento grid beside the status form on desktop.", {
    twoColumn: true,
    radius: "rounded-2xl",
    panel: "border border-slate-200 bg-slate-50/70",
  }),
  ol("drawer_compact", "Drawer Compact", "Compact, low-padding drawer layout for fast back-to-back calls.", {
    dense: true,
    radius: "rounded-lg",
    accent: "bg-slate-900 text-white",
  }),
  ol("dark_focus", "Dark Focus Sheet", "High-contrast dark sheet that keeps the call controls in reach.", {
    surface: "bg-slate-950",
    panel: "border border-slate-800 bg-slate-900",
    border: "border-slate-800",
    text: "text-slate-100",
    muted: "text-slate-400",
    accent: "bg-blue-500 text-white",
    dark: true,
    stickyBar: true,
    radius: "rounded-2xl",
  }),
  ol("card_stacked", "Card Sections Stacked", "The classic stacked card sections — predictable and familiar.", {}),
  ol("sticky_call_bar", "Sticky Call Bar + Scroll", "Call, WhatsApp and Submit stay pinned while you scroll the fields.", {
    stickyBar: true,
    radius: "rounded-xl",
    panel: "border border-slate-200 bg-white",
  }),
  ol("corporate_table", "Corporate Bordered Table", "Bordered table header and rules — enterprise back-office feel.", {
    tableHeader: true,
    dense: true,
    radius: "rounded-md",
    panel: "border border-slate-300 bg-white",
    border: "border-slate-300",
    accent: "bg-blue-800 text-white",
  }),
  ol("soft_glass", "Soft Glass Modal", "Frosted glass panels over a soft gradient with gentle borders.", {
    surface: "bg-gradient-to-br from-slate-50 via-white to-blue-50",
    panel: "border border-white/70 bg-white/70 backdrop-blur-xl",
    border: "border-white/70",
    radius: "rounded-2xl",
    accent: "bg-indigo-600 text-white",
  }),
  ol("split_panel", "Split Info + Action Panel", "Info on the left, actions and status form in a sticky right panel.", {
    twoColumn: true,
    radius: "rounded-2xl",
    accent: "bg-emerald-600 text-white",
  }),
  ol("timeline_first", "Timeline First View", "Conversation history and notes first, field reference underneath.", {
    notesFirst: true,
    sectionNav: true,
    radius: "rounded-xl",
    panel: "border border-slate-200 bg-slate-50/60",
  }),
];

export function isOpenLeadTheme(value: string): value is OpenLeadThemeId {
  return OPEN_LEAD_THEMES.some((t) => t.value === value);
}

export function asOpenLeadTheme(value: string | null | undefined): OpenLeadThemeId {
  return isOpenLeadTheme(String(value ?? "")) ? (value as OpenLeadThemeId) : "card_stacked";
}

export function openLeadTheme(value: string | null | undefined): OpenLeadTheme {
  const id = asOpenLeadTheme(value);
  return OPEN_LEAD_THEMES.find((t) => t.value === id) ?? OPEN_LEAD_THEMES[4]!;
}

/* ------------------------------------------------------------------ */
/* 15-field order & grouping                                           */
/* ------------------------------------------------------------------ */

export type LeadFieldGroup = "Core Info" | "Contact & Links" | "Business & Rating" | "Status & Deal";

export const LEAD_FIELD_GROUPS: LeadFieldGroup[] = [
  "Core Info",
  "Contact & Links",
  "Business & Rating",
  "Status & Deal",
];

export type LeadFieldOrderItem = {
  /** 1..15 — matches LEAD_15_FIELDS[].id */
  id: number;
  visible: boolean;
  group: LeadFieldGroup;
};

/** Default grouping for the 15 canonical fields (order 1..15). */
export const DEFAULT_LEAD_FIELD_ORDER: LeadFieldOrderItem[] = [
  { id: 1, visible: true, group: "Core Info" },
  { id: 2, visible: true, group: "Core Info" },
  { id: 4, visible: true, group: "Core Info" },
  { id: 7, visible: true, group: "Core Info" },
  { id: 3, visible: true, group: "Contact & Links" },
  { id: 9, visible: true, group: "Contact & Links" },
  { id: 10, visible: true, group: "Contact & Links" },
  { id: 11, visible: true, group: "Contact & Links" },
  { id: 5, visible: true, group: "Business & Rating" },
  { id: 6, visible: true, group: "Business & Rating" },
  { id: 8, visible: true, group: "Business & Rating" },
  { id: 12, visible: true, group: "Business & Rating" },
  { id: 13, visible: true, group: "Status & Deal" },
  { id: 14, visible: true, group: "Status & Deal" },
  { id: 15, visible: true, group: "Status & Deal" },
];

const isGroup = (v: unknown): v is LeadFieldGroup =>
  typeof v === "string" && (LEAD_FIELD_GROUPS as string[]).includes(v);

/**
 * Tolerant parser: any stored/partial value is merged over the defaults so the
 * 15 fields ALWAYS exist exactly once, in the Admin's order, even if the JSON
 * is stale, truncated or contains unknown ids.
 */
export function parseLeadFieldOrder(raw: string | null | undefined): LeadFieldOrderItem[] {
  const defaults = DEFAULT_LEAD_FIELD_ORDER.map((d) => ({ ...d }));
  if (!raw || !raw.trim()) return defaults;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  const list = Array.isArray(parsed) ? parsed : [];
  const seen = new Set<number>();
  const out: LeadFieldOrderItem[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = Number(rec.id);
    if (!Number.isInteger(id) || id < 1 || id > 15 || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      visible: rec.visible !== false,
      group: isGroup(rec.group) ? rec.group : (defaults.find((d) => d.id === id)?.group ?? "Core Info"),
    });
  }
  // anything the Admin's JSON did not mention keeps its default slot at the end
  for (const d of defaults) if (!seen.has(d.id)) out.push(d);
  return out;
}

/** True when the JSON is a valid, complete 15-entry order list. */
export function isValidLeadFieldOrderJson(raw: string): boolean {
  // Empty means "reset to the default 15-field order".
  if (!raw || !raw.trim()) return true;
  if (raw.length > 6000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!Array.isArray(parsed) || parsed.length !== 15) return false;
  const ids = new Set<number>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") return false;
    const rec = item as Record<string, unknown>;
    const id = Number(rec.id);
    if (!Number.isInteger(id) || id < 1 || id > 15 || ids.has(id)) return false;
    if (typeof rec.visible !== "boolean") return false;
    if (!isGroup(rec.group)) return false;
    ids.add(id);
  }
  return ids.size === 15;
}

/** Groups the ordered list into collapsible sections, preserving order. */
export function groupLeadFields(
  order: LeadFieldOrderItem[],
): Array<{ group: LeadFieldGroup; items: LeadFieldOrderItem[] }> {
  const out: Array<{ group: LeadFieldGroup; items: LeadFieldOrderItem[] }> = [];
  for (const item of order) {
    if (!item.visible) continue;
    const last = out[out.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else out.push({ group: item.group, items: [item] });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Prospect info — the 17 ordered fields of the Open Lead panel        */
/* ------------------------------------------------------------------ */

export type ProspectFieldKind = "text" | "link" | "phone" | "rating" | "tile" | "money" | "time";

export type ProspectFieldSpec = {
  /** stable 1..17 id (persisted in system_settings.agent_prospect_info_order) */
  id: number;
  /** legacy field-policy key (Admin -> Field Visibility) */
  policyKey: string;
  label: string;
  kind: ProspectFieldKind;
};

/**
 * ALL 17 fields of the Open Lead "Prospect info" panel, in the DEFAULT order.
 * The Admin Lead Field Order & Prospect Info Builder reorders / hides these and
 * the panel renders strictly in the saved order.
 */
export const PROSPECT_INFO_FIELDS: ProspectFieldSpec[] = [
  { id: 1, policyKey: "category_name", label: "Niche", kind: "text" },
  { id: 2, policyKey: "call_status", label: "Call Outcome", kind: "text" },
  { id: 3, policyKey: "status", label: "Pipeline", kind: "text" },
  { id: 4, policyKey: "phone", label: "Phone", kind: "phone" },
  { id: 5, policyKey: "phone_normalized", label: "Phone (E.164)", kind: "text" },
  { id: 6, policyKey: "gmap_link", label: "Google Maps", kind: "link" },
  { id: 7, policyKey: "website_url", label: "Website", kind: "link" },
  { id: 8, policyKey: "contact_name", label: "Contact", kind: "text" },
  { id: 9, policyKey: "assigned_at", label: "Assigned", kind: "time" },
  { id: 10, policyKey: "rating", label: "Rating", kind: "rating" },
  { id: 11, policyKey: "reviews_count", label: "Your reviews", kind: "tile" },
  { id: 12, policyKey: "competitor_reviews", label: "Competitor", kind: "tile" },
  { id: 13, policyKey: "city_keyword", label: "City Keyword", kind: "text" },
  { id: 14, policyKey: "opens_at", label: "Opens at", kind: "text" },
  { id: 15, policyKey: "website_status", label: "Website Status", kind: "text" },
  { id: 16, policyKey: "service_status", label: "Status Service", kind: "text" },
  { id: 17, policyKey: "lead_close_amount", label: "Lead Close Amount", kind: "money" },
];

export const PROSPECT_INFO_IDS = PROSPECT_INFO_FIELDS.map((f) => f.id);

export type ProspectFieldOrderItem = {
  /** 1..17 — matches PROSPECT_INFO_FIELDS[].id */
  id: number;
  visible: boolean;
};

export const DEFAULT_PROSPECT_INFO_ORDER: ProspectFieldOrderItem[] = PROSPECT_INFO_FIELDS.map((f) => ({
  id: f.id,
  visible: true,
}));

/**
 * Tolerant parser: any stored/partial value is merged over the defaults so all
 * 17 fields exist exactly once (never duplicated, never crashing) even if the
 * stored JSON is stale, truncated or contains unknown ids.
 */
export function parseProspectInfoOrder(raw: string | null | undefined): ProspectFieldOrderItem[] {
  const defaults = DEFAULT_PROSPECT_INFO_ORDER.map((d) => ({ ...d }));
  if (!raw || !raw.trim()) return defaults;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  const list = Array.isArray(parsed) ? parsed : [];
  const valid = new Set(PROSPECT_INFO_IDS);
  const seen = new Set<number>();
  const out: ProspectFieldOrderItem[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = Number(rec.id);
    if (!Number.isInteger(id) || !valid.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, visible: rec.visible !== false });
  }
  for (const d of defaults) if (!seen.has(d.id)) out.push(d);
  return out;
}

/** Empty string = "reset to default order" and is therefore valid. */
export function isValidProspectInfoOrderJson(raw: string): boolean {
  if (!raw || !raw.trim()) return true;
  if (raw.length > 4000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!Array.isArray(parsed) || parsed.length !== PROSPECT_INFO_FIELDS.length) return false;
  const valid = new Set(PROSPECT_INFO_IDS);
  const ids = new Set<number>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") return false;
    const rec = item as Record<string, unknown>;
    const id = Number(rec.id);
    if (!Number.isInteger(id) || !valid.has(id) || ids.has(id)) return false;
    if (typeof rec.visible !== "boolean") return false;
    ids.add(id);
  }
  return ids.size === PROSPECT_INFO_FIELDS.length;
}
