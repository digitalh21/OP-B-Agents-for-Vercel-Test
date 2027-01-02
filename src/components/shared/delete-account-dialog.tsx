"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { safeJson } from "@/lib/safe-json";

/**
 * Delete Account — Admin/Management only.
 *
 * Two-step by design: the button opens a confirmation sheet that will not arm
 * until the operator types the literal word DELETE or the user's Custom User ID
 * (e.g. AGS-1005). The same phrase is re-validated SERVER-SIDE by
 * DELETE /api/agents, so the modal is a safeguard, not the gate.
 *
 * The server decides between a hard delete and an archive: an account with deal,
 * payout, bonus or ticket history is anonymised and deactivated instead of
 * removed, so financial reporting never loses rows. The response says which
 * happened and why, and both paths are written to the immutable admin trail.
 */

export function DeleteAccountButton({
  userId,
  userName,
  customUserId,
  viewerRole,
  onDone,
  size = "xs",
}: {
  userId: string;
  userName: string;
  customUserId?: string | null;
  viewerRole?: string;
  onDone?: () => void;
  size?: "xs" | "sm";
}) {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  // Only Admin / Management may remove an account.
  const allowed = !viewerRole || ["ADMIN", "MANAGER", "HR"].includes(viewerRole);
  if (!allowed || !userId) return null;

  const expected = customUserId?.trim() ? customUserId.trim().toUpperCase() : "";
  const armed = phrase.trim() === "DELETE" || (expected.length > 0 && phrase.trim().toUpperCase() === expected);

  async function confirm() {
    if (!armed) return;
    setBusy(true);
    setResult(null);
    try {
      const params = new URLSearchParams({ id: userId, confirm: phrase.trim() });
      const res = await fetch(`/api/agents?${params.toString()}`, { method: "DELETE" });
      const json = (await safeJson(res)) as {
        error?: string;
        mode?: "hard-delete" | "archive";
        deleted?: boolean;
        archived?: boolean;
        reason?: string;
        name?: string;
      };
      if (!res.ok) throw new Error(json?.error ?? `Delete failed (${res.status})`);
      if (json.mode === "archive") {
        setResult(json.reason ?? "Archived — dependent history retained.");
        toast.warning(`${json.name ?? "Account"} archived, not deleted`, {
          description: json.reason ?? "Deal / payout / bonus / ticket history was retained.",
          duration: 9000,
        });
      } else {
        toast.success(`${json.name ?? "Account"} permanently deleted and their leads unassigned`);
        setOpen(false);
        setPhrase("");
        onDone?.();
        return;
      }
      onDone?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size={size}
        variant="ghost"
        className="shrink-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
        title={`Delete ${userName}'s account`}
        onClick={() => {
          setResult(null);
          setPhrase("");
          setOpen(true);
        }}
      >
        <Trash2 className={size === "xs" ? "h-3 w-3" : "h-3.5 w-3.5"} /> Delete Account
      </Button>

      <Sheet
        open={open}
        onOpenChange={(v) => {
          if (busy) return; // never dismiss mid-request
          setOpen(v);
          if (!v) setPhrase("");
        }}
        title="Delete account"
        description={`${userName}${customUserId ? ` · ${customUserId}` : ""}`}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="destructive" disabled={!armed || busy} onClick={() => void confirm()}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              Permanently delete
            </Button>
          </div>
        }
      >
        <div className="space-y-3 p-4">
          <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3">
            <AlertTriangle className="mt-px h-4 w-4 shrink-0 text-rose-600" />
            <div className="min-w-0 space-y-1 text-[11px] leading-snug text-rose-900">
              <p className="font-bold">This cannot be undone from the UI.</p>
              <p>
                Every lead assigned to {userName} is released back to the unassigned pool in both the Leadsheet and the
                Lead Pipeline before anything else happens.
              </p>
              <p>
                If the account has <strong>deal, payout, bonus or ticket history</strong>, it is{" "}
                <strong>archived and anonymised instead of deleted</strong> so financial reporting never loses rows. You
                will be told which happened.
              </p>
              <p>The action is recorded permanently in the immutable admin audit trail with your name and IP.</p>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="delete-confirm">
              Type <code className="rounded bg-slate-100 px-1 font-mono text-[11px]">DELETE</code>
              {expected ? (
                <>
                  {" "}
                  or the Custom ID <code className="rounded bg-slate-100 px-1 font-mono text-[11px]">{expected}</code>
                </>
              ) : null}{" "}
              to confirm
            </Label>
            <Input
              id="delete-confirm"
              value={phrase}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder={expected || "DELETE"}
              className="font-mono"
            />
            <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <Badge variant={armed ? "success" : "muted"}>{armed ? "Confirmed" : "Awaiting confirmation"}</Badge>
              {armed ? "The delete button is now armed." : "The button stays disabled until the phrase matches exactly."}
            </p>
          </div>

          {result ? (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-900">
              {result}
            </p>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
