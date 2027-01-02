import { safeJson } from "@/lib/safe-json";
export type PerformanceSummary = {
  user?: { name?: string | null };
  day?: string;
  today?: { active_time: string; leads_touched: number; status_changes: number; deals_closed: number; calls_count: number; earned: string };
  week?: { active_time: string; leads_touched: number; status_changes: number; deals_closed: number; calls_count: number; earned: string };
  month?: { active_time: string; leads_touched: number; status_changes: number; deals_closed: number; calls_count: number; earned: string };
  earned_today?: string;
  earned_week?: string;
  earned_month?: string;
};

const EMPTY: Required<Pick<PerformanceSummary, "earned_today" | "earned_week" | "earned_month">> & PerformanceSummary = {
  day: "",
  earned_today: "₹0",
  earned_week: "₹0",
  earned_month: "₹0",
};

export function hasPlaceholders(text: string | null | undefined): boolean {
  return /\{\{\s*[a-z_]+\s*\}\}/i.test(String(text ?? ""));
}

export function resolvePlaceholders(
  text: string | null | undefined,
  summary: PerformanceSummary | null | undefined,
  period: "today" | "week" | "month" = "today",
): string {
  const src = String(text ?? "");
  if (!src.includes("{{")) return src;
  const s = summary ?? EMPTY;
  const p = (s[period] ?? s.today ?? {}) as Record<string, unknown>;
  const map: Record<string, string> = {
    user_name: String(s.user?.name ?? "Agent"),
    day: String(s.day ?? ""),
    active_time: String(p.active_time ?? "0m"),
    leads_touched: String(p.leads_touched ?? 0),
    status_changes: String(p.status_changes ?? 0),
    deals_closed: String(p.deals_closed ?? 0),
    calls_count: String(p.calls_count ?? 0),
    earned_today: String(s.earned_today ?? "₹0"),
    earned_week: String(s.earned_week ?? "₹0"),
    earned_month: String(s.earned_month ?? "₹0"),
  };
  return src.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, key: string) => map[key.toLowerCase()] ?? `{{${key}}}`);
}

let cached: { at: number; data: PerformanceSummary | null } | null = null;

export async function fetchPerformanceSummary(force = false): Promise<PerformanceSummary | null> {
  if (!force && cached && Date.now() - cached.at < 30_000) return cached.data;
  try {
    const res = await fetch("/api/me/performance-summary", { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const data = (await safeJson(res)) as PerformanceSummary;
    cached = { at: Date.now(), data };
    return data;
  } catch {
    cached = { at: Date.now(), data: null };
    return null;
  }
}
