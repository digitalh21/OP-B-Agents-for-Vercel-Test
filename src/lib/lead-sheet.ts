/** Keeps the last 2 digits only: "+91 98200 11001" -> "•••••• ••01". */
export function maskPhone(value: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length <= 2) return "••••••";
  return `•••••• ••${digits.slice(-2)}`;
}

/** One row of the strict `leads` table as returned by GET /api/my-leads. */
export type LeadRow = {
  id: number;
  lead_code: string;
  city_keyword: string | null;
  title: string;
  rating: number | null;
  reviews: number | null;
  niche_or_category: string | null;
  opens_at: string | null;
  website_status: string | null;
  website: string | null;
  status_service: string | null;
  call_status: string | null;
  lead_status: string | null;
  pipeline_status: string | null;
  pool_status: string | null;
  assigned_agent_id: string | null;
  assigned_at?: string | null;
  created_at: string | null;
  /** sensitive — masked/null for agents until revealed via POST /api/my-leads/[id] */
  mobile_no: string | null;
  gmap_link: string | null;
  lead_close_amount: string | null;
  has_gmap: boolean;
  has_amount: boolean;
  masked: boolean;
};

/** Exact Call Status values used by the Leadsheet (source of truth). */
export const CALL_STATUS_PRESETS = [
  "New",
  "Pending",
  "In Process",
  "Callback",
  "No Response",
  "Reject / Not Interest",
  "Payment Approval",
  "Closed Won",
  "Archived",
  "Lost Lead",
] as const;
export type CallStatus = (typeof CALL_STATUS_PRESETS)[number];

/** Exact Pipeline Status values used by the Leadsheet (source of truth). */
export const PIPELINE_STATUS_PRESETS = [
  "Pool",
  "New",
  "Pending",
  "Contacted",
  "Follow-Up",
  "Interested",
  "Demo Scheduled",
  "Negotiation",
  "Payment Approval",
  "Closed Won",
  "Archived",
  "Lost Lead",
  "Not Interested",
] as const;
export type PipelineStatus = (typeof PIPELINE_STATUS_PRESETS)[number];

export function isLostLeadLabel(value: string | null | undefined): boolean {
  const v = (value ?? "").trim().toLowerCase();
  return (
    v === "lost lead" ||
    v === "lost / returned to pool" ||
    v === "lost" ||
    v === "lost_lead" ||
    v === "closed lost"
  );
}

const isPresetList = (list: readonly string[]) => (v: string) =>
  list.includes(v) || v === "Lost / Returned to Pool" || v === "Closed Lost";
export const isValidCallStatus = isPresetList(CALL_STATUS_PRESETS);
export const isValidPipelineStatus = isPresetList(PIPELINE_STATUS_PRESETS);

/** Presets + any live value not in the preset list, deduped case-insensitively. */
export function withLivePipelineStatuses(live: ReadonlyArray<string | null | undefined> | undefined): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...PIPELINE_STATUS_PRESETS, ...(live ?? [])]) {
    const v = (raw ?? "").trim();
    if (!v || v.toLowerCase() === "lost / returned to pool") continue;
    if (v.toLowerCase() === "ready to assign" || v.toLowerCase() === "returned" || v.toLowerCase() === "ready_to_assign") continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(v);
  }
  return merged;
}

export function withLiveCallStatuses(live: ReadonlyArray<string | null | undefined> | undefined): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...CALL_STATUS_PRESETS, ...(live ?? [])]) {
    const v = (raw ?? "").trim();
    if (!v || v.toLowerCase() === "lost / returned to pool") continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(v);
  }
  return merged;
}
