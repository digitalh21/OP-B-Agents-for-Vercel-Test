"use client";

import { useEffect, useState } from "react";
import { Users2 } from "lucide-react";
import { safeJson } from "@/lib/safe-json";

type Entry = { level: "admin" | "manager" | "teamLead"; label: string; name: string; role: string };

const TONE: Record<string, string> = {
  admin: "border-violet-300 bg-violet-50 text-violet-800",
  manager: "border-blue-300 bg-blue-50 text-blue-800",
  teamLead: "border-amber-300 bg-amber-50 text-amber-800",
};

/**
 * Reporting line shown on the agent's own portal.
 * The server already removed the levels an Admin hid (Profile Visibility
 * Settings in Agents & HR -> Org Hierarchy & Tree), so this renders only what
 * the agent is allowed to see.
 */
export function ReportingLine() {
  const [rows, setRows] = useState<Entry[] | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/agent/reporting", { cache: "no-store" })
      .then(async (r) => (r.ok ? await safeJson(r) : null))
      .then((j: { reporting?: Entry[] } | null) => {
        if (alive) setRows(j?.reporting ?? []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!rows || rows.length === 0) return null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
        <Users2 className="h-3.5 w-3.5" aria-hidden="true" /> Your reporting line
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {rows.map((r) => (
          <span key={r.level} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${TONE[r.level]}`}>
            {r.label}: {r.name}
          </span>
        ))}
      </div>
    </div>
  );
}
