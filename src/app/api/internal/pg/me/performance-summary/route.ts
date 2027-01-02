export const runtime = "nodejs";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { ok, handleError, methodNotAllowed } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";

export const dynamic = "force-dynamic";

function fmtDuration(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h <= 0) return `${m}m`;
  return `${h}h ${m}m`;
}

function inr(n: number) {
  return `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export async function GET() {
  try {
    await ensureTables().catch(() => undefined);
    const user = await requireUser();

    const uid = user.id;
    let r: Record<string, unknown> = {};
    try {
      const res = await db.execute(sql`
        select
          coalesce((select sum(seconds)::int from daily_activity where user_id = ${uid} and day = to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD')), 0) as active_today,
          coalesce((select sum(seconds)::int from daily_activity where user_id = ${uid} and (now() at time zone 'Asia/Kolkata')::date - day::date < 7), 0) as active_week,
          coalesce((select sum(seconds)::int from daily_activity where user_id = ${uid} and to_char(day::date, 'YYYY-MM') = to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM')), 0) as active_month,

          coalesce((select count(*)::int from lead_history where changed_by = ${uid} and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date), 0) as touches_today,
          coalesce((select count(*)::int from lead_history where changed_by = ${uid} and created_at >= now() - interval '7 days'), 0) as touches_week,
          coalesce((select count(*)::int from lead_history where changed_by = ${uid} and date_trunc('month', created_at at time zone 'Asia/Kolkata') = date_trunc('month', now() at time zone 'Asia/Kolkata')), 0) as touches_month,

          coalesce((select count(*)::int from lead_history where changed_by = ${uid} and field_name in ('status','leadStatus','callStatus') and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date), 0) as status_today,
          coalesce((select count(*)::int from lead_history where changed_by = ${uid} and field_name in ('status','leadStatus','callStatus') and created_at >= now() - interval '7 days'), 0) as status_week,
          coalesce((select count(*)::int from lead_history where changed_by = ${uid} and field_name in ('status','leadStatus','callStatus') and date_trunc('month', created_at at time zone 'Asia/Kolkata') = date_trunc('month', now() at time zone 'Asia/Kolkata')), 0) as status_month,

          coalesce((select count(*)::int from pipeline_leads where assigned_agent_id = ${uid} and upper(coalesce(status,'')) = 'CLOSED' and (updated_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date), 0) as deals_today,
          coalesce((select count(*)::int from pipeline_leads where assigned_agent_id = ${uid} and upper(coalesce(status,'')) = 'CLOSED' and updated_at >= now() - interval '7 days'), 0) as deals_week,
          coalesce((select count(*)::int from pipeline_leads where assigned_agent_id = ${uid} and upper(coalesce(status,'')) = 'CLOSED' and date_trunc('month', updated_at at time zone 'Asia/Kolkata') = date_trunc('month', now() at time zone 'Asia/Kolkata')), 0) as deals_month,

          coalesce((select count(*)::int from call_logs where agent_id = ${uid} and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date), 0) as calls_today,
          coalesce((select count(*)::int from call_logs where agent_id = ${uid} and created_at >= now() - interval '7 days'), 0) as calls_week,
          coalesce((select count(*)::int from call_logs where agent_id = ${uid} and date_trunc('month', created_at at time zone 'Asia/Kolkata') = date_trunc('month', now() at time zone 'Asia/Kolkata')), 0) as calls_month,

          coalesce((select sum(coalesce(commission_amount, deal_amount, 0))::numeric from pipeline_leads where assigned_agent_id = ${uid} and upper(coalesce(status,'')) in ('CLOSED','PAYMENT_APPROVAL') and (updated_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date), 0) as earned_today,
          coalesce((select sum(coalesce(commission_amount, deal_amount, 0))::numeric from pipeline_leads where assigned_agent_id = ${uid} and upper(coalesce(status,'')) in ('CLOSED','PAYMENT_APPROVAL') and updated_at >= now() - interval '7 days'), 0) as earned_week,
          coalesce((select sum(coalesce(commission_amount, deal_amount, 0))::numeric from pipeline_leads where assigned_agent_id = ${uid} and upper(coalesce(status,'')) in ('CLOSED','PAYMENT_APPROVAL') and date_trunc('month', updated_at at time zone 'Asia/Kolkata') = date_trunc('month', now() at time zone 'Asia/Kolkata')), 0) as earned_month
      `);
      r = ((res.rows as Array<Record<string, unknown>>) ?? [])[0] ?? {};
    } catch {
      // Fallback to zeros if any table/column differs.
      r = {};
    }

    const n = (k: string) => Number(r[k] ?? 0);
    const dayLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "2-digit", month: "short", year: "numeric" }).format(new Date());

    return ok({
      user: { id: user.id, name: user.name, role: user.role },
      day: dayLabel,
      today: {
        active_time: fmtDuration(n("active_today")),
        leads_touched: n("touches_today"),
        status_changes: n("status_today"),
        deals_closed: n("deals_today"),
        calls_count: n("calls_today"),
        earned: inr(n("earned_today")),
      },
      week: {
        active_time: fmtDuration(n("active_week")),
        leads_touched: n("touches_week"),
        status_changes: n("status_week"),
        deals_closed: n("deals_week"),
        calls_count: n("calls_week"),
        earned: inr(n("earned_week")),
      },
      month: {
        active_time: fmtDuration(n("active_month")),
        leads_touched: n("touches_month"),
        status_changes: n("status_month"),
        deals_closed: n("deals_month"),
        calls_count: n("calls_month"),
        earned: inr(n("earned_month")),
      },
      earned_today: inr(n("earned_today")),
      earned_week: inr(n("earned_week")),
      earned_month: inr(n("earned_month")),
    });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
