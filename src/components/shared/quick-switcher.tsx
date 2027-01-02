"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Undo2, UserRoundCog } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/field";
import { useApp } from "@/components/app-shell";
import { safeJson } from "@/lib/safe-json";

/**
 * Dashboard quick "Switch as User / Admin" switcher.
 *
 * Sits in the main dashboard header so an Admin can preview any Agent or HR
 * account — or jump straight back — without navigating into Agents & HR first.
 *
 * It calls the same audited endpoint as the directory button
 * (POST/DELETE /api/auth/impersonate), which keeps the Admin's own id in a
 * separate signed cookie, so reverting never requires signing in again. The
 * server also refuses to preview an account that outranks the caller.
 */

type Candidate = { id: string; name: string; role: string; email: string; isActive: boolean; customUserId: string | null };

/** Seniority order — mirrors ROLE_RANK in /api/auth/impersonate. */
const ROLE_RANK: Record<string, number> = { AGENT: 1, MANAGER: 2, HR: 3, ADMIN: 4 };

export function QuickSwitcher() {
  const router = useRouter();
  const { user, impersonator } = useApp();
  const [people, setPeople] = useState<Candidate[]>([]);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);

  // Only management sees the switcher at all.
  const isStaff = ["ADMIN", "HR", "MANAGER"].includes(user.role);

  useEffect(() => {
    if (!isStaff || impersonator) return;
    let alive = true;
    fetch("/api/agents", { cache: "no-store" })
      .then(async (r) => await safeJson(r))
      .then((j: { rows?: Candidate[] }) => {
        if (!alive) return;
        // You can only preview accounts that do not outrank you, and never yourself.
        const limit = ROLE_RANK[user.role] ?? 0;
        setPeople(
          (j.rows ?? [])
            .filter((p) => p.id !== user.id && p.isActive && (ROLE_RANK[p.role] ?? 0) <= limit)
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isStaff, impersonator, user.id, user.role]);

  if (!isStaff) return null;

  async function switchTo(id: string) {
    if (!id) return;
    const target = people.find((p) => p.id === id);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/impersonate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: id }),
      });
      const json = (await safeJson(res)) as { error?: string; redirect?: string };
      if (!res.ok) throw new Error(json?.error ?? `Could not switch (${res.status})`);
      toast.success(`Switched as ${target?.name ?? "user"} — use the amber banner to revert`);
      setPick("");
      // Land on the TARGET's own home route (agents go to My Leads), then re-run
      // the server components so nav, quotas and role gates all re-resolve.
      router.push(json.redirect ?? "/dashboard");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not switch user");
      setBusy(false);
    }
  }

  async function revert() {
    setBusy(true);
    try {
      const res = await fetch("/api/auth/impersonate", { method: "DELETE" });
      const json = (await safeJson(res)) as { error?: string; redirect?: string };
      if (!res.ok) throw new Error(json?.error ?? `Could not revert (${res.status})`);
      toast.success("Reverted back to Admin");
      router.push(json.redirect ?? "/dashboard");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not revert");
      setBusy(false);
    }
  }

  // While switched, the only useful control is the way back.
  if (impersonator) {
    return (
      <Button
        size="xs"
        className="shrink-0 border-white/40 bg-white/20 text-white hover:bg-white/30"
        disabled={busy}
        onClick={() => void revert()}
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />}
        Revert back to Admin
      </Button>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <NativeSelect
        aria-label="Switch as user"
        value={pick}
        disabled={busy || people.length === 0}
        onChange={(e) => {
          setPick(e.target.value);
          void switchTo(e.target.value);
        }}
        className="h-7 w-auto max-w-[13rem] border-white/40 bg-white/20 text-[11px] font-semibold text-white"
      >
        <option value="" className="text-slate-900">
          Switch as User / Admin…
        </option>
        {people.map((p) => (
          <option key={p.id} value={p.id} className="text-slate-900">
            {p.name} · {p.role}
            {p.customUserId ? ` · ${p.customUserId}` : ""}
          </option>
        ))}
      </NativeSelect>
      <span className="hidden items-center gap-1 text-[10px] font-semibold text-white/80 lg:inline-flex">
        <UserRoundCog className="h-3 w-3" /> preview mode
      </span>
    </div>
  );
}
