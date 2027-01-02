"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Loader2, RefreshCw, UserRound } from "lucide-react";
import { SecureLink as Link } from "@/components/shared/secure-link";
import { Button } from "@/components/ui/button";
import { DigitalIdCard, type DigitalIdCardData } from "@/components/shared/digital-id-card";
import { safeJson } from "@/lib/safe-json";

/**
 * Dedicated Digital ID Card page (`/digital-id/[userId]`).
 *
 * Replaces the old in-profile modal: a full page with the card + live QR code.
 * The old "Print / Save as PDF" action is gone — the footer button is now
 * **Visit User Profile**, linking back to that user's profile.
 */
export function DigitalIdPage({ userId }: { userId: string }) {
  const [card, setCard] = useState<DigitalIdCardData | null>(null);
  const [verifyUrl, setVerifyUrl] = useState("");
  const [profileHref, setProfileHref] = useState("/agent/profile");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/digital-id/${encodeURIComponent(userId)}`, { cache: "no-store" });
      const json = (await safeJson(res)) as {
        card?: DigitalIdCardData;
        verifyUrl?: string;
        canViewProfile?: boolean;
        error?: string;
      };
      if (!res.ok || !json.card) throw new Error(json?.error ?? "Could not load the Digital ID Card");
      setCard(json.card);
      setVerifyUrl(json.verifyUrl ?? `${window.location.origin}/verify-id?q=${encodeURIComponent(json.card.userId)}`);
      // Agents only ever see their own card → their own profile route.
      setProfileHref(json.card.role === "AGENT" || !json.canViewProfile ? "/agent/profile" : "/agents");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the Digital ID Card");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4 p-3 sm:p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Digital ID Card</p>
          <h1 className="mt-0.5 text-lg font-extrabold tracking-tight text-slate-900 sm:text-xl">
            {card?.name ?? "Digital ID Card"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh
          </Button>
        </div>
      </div>

      {loading && !card ? (
        <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the Digital ID Card…
        </p>
      ) : error || !card ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-bold">Could not load the Digital ID Card</p>
          <p className="mt-1 text-xs">{error ?? "Unknown error"}</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <DigitalIdCard card={card} verifyUrl={verifyUrl} />

          {/* The old "Print / Save as PDF" button is replaced by Visit User Profile. */}
          <div className="mx-auto flex w-full max-w-sm flex-col gap-2">
            <Link
              href={profileHref}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700"
            >
              <UserRound className="h-4 w-4" /> Visit User Profile
            </Link>
            <Link
              href="/about"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </Link>
            <p className="px-1 text-center text-[11px] text-muted-foreground">
              Anyone can confirm this card at <span className="font-mono">/verify-id</span> using the User ID or email.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
