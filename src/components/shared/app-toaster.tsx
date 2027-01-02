"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Toaster } from "sonner";
import {
  DEFAULT_TOAST_CONFIG,
  deviceKeyForWidth,
  isMiddlePosition,
  parseToastConfig,
  resolveToastForDevice,
  sonnerPositionFor,
  toastThemeStyle,
  type DeviceKey,
  type ToastStyleConfig,
} from "@/lib/ui-config";

export const TOAST_STYLE_EVENT = "ags-toast-style";

/**
 * Last Admin toast config seen, kept in localStorage.
 *
 * The root layout used to read `system_settings` on the server and pass the result
 * down. That single `cookies()` read made EVERY route under the root layout — including
 * Next's internal `/_not-found` — dynamically rendered on the Node runtime, which
 * `@cloudflare/next-on-pages` rejects outright ("The following routes were not
 * configured to run with the Edge Runtime: /_not-found") and it cannot be fixed from
 * userland because there is no file behind that route. The layout is now static and the
 * theme is hydrated from this cache on the client: identical result for an authenticated
 * visit (the flag poll refreshes it), no dynamic API in the root layout.
 */
export const TOAST_STYLE_CACHE_KEY = "ags-toast-style";
const readCachedStyle = (): string | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(TOAST_STYLE_CACHE_KEY);
  } catch {
    return null;
  }
};
const writeCachedStyle = (raw: string) => {
  try {
    localStorage.setItem(TOAST_STYLE_CACHE_KEY, raw);
  } catch {
    /* private mode / storage disabled — the defaults are fine */
  }
};

/**
 * The app-wide toast renderer, themed from `system_settings.toast_style_config`.
 *
 *  • 95 themes (incl. 55 gradient spectrums), 9 positions (3×3 grid with the
 *    Middle row) and per-device overrides resolved from the live viewport width.
 *  • The full config arrives as a prop from the server render, so even the
 *    login page is themed on the first paint.
 *  • Inside the authenticated app the flag poll dispatches `ags-toast-style`
 *    whenever the Admin changes the style → live update, no reload.
 */
export function AppToaster({ config }: { config?: Partial<ToastStyleConfig> }) {
  const [cfg, setCfg] = useState<ToastStyleConfig>(() =>
    config && Object.keys(config).length
      ? parseToastConfig(JSON.stringify(config))
      : parseToastConfig(readCachedStyle() ?? ""),
  );
  const [device, setDevice] = useState<DeviceKey>("desktop");

  useEffect(() => {
    if (config && Object.keys(config).length) setCfg(parseToastConfig(JSON.stringify(config)));
  }, [config]);

  useEffect(() => {
    const onStyle = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail;
      const raw = typeof detail === "string" ? detail : JSON.stringify(detail ?? {});
      writeCachedStyle(raw);
      setCfg(parseToastConfig(raw));
    };
    window.addEventListener(TOAST_STYLE_EVENT, onStyle as EventListener);
    return () => window.removeEventListener(TOAST_STYLE_EVENT, onStyle as EventListener);
  }, []);

  // Device bucket from the live viewport width (re-evaluated on resize).
  useEffect(() => {
    const sync = () => setDevice(deviceKeyForWidth(window.innerWidth));
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  // Resolve the per-device override (falls back to the global values).
  const effective = useMemo(() => resolveToastForDevice(cfg, device), [cfg, device]);
  const v = useMemo(() => toastThemeStyle(effective), [effective]);

  const middle = isMiddlePosition(effective.position);
  const basePosition = sonnerPositionFor(effective.position);

  // The accent bar is a pseudo element fed by a CSS variable.
  const toastStyle: CSSProperties = {
    ...v.toast,
    position: "relative",
    ["--ags-toast-accent" as string]: v.accent ?? "transparent",
  } as CSSProperties;

  const accentClass =
    v.bar === "left" ? "ags-toast-accent-left" : v.bar === "top" ? "ags-toast-accent-top" : "";

  // `key` forces Sonner to re-position when the device/position changes.
  return (
    <Toaster
      key={`${device}-${effective.position}`}
      position={basePosition}
      closeButton
      expand={false}
      duration={effective.duration}
      offset={14}
      gap={10}
      className={`${middle ? "ags-toast-middle" : ""} ${cfg.showSourceTags ? "ags-toast-tags" : ""}`.trim()}
      toastOptions={{
        duration: effective.duration,
        classNames: {
          toast: `relative ${v.mono ? "font-mono" : ""} ${accentClass}`.trim(),
          title: "font-bold",
          description: "font-medium",
          icon: "",
        },
        style: toastStyle,
      }}
    />
  );
}

export const DEFAULT_TOASTER_CONFIG = DEFAULT_TOAST_CONFIG;
