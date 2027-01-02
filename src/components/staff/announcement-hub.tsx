"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Flag, FolderOpen, Megaphone } from "lucide-react";
import { cn } from "@/lib/utils";
import { keepAliveStyle, useKeepAlive } from "@/lib/use-keep-alive";
import { BroadcastsPanel } from "@/components/staff/broadcasts-panel";
import { NotificationsPage } from "@/components/shared/notifications-page";
import { FilesManager } from "@/components/staff/files-manager";
import { RibbonConfigPanel } from "@/components/staff/ribbon-config-panel";

export type AnnouncementTab = "banners" | "notifications" | "files" | "ribbon";

export type AnnouncementTabDef = { key: AnnouncementTab; label: string; hint: string };

const TAB_META: Record<AnnouncementTab, { label: string; hint: string; icon: typeof Bell }> = {
  banners: { label: "Banners & Popups", hint: "Broadcasts, templates & schedules", icon: Megaphone },
  notifications: { label: "Notifications", hint: "Your alerts & notification settings", icon: Bell },
  files: { label: "File Manager", hint: "Uploaded proofs, screenshots & documents", icon: FolderOpen },
  ribbon: { label: "Ribbon Display", hint: "Site-wide top ribbon message & colours", icon: Flag },
};

/**
 * Announcement Management — a 3-tab hub that replaces the standalone sidebar
 * links for Banners & Popups, Notifications and the File Manager.
 *
 * Each tab renders the EXACT existing module untouched (same components, same
 * fetches, same filters/actions); the hub only adds the tab bar on top. Which
 * tabs exist is decided on the SERVER from the Role Menu & Route Visibility
 * Matrix, and the active tab lives in `?tab=banners|notifications|files` so a
 * refresh, a bookmark or an internal link lands on the same tab.
 */
export function AnnouncementHub({
  tabs,
  initialTab,
  canEdit = false,
}: {
  /** Only the tabs this role may open, already ordered. */
  tabs: AnnouncementTabDef[];
  initialTab: AnnouncementTab;
  /** Admin/HR may edit the Ribbon Display configuration. */
  canEdit?: boolean;
}) {
  const [tab, setTab] = useState<AnnouncementTab>(
    tabs.some((t) => t.key === initialTab) ? initialTab : (tabs[0]?.key ?? "notifications"),
  );
  // Keep-alive: a visited tab stays mounted, so switching back is instant.
  const { isVisited, markVisited } = useKeepAlive<AnnouncementTab>(tab);
  useEffect(() => {
    markVisited(tab);
  }, [tab, markVisited]);

  const syncUrl = useCallback((next: AnnouncementTab) => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* history unavailable — the tab still switches in memory */
    }
  }, []);

  function changeTab(next: AnnouncementTab) {
    if (!tabs.some((t) => t.key === next)) return;
    setTab(next);
    syncUrl(next);
  }

  // Client-side deep links (/announcements?tab=files) — the server already
  // resolved the first paint, this keeps client navigations in sync.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("tab");
    if (fromUrl && tabs.some((t) => t.key === fromUrl)) setTab(fromUrl as AnnouncementTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (tabs.length === 0) {
    return (
      <div className="space-y-3 p-3 sm:p-4 lg:p-6">
        <div className="px-0.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Announcement Management</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-bold">No Announcement Management tab is enabled for your role</p>
          <p className="mt-1 text-xs">
            Ask an Administrator to grant at least one of <strong>Banners &amp; Popups</strong>,{" "}
            <strong>Notifications</strong> or <strong>File Manager</strong> in Admin Control Panel → User Features →
            Role Menu &amp; Route Visibility Matrix.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Hub header + tab bar (the modules below keep their own page padding) */}
      <div className="px-3 pt-3 sm:px-4 lg:px-6">
        <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Announcement Management</p>
        <p className="text-[11px] text-muted-foreground">{tabs.map((t) => TAB_META[t.key].label).join(" · ")}</p>

        <div
          role="tablist"
          aria-label="Announcement Management sections"
          className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto pb-1 sm:grid sm:gap-2 sm:overflow-visible"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, tabs.length)}, minmax(0, 1fr))` }}
        >
          {tabs.map((t) => {
            const meta = TAB_META[t.key];
            const Icon = meta.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`ann-tab-${t.key}`}
                aria-selected={active}
                aria-controls={`ann-tabpanel-${t.key}`}
                onClick={() => changeTab(t.key)}
                className={cn(
                  "flex shrink-0 flex-col gap-0.5 rounded-xl border px-3 py-2 text-left transition-colors sm:shrink",
                  active
                    ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                    : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50",
                )}
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap text-xs font-extrabold uppercase tracking-wide">
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />{" "}
                  <span className="sm:whitespace-normal">{t.label}</span>
                </span>
                <span className={cn("hidden text-[10px] font-medium sm:block", active ? "text-blue-100" : "text-muted-foreground")}>
                  {meta.hint}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Keep-alive panels: a visited tab stays mounted (hidden when inactive)
          so switching back is instant — no refetch, no spinner. */}
      {tabs.some((t) => t.key === "banners") && isVisited("banners") ? (
        <div role="tabpanel" id="ann-tabpanel-banners" aria-labelledby="ann-tab-banners" style={keepAliveStyle(tab === "banners")}>
          <BroadcastsPanel />
        </div>
      ) : null}

      {tabs.some((t) => t.key === "notifications") && isVisited("notifications") ? (
        <div role="tabpanel" id="ann-tabpanel-notifications" aria-labelledby="ann-tab-notifications" style={keepAliveStyle(tab === "notifications")}>
          <NotificationsPage />
        </div>
      ) : null}

      {tabs.some((t) => t.key === "files") && isVisited("files") ? (
        <div role="tabpanel" id="ann-tabpanel-files" aria-labelledby="ann-tab-files" style={keepAliveStyle(tab === "files")}>
          <FilesManager />
        </div>
      ) : null}

      {tabs.some((t) => t.key === "ribbon") && isVisited("ribbon") ? (
        <div
          role="tabpanel"
          id="ann-tabpanel-ribbon"
          aria-labelledby="ann-tab-ribbon"
          className="p-3 sm:p-4 lg:p-6"
          style={keepAliveStyle(tab === "ribbon")}
        >
          <RibbonConfigPanel canEdit={canEdit} />
        </div>
      ) : null}
    </div>
  );
}
