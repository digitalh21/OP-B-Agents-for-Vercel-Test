"use client";

import { useCallback, useEffect, useState } from "react";
import {
  BadgeCheck,
  Banknote,
  CalendarDays,
  IdCard,
  Loader2,
  Mail,
  MousePointerClick,
  Phone,
  Search,
  ShieldCheck,
  Undo2,
  UserRound,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { SafeImage } from "@/components/shared/safe-image";
import { SecureLink } from "@/components/shared/secure-link";
import { DeleteAccountButton } from "@/components/shared/delete-account-dialog";
import { cn, dateTime, inr } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * "Find Profile" — the universal user profile popup.
 *
 * Mirrors the "Find Lead" pattern used across the CRM: a small search-style
 * button next to a row that opens a Sheet with everything about that person,
 * read live from Supabase via GET /api/agent/profile?userId=&include=earnings
 * (the same endpoint the agent's own profile and the management mirror use, so
 * there is one source of truth and no duplicated query layer).
 *
 * Staff also get quick actions inside the modal — KYC status, account status and
 * "Switch as User" — which write through the existing audited endpoints and
 * refresh the modal in place, with no page reload.
 */

type KycDoc = { id: number; kind: string; fileName: string | null; url: string | null; verified: boolean | null; uploadedAt: string | null };
type Deal = { id: number; businessName: string | null; amount: string; commission: string; status: string; createdAt: string };
type Bonus = { id: number; amount: string; title: string | null; status: string; createdAt: string };
type Payout = { id: number; amount: string; method: string | null; status: string; createdAt: string };

type Profile = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  altPhone: string | null;
  guardianPhone: string | null;
  role: string;
  isActive: boolean;
  isOnline: boolean;
  avatarUrl: string | null;
  qualification: string | null;
  createdAt: string | null;
  kycStatus: string;
  kycAadhaarUrl: string | null;
  kycMarksheetUrl: string | null;
  kycPhotoUrl: string | null;
  kycPanUrl: string | null;
  bankName: string | null;
  bankAccount: string | null;
  bankIfsc: string | null;
  upiId: string | null;
  payoutLocked: boolean;
  walletTotal: string;
  walletPending: string;
  walletApproved: string;
  commissionPerDeal: string;
  activeSeconds: number;
  primaryNicheId: number | null;
  nicheName: string | null;
};

type Payload = {
  profile: Profile;
  viewer: { id: string; role: string; isSelf: boolean; canManage: boolean };
  /** short display ID (AGS-1001) — also accepted as the delete confirmation phrase */
  customUserId: string | null;
  companyEmail: string | null;
  idCardEmail: "company" | "personal";
  kycDocuments: KycDoc[];
  quota: { limit: number | null; clicks?: number; used?: number; remaining?: number; locked?: boolean; day?: string } | null;
  dailyLeadQuota: number | null;
  pipeline: Array<{ status: string; value: number }>;
  earnings?: Deal[];
  bonuses?: Bonus[];
  payouts?: Payout[];
  earningsSummary?: { approvedCommission: number; pendingCommission: number; bonusTotal: number; approvedCount: number };
};

/** Canonical KYC lifecycle — mirrors KYC_STATUSES in /api/agent/profile. */
const KYC_OPTIONS = [
  { value: "NOT_SUBMITTED", label: "Not submitted" },
  { value: "UNDER_REVIEW", label: "Pending / Under review" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "REUPLOAD", label: "Reupload requested" },
];

function kycTone(s: string): "success" | "warn" | "danger" | "muted" {
  if (s === "APPROVED") return "success";
  if (s === "UNDER_REVIEW" || s === "PENDING") return "warn";
  if (s === "REJECTED" || s === "REUPLOAD") return "danger";
  return "muted";
}

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b py-1.5 last:border-0">
      <span className="shrink-0 text-[11px] font-semibold text-muted-foreground">{label}</span>
      <span className={cn("min-w-0 break-words text-right text-[11px]", mono && "font-mono")}>{value ?? "—"}</span>
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: "warn" | "success" }) {
  return (
    <div className="rounded-lg border bg-slate-50/60 px-2.5 py-2">
      <p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-0.5 text-sm font-extrabold tabular-nums",
          tone === "warn" ? "text-amber-700" : tone === "success" ? "text-emerald-700" : "text-slate-900",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function SectionTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-700">
      {icon}
      {children}
    </p>
  );
}

export function UserProfileModal({
  userId,
  open,
  onClose,
  onChanged,
}: {
  userId: string | null;
  open: boolean;
  onClose: () => void;
  /** called after a management quick action succeeds, so lists can refresh */
  onChanged?: () => void;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [kyc, setKyc] = useState("");

  const load = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/agent/profile?userId=${encodeURIComponent(id)}&include=earnings`, { cache: "no-store" });
      const json = (await safeJson(res)) as Payload & { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Could not load profile (${res.status})`);
      setData(json);
      setKyc(json.profile.kycStatus === "PENDING" ? "UNDER_REVIEW" : json.profile.kycStatus);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load profile");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && userId) void load(userId);
    if (!open) setData(null);
  }, [open, userId, load]);

  async function patch(body: Record<string, unknown>, label: string) {
    if (!userId) return;
    setBusy(label);
    try {
      const res = await fetch("/api/agent/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, userId }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `${label} failed (${res.status})`);
      toast.success(`${label} saved`);
      await load(userId);
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `${label} failed`);
    } finally {
      setBusy(null);
    }
  }

  async function switchAsUser() {
    if (!data) return;
    setBusy("switch");
    try {
      const res = await fetch("/api/auth/impersonate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: data.profile.id }),
      });
      const json = (await safeJson(res)) as { error?: string; redirect?: string };
      if (!res.ok) throw new Error(json?.error ?? "Could not switch user");
      toast.success(`Now viewing as ${data.profile.name}`);
      onClose();
      // Swap the session without a full document reload: push then re-run the
      // server components so nav, quotas and role gates all re-resolve.
      window.location.assign(json.redirect ?? "/dashboard");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not switch user");
      setBusy(null);
    }
  }

  const p = data?.profile;
  const canManage = Boolean(data?.viewer.canManage);
  const assignedTotal = (data?.pipeline ?? []).reduce((s, r) => s + (r.value ?? 0), 0);
  const closedDeals = data?.earningsSummary?.approvedCount ?? 0;
  const docs = data?.kycDocuments ?? [];

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => !v && onClose()}
      title={p ? p.name : "User profile"}
      description={p ? `${p.role} · ${p.email}` : "Loading live profile from Supabase…"}
      footer={
        canManage && p ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="xs" variant="outline" onClick={() => void switchAsUser()} disabled={busy !== null}>
                {busy === "switch" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />}
                Switch as User
              </Button>
              <DeleteAccountButton
                userId={p.id}
                userName={p.name}
                customUserId={data.customUserId}
                viewerRole={data.viewer.role}
                onDone={() => {
                  if (userId) void load(userId);
                  onChanged?.();
                }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="xs" variant="ghost" onClick={onClose}>
                Close
              </Button>
              <SecureLink
                href={`/agents/${p.id}`}
                className="inline-flex items-center gap-1 rounded-lg border bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <UserRound className="h-3 w-3" /> Open full profile
              </SecureLink>
            </div>
          </div>
        ) : (
          <div className="flex w-full justify-end">
            <Button size="xs" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        )
      }
    >
      {loading || !p ? (
        <p className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading profile…
        </p>
      ) : (
        <div className="space-y-4 p-4">
          {/* ---------- identity header ---------- */}
          <div className="flex items-center gap-3 rounded-xl border bg-slate-50/60 p-3">
            <SafeImage
              src={p.avatarUrl}
              alt={p.name}
              className="h-12 w-12 shrink-0 rounded-full border object-cover"
              fallbackLabel={p.name.slice(0, 2).toUpperCase()}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-extrabold">{p.name}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <Badge variant="muted">{p.role}</Badge>
                <Badge variant={kycTone(p.kycStatus)}>KYC {p.kycStatus}</Badge>
                <Badge variant={p.isActive ? "success" : "danger"}>{p.isActive ? "Active" : "Disabled"}</Badge>
                {p.isOnline ? <Badge variant="success">Online</Badge> : null}
              </div>
            </div>
          </div>

          {/* ---------- account & identity ---------- */}
          <section className="space-y-1.5">
            <SectionTitle icon={<UserRound className="h-3.5 w-3.5" />}>Account &amp; identity</SectionTitle>
            <Row label="Full name" value={p.name} />
            <Row label="Login ID (email)" value={<span className="inline-flex items-center gap-1"><Mail className="h-3 w-3 text-muted-foreground" />{p.email}</span>} mono />
            <Row label="Phone" value={p.phone ? <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3 text-muted-foreground" />{p.phone}</span> : "—"} mono />
            <Row label="Alternative phone" value={p.altPhone ?? "—"} mono />
            <Row label="Guardian phone" value={p.guardianPhone ?? "—"} mono />
            <Row label="Role" value={p.role} />
            <Row label="Niche" value={p.nicheName ?? "—"} />
            <Row label="Qualification" value={p.qualification ?? "—"} />
            <Row label="Account status" value={p.isActive ? "Active" : "Disabled"} />
            <Row label="Joined" value={p.createdAt ? dateTime(p.createdAt) : "—"} />
          </section>

          {/* ---------- KYC & banking ---------- */}
          <section className="space-y-2">
            <SectionTitle icon={<IdCard className="h-3.5 w-3.5" />}>KYC &amp; banking</SectionTitle>

            {docs.length === 0 ? (
              <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-[11px] text-muted-foreground">
                No KYC documents uploaded yet.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {docs.map((d) => (
                  <div key={d.id} className="overflow-hidden rounded-lg border">
                    <div className="flex items-center justify-between gap-1 bg-slate-50 px-2 py-1">
                      <span className="truncate text-[10px] font-bold">{d.kind}</span>
                      <Badge variant={d.verified ? "success" : "muted"}>{d.verified ? "Verified" : "Unverified"}</Badge>
                    </div>
                    {/* Bytes stream from Backblaze B2 through the access-controlled
                        proxy — never stored in Postgres, never exposed publicly. */}
                    {d.url && /image|PHOTO|AADHAAR|PAN|MARKSHEET/i.test(`${d.kind}${d.fileName ?? ""}`) ? (
                      <SafeImage src={d.url} alt={`${d.kind} document`} className="h-24 w-full object-cover" fallbackLabel="Preview unavailable" />
                    ) : (
                      <div className="flex h-24 items-center justify-center bg-slate-50 text-[10px] text-muted-foreground">
                        {d.url ? (
                          <SecureLink href={d.url} className="font-semibold text-blue-700 hover:underline">
                            Open document
                          </SecureLink>
                        ) : (
                          "No file"
                        )}
                      </div>
                    )}
                    <p className="truncate px-2 py-1 text-[9px] text-muted-foreground">{d.fileName ?? `doc-${d.id}`}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-lg border p-2.5">
              <Row label="Bank name" value={p.bankName ?? "—"} />
              <Row label="Account number" value={p.bankAccount ?? "—"} mono />
              <Row label="IFSC" value={p.bankIfsc ?? "—"} mono />
              <Row label="UPI ID" value={p.upiId ?? "—"} mono />
              <Row
                label="Payout details"
                value={
                  <span className="inline-flex items-center gap-1">
                    <Banknote className="h-3 w-3 text-muted-foreground" />
                    {p.payoutLocked ? "Approved & locked" : "Editable"}
                  </span>
                }
              />
            </div>
          </section>

          {/* ---------- live metrics ---------- */}
          <section className="space-y-2">
            <SectionTitle icon={<Wallet className="h-3.5 w-3.5" />}>Live metrics &amp; financials</SectionTitle>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Metric label="Assigned leads" value={String(assignedTotal)} />
              <Metric label="Closed deals" value={String(closedDeals)} tone="success" />
              <Metric label="Wallet total" value={inr(p.walletTotal)} />
              <Metric label="Pending" value={inr(p.walletPending)} tone="warn" />
              <Metric label="Withdrawn" value={inr(p.walletApproved)} tone="success" />
              <Metric label="Bonuses earned" value={inr(data?.earningsSummary?.bonusTotal ?? 0)} tone="success" />
            </div>

            {data?.quota ? (
              <div className="rounded-lg border p-2.5">
                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  <MousePointerClick className="h-3 w-3" /> Daily click quota
                  {data.quota.locked ? <Badge variant="danger">Locked</Badge> : null}
                </p>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-blue-600"
                      style={{
                        width: `${Math.min(100, data.quota.limit ? ((data.quota.used ?? 0) / data.quota.limit) * 100 : 0)}%`,
                      }}
                    />
                  </div>
                  <span className="shrink-0 text-[11px] font-bold tabular-nums">
                    {data.quota.used ?? 0} / {data.quota.limit ?? "∞"}
                  </span>
                </div>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {data.quota.remaining ?? 0} clicks remaining today · daily lead quota {data?.dailyLeadQuota ?? "—"}
                </p>
              </div>
            ) : null}

            {(data?.payouts ?? []).length > 0 ? (
              <div className="rounded-lg border p-2.5">
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Withdrawal history ({data!.payouts!.length})
                </p>
                <div className="max-h-28 space-y-1 overflow-y-auto thin-scroll">
                  {data!.payouts!.slice(0, 8).map((w) => (
                    <div key={w.id} className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-bold tabular-nums">{inr(w.amount)}</span>
                      <span className="text-muted-foreground">{w.method ?? "—"}</span>
                      <Badge variant={w.status === "APPROVED" ? "success" : w.status === "PENDING" ? "warn" : "danger"}>
                        {w.status}
                      </Badge>
                      <span className="text-muted-foreground">{dateTime(w.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {(data?.pipeline ?? []).length > 0 ? (
              <div className="rounded-lg border p-2.5">
                <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  <CalendarDays className="h-3 w-3" /> Leads by stage
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {data!.pipeline.map((s) => (
                    <Badge key={s.status} variant="muted">
                      {s.status} {s.value}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
          </section>

          {/* ---------- management quick actions ---------- */}
          {canManage ? (
            <section className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/50 p-3">
              <SectionTitle icon={<ShieldCheck className="h-3.5 w-3.5" />}>Management quick actions</SectionTitle>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>KYC status</Label>
                  <div className="flex gap-1.5">
                    <NativeSelect value={kyc} disabled={busy !== null} onChange={(e) => setKyc(e.target.value)}>
                      {KYC_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </NativeSelect>
                    <Button
                      size="xs"
                      className="shrink-0"
                      disabled={busy !== null || kyc === (p.kycStatus === "PENDING" ? "UNDER_REVIEW" : p.kycStatus)}
                      onClick={() => void patch({ kycStatus: kyc }, "KYC status")}
                    >
                      {busy === "KYC status" ? <Loader2 className="h-3 w-3 animate-spin" /> : <BadgeCheck className="h-3 w-3" />}
                      Apply
                    </Button>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label>Account access</Label>
                  <Button
                    size="xs"
                    variant={p.isActive ? "outline" : "success"}
                    className="w-full"
                    disabled={busy !== null}
                    onClick={() => void patch({ isActive: !p.isActive }, p.isActive ? "Account disabled" : "Account re-enabled")}
                  >
                    {busy !== null ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                    {p.isActive ? "Disable account" : "Re-enable account"}
                  </Button>
                </div>
              </div>

              <div className="space-y-1">
                <Label>Commission per close (₹)</Label>
                <div className="flex gap-1.5">
                  <Input
                    defaultValue={p.commissionPerDeal}
                    inputMode="decimal"
                    disabled={busy !== null}
                    onBlur={(e) => {
                      const next = e.target.value.replace(/[^\d.]/g, "");
                      if (next && next !== p.commissionPerDeal) void patch({ commissionPerDeal: next }, "Commission");
                    }}
                  />
                </div>
                <p className="text-[10px] leading-snug text-muted-foreground">
                  Every change is written to the audit trail with your name. Editing here updates live Supabase — no
                  reload needed.
                </p>
              </div>

              <SecureLink
                href={`/agents/${p.id}`}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
              >
                <Search className="h-3 w-3" /> Open the full mirror profile (bank, KYC, overrides, credentials)
              </SecureLink>
            </section>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}

/**
 * The search-style button rendered next to every user/agent row or card.
 * Styled to match the existing "Find Lead" button.
 */
export function FindProfileButton({
  userId,
  label = "Find Profile",
  size = "xs",
  className,
  onChanged,
}: {
  userId: string;
  label?: string;
  size?: "xs" | "sm";
  className?: string;
  onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!userId) return null;
  return (
    <>
      <Button
        size={size}
        variant="outline"
        className={cn("shrink-0", className)}
        title={`Open the full profile for this ${label === "Find Profile" ? "user" : "user"}`}
        onClick={() => setOpen(true)}
      >
        <Search className={size === "xs" ? "h-3 w-3" : "h-3.5 w-3.5"} /> {label}
      </Button>
      {open ? <UserProfileModal userId={userId} open={open} onClose={() => setOpen(false)} onChanged={onChanged} /> : null}
    </>
  );
}
