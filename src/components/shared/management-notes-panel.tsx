"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Lock, MessageSquarePlus, RefreshCw, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Label, NativeSelect, Textarea } from "@/components/ui/field";
import { cn, dateTime } from "@/lib/utils";
import {
  NOTE_COMMANDS,
  canUseManagementNotes,
  commandLabel,
  type ManagementNote,
  type NoteEntityType,
} from "@/lib/management-notes";

import { safeJson } from "@/lib/safe-json";
/**
 * Management-Only Private Notes & Commands.
 *
 * Mounted inside Help Desk, Approvals Center, Lead Submissions, Agent Profiles
 * and Open Lead (Lead Detail). The component self-gates on the SESSION role:
 * for an agent it renders NOTHING and never even calls the API (which would
 * answer 403 anyway) — so management notes can never leak into an agent's UI.
 */
export function ManagementNotesPanel({
  entityType,
  entityId,
  compact = false,
}: {
  entityType: NoteEntityType;
  entityId: string | number;
  compact?: boolean;
}) {
  const id = String(entityId ?? "").trim();
  const [role, setRole] = useState<string | null>(null);
  const [notes, setNotes] = useState<ManagementNote[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [command, setCommand] = useState("NOTE");
  // Always expanded: the Internal Note box is visible immediately on every
  // surface (no "Show" click needed). The toggle only lets you collapse it.
  const [open, setOpen] = useState(true);

  // Session role comes from the nearest explicit prop-free source: the auth probe.
  useEffect(() => {
    let alive = true;
    void fetch("/api/me/performance-summary", { method: "GET", cache: "no-store" })
      .then(async (r) => (r.ok ? await safeJson(r) : null))
      .catch(() => null)
      .then((json: { user?: { role?: string } } | null) => {
        if (!alive) return;
        if (json?.user?.role) setRole(json.user.role);
      });
    return () => {
      alive = false;
    };
  }, []);

  const allowed = canUseManagementNotes(role);

  const load = useCallback(async () => {
    if (!allowed || !id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/management-notes?entityType=${entityType}&entityId=${encodeURIComponent(id)}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await safeJson(res)) as { notes?: ManagementNote[] };
      setNotes(json.notes ?? []);
    } catch {
      /* silent — panel is optional */
    } finally {
      setLoading(false);
    }
  }, [allowed, entityType, id]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // Agents never see this panel at all.
  if (!allowed) return null;

  async function add() {
    if (text.trim().length < 2) {
      toast.error("Write a note (min 2 characters)");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/management-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityType, entityId: id, noteText: text.trim(), commandType: command }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "Could not save the note");
      toast.success("Management note saved");
      setText("");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the note");
    } finally {
      setBusy(false);
    }
  }

  async function remove(noteId: number) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/management-notes?id=${noteId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not delete the note");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the note");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="rounded-xl border border-violet-200 bg-violet-50/50 p-3"
      aria-label="Management notes and commands"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-violet-800">
          <Lock className="h-3.5 w-3.5" /> Management Notes &amp; Commands
          <Badge variant="muted">private</Badge>
        </p>
        <div className="flex items-center gap-1">
          {!compact ? (
            <Button size="xs" variant="ghost" onClick={() => void load()} disabled={loading || !open}>
              {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Refresh
            </Button>
          ) : null}
          {compact ? (
            <Button size="xs" variant="outline" onClick={() => setOpen((v) => !v)}>
              {open ? "Hide" : `Show${notes.length ? ` (${notes.length})` : ""}`}
            </Button>
          ) : null}
        </div>
      </div>
      <p className="mt-1 text-[10px] text-violet-800/80">
        Visible to management only — agents never receive these notes or commands.
      </p>

      {open ? (
        <>
          <div className="mt-2 space-y-2 rounded-lg border border-violet-200 bg-white p-2">
            <div className="grid gap-2 sm:grid-cols-[180px_1fr]">
              <div className="space-y-1">
                <Label htmlFor={`mn-cmd-${id}`}>Command</Label>
                <NativeSelect id={`mn-cmd-${id}`} value={command} onChange={(e) => setCommand(e.target.value)}>
                  {NOTE_COMMANDS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`mn-text-${id}`}>Note / instruction</Label>
                <Textarea
                  id={`mn-text-${id}`}
                  rows={2}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Internal instruction for management — never shown to the agent."
                  maxLength={4000}
                />
              </div>
            </div>
            <Button size="xs" disabled={busy} onClick={() => void add()}>
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <MessageSquarePlus className="h-3 w-3" />} Add note / command
            </Button>
          </div>

          {loading && notes.length === 0 ? (
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-violet-800">
              <Loader2 className="h-3 w-3 animate-spin" /> Loading notes…
            </p>
          ) : notes.length === 0 ? (
            <p className="mt-2 text-[11px] text-violet-800/80">No management notes on this record yet.</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {notes.map((n) => (
                <li key={n.id} className="rounded-lg border border-violet-200 bg-white p-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase",
                        n.commandType === "NOTE"
                          ? "border-slate-200 bg-slate-50 text-slate-600"
                          : "border-violet-300 bg-violet-100 text-violet-800",
                      )}
                    >
                      {commandLabel(n.commandType)}
                    </span>
                    <span className="flex items-center gap-2 text-[10px] text-muted-foreground">
                      {n.createdByName ?? "Management"} · {dateTime(n.createdAt)}
                      <button type="button" onClick={() => void remove(n.id)} aria-label="Delete note" className="rounded p-0.5 hover:bg-rose-50">
                        <Trash2 className="h-3 w-3 text-rose-600" />
                      </button>
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-[12px] text-slate-700">{n.noteText}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </section>
  );
}
