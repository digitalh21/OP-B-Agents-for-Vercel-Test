"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronDown,
  Info,
  LifeBuoy,
  Loader2,
  Pencil,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, Stat, Textarea } from "@/components/ui/field";
import { cn, dateTime, timeAgo } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";
import {
  CHANGE_TAG_CLASS,
  RELEASE_TYPES,
  RELEASE_TYPE_CLASS,
  formatReleaseDate,
  type AppVersion,
} from "@/lib/app-version";
import type { AboutContent, AboutSection } from "@/lib/about-content";
import { SapPage } from "@/components/shared/sap-page";
import { RoadmapPage } from "@/components/shared/roadmap-page";
import { AppVersionManager } from "@/components/staff/app-version-manager";
import { keepAliveStyle, useKeepAlive } from "@/lib/use-keep-alive";

type AboutPayload = {
  about: AboutContent;
  hasCustomContent: boolean;
  versions: AppVersion[];
  activeVersion: AppVersion | null;
  counts: { total: number; published: number; draft: number };
  system: {
    appName: string;
    tagline: string;
    activeVersion: string;
    lastUpdated: string | null;
    lastSyncedAt: string | null;
    activeModules: number;
    supportUrl: string;
    supportEmail: string | null;
    environment: string;
  };
  canEdit: boolean;
  viewer: { id: string; role: string; name: string };
};

const TYPE_FILTERS = [{ value: "all", label: "All" }, ...RELEASE_TYPES] as const;

/**
 * `/about` — the platform's rich SAP-style reader.
 *
 *   1. Platform overview & mission (Admin-editable, Draft / Published)
 *   2. System info summary
 *   3. The complete app version history & changelog, filterable by release type
 *
 * The changelog is fetched live from Supabase (`app_versions`); the overview
 * text comes from `system_settings.about_content`.
 */
type AboutTab = "about" | "sap" | "roadmap";

const ABOUT_TABS: Array<{ key: AboutTab; label: string; hint: string }> = [
  { key: "about", label: "About", hint: "Overview, mission & release history" },
  { key: "sap", label: "SAP", hint: "Standard operating procedures" },
  { key: "roadmap", label: "Roadmap", hint: "Planned & shipped work" },
];

export function AboutPage({ initialTab = "about" }: { initialTab?: AboutTab }) {
  const [data, setData] = useState<AboutPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<AboutContent | null>(null);
  /** Three-tab hub: About | SAP | Roadmap (synced with ?tab=…). */
  const [tab, setTab] = useState<AboutTab>(initialTab);
  // Keep-alive: a visited tab stays mounted so switching back is instant.
  const { isVisited, markVisited } = useKeepAlive<AboutTab>(tab);
  useEffect(() => {
    markVisited(tab);
  }, [tab, markVisited]);
  /** Admin clicked "Edit" on a changelog row — handed to the version form. */
  const [editRequest, setEditRequest] = useState<AppVersion | null>(null);
  const [versionBusy, setVersionBusy] = useState<number | null>(null);

  function changeTab(next: AboutTab) {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* history unavailable — the tab still switches in memory */
    }
  }

  // Deep links (?tab=sap) when navigating client-side.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("tab");
    if (fromUrl === "about" || fromUrl === "sap" || fromUrl === "roadmap") setTab(fromUrl);
  }, []);

  /** Admin actions on a changelog row (publish / unpublish / delete). */
  async function versionAction(id: number, action: "publish" | "draft" | "delete") {
    setVersionBusy(id);
    try {
      const res =
        action === "delete"
          ? await fetch(`/api/about/versions?id=${id}`, { method: "DELETE" })
          : await fetch("/api/about/versions", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id, status: action === "publish" ? "published" : "draft" }),
            });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok || json?.error) throw new Error(json?.error ?? "Action failed");
      toast.success(action === "delete" ? "Version deleted" : action === "publish" ? "Version published" : "Version moved to draft");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setVersionBusy(null);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/about", { cache: "no-store" });
      const json = (await safeJson(res)) as AboutPayload & { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "Could not load the About page");
      setData(json);
      // Newest release open by default so the changelog reads top-down.
      const first = (json.versions ?? []).find((v) => v.status === "published") ?? json.versions?.[0];
      if (first) setOpen({ [first.id]: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the About page");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const versions = useMemo(() => data?.versions ?? [], [data]);
  const filtered = useMemo(() => (filter === "all" ? versions : versions.filter((v) => v.releaseType === filter)), [versions, filter]);
  const countsByType = useMemo(() => {
    const map: Record<string, number> = { all: versions.length };
    for (const v of versions) map[v.releaseType] = (map[v.releaseType] ?? 0) + 1;
    return map;
  }, [versions]);

  function startEdit() {
    if (!data) return;
    setDraft({ ...data.about, sections: data.about.sections.map((s) => ({ ...s })) });
    setEditing(true);
  }

  function setSection(index: number, patch: Partial<AboutSection>) {
    setDraft((cur) => (cur ? { ...cur, sections: cur.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)) } : cur));
  }

  async function saveAbout(reset = false) {
    if (!draft && !reset) return;
    setSaving(true);
    try {
      const res = await fetch("/api/about", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reset ? { reset: true } : { content: draft }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "Could not save the About content");
      toast.success(reset ? "About content reset to defaults" : "About page updated");
      setEditing(false);
      setDraft(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  // The tab bar is built once and rendered in every state (loading / error /
  // loaded) so a deep link such as /about?tab=sap always shows the tab straight
  // away, even before /api/about answers.
  const tabBar = (
    // 3-tab hub: About | SAP | Roadmap (the active tab lives in ?tab=…)
    <div
      role="tablist"
      aria-label="About hub sections"
      className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:grid sm:grid-cols-3 sm:gap-2 sm:overflow-visible"
    >
      {ABOUT_TABS.map((t) => {
        const active = tab === t.key;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`about-tab-${t.key}`}
            aria-selected={active}
            aria-controls={`about-tabpanel-${t.key}`}
            onClick={() => changeTab(t.key)}
            className={cn(
              "shrink-0 rounded-xl border px-3 py-2 text-left transition-colors sm:shrink",
              active
                ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50",
            )}
          >
            <span className="block whitespace-nowrap text-xs font-extrabold uppercase tracking-wide sm:whitespace-normal">{t.label}</span>
            <span className={cn("mt-0.5 hidden text-[10px] font-medium sm:block", active ? "text-blue-100" : "text-muted-foreground")}>{t.hint}</span>
          </button>
        );
      })}
    </div>
  );

  if (loading && !data) {
    return (
      <div className="space-y-4 p-3 sm:p-4 lg:p-6">
        <div>
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-blue-700">
            <BookOpen className="h-3.5 w-3.5" /> About
          </p>
          <h1 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">About &amp; Changelog</h1>
        </div>
        {tabBar}
        {isVisited("sap") ? (
          <div role="tabpanel" id="about-tabpanel-sap" aria-labelledby="about-tab-sap" style={keepAliveStyle(tab === "sap")}>
            <SapPage />
          </div>
        ) : null}
        {isVisited("roadmap") ? (
          <div role="tabpanel" id="about-tabpanel-roadmap" aria-labelledby="about-tab-roadmap" style={keepAliveStyle(tab === "roadmap")}>
            <RoadmapPage />
          </div>
        ) : null}
        {tab === "about" ? (
          <div role="tabpanel" id="about-tabpanel-about" aria-labelledby="about-tab-about">
            <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading About…
            </p>
          </div>
        ) : null}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-4 p-3 sm:p-4 lg:p-6">
        <div>
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-blue-700">
            <BookOpen className="h-3.5 w-3.5" /> About
          </p>
          <h1 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">About &amp; Changelog</h1>
        </div>
        {tabBar}
        {isVisited("sap") ? (
          <div role="tabpanel" id="about-tabpanel-sap" aria-labelledby="about-tab-sap" style={keepAliveStyle(tab === "sap")}>
            <SapPage />
          </div>
        ) : null}
        {isVisited("roadmap") ? (
          <div role="tabpanel" id="about-tabpanel-roadmap" aria-labelledby="about-tab-roadmap" style={keepAliveStyle(tab === "roadmap")}>
            <RoadmapPage />
          </div>
        ) : null}
        {tab === "about" ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="font-bold">Could not load the About page</p>
            <p className="mt-1 text-xs">{error ?? "Unknown error"}</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" /> Try again
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const { about, system, canEdit } = data;
  const isDraft = about.status === "draft";

  return (
    <div className="space-y-4 p-3 sm:p-4 lg:p-6">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-blue-700">
            <BookOpen className="h-3.5 w-3.5" /> About
          </p>
          <h1 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">{system.appName}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {about.tagline || system.tagline} · <span className="font-mono font-semibold text-slate-700">{system.activeVersion}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isDraft ? (
            <Badge variant="success">
              <CheckCircle2 className="mr-1 h-3 w-3" /> Published
            </Badge>
          ) : (
            <Badge variant="warn">Draft — staff preview</Badge>
          )}
          {canEdit && !editing ? (
            <Button size="sm" variant="outline" onClick={startEdit}>
              <Pencil className="h-3.5 w-3.5" /> Edit content
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh
          </Button>
        </div>
      </div>

      {tabBar}

      {/* ───────────────────────── Tab 1 · About ───────────────────────── */}
      {isVisited("about") ? (
        <div
          role="tabpanel"
          id="about-tabpanel-about"
          aria-labelledby="about-tab-about"
          className="space-y-4"
          style={keepAliveStyle(tab === "about")}
        >
      {/* ── System info summary ── */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="App name" value={system.appName} tone="info" />
        <Stat label="Active version" value={<span className="font-mono">{system.activeVersion}</span>} tone="success" />
        <Stat label="Last updated" value={system.lastUpdated ? formatReleaseDate(system.lastUpdated) : "—"} hint={data.activeVersion ? data.activeVersion.releaseTitle : undefined} />
        <Stat label="Active modules" value={system.activeModules} hint="routes in the menu matrix" />
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2.5 text-xs">
        <span className="flex items-center gap-1.5 font-semibold text-slate-700">
          <LifeBuoy className="h-3.5 w-3.5 text-blue-600" /> Help &amp; Support
        </span>
        <Link href={system.supportUrl || "/tickets"} className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-bold text-blue-700">
          Open Support / Helpdesk
        </Link>
        {system.supportEmail ? (
          <a href={`mailto:${system.supportEmail}`} className="font-mono text-[11px] text-slate-600 underline">
            {system.supportEmail}
          </a>
        ) : null}
        <span className="ml-auto flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> {system.environment}
          </span>
          {system.lastSyncedAt ? <span>Last sync {timeAgo(system.lastSyncedAt)}</span> : null}
        </span>
      </div>

      {/* ── Admin edit mode ── */}
      {editing && draft ? (
        <section className="rounded-2xl border border-blue-200 bg-blue-50/40 p-3 sm:p-4">
          <p className="mb-2 flex items-center justify-between text-sm font-extrabold text-slate-900">
            <span className="flex items-center gap-1.5">
              <Pencil className="h-3.5 w-3.5" /> Edit About content
            </span>
            <button type="button" onClick={() => { setEditing(false); setDraft(null); }} className="rounded p-1 text-slate-500 hover:bg-white" aria-label="Close editor">
              <X className="h-3.5 w-3.5" />
            </button>
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Tagline</Label>
              <Input value={draft.tagline} onChange={(e) => setDraft({ ...draft, tagline: e.target.value })} maxLength={160} />
            </div>
            <div className="space-y-1">
              <Label>Status</Label>
              <NativeSelect value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as "draft" | "published" })}>
                <option value="published">Published — visible to every role</option>
                <option value="draft">Draft — staff preview only</option>
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>Support / helpdesk link</Label>
              <Input value={draft.supportUrl} onChange={(e) => setDraft({ ...draft, supportUrl: e.target.value })} placeholder="/tickets" maxLength={300} />
            </div>
            <div className="space-y-1">
              <Label>Support email (optional)</Label>
              <Input value={draft.supportEmail} onChange={(e) => setDraft({ ...draft, supportEmail: e.target.value })} placeholder="support@example.com" maxLength={160} />
            </div>
            <div className="space-y-1">
              <Label>Mission title</Label>
              <Input value={draft.missionTitle} onChange={(e) => setDraft({ ...draft, missionTitle: e.target.value })} maxLength={120} />
            </div>
          </div>
          <div className="mt-2 space-y-1">
            <Label>Mission / overview</Label>
            <Textarea rows={5} value={draft.missionBody} onChange={(e) => setDraft({ ...draft, missionBody: e.target.value })} maxLength={6000} />
          </div>
          <div className="mt-3">
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Sections</p>
            <div className="space-y-2">
              {draft.sections.map((s, i) => (
                <div key={`sec-${i}`} className="rounded-xl border bg-white p-2">
                  <div className="flex items-center gap-2">
                    <Input value={s.heading} onChange={(e) => setSection(i, { heading: e.target.value })} placeholder="Section heading" className="flex-1" maxLength={120} />
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setDraft({ ...draft, sections: draft.sections.filter((_, x) => x !== i) })}
                      aria-label={`Remove section ${i + 1}`}
                    >
                      <Trash2 className="h-3 w-3 text-rose-600" />
                    </Button>
                  </div>
                  <Textarea rows={3} value={s.body} onChange={(e) => setSection(i, { body: e.target.value })} placeholder="Section text" className="mt-1.5" maxLength={4000} />
                </div>
              ))}
            </div>
            {draft.sections.length < 12 ? (
              <Button size="xs" variant="outline" className="mt-2" onClick={() => setDraft({ ...draft, sections: [...draft.sections, { heading: "", body: "" }] })}>
                + Add section
              </Button>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={saving} onClick={() => void saveAbout(false)}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save About content
            </Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void saveAbout(true)}>
              Reset to defaults
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setDraft(null); }}>
              Cancel
            </Button>
          </div>
        </section>
      ) : null}

      {/* ── Platform overview & mission ── */}
      <section className="rounded-2xl border bg-white p-3 shadow-sm sm:p-4">
        <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
          <Sparkles className="h-3.5 w-3.5 text-blue-600" /> {about.missionTitle || "Our mission"}
        </p>
        <div className="mt-2 space-y-2">
          {about.missionBody.split(/\n{2,}/).map((para, i) => (
            <p key={`p-${i}`} className="text-sm leading-relaxed text-slate-700">
              {para}
            </p>
          ))}
        </div>

        {about.sections.length > 0 ? (
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {about.sections.map((s, i) => (
              <article key={`s-${i}`} className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  <Building2 className="h-3.5 w-3.5" /> {s.heading}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-slate-600">{s.body}</p>
              </article>
            ))}
          </div>
        ) : null}

        {about.updatedAt ? (
          <p className="mt-3 text-[10px] text-muted-foreground">
            Content last updated {dateTime(about.updatedAt)}
            {about.updatedByName ? ` by ${about.updatedByName}` : ""}
          </p>
        ) : null}
      </section>

      {/* ── Version history & changelog ── */}
      <section className="rounded-2xl border bg-white p-3 shadow-sm sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              <Rocket className="h-3.5 w-3.5 text-blue-600" /> Version history &amp; changelog
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Every release, newest first · {data.counts.published} published{data.counts.draft ? ` · ${data.counts.draft} draft` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter releases by type">
            {TYPE_FILTERS.map((t) => {
              const active = filter === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setFilter(t.value)}
                  aria-pressed={active}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors",
                    active ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300",
                  )}
                >
                  {t.label} ({countsByType[t.value] ?? 0})
                </button>
              );
            })}
          </div>
        </div>

        {/* Admin-only: "+ Add Version" button + inline form (version number, title,
            type, date, summary, dynamic change rows, Draft / Published). */}
        {canEdit ? (
          <div className="mt-3">
            <AppVersionManager
              key={editRequest?.id ?? "new"}
              canEdit={canEdit}
              showList={false}
              editRequest={editRequest}
              onChanged={() => {
                setEditRequest(null);
                void load();
              }}
            />
          </div>
        ) : null}

        {filtered.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed px-2.5 py-4 text-center text-xs text-muted-foreground">
            No {filter === "all" ? "" : `${filter} `}releases recorded yet.
          </p>
        ) : (
          <ol className="mt-3 space-y-2">
            {filtered.map((v) => {
              const isOpen = open[v.id] ?? false;
              return (
                <li key={v.id} className="rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setOpen((cur) => ({ ...cur, [v.id]: !isOpen }))}
                    aria-expanded={isOpen}
                    className="flex w-full flex-wrap items-start justify-between gap-2 p-2.5 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-extrabold text-slate-900">{v.versionNumber}</span>
                        <Badge className={cn("border uppercase", RELEASE_TYPE_CLASS[v.releaseType])}>{v.releaseType}</Badge>
                        {v.status === "draft" ? <Badge variant="warn">Draft</Badge> : null}
                        {data.activeVersion?.id === v.id ? <Badge variant="success">Active</Badge> : null}
                        <span className="text-[10px] font-semibold text-muted-foreground">{formatReleaseDate(v.releaseDate)}</span>
                      </span>
                      <span className="mt-0.5 block text-sm font-bold text-slate-800">{v.releaseTitle}</span>
                      {v.summary ? <span className="mt-0.5 block text-[11px] leading-snug text-slate-600">{v.summary}</span> : null}
                    </span>
                    <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition-transform", isOpen && "rotate-180")} aria-hidden />
                  </button>
                  {isOpen ? (
                    <div className="border-t border-slate-100 px-2.5 py-2">
                      {v.changes.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground">No change entries recorded for this release.</p>
                      ) : (
                        <ul className="space-y-1.5">
                          {v.changes.map((c, i) => (
                            <li key={`${v.id}-chg-${i}`} className="flex items-start gap-2 text-xs">
                              <span className={cn("mt-0.5 shrink-0 rounded border px-1 py-0.5 text-[9px] font-bold uppercase", CHANGE_TAG_CLASS[c.tag])}>{c.tag}</span>
                              <span className="min-w-0 break-words text-slate-700">{c.text}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                        <span>Released {dateTime(v.releaseDate)}</span>
                        {v.createdByName ? <span>· published by {v.createdByName}</span> : null}
                        <span>· {v.changes.length} change(s)</span>
                      </p>
                      {canEdit ? (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={versionBusy === v.id}
                            onClick={() => void versionAction(v.id, v.status === "published" ? "draft" : "publish")}
                          >
                            {versionBusy === v.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                            {v.status === "published" ? "Move to draft" : "Publish version"}
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => setEditRequest(v)}>
                            <Pencil className="h-3 w-3" /> Edit
                          </Button>
                          <Button size="xs" variant="ghost" disabled={versionBusy === v.id} onClick={() => void versionAction(v.id, "delete")}>
                            <Trash2 className="h-3 w-3 text-rose-600" /> Delete
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}

        <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
          Releases are maintained by an Administrator in <strong>Admin Control Panel → User Features → App Version &amp; Release History</strong>.
          The active version badge in the sidebar always mirrors the newest published entry.
        </p>
      </section>
        </div>
      ) : null}

      {/* ───────────────────────── Tab 2 · SAP ───────────────────────── */}
      {isVisited("sap") ? (
        <div role="tabpanel" id="about-tabpanel-sap" aria-labelledby="about-tab-sap" style={keepAliveStyle(tab === "sap")}>
          {/* The exact existing SAP module — overview, role-based policies,
              rules, acknowledgements, audit history and the Admin editor. */}
          <SapPage />
        </div>
      ) : null}

      {/* ──────────────────────── Tab 3 · Roadmap ──────────────────────── */}
      {isVisited("roadmap") ? (
        <div role="tabpanel" id="about-tabpanel-roadmap" aria-labelledby="about-tab-roadmap" style={keepAliveStyle(tab === "roadmap")}>
          {/* The exact existing Roadmap module — items, statuses, comments and
              the Admin/requester controls. */}
          <RoadmapPage />
        </div>
      ) : null}
    </div>
  );
}
