"use client";

import { useState } from "react";
import { BadgeCheck, IndianRupee, Loader2, Save, ShieldAlert, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard } from "@/components/ui/field";

/**
 * Management override controls for a single agent.
 *
 * Rendered inside the SAME AgentProfileView the agent sees (via /agents/<id>),
 * so Management gets direct, real-time edit rights over the mirrored profile:
 * KYC status (including Reupload), wallet balances and account status.
 *
 * Every write goes through PATCH /api/agent/profile, which is staff-gated,
 * validates the KYC status against a canonical set, rejects negative or
 * implausible balances, REQUIRES a written reason for any money movement, and
 * records a BALANCE_OVERRIDE / PROFILE_UPDATED audit entry.
 */

/** Canonical lifecycle states — mirrors KYC_STATUSES in the API route. */
const KYC_OPTIONS = [
  { value: "NOT_SUBMITTED", label: "Not submitted" },
  { value: "UNDER_REVIEW", label: "Pending / Under review" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "REUPLOAD", label: "Reupload requested" },
] as const;

function kycBadge(status: string): "success" | "warn" | "danger" | "muted" {
  if (status === "APPROVED") return "success";
  if (status === "UNDER_REVIEW" || status === "PENDING") return "warn";
  if (status === "REJECTED" || status === "REUPLOAD") return "danger";
  return "muted";
}

export function AgentOverrides({
  targetName,
  kycStatus,
  walletTotal,
  walletPending,
  walletApproved,
  isActive,
  onPatch,
}: {
  targetName: string;
  kycStatus: string;
  walletTotal: string;
  walletPending: string;
  walletApproved: string;
  isActive: boolean;
  /** the parent's PATCH helper — it reloads the profile and toasts on success */
  onPatch: (body: Record<string, unknown>) => Promise<boolean>;
}) {
  const [status, setStatus] = useState(kycStatus === "PENDING" ? "UNDER_REVIEW" : kycStatus);
  const [reason, setReason] = useState("");
  const [total, setTotal] = useState(walletTotal);
  const [pending, setPending] = useState(walletPending);
  const [approved, setApproved] = useState(walletApproved);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, body: Record<string, unknown>) {
    setBusy(key);
    await onPatch(body);
    setBusy(null);
  }

  const moneyChanged =
    total !== walletTotal || pending !== walletPending || approved !== walletApproved;
  const reasonTooShort = moneyChanged && reason.trim().length < 4;

  return (
    <SectionCard
      title={`Management overrides — ${targetName}`}
      icon={<UserCog className="h-3.5 w-3.5" />}
      action={<Badge variant="warn">Admin / HR only</Badge>}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---------------- KYC status ---------------- */}
        <div className="space-y-2 rounded-xl border p-3">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
            <BadgeCheck className="h-3.5 w-3.5" /> KYC status
          </p>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">Current</span>
            <Badge variant={kycBadge(kycStatus)}>{kycStatus}</Badge>
          </div>
          <div className="space-y-1">
            <Label>Set status</Label>
            <NativeSelect value={status} disabled={busy !== null} onChange={(e) => setStatus(e.target.value)}>
              {KYC_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label>Note shown to the agent</Label>
            <Input
              value={reason}
              disabled={busy !== null}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Aadhaar photo blurred — reupload a clear copy"
            />
            <p className="text-[10px] leading-snug text-muted-foreground">
              <strong>Reupload</strong> sends the account back to the agent for fresh documents;{" "}
              <strong>Rejected</strong> blocks payout until reviewed again.
            </p>
          </div>
          <Button
            size="sm"
            className="w-full"
            disabled={busy !== null || status === (kycStatus === "PENDING" ? "UNDER_REVIEW" : kycStatus)}
            onClick={() => void run("kyc", { kycStatus: status })}
          >
            {busy === "kyc" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Apply KYC status
          </Button>
        </div>

        {/* ---------------- balances ---------------- */}
        <div className="space-y-2 rounded-xl border p-3">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
            <IndianRupee className="h-3.5 w-3.5" /> Wallet balances
          </p>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label>Total</Label>
              <Input
                inputMode="decimal"
                value={total}
                disabled={busy !== null}
                onChange={(e) => setTotal(e.target.value.replace(/[^\d.]/g, ""))}
              />
            </div>
            <div className="space-y-1">
              <Label>Pending</Label>
              <Input
                inputMode="decimal"
                value={pending}
                disabled={busy !== null}
                onChange={(e) => setPending(e.target.value.replace(/[^\d.]/g, ""))}
              />
            </div>
            <div className="space-y-1">
              <Label>Withdrawn</Label>
              <Input
                inputMode="decimal"
                value={approved}
                disabled={busy !== null}
                onChange={(e) => setApproved(e.target.value.replace(/[^\d.]/g, ""))}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label>
              Reason <span className="text-rose-600">*</span>
            </Label>
            <Input
              value={reason}
              disabled={busy !== null}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Slab correction for March payouts"
            />
            {reasonTooShort ? (
              <p className="flex items-center gap-1 text-[10px] font-semibold text-rose-600">
                <ShieldAlert className="h-3 w-3" /> A reason of at least 4 characters is required to move money.
              </p>
            ) : (
              <p className="text-[10px] leading-snug text-muted-foreground">
                Mandatory for balance changes — recorded in the audit log as BALANCE_OVERRIDE with your name.
              </p>
            )}
          </div>
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            disabled={busy !== null || !moneyChanged || Boolean(reasonTooShort)}
            onClick={() =>
              void run("wallet", {
                walletTotal: total,
                walletPending: pending,
                walletApproved: approved,
                reason: reason.trim(),
              })
            }
          >
            {busy === "wallet" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Apply balance override
          </Button>
        </div>
      </div>

      {/* ---------------- account status ---------------- */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
        <div className="min-w-0">
          <p className="text-xs font-bold">Account access</p>
          <p className="text-[11px] leading-snug text-muted-foreground">
            Disabling blocks sign-in immediately and hides the agent from assignment.
          </p>
        </div>
        <Button
          size="sm"
          variant={isActive ? "outline" : "success"}
          disabled={busy !== null}
          onClick={() => void run("active", { isActive: !isActive })}
        >
          {busy === "active" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {isActive ? "Disable account" : "Re-enable account"}
        </Button>
      </div>
    </SectionCard>
  );
}
