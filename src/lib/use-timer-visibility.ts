"use client";

import { useApp } from "@/components/app-shell";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { canSeeTimer } from "@/lib/rbac";

/**
 * Single source of truth for "may this user see the Active Time Tracker?".
 *
 * BOTH conditions must hold:
 *   1. `active_time_tracker_enabled` — the platform-wide master switch
 *   2. the ACTIVE session role is listed in `timer_enabled_roles`
 *
 * Every timer surface (the header widget, the dashboard Active Time Tracker card
 * and the session-time stat in the live activity gauge) calls this, so there is
 * no way for one of them to drift out of sync again. It reads the ACTIVE session
 * role, which means it also applies while an Admin is using Switch as User — and
 * it applies to Admin accounts too, which was the reported bug: the dashboard
 * tracker rendered for Admin regardless of either setting.
 *
 * Fails CLOSED: outside the flags provider the defaults are
 * activeTimeTracker=true but timerRoles=[], so nothing renders until real flags
 * arrive rather than flashing a widget that should be hidden.
 */
export function useTimerVisible(): boolean {
  const { flags } = useFeatureFlags();
  const { user } = useApp();
  return flags.activeTimeTracker && canSeeTimer(user.role, flags.timerRoles);
}
