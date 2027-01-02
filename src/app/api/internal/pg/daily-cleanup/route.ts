import { NextResponse } from "next/server";
export const runtime = "nodejs";

import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { callLogs, crmLeads, cronExecutionLogs, leads, researchLeads, systemSettings, users } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { logAdminAudit } from "@/lib/activity-log";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { recordAssignmentHistory, recordLeadHistory } from "@/lib/lead-history";
import { routeLeadsToLostTab, safeSetCrmPipelineStatus } from "@/lib/research-leads";

export const dynamic = "force-dynamic";

type UnassignUntouchedAfter = "24h" | "3d" | "7d" | "10d";

type AutomationCronOptions = {
  assignReadyToAssign: boolean;
  unassignUntouchedNew: boolean;
  unassignUntouchedNewAfter: UnassignUntouchedAfter;
  cycleRejectedLeads: boolean;
  archiveApprovedDeals: boolean;
  closeStaleDialers: boolean;
  routeLostLeadsToResearch: boolean;
};

type ScheduleDayTime = { day: "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT" | "SUN"; time: string };
type ScheduleDateTime = { date: string; time: string };

type AutoScheduleConfig = {
  enabled: boolean;
  frequency: "every_15m" | "hourly" | "every_6h" | "daily" | "weekly";
  runTime: string;
  timezone: string;
  /** Multi-day schedule: selected weekdays, each with its own custom execution time. */
  weekdays: ScheduleDayTime[];
  /** Specific calendar dates, each with its own custom execution time. */
  specificDates: ScheduleDateTime[];
  rules: AutomationCronOptions;
  updatedAt?: string;
};

const DEFAULT_CRON_OPTIONS: AutomationCronOptions = {
  assignReadyToAssign: true,
  unassignUntouchedNew: true,
  unassignUntouchedNewAfter: "24h",
  cycleRejectedLeads: true,
  archiveApprovedDeals: true,
  closeStaleDialers: true,
  routeLostLeadsToResearch: true,
};

const DEFAULT_AUTO_SCHEDULE: AutoScheduleConfig = {
  enabled: false,
  frequency: "daily",
  runTime: "00:00",
  timezone: "Asia/Kolkata",
  weekdays: [],
  specificDates: [],
  rules: { ...DEFAULT_CRON_OPTIONS },
};

const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
const validTime = (v: unknown, fallback = "00:00") =>
  typeof v === "string" && /^\d{2}:\d{2}$/.test(v) ? v : fallback;

function parseScheduleDays(raw: unknown): ScheduleDayTime[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ScheduleDayTime[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const day = String(rec.day ?? "").toUpperCase();
    if (!(WEEKDAYS as readonly string[]).includes(day) || seen.has(day)) continue;
    seen.add(day);
    out.push({ day: day as ScheduleDayTime["day"], time: validTime(rec.time) });
  }
  return out;
}

function parseScheduleDates(raw: unknown): ScheduleDateTime[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ScheduleDateTime[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const date = String(rec.date ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(date)) continue;
    seen.add(date);
    out.push({ date, time: validTime(rec.time) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Effective Per Day Lead Limit: daily_lead_limit wins, legacy quota fallback, default 40. 0 = paused. */
function effectivePerDayLimitOf(a: { dailyLeadLimit?: number | null; dailyLeadQuota?: number | null }): number {
  const raw = a.dailyLeadLimit ?? a.dailyLeadQuota;
  if (raw === null || raw === undefined) return 40;
  return Math.max(0, Math.floor(Number(raw) || 0));
}

type AgentAllocationBreakdown = {
  agentId: string;
  agentName: string;
  perDayLimit: number;
  previousUntouchedCount: number;
  newlyAddedCount: number;
  totalActiveCount: number;
  remainingCapacity: number;
  assignedLeads: Array<{ leadId: number; leadCode: string | null; title: string; assignedAt: string }>;
};

function normalizeUnassignAfter(v: unknown): UnassignUntouchedAfter {
  const s = String(v ?? "24h").trim().toLowerCase();
  if (s === "3d" || s === "3days" || s === "3_days") return "3d";
  if (s === "7d" || s === "7days" || s === "7_days") return "7d";
  if (s === "10d" || s === "10days" || s === "10_days") return "10d";
  return "24h";
}

function unassignAfterSqlInterval(v: UnassignUntouchedAfter): string {
  switch (v) {
    case "3d": return "3 days";
    case "7d": return "7 days";
    case "10d": return "10 days";
    default: return "24 hours";
  }
}

function parseCronOptions(raw: unknown): AutomationCronOptions {
  if (!raw) return { ...DEFAULT_CRON_OPTIONS };
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { ...DEFAULT_CRON_OPTIONS };
    }
  } else if (typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  return {
    assignReadyToAssign: obj.assignReadyToAssign !== false,
    unassignUntouchedNew: obj.unassignUntouchedNew !== false,
    unassignUntouchedNewAfter: normalizeUnassignAfter((obj as any).unassignUntouchedNewAfter ?? (obj as any).untouchedAfter),
    cycleRejectedLeads: obj.cycleRejectedLeads !== false,
    archiveApprovedDeals: obj.archiveApprovedDeals !== false,
    closeStaleDialers: obj.closeStaleDialers !== false,
    routeLostLeadsToResearch: obj.routeLostLeadsToResearch !== false,
  };
}

function parseAutoSchedule(raw: unknown): AutoScheduleConfig {
  if (!raw) return { ...DEFAULT_AUTO_SCHEDULE, rules: { ...DEFAULT_CRON_OPTIONS } };
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { ...DEFAULT_AUTO_SCHEDULE, rules: { ...DEFAULT_CRON_OPTIONS } };
    }
  } else if (typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  const freqRaw = String(obj.frequency ?? "daily");
  const frequency = (["every_15m", "hourly", "every_6h", "daily", "weekly"] as const).includes(
    freqRaw as "daily",
  )
    ? (freqRaw as AutoScheduleConfig["frequency"])
    : "daily";

  return {
    enabled: Boolean(obj.enabled),
    frequency,
    runTime: typeof obj.runTime === "string" && /^\d{2}:\d{2}$/.test(obj.runTime) ? obj.runTime : "00:00",
    timezone: typeof obj.timezone === "string" && obj.timezone.trim() ? obj.timezone.trim() : "Asia/Kolkata",
    weekdays: parseScheduleDays(obj.weekdays),
    specificDates: parseScheduleDates(obj.specificDates),
    rules: parseCronOptions(obj.rules),
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : undefined,
  };
}

async function readSavedConfigs(): Promise<{
  automationCronConfig: AutomationCronOptions;
  autoScheduleConfig: AutoScheduleConfig;
}> {
  const rows = await db
    .select({ key: systemSettings.key, value: systemSettings.value })
    .from(systemSettings)
    .where(inArray(systemSettings.key, ["automation_cron_config", "auto_schedule_config"]));
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return {
    automationCronConfig: parseCronOptions(byKey.get("automation_cron_config")),
    autoScheduleConfig: parseAutoSchedule(byKey.get("auto_schedule_config")),
  };
}

async function upsertSetting(key: string, value: string, actorId: string) {
  await db
    .insert(systemSettings)
    .values({ key, value, updatedBy: actorId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value, updatedBy: actorId, updatedAt: new Date() },
    });
}

/**
 * Computes live preview counts.
 * `readyToAssign` (and alias `unassigned`) counts ONLY leads in the
 * `Ready To Assign` state (`research_status = 'READY_TO_ASSIGN'`).
 */
async function getSummaryPreview(unassignAfter: UnassignUntouchedAfter = "24h") {
  const interval = unassignAfterSqlInterval(unassignAfter);
  const [[plStats], [readyResearchRow]] = await Promise.all([
    db
      .select({
        readyInPipeline: sql<number>`count(*) filter (where ${leads.assignedAgentId} is null and upper(coalesce(${leads.researchStatus}, '')) in ('READY_TO_ASSIGN', 'READY'))::int`,
        untouched24h: sql<number>`count(*) filter (where ${leads.status} = 'NEW' and ${leads.archivedForAgent} = false and ${leads.assignedAt} < now() - ${sql.raw(`interval '${interval}'`)} and ${leads.lastTouchedAt} is null)::int`,
        rejected: sql<number>`count(*) filter (where ${leads.status} = 'REJECTED' and ${leads.archivedForAgent} = false)::int`,
        archived: sql<number>`count(*) filter (where ${leads.archivedForAgent} = true or ${leads.status} = 'ARCHIVED')::int`,
        lost: sql<number>`count(*) filter (where ${leads.status} = 'LOST' or upper(coalesce(${leads.researchStatus}, '')) in ('LOST', 'LOST_LEAD'))::int`,
      })
      .from(leads),
    db
      .select({
        readyInResearch: sql<number>`count(*)::int`,
      })
      .from(researchLeads)
      .where(inArray(researchLeads.researchStatus, ["READY_TO_ASSIGN", "READY"])),
  ]);

  const readyToAssign = Math.max(
    Number(readyResearchRow?.readyInResearch ?? 0),
    Number(plStats?.readyInPipeline ?? 0),
  );

  return {
    readyToAssign,
    unassigned: readyToAssign,
    untouched24h: Number(plStats?.untouched24h ?? 0),
    rejected: Number(plStats?.rejected ?? 0),
    archived: Number(plStats?.archived ?? 0),
    lost: Number(plStats?.lost ?? 0),
    unassignAfter,
  };
}

/**
 * Smart Daily Top-Up Allocation: allocates ONLY leads in the `Ready To Assign`
 * state. Each agent's Per Day Lead Limit (default 40, or any custom limit set in
 * Agents & HR -> Agent Slabs & Quotas) is reduced by how many untouched (NEW)
 * leads they still hold, so e.g. limit 40 with 20 untouched receives only 20 new
 * leads — never exceeding the limit.
 */
async function allocateReadyToAssignLeads(
  actor: { id: string; name: string; role: string },
): Promise<{ allocated: number; breakdown: AgentAllocationBreakdown[] }> {
  const agents = await db
    .select({
      id: users.id,
      name: users.name,
      primaryNicheId: users.primaryNicheId,
      dailyLeadQuota: users.dailyLeadQuota,
      dailyLeadLimit: users.dailyLeadLimit,
    })
    .from(users)
    .where(and(eq(users.role, "AGENT"), eq(users.isActive, true)))
    .orderBy(users.id);

  if (agents.length === 0) return { allocated: 0, breakdown: [] };

  // Untouched NEW leads each agent still holds: status NEW and never touched.
  const untouchedRows = await db
    .select({ agentId: leads.assignedAgentId, value: sql<number>`count(*)::int` })
    .from(leads)
    .where(
      and(
        eq(leads.status, "NEW"),
        isNull(leads.lastTouchedAt),
        isNotNull(leads.assignedAgentId),
        eq(leads.archivedForAgent, false),
      ),
    )
    .groupBy(leads.assignedAgentId);
  const untouchedByAgent = new Map(untouchedRows.map((r) => [r.agentId, Number(r.value ?? 0)]));

  const state = new Map(
    agents.map((a) => {
      const perDayLimit = effectivePerDayLimitOf(a);
      const previousUntouchedCount = untouchedByAgent.get(a.id) ?? 0;
      return [
        a.id,
        {
          agent: a,
          perDayLimit,
          previousUntouchedCount,
          newlyAddedCount: 0,
          assignedLeads: [] as AgentAllocationBreakdown["assignedLeads"],
        },
      ];
    }),
  );
  const remainingOf = (id: string) => {
    const st = state.get(id)!;
    return Math.max(0, st.perDayLimit - (st.previousUntouchedCount + st.newlyAddedCount));
  };

  const readyLeads = await db
    .select({ id: leads.id, leadCode: leads.leadCode, nicheId: leads.nicheId, businessName: leads.businessName, title: leads.title })
    .from(leads)
    .where(
      and(
        isNull(leads.assignedAgentId),
        eq(leads.archivedForAgent, false),
        sql`upper(coalesce(${leads.researchStatus}, '')) in ('READY_TO_ASSIGN', 'READY')`,
      ),
    )
    .orderBy(leads.id)
    .limit(500);

  let allocated = 0;
  const now = new Date();

  for (const lead of readyLeads) {
    const eligible = [...state.values()].filter((st) => remainingOf(st.agent.id) > 0);
    if (eligible.length === 0) break;
    const preferred = eligible.filter((st) => st.agent.primaryNicheId === lead.nicheId);
    const bucket = preferred.length > 0 ? preferred : eligible;
    // Balance load: give the next lead to the eligible agent with the fewest active untouched leads.
    bucket.sort(
      (x, y) =>
        x.previousUntouchedCount + x.newlyAddedCount - (y.previousUntouchedCount + y.newlyAddedCount),
    );
    const chosenState = bucket[0]!;
    const chosen = chosenState.agent;

    await db
      .update(leads)
      .set({
        assignedAgentId: chosen.id,
        assignedAt: now,
        status: "NEW",
        leadStatus: "New",
        pipelineStatus: "New",
        callStatus: "New",
        researchStatus: "SENT",
        poolStatus: "assigned",
        archivedForAgent: false,
        updatedAt: now,
      })
      .where(eq(leads.id, lead.id));

    if (lead.leadCode) {
      await db
        .update(crmLeads)
        .set({
          assignedAgentId: chosen.id,
          assignedAt: now,
          leadStatus: "New",
          callStatus: "New",
          researchStatus: "SENT",
          poolStatus: "assigned",
        })
        .where(eq(crmLeads.leadCode, lead.leadCode));
      await safeSetCrmPipelineStatus({ leadCode: lead.leadCode }, "New");
      await db
        .update(researchLeads)
        .set({
          assignedAgentId: chosen.id,
          researchStatus: "SENT",
          poolStatus: "assigned",
          callStatus: "New",
          leadStatus: "New",
          updatedAt: now,
        })
        .where(eq(researchLeads.leadCode, lead.leadCode));
    }

    await recordAssignmentHistory({
      leadId: lead.id,
      actor,
      assignedTo: chosen.id,
      assignedToName: chosen.name,
      assignedAt: now,
    });

    chosenState.newlyAddedCount += 1;
    chosenState.assignedLeads.push({
      leadId: Number(lead.id),
      leadCode: lead.leadCode ?? null,
      title: lead.businessName ?? lead.title ?? "",
      assignedAt: now.toISOString(),
    });
    allocated += 1;
  }

  const breakdown: AgentAllocationBreakdown[] = [...state.values()]
    .filter((st) => st.newlyAddedCount > 0)
    .map((st) => ({
      agentId: st.agent.id,
      agentName: st.agent.name,
      perDayLimit: st.perDayLimit,
      previousUntouchedCount: st.previousUntouchedCount,
      newlyAddedCount: st.newlyAddedCount,
      totalActiveCount: st.previousUntouchedCount + st.newlyAddedCount,
      remainingCapacity: Math.max(0, st.perDayLimit - (st.previousUntouchedCount + st.newlyAddedCount)),
      assignedLeads: st.assignedLeads,
    }));

  return { allocated, breakdown };
}

async function runCleanup(
  actor: { id: string; name: string; role: string },
  options: AutomationCronOptions,
  runType: "FULL" | "RULE" = "FULL",
) {
  const before = await getSummaryPreview(options.unassignUntouchedNewAfter);
  const now = new Date();

  let readyToAssignAllocated = 0;
  let allocationBreakdown: AgentAllocationBreakdown[] = [];
  let unassignedBackToPool = 0;
  let rejectedCycled = 0;
  let archivedCount = 0;
  let staleDialingClosed = 0;
  let lostLeadsRouted = 0;

  // 0. Route any stray LOST leads to Research -> Lost Leads tab if enabled
  if (options.routeLostLeadsToResearch) {
    const strayLost = await db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.status, "LOST"),
          sql`upper(coalesce(${leads.researchStatus}, '')) not in ('LOST_LEAD', 'LOST')`,
        ),
      )
      .limit(200);
    if (strayLost.length > 0) {
      const routed = await routeLeadsToLostTab({
        pipelineIds: strayLost.map((r) => r.id),
        actorId: actor.id,
        actorLabel: `${actor.name} (${actor.role})`,
        reason: "Auto-routed Lost Lead via Automation / Cron",
      });
      lostLeadsRouted = routed.length;
    }
  }

  // 1. Unassign NEW leads untouched for the selected threshold back to Ready To Assign.
  // NEVER touches worked/active leads: only status=NEW, untouched (lastTouchedAt null), archived false.
  if (options.unassignUntouchedNew) {
    const interval = unassignAfterSqlInterval(options.unassignUntouchedNewAfter);
    const unassigned = await db
      .update(leads)
      .set({
        assignedAgentId: null,
        assignedAt: null,
        updatedAt: now,
        status: "NEW",
        researchStatus: "READY_TO_ASSIGN",
        poolStatus: "READY_TO_ASSIGN",
      })
      .where(
        and(
          eq(leads.status, "NEW"),
          eq(leads.archivedForAgent, false),
          sql`${leads.assignedAt} is not null`,
          sql`${leads.assignedAt} < now() - ${sql.raw(`interval '${interval}'`)}`,
          sql`${leads.lastTouchedAt} is null`,
        ),
      )
      .returning({ id: leads.id, leadCode: leads.leadCode });
    unassignedBackToPool = unassigned.length;
    for (const u of unassigned) {
      if (u.leadCode) {
        await db
          .update(researchLeads)
          .set({ researchStatus: "READY_TO_ASSIGN", poolStatus: "READY_TO_ASSIGN", assignedAgentId: null, updatedAt: now })
          .where(eq(researchLeads.leadCode, u.leadCode));
      }
    }
  }

  // 2. Smart Daily Top-Up: allocate Ready To Assign leads up to each agent's remaining capacity
  if (options.assignReadyToAssign) {
    const alloc = await allocateReadyToAssignLeads(actor);
    readyToAssignAllocated = alloc.allocated;
    allocationBreakdown = alloc.breakdown;
  }

  // 3. Cycle rejected / not-interested leads to a different agent, masking history
  if (options.cycleRejectedLeads) {
    const rejected = await db
      .select({ id: leads.id, agentId: leads.assignedAgentId, cycleCount: leads.cycleCount })
      .from(leads)
      .where(and(eq(leads.status, "REJECTED"), eq(leads.archivedForAgent, false)))
      .limit(500);

    const agents = await db
      .select({ id: users.id, dailyLeadQuota: users.dailyLeadQuota, dailyLeadLimit: users.dailyLeadLimit })
      .from(users)
      .where(and(eq(users.role, "AGENT"), eq(users.isActive, true)))
      .orderBy(users.id);

    const todayLoad = await db
      .select({ agentId: leads.assignedAgentId, value: sql<number>`count(*)::int` })
      .from(leads)
      .where(sql`${leads.assignedAt}::date = current_date and ${leads.assignedAgentId} is not null`)
      .groupBy(leads.assignedAgentId);
    const usedByAgent = new Map(todayLoad.map((r) => [r.agentId, Number(r.value)]));
    const capacityOf = (a: { id: string; dailyLeadLimit: number | null; dailyLeadQuota: number | null }) => {
      const limit = a.dailyLeadLimit ?? a.dailyLeadQuota;
      return limit === null ? Number.POSITIVE_INFINITY : Math.max(0, limit - (usedByAgent.get(a.id) ?? 0));
    };

    for (const lead of rejected) {
      const others = agents.filter((a) => a.id !== lead.agentId && capacityOf(a) > 0);
      if (others.length === 0) break;
      const next = others[lead.cycleCount % others.length]!;
      usedByAgent.set(next.id, (usedByAgent.get(next.id) ?? 0) + 1);
      await db
        .update(leads)
        .set({
          assignedAgentId: next.id,
          assignedAt: now,
          status: "NEW",
          accessUnlocked: false,
          cycleCount: lead.cycleCount + 1,
          lastTouchedAt: null,
          updatedAt: now,
        })
        .where(eq(leads.id, lead.id));
      rejectedCycled += 1;
    }
  }

  // 4. Archive closed/approved deals into the Archived stage
  if (options.archiveApprovedDeals) {
    const archived = await db
      .update(leads)
      .set({ archivedForAgent: true, status: "ARCHIVED", leadStatus: "Archived", pipelineStatus: "Archived", updatedAt: now })
      .where(and(inArray(leads.status, ["CLOSED"]), eq(leads.archivedForAgent, false)))
      .returning({ id: leads.id });
    archivedCount = archived.length;
  }

  // 5. Mark dangling dialing logs as abandoned
  if (options.closeStaleDialers) {
    const stale = await db
      .update(callLogs)
      .set({ status: "ABANDONED", callEndedAt: now })
      .where(and(eq(callLogs.status, "DIALING"), sql`${callLogs.callStartedAt} < now() - interval '6 hours'`))
      .returning({ id: callLogs.id });
    staleDialingClosed = stale.length;
  }

  const after = await getSummaryPreview(options.unassignUntouchedNewAfter);

  const rulesRan = (Object.entries(options) as Array<[keyof AutomationCronOptions, boolean]>)
    .filter(([, v]) => v)
    .map(([k]) => k);
  const counts = {
    assignReadyToAssign: readyToAssignAllocated,
    unassignUntouchedNew: unassignedBackToPool,
    cycleRejectedLeads: rejectedCycled,
    archiveApprovedDeals: archivedCount,
    closeStaleDialers: staleDialingClosed,
    routeLostLeadsToResearch: lostLeadsRouted,
  };
  const totalProcessed =
    readyToAssignAllocated + unassignedBackToPool + rejectedCycled + archivedCount + staleDialingClosed + lostLeadsRouted;
  const breakdown = { counts, agents: allocationBreakdown, before, after, unassignUntouchedNewAfter: options.unassignUntouchedNewAfter };

  // Persist execution history in Supabase (cron_execution_logs) for the History tab.
  try {
    await db.insert(cronExecutionLogs).values({
      runType,
      rulesRan,
      totalProcessed,
      breakdown,
      triggeredBy: actor.id,
      triggeredByName: actor.name,
      triggeredByRole: actor.role,
    });
  } catch (e) {
    console.error("[daily-cleanup] cron_execution_logs insert failed", e instanceof Error ? e.message : e);
  }

  await audit({
    actorId: actor.id,
    actorRole: actor.role,
    action: "CRON_DAILY_CLEANUP",
    detail: `readyAssigned=${readyToAssignAllocated}, unassigned=${unassignedBackToPool}, cycled=${rejectedCycled}, archived=${archivedCount}, staleLogs=${staleDialingClosed}, lostRouted=${lostLeadsRouted}`,
    meta: { options, runType, rulesRan, totalProcessed, breakdown, before, after },
  });

  return {
    ranAt: now.toISOString(),
    runType,
    optionsUsed: options,
    rulesRan,
    totalProcessed,
    breakdown,
    agentAllocationBreakdown: allocationBreakdown,
    readyToAssignAllocated,
    unassignedBackToPool,
    rejectedCycled,
    archived: archivedCount,
    staleDialingClosed,
    lostLeadsRouted,
    historyMasked: true,
    pool: after,
  };
}

function historyRangeBounds(range: string): { from: Date; to: Date } {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const todayStart = startOfDay(now);
  if (range === "today") return { from: todayStart, to: now };
  if (range === "yesterday") {
    const from = new Date(todayStart);
    from.setUTCDate(from.getUTCDate() - 1);
    return { from, to: todayStart };
  }
  if (range === "last7") {
    const from = new Date(todayStart);
    from.setUTCDate(from.getUTCDate() - 7);
    return { from, to: now };
  }
  if (range === "last30") {
    const from = new Date(todayStart);
    from.setUTCDate(from.getUTCDate() - 30);
    return { from, to: now };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(range)) {
    const from = new Date(`${range}T00:00:00.000Z`);
    const to = new Date(`${range}T23:59:59.999Z`);
    if (!Number.isNaN(from.getTime())) return { from, to };
  }
  const from = new Date(todayStart);
  from.setUTCDate(from.getUTCDate() - 7);
  return { from, to: now };
}

export async function GET(request: Request) {
  try {
    await ensureTables();
    await requireStaff();
    const url = new URL(request.url);
    const range = (url.searchParams.get("historyRange") ?? url.searchParams.get("range") ?? "last7").trim();
    const { from, to } = historyRangeBounds(range);
    const [configs, historyRows] = await Promise.all([
      readSavedConfigs(),
      db
        .select()
        .from(cronExecutionLogs)
        .where(and(gte(cronExecutionLogs.createdAt, from), lt(cronExecutionLogs.createdAt, to)))
        .orderBy(desc(cronExecutionLogs.createdAt), desc(cronExecutionLogs.id))
        .limit(200),
    ]);
    const stats = await getSummaryPreview(configs.automationCronConfig.unassignUntouchedNewAfter);
    const history = historyRows.map((r) => {
      const bd = (r.breakdown ?? {}) as { counts?: Record<string, number>; agents?: AgentAllocationBreakdown[] };
      return {
        id: r.id,
        runType: r.runType,
        rulesRan: r.rulesRan ?? [],
        totalProcessed: r.totalProcessed ?? 0,
        counts: bd.counts ?? {},
        agentAllocationBreakdown: bd.agents ?? [],
        triggeredByName: r.triggeredByName,
        triggeredByRole: r.triggeredByRole,
        createdAt: r.createdAt ? r.createdAt.toISOString() : null,
      };
    });
    return ok({
      preview: stats,
      automationCronConfig: configs.automationCronConfig,
      autoScheduleConfig: configs.autoScheduleConfig,
      history,
      historyRange: range,
      dryRun: true,
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    await ensureTables();
    const staff = await requireStaff();
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      rule?: keyof AutomationCronOptions;
      options?: Partial<AutomationCronOptions>;
      autoSchedule?: Partial<AutoScheduleConfig> & Record<string, unknown>;
    };

    const saved = await readSavedConfigs();

    if (body.action === "save-config") {
      if (staff.role !== "ADMIN" && staff.role !== "HR" && staff.role !== "MANAGER") {
        return fail("Staff access required", 403);
      }
      const nextCron = body.options
        ? parseCronOptions({ ...saved.automationCronConfig, ...body.options })
        : saved.automationCronConfig;
      const nextSchedule = body.autoSchedule
        ? parseAutoSchedule({
            ...saved.autoScheduleConfig,
            ...body.autoSchedule,
            rules: body.autoSchedule.rules
              ? { ...saved.autoScheduleConfig.rules, ...body.autoSchedule.rules }
              : saved.autoScheduleConfig.rules,
            updatedAt: new Date().toISOString(),
          })
        : saved.autoScheduleConfig;

      await Promise.all([
        upsertSetting("automation_cron_config", JSON.stringify(nextCron), staff.id),
        upsertSetting("auto_schedule_config", JSON.stringify(nextSchedule), staff.id),
      ]);

      await Promise.all([
        audit({
          actorId: staff.id,
          actorRole: staff.role,
          action: "AUTOMATION_CONFIG_SAVED",
          detail: `Automation & Auto-Schedule configuration updated (autoSchedule.enabled=${nextSchedule.enabled}, frequency=${nextSchedule.frequency})`,
          meta: { automationCronConfig: nextCron, autoScheduleConfig: nextSchedule },
        }),
        logAdminAudit({
          admin: { id: staff.id, name: staff.name, role: staff.role },
          action: "AUTOMATION_CONFIG_SAVED",
          targetType: "system_settings",
          targetId: "automation_cron_config,auto_schedule_config",
          detail: `Saved Automation / Cron & Auto-Schedule settings`,
          meta: { automationCronConfig: nextCron, autoScheduleConfig: nextSchedule },
          request,
        }),
      ]);

      const preview = await getSummaryPreview();
      return ok({
        saved: true,
        automationCronConfig: nextCron,
        autoScheduleConfig: nextSchedule,
        preview,
      });
    }

    // Individual one-click rule run: { action: "run-rule", rule: "assignReadyToAssign" }
    const RULE_KEYS: Array<keyof AutomationCronOptions> = [
      "assignReadyToAssign",
      "unassignUntouchedNew",
      "cycleRejectedLeads",
      "archiveApprovedDeals",
      "closeStaleDialers",
      "routeLostLeadsToResearch",
    ];
    const singleRule =
      body.action === "run-rule" || body.action === "runRule" ? body.rule : undefined;
    if (body.action === "run-rule" || body.action === "runRule") {
      if (!singleRule || !RULE_KEYS.includes(singleRule)) {
        return fail("rule must be one of the 6 automation rules", 422);
      }
    }
    const effectiveOptions: AutomationCronOptions = singleRule
      ? {
          assignReadyToAssign: false,
          unassignUntouchedNew: false,
          unassignUntouchedNewAfter: body.options?.unassignUntouchedNewAfter ?? saved.automationCronConfig.unassignUntouchedNewAfter ?? "24h",
          cycleRejectedLeads: false,
          archiveApprovedDeals: false,
          closeStaleDialers: false,
          routeLostLeadsToResearch: false,
          [singleRule]: true,
        }
      : body.options
        ? parseCronOptions({ ...saved.automationCronConfig, ...body.options })
        : saved.automationCronConfig;

    if (!singleRule) {
      // Persist the checked options when running the full job
      await upsertSetting("automation_cron_config", JSON.stringify(effectiveOptions), staff.id);
    }

    const result = await runCleanup(
      { id: staff.id, name: staff.name, role: staff.role },
      effectiveOptions,
      singleRule ? "RULE" : "FULL",
    );
    return ok(result);
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST"] }, { status: 200, headers: { Allow: "GET, POST, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST"] }, { status: 200, headers: { Allow: "GET, POST, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST"] }, { status: 200, headers: { Allow: "GET, POST, OPTIONS" } });
}
