"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Search, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { DigitalIdCard, type DigitalIdCardData } from "@/components/shared/digital-id-card";
import type { DigitalIdTheme } from "@/lib/ui-config";
import { safeJson } from "@/lib/safe-json";

type CardConfig = { theme?: DigitalIdTheme; lookupMode?: string; showVisitProfile?: boolean; showQr?: boolean };
type Result =
  | { ok: true; card: DigitalIdCardData; config?: CardConfig }
  | { ok: false; error?: string; disabled?: boolean };

/**
 * Public Digital ID verification form (`/verify-id`, no login required).
 *
 * The lookup hits `/api/verify-id`, which masks every personal field SERVER
 * SIDE (email, phone, per-day limit and "since" only show their first two
 * characters). This component never receives the raw values.
 */
export function VerifyIdForm({ initialQuery = "" }: { initialQuery?: string }) {
  const [q, setQ] = useState(initialQuery);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [verifyUrl, setVerifyUrl] = useState("");
  const [theme, setTheme] = useState<DigitalIdTheme>("royal_indigo");
  const [lookupMode, setLookupMode] = useState<string>("email_or_user_id");

  const lookup = useCallback(async (value: string) => {
    const query = value.trim();
    if (query.length < 3) {
      setResult({ ok: false, error: "Enter a User Email or User ID (at least 3 characters)." });
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch(`/api/verify-id?q=${encodeURIComponent(query)}`, { cache: "no-store" });
      const json = (await safeJson(res)) as Result;
      if (!res.ok) throw new Error((json as { error?: string }).error ?? "Verification failed");
      setResult(json);
      if (json.ok) {
        setVerifyUrl(`${window.location.origin}/verify-id?q=${encodeURIComponent(query)}`);
        if (json.config?.theme) setTheme(json.config.theme);
        if (json.config?.lookupMode) setLookupMode(json.config.lookupMode);
      }
    } catch (e) {
      setResult({ ok: false, error: e instanceof Error ? e.message : "Verification failed" });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (initialQuery.trim().length >= 3) void lookup(initialQuery);
  }, [initialQuery, lookup]);

  return (
    <div className="mx-auto w-full max-w-md space-y-4">
      <div className="rounded-2xl border bg-white p-4 shadow-sm">
        <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-blue-700">
          <ShieldCheck className="h-3.5 w-3.5" /> Public Digital ID verification
        </p>
        <p className="mt-1 text-[12px] leading-relaxed text-slate-600">
          {lookupMode === "email_only" ? (
            <>Enter the caller&apos;s <strong>User Email</strong> printed on their Auto Growth Systems Digital ID Card.</>
          ) : lookupMode === "user_id_only" ? (
            <>Enter the caller&apos;s <strong>User ID</strong> printed on their Auto Growth Systems Digital ID Card.</>
          ) : (
            <>
              Enter the caller&apos;s <strong>User Email</strong> or <strong>User ID</strong> printed on their Auto Growth
              Systems Digital ID Card.
            </>
          )}{" "}
          Personal details are masked according to the Administrator&apos;s settings.
        </p>
        <div className="mt-3 space-y-1">
          <Label htmlFor="verify-q">User Email or User ID</Label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="verify-q"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void lookup(q);
                }}
                placeholder="e.g. agent1@crm.app or AGS-1003"
                className="pl-8"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <Button disabled={busy} onClick={() => void lookup(q)} className="shrink-0">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Verify
            </Button>
          </div>
        </div>
      </div>

      {result && !result.ok ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          {(result as { error?: string }).error ?? "No Digital ID Card matches that User Email or User ID."}
        </p>
      ) : null}

      {result?.ok ? (
        <div className="space-y-3">
          <DigitalIdCard card={result.card} verifyUrl={verifyUrl} masked theme={theme} />
          <p className="text-center text-[11px] text-muted-foreground">
            Masked verification view · full details are only visible inside the CRM.
          </p>
        </div>
      ) : null}
    </div>
  );
}
