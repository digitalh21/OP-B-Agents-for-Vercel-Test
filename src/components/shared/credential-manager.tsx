"use client";

import { useEffect, useState } from "react";
import { KeyRound, Loader2, Lock, Mail, Save, ShieldAlert, ShieldCheck, Unlock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, SectionCard } from "@/components/ui/field";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * Login credentials (Login ID / email + password).
 *
 * The SAME component renders on the agent's own profile and on the management
 * mirror view (/agents/<id>), so what Management sees is literally what the
 * agent sees — only the extra reset controls differ.
 *
 * Admin Control Panel enforcement: `allow_email_change` and
 * `allow_password_change` arrive through the feature-flag provider, which polls
 * /api/settings/public every ~20s. When a toggle is OFF the corresponding
 * inputs and buttons are DISABLED and a lock notice explains that updates are
 * locked by Administration. This is cosmetic-only defence — the server rejects
 * the same change with 423 in /api/account/credentials.
 */

type Mode = "self" | "manage";

/** Mirrors validatePasswordStrength() on the server for instant feedback. */
function passwordIssue(pw: string): string | null {
  if (!pw) return null;
  if (pw.length < 10) return "At least 10 characters.";
  if (pw.length > 200) return "200 characters or fewer.";
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((re) => re.test(pw)).length;
  if (classes < 3) return "Use at least 3 of: lowercase, uppercase, number, symbol.";
  if (/^(password|qwerty|letmein|admin|welcome|123456)/i.test(pw)) return "That password is too common.";
  return null;
}

function strengthScore(pw: string): number {
  if (!pw) return 0;
  let n = 0;
  if (pw.length >= 10) n += 1;
  if (pw.length >= 14) n += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) n += 1;
  if (/\d/.test(pw)) n += 1;
  if (/[^\w\s]/.test(pw)) n += 1;
  return Math.min(n, 5);
}

function LockNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] font-semibold leading-snug text-amber-800">
      <Lock className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function StrengthBar({ value }: { value: number }) {
  const label = ["", "Very weak", "Weak", "Fair", "Strong", "Very strong"][value] ?? "";
  return (
    <div className="space-y-1">
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className={cn(
              "h-1 flex-1 rounded-full transition-colors",
              i <= value ? (value <= 2 ? "bg-rose-500" : value === 3 ? "bg-amber-500" : "bg-emerald-600") : "bg-slate-200",
            )}
          />
        ))}
      </div>
      {value > 0 ? <p className="text-[10px] font-semibold text-muted-foreground">{label}</p> : null}
    </div>
  );
}

export function CredentialManager({
  targetUserId,
  email,
  isSelf,
  canManage,
  viewerRole,
  targetName,
  companyEmail,
}: {
  /** set when Management is viewing another user's profile */
  targetUserId?: string;
  email: string;
  isSelf: boolean;
  canManage: boolean;
  viewerRole: string;
  targetName?: string;
  /** Company email — visible to the owner, editable by Admin only. */
  companyEmail?: string | null;
}) {
  const { flags } = useFeatureFlags();
  const mode: Mode = isSelf ? "self" : "manage";

  const [currentPassword, setCurrentPassword] = useState("");
  const [nextEmail, setNextEmail] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState(false);

  // Surface whether the stored hash still predates per-user salting.
  useEffect(() => {
    let alive = true;
    const q = targetUserId ? `?userId=${encodeURIComponent(targetUserId)}` : "";
    fetch(`/api/account/credentials${q}`, { cache: "no-store" })
      .then(async (r) => await safeJson(r))
      .then((j: { credentials?: { legacyHash?: boolean } }) => {
        if (alive) setLegacy(Boolean(j.credentials?.legacyHash));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [targetUserId, email]);

  const emailLocked = mode === "self" && !flags.allowEmailChange;
  const passwordLocked = mode === "self" && !flags.allowPasswordChange;
  // Only an Administrator may set someone else's password (server-enforced too).
  const canSetOthersPassword = mode === "manage" && viewerRole === "ADMIN";

  const issue = passwordIssue(nextPassword);
  const mismatch = confirmPassword.length > 0 && confirmPassword !== nextPassword;

  async function submit(kind: "email" | "password") {
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {};
      if (targetUserId) payload.userId = targetUserId;
      if (kind === "email") {
        const value = nextEmail.trim();
        if (!value) return toast.error("Enter the new Login ID (email)");
        if (value.toLowerCase() === email.toLowerCase()) return toast.error("That is already the current Login ID");
        payload.email = value;
      } else {
        if (!nextPassword) return toast.error("Enter the new password");
        if (issue) return toast.error(issue);
        if (nextPassword !== confirmPassword) return toast.error("Passwords do not match");
        payload.password = nextPassword;
      }
      if (mode === "self") {
        if (!currentPassword) return toast.error("Enter your current password to confirm");
        payload.currentPassword = currentPassword;
      } else if (reason.trim()) {
        payload.reason = reason.trim();
      }

      const res = await fetch("/api/account/credentials", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await safeJson(res)) as { error?: string; email?: string };
      if (!res.ok) {
        toast.error(json?.error ?? `Update failed (${res.status})`);
        return;
      }
      toast.success(kind === "email" ? "Login ID updated" : "Password updated");
      setCurrentPassword("");
      setNextPassword("");
      setConfirmPassword("");
      setNextEmail("");
      setReason("");
      setLegacy(false);
      if (kind === "email" && json.email) window.setTimeout(() => window.location.reload(), 900);
    } catch {
      toast.error("Network error — credential update not saved");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard
      title={mode === "self" ? "Login Credentials" : `Login Credentials — ${targetName ?? "Agent"}`}
      icon={<KeyRound className="h-3.5 w-3.5" />}
      action={
        <Badge variant={mode === "self" ? "muted" : "warn"}>
          {mode === "self" ? "Your account" : "Management reset"}
        </Badge>
      }
    >
      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---------------- Login ID / email ---------------- */}
        <div className={cn("space-y-2 rounded-xl border p-3", emailLocked && "border-amber-300 bg-amber-50/40")}>
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
            <Mail className="h-3.5 w-3.5" /> Login ID (email)
          </p>
          <div className="space-y-1">
            <Label>Personal email (Login ID)</Label>
            <Input value={email} readOnly className="bg-slate-50 font-mono text-xs" />
          </div>

          {/* Dual email system: the company address is shown for reference but is
              never editable here — only Admin can set it, from the Identity card. */}
          <div className="space-y-1">
            <Label>
              Company email <Badge variant="muted">Admin only</Badge>
            </Label>
            <Input value={companyEmail ?? ""} readOnly placeholder="Not set by Admin yet" className="bg-slate-50 font-mono text-xs" />
            <p className="text-[10px] leading-snug text-muted-foreground">
              Read-only. Ask Admin or HR to add or change your company email — there is deliberately no edit control here.
            </p>
          </div>

          {emailLocked ? (
            <LockNotice>
              Login ID updates are <strong>locked by Administration</strong>. The field below is disabled — contact Admin
              or HR if your email needs to change.
            </LockNotice>
          ) : (
            <>
              <div className="space-y-1">
                <Label>{mode === "self" ? "New Login ID" : `New Login ID for ${targetName ?? "agent"}`}</Label>
                <Input
                  type="email"
                  autoComplete="off"
                  value={nextEmail}
                  disabled={busy}
                  onChange={(e) => setNextEmail(e.target.value)}
                  placeholder="name@company.com"
                />
              </div>
              {mode === "self" ? (
                <div className="space-y-1">
                  <Label>Confirm with current password</Label>
                  <Input
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    disabled={busy}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••••••"
                  />
                  <p className="text-[10px] leading-snug text-muted-foreground">
                    Required for every credential change — it proves the session belongs to you before the Login ID is
                    moved.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <Label>Reason (stored in the audit log)</Label>
                  <Input
                    value={reason}
                    disabled={busy}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Agent lost access to old mailbox"
                  />
                </div>
              )}
              <Button
                size="sm"
                className="w-full"
                disabled={busy || !nextEmail.trim()}
                onClick={() => void submit("email")}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {mode === "self" ? "Update Login ID" : "Reset Login ID"}
              </Button>
            </>
          )}
        </div>

        {/* ---------------- password ---------------- */}
        <div className={cn("space-y-2 rounded-xl border p-3", passwordLocked && "border-amber-300 bg-amber-50/40")}>
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" /> Password
          </p>

          {passwordLocked ? (
            <LockNotice>
              Password updates are <strong>locked by Administration</strong>. The fields below are disabled — contact
              Admin or HR for a reset.
            </LockNotice>
          ) : mode === "manage" && !canSetOthersPassword ? (
            <LockNotice>
              Only an <strong>Administrator</strong> can set another user&apos;s password. Your role ({viewerRole}) can
              reset the Login ID only.
            </LockNotice>
          ) : (
            <>
              {mode === "manage" ? (
                <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
                  <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
                  Management reset — no current password required. Every reset is written to the audit log with the
                  actor, target and reason.
                </p>
              ) : null}

              {mode === "self" ? (
                <div className="space-y-1">
                  <Label>Current password</Label>
                  <Input
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    disabled={busy}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••••••"
                  />
                </div>
              ) : null}

              <div className="space-y-1">
                <Label>New password</Label>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={nextPassword}
                  disabled={busy}
                  onChange={(e) => setNextPassword(e.target.value)}
                  placeholder="Minimum 10 characters"
                />
                <StrengthBar value={strengthScore(nextPassword)} />
                {issue ? <p className="text-[10px] font-semibold text-rose-600">{issue}</p> : null}
              </div>

              <div className="space-y-1">
                <Label>Confirm new password</Label>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  disabled={busy}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat the new password"
                />
                {mismatch ? <p className="text-[10px] font-semibold text-rose-600">Passwords do not match</p> : null}
              </div>

              {mode === "manage" ? (
                <div className="space-y-1">
                  <Label>Reason (stored in the audit log)</Label>
                  <Input
                    value={reason}
                    disabled={busy}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Requested by agent — forgotten password"
                  />
                </div>
              ) : null}

              <Button
                size="sm"
                variant="outline"
                className="w-full"
                disabled={busy || !nextPassword || Boolean(issue) || nextPassword !== confirmPassword}
                onClick={() => void submit("password")}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Unlock className="h-3.5 w-3.5" />}
                {mode === "self" ? "Change password" : "Reset password"}
              </Button>
            </>
          )}

          {legacy && !passwordLocked ? (
            <p className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-2 text-[10px] leading-snug text-sky-800">
              <ShieldCheck className="mt-px h-3 w-3 shrink-0" />
              This account still uses a legacy password hash. It is upgraded automatically to a per-user salted hash on
              the next successful sign-in, or immediately when you set a new password here.
            </p>
          ) : null}
        </div>
      </div>

      {mode === "self" ? (
        <p className="mt-3 text-[10px] leading-snug text-muted-foreground">
          Passwords are hashed with scrypt using a unique 128-bit random salt per account and compared in constant time.
          Neither your password nor its hash is ever returned to the browser or written to the audit log.
        </p>
      ) : null}
    </SectionCard>
  );
}
