"use client";

import { useState } from "react";
import { Banknote, Loader2, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, Textarea } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { inr } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * Manual Bonus / Deduction popup.
 *
 * Replaces the old one-click `+500` / `-500` buttons, which adjusted a live
 * wallet with no amount choice, no justification and no entry in the audit
 * trails. The quick amount is now a PRE-FILL: the button opens this sheet with
 * +500 or -500 already typed, Management edits it to any value (e.g. +1200,
 * -250, +5000), a reason is mandatory, and the change is written to the wallet
 * plus BOTH audit trails.
 */
export function WalletAdjustButton({
  userId,
  userName,
  walletPending,
  preset,
  onDone,
}: {
  userId: string;
  userName: string;
  walletPending?: string | number | null;
  /** the quick amount this button used to apply directly */
  preset: 500 | -500;
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(Math.abs(preset)));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const numeric = Number(String(amount).replace(/[^\d.]/g, ""));
  const valid = Number.isFinite(numeric) && numeric > 0 && numeric <= 1_000_000;
  const signed = preset >= 0 ? numeric : -numeric;
  const reasonOk = reason.trim().length >= 4;

  function openSheet() {
    setAmount(String(Math.abs(preset)));
    setReason("");
    setOpen(true);
  }

  async function apply() {
    if (!valid) return toast.error("Enter an amount between ₹1 and ₹10,00,000");
    if (!reasonOk) return toast.error("A reason / remark of at least 4 characters is required");
    setBusy(true);
    try {
      const res = await fetch("/api/agents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, walletAdjust: signed, reason: reason.trim() }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Adjustment failed (${res.status})`);
      toast.success(`${signed > 0 ? "Credited" : "Deducted"} ${inr(Math.abs(signed))} ${signed > 0 ? "to" : "from"} ${userName}`);
      setOpen(false);
      onDone?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Adjustment failed");
    } finally {
      setBusy(false);
    }
  }

  const credit = preset >= 0;

  return (
    <>
      <Button
        size="xs"
        variant={credit ? "outline" : "ghost"}
        className={credit ? undefined : "text-rose-600"}
        title={`Manual ${credit ? "bonus" : "deduction"} — opens a popup where you can type any amount`}
        onClick={openSheet}
      >
        {credit ? <Plus className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
        {credit ? "+" : "−"}
        {Math.abs(preset)}
      </Button>

      <Sheet
        open={open}
        onOpenChange={(v) => !busy && setOpen(v)}
        title={credit ? "Manual bonus" : "Manual deduction"}
        description={`${userName}${walletPending !== undefined && walletPending !== null ? ` · pending ${inr(walletPending)}` : ""}`}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Badge variant={credit ? "success" : "danger"}>
              {credit ? "Credit" : "Deduct"} {valid ? inr(Math.abs(signed)) : "—"}
            </Badge>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={busy || !valid || !reasonOk} onClick={() => void apply()}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Banknote className="h-3.5 w-3.5" />}
                Apply to wallet
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-3 p-4">
          <div className="space-y-1">
            <Label htmlFor="adjust-amount">Amount (₹)</Label>
            <Input
              id="adjust-amount"
              inputMode="decimal"
              value={amount}
              disabled={busy}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="500"
              className="font-mono"
            />
            <p className="text-[10px] leading-snug text-muted-foreground">
              Pre-filled with {credit ? "+" : "−"}₹{Math.abs(preset)} — type any amount, for example{" "}
              {credit ? "+1200 or +5000" : "-250 or -1200"}. Maximum ₹10,00,000 per adjustment.
            </p>
            <div className="flex flex-wrap gap-1">
              {[100, 250, 500, 1000, 1200, 2500, 5000].map((v) => (
                <button
                  key={v}
                  type="button"
                  disabled={busy}
                  onClick={() => setAmount(String(v))}
                  className="rounded-lg border px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  ₹{v}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="adjust-reason">
              Reason / remark <span className="text-rose-600">*</span>
            </Label>
            <Textarea
              id="adjust-reason"
              rows={2}
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              placeholder={credit ? "Festival incentive approved by HR" : "Recovery for advance payout"}
            />
            {!reasonOk && reason.length > 0 ? (
              <p className="text-[10px] font-semibold text-rose-600">At least 4 characters.</p>
            ) : (
              <p className="text-[10px] leading-snug text-muted-foreground">
                Mandatory. Stored against the wallet movement in the immutable admin audit trail and shown in the
                agent&apos;s Profile Activity Log.
              </p>
            )}
          </div>

          <p className="rounded-lg bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-muted-foreground">
            Applies immediately to <strong>wallet pending</strong> and <strong>wallet total</strong> in live Supabase
            (floored at ₹0, so a deduction can never make a balance negative). No lead, deal or payout record is
            altered.
          </p>
        </div>
      </Sheet>
    </>
  );
}
