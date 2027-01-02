"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Download, Loader2, RefreshCw, Share2, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Sheet } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { installFetchGuard } from "@/lib/client-guard";

/**
 * Request guard, installed the moment the root client chunk loads (this provider wraps
 * every route, /login included). It dedupes identical in-flight GETs, caches initial-load
 * GETs for 4s, allows AT MOST one retry (never for writes), and opens a circuit on the
 * first 401/403 which silences all background polling. Idempotent, no-op during SSR, and
 * scoped to /api/ paths so Next's own RSC/asset traffic is untouched.
 */
installFetchGuard();

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

/** Chromium's install prompt event (not in the default DOM lib). */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type PwaState = {
  /** true when the browser fired `beforeinstallprompt` and we can show a native prompt */
  canInstall: boolean;
  /** true when running from the home-screen icon (standalone display mode) */
  standalone: boolean;
  /** true when the service worker is active */
  swReady: boolean;
  /** asks the browser to show the install prompt */
  install: () => Promise<void>;
  /** opens the "how to install" instructions (Android Chrome + iOS Safari) */
  showGuide: () => void;
};

const PwaContext = createContext<PwaState>({
  canInstall: false,
  standalone: false,
  swReady: false,
  install: async () => undefined,
  showGuide: () => undefined,
});

export function usePwa() {
  return useContext(PwaContext);
}

/* ------------------------------------------------------------------ */
/* Provider                                                            */
/* ------------------------------------------------------------------ */

/**
 * PWA runtime: registers the service worker, tracks installability and renders
 * the install guide sheet.
 *
 * Reload safety: a new worker takes over only after the user accepts the update
 * (SKIP_WAITING). The `controllerchange` handler reloads at most ONCE per
 * session — guarded by a ref plus a sessionStorage flag — so there is no reload
 * loop even if several workers activate in a row.
 */
export function PwaProvider({ children }: { children: ReactNode }) {
  const [canInstall, setCanInstall] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [swReady, setSwReady] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const promptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const reloadedRef = useRef(false);

  /* ---------- service worker registration + safe update flow ---------- */
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Standalone detection (running from the installed icon).
    const mq = window.matchMedia?.("(display-mode: standalone)");
    const syncStandalone = () =>
      setStandalone(Boolean(mq?.matches || (window.navigator as Navigator & { standalone?: boolean }).standalone));
    syncStandalone();
    mq?.addEventListener?.("change", syncStandalone);

    if (!("serviceWorker" in navigator)) return;

    let cancelled = false;
    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        if (cancelled) return;
        setSwReady(Boolean(reg.active));

        // An already-waiting worker (e.g. page reloaded during an update) —
        // ask it to take over once, without reloading in a loop.
        if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });

        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              // A newer version is ready → activate it; the controllerchange
              // handler below reloads once.
              installing.postMessage({ type: "SKIP_WAITING" });
            }
          });
        });
      } catch {
        /* registration is best-effort — the app works without it */
      }
    };
    void register();

    // Reload at most once when a new worker takes control.
    const onControllerChange = () => {
      if (reloadedRef.current) return;
      try {
        if (sessionStorage.getItem("ags-sw-reloaded") === "1") return;
        sessionStorage.setItem("ags-sw-reloaded", "1");
      } catch {
        /* storage blocked — the ref guard still prevents a loop */
      }
      reloadedRef.current = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    return () => {
      cancelled = true;
      mq?.removeEventListener?.("change", syncStandalone);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  /* ---------- install prompt ---------- */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPrompt = (event: Event) => {
      // Keep the event so we can trigger the native prompt from our own button.
      event.preventDefault();
      promptRef.current = event as BeforeInstallPromptEvent;
      setCanInstall(true);
    };
    const onInstalled = () => {
      promptRef.current = null;
      setCanInstall(false);
      setStandalone(true);
      toast.success("AGS CRM installed — open it from your home screen");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    const evt = promptRef.current;
    if (!evt) {
      setGuideOpen(true);
      return;
    }
    try {
      await evt.prompt();
      const choice = await evt.userChoice.catch(() => null);
      if (choice?.outcome === "accepted") {
        promptRef.current = null;
        setCanInstall(false);
      } else {
        toast.info("Install cancelled — you can add it any time from the browser menu");
      }
    } catch {
      setGuideOpen(true);
    }
  }, []);

  const showGuide = useCallback(() => setGuideOpen(true), []);

  const value = useMemo<PwaState>(
    () => ({ canInstall, standalone, swReady, install, showGuide }),
    [canInstall, standalone, swReady, install, showGuide],
  );

  return (
    <PwaContext.Provider value={value}>
      {children}
      <InstallGuideSheet open={guideOpen} onOpenChange={setGuideOpen} canInstall={canInstall} onInstall={() => void install()} />
    </PwaContext.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* Install button (header / drawer)                                    */
/* ------------------------------------------------------------------ */

/**
 * Subtle Install App control.
 *  - `variant="icon"`  → compact header button, rendered ONLY when the browser
 *                        has offered a native install (beforeinstallprompt).
 *  - `variant="full"`  → full-width drawer row; when no native prompt is
 *                        available it opens the step-by-step guide instead.
 */
export function InstallAppButton({
  variant = "icon",
  className,
}: {
  variant?: "icon" | "full";
  className?: string;
}) {
  const { canInstall, standalone, install, showGuide } = usePwa();
  if (standalone) return null;
  if (variant === "icon" && !canInstall) return null;

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Install AGS CRM on this device"
        aria-label="Install app"
        className={cn(
          "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-blue-700 shadow-sm transition hover:bg-blue-100 sm:min-h-0 sm:min-w-0 sm:h-8 sm:w-auto sm:gap-1.5 sm:px-3",
          className,
        )}
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden />
        <span className="hidden text-xs font-bold sm:inline">Install App</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => (canInstall ? void install() : showGuide())}
      className={cn(
        "flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-left text-sm font-semibold text-blue-800 transition hover:bg-blue-100",
        className,
      )}
    >
      <Download className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{canInstall ? "Install App" : "Add to Home Screen"}</span>
      <Smartphone className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Install guide sheet                                                 */
/* ------------------------------------------------------------------ */

function InstallGuideSheet({
  open,
  onOpenChange,
  canInstall,
  onInstall,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  canInstall: boolean;
  onInstall: () => void;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Install AGS CRM"
      description="Add the CRM to your home screen — it opens full-screen, like a native app."
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {canInstall ? (
            <Button className="flex-1" onClick={onInstall}>
              <Download className="h-4 w-4" /> Install now
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-3 text-sm">
        <section className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-700">
            <Smartphone className="h-3.5 w-3.5 text-blue-600" /> Android · Chrome
          </p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-slate-700">
            <li>
              Tap the <strong>⋮</strong> menu at the top right of Chrome.
            </li>
            <li>
              Choose <strong>Add to Home screen</strong> (or <strong>Install app</strong>).
            </li>
            <li>
              Confirm with <strong>Install</strong> — the <strong>AGS CRM</strong> icon appears on your home screen.
            </li>
          </ol>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            If a blue <strong>Install App</strong> button appears in the header, tap it for a one-tap install.
          </p>
        </section>
        <section className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-700">
            <Share2 className="h-3.5 w-3.5 text-blue-600" /> iPhone / iPad · Safari
          </p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-slate-700">
            <li>
              Tap the <strong>Share</strong> button in Safari.
            </li>
            <li>
              Scroll and choose <strong>Add to Home Screen</strong>.
            </li>
            <li>
              Tap <strong>Add</strong> — the CRM opens full-screen from its icon.
            </li>
          </ol>
        </section>
        <p className="flex items-start gap-1.5 rounded-lg bg-blue-50 px-2.5 py-2 text-[11px] text-blue-800">
          <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          The installed app always loads live data — lead lists, notes and settings are never cached.
        </p>
      </div>
    </Sheet>
  );
}

/** Small spinner used while a prompt is in flight (kept for reuse). */
export function InstallSpinner() {
  return <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />;
}
