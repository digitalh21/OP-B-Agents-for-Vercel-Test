"use client";

import { useEffect, useState } from "react";
import { Clock3, Minus, Pencil } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { computeQueueNo, msUntilNextQueueStep } from "@/lib/request-queue";
import { safeJson } from "@/lib/safe-json";

/**
 * Live Queue # badge for a request.
 *
 * The number is computed from the stored `initial_queue_no` + `queue_step_minutes`
 * and the request's `created_at`, then re-computed exactly when the next step is
 * due (a single setTimeout — no polling, no cron). It never drops below 1.
 *
 * Shown to EVERYONE. When `canAdjust` is true (management / Admin) a small
 * "−1" control appears: it persists a lower starting value through
 * `POST /api/support/queue`, so the Queue # drops immediately for every viewer.
 */
export function QueueBadge({
  ticketId,
  entity,
  entityId,
  initialQueueNo,
  stepMinutes,
  createdAt,
  queueOverride,
  size = "sm",
  canAdjust = false,
  className,
}: {
  /** Required for the management "−1" control (helpdesk tickets). */
  ticketId?: string | number;
  /** Generic queue item (approvals, lead requests, corrections …). */
  entity?: string;
  entityId?: string | number;
  initialQueueNo?: number | null;
  stepMinutes?: number | null;
  /** Management "Edit Queue #" override (wins over the countdown). */
  queueOverride?: number | null;
  createdAt?: string | null;
  size?: "sm" | "md";
  canAdjust?: boolean;
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [initial, setInitial] = useState<number | null | undefined>(initialQueueNo ?? null);
  const [override, setOverride] = useState<number | null | undefined>(queueOverride ?? null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState("");

  // Keep in sync when the host re-renders with fresh data.
  useEffect(() => {
    if (initialQueueNo !== undefined) setInitial(initialQueueNo ?? null);
  }, [initialQueueNo]);
  useEffect(() => {
    if (queueOverride !== undefined) setOverride(queueOverride ?? null);
  }, [queueOverride]);

  useEffect(() => {
    if (!initial) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const wait = Math.max(1000, msUntilNextQueueStep(stepMinutes, createdAt, Date.now()) + 250);
      timer = setTimeout(() => {
        setNow(Date.now());
        schedule();
      }, Math.min(wait, 60_000));
    };
    schedule();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [initial, stepMinutes, createdAt]);

  /** delta: -1 / -5 … ; setValue: absolute "Edit Queue #". */
  const hasTicket = ticketId !== undefined && ticketId !== null && String(ticketId) !== "";
  const hasEntity = Boolean(entity && entityId !== undefined && entityId !== null && String(entityId) !== "");
  const canControl = hasTicket || hasEntity;

  async function adjust(opts: { delta?: number; setValue?: number }) {
    if (!canControl || busy) return;
    setBusy(true);
    try {
      const target = hasTicket ? { ticketId } : { entity, entityId };
      const res = await fetch("/api/queue/adjust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          opts.setValue !== undefined ? { ...target, queueNo: opts.setValue } : { ...target, delta: opts.delta ?? -1 },
        ),
      });
      const json = (await safeJson(res)) as {
        ok?: boolean;
        initialQueueNo?: number;
        queueOverride?: number | null;
        queueNo?: number;
        error?: string;
      };
      if (!res.ok || json?.error) throw new Error(json?.error ?? "Could not move the queue number");
      if (typeof json.initialQueueNo === "number") setInitial(json.initialQueueNo);
      setOverride(json.queueOverride ?? null);
      setNow(Date.now());
      setEditing(false);
      toast.success(
        opts.setValue !== undefined
          ? `Queue number updated to ${json.queueNo ?? opts.setValue}`
          : `Queue moved forward — number reduced by ${Math.abs(opts.delta ?? 1)}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not move the queue number");
    } finally {
      setBusy(false);
    }
  }

  const queueNo = computeQueueNo(initial, stepMinutes, createdAt, now, override);
  const showAdjust = canAdjust && canControl;

  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      {queueNo !== null ? (
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 font-bold text-blue-800",
            size === "md" ? "px-2.5 py-1 text-xs" : "px-2 py-0.5 text-[10px]",
          )}
          title={`Queue position — decreases by 1 every ${stepMinutes ?? 2} minute(s)`}
        >
          <Clock3 className={size === "md" ? "h-3.5 w-3.5" : "h-3 w-3"} aria-hidden />
          Queue #{queueNo}
          {showAdjust ? (
            <>
              {([-1, -5] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void adjust({ delta: d });
                  }}
                  disabled={busy}
                  aria-label={`Decrease queue number by ${Math.abs(d)}`}
                  title={`Decrease queue number by ${Math.abs(d)} (management)`}
                  className="ml-0.5 inline-flex h-4 items-center justify-center rounded-full border border-blue-300 bg-white px-1 text-[9px] font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                >
                  −{Math.abs(d)}
                </button>
              ))}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setEditValue(String(queueNo ?? 1));
                  setEditing(true);
                }}
                disabled={busy}
                aria-label="Edit queue number"
                title="Edit Queue # (management)"
                className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full border border-blue-300 bg-white text-blue-700 hover:bg-blue-100 disabled:opacity-50"
              >
                <Pencil className="h-2.5 w-2.5" aria-hidden />
              </button>
            </>
          ) : null}
        </span>
      ) : null}
      {showAdjust && editing ? (
        <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <input
            type="number"
            min={1}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value.replace(/[^0-9]/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void adjust({ setValue: Math.max(1, Number(editValue) || 1) });
              }
              if (e.key === "Escape") setEditing(false);
            }}
            aria-label="New queue number"
            className="h-6 w-14 rounded-md border border-blue-300 bg-white px-1.5 text-[11px] font-bold text-blue-800"
          />
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void adjust({ setValue: Math.max(1, Number(editValue) || 1) });
            }}
            className="rounded-md bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white disabled:opacity-50"
          >
            Save
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setEditing(false);
            }}
            className="rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600"
          >
            Cancel
          </button>
        </span>
      ) : null}
    </span>
  );
}
