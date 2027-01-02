"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, FilePlus2, Loader2, Pencil, RefreshCw, Rocket, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard, Textarea } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import {
  CHANGE_TAGS,
  CHANGE_TAG_CLASS,
  RELEASE_TYPES,
  RELEASE_TYPE_CLASS,
  formatReleaseDate,
  parseChanges,
  type AppVersion,
  type ChangeTag,
  type ReleaseType,
} from "@/lib/app-version";

type Draft = {
  id: number | null;
  versionNumber: string;
  releaseTitle: string;
  releaseType: ReleaseType;
  releaseDate: string;
  summary: string;
  changes: Array<{ tag: ChangeTag; text: string }>;
  status: "draft" | "published";
};

const EMPTY_DRAFT: Draft = {
  id: null,
  versionNumber: "",
  releaseTitle: "",
  releaseType: "minor",
  releaseDate: new Date().toISOString().slice(0, 10),
  summary: "",
  changes: [{ tag: "added", text: "" }],
  status: "published",
};

/** Reads JSON with a hard 6s deadline and never throws on an HTML error body. */
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: controller.signal });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { error: text.replace(/<[^>]*>/g, " ").trim().slice(0, 160) || `Unexpected response (${res.status})` };
      }
    }
    if (!res.ok) throw new Error(String(json?.error ?? `Request failed (HTTP ${res.status})`));
    return json as T;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new Error("The server did not answer within 6 seconds");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function AppVersionManager({
  canEdit,
  /** When false only the "+ Add / publish" button and form render (embedded in /about). */
  showList = true,
  /** Refresh hook for the host page (e.g. the /about changelog). */
  onChanged,
  /** Admin clicked "Edit" on a version rendered elsewhere (the /about changelog). */
  editRequest,
}: {
  canEdit: boolean;
  showList?: boolean;
  onChanged?: () => void;
  editRequest?: AppVersion | null;
}) {
  const [versions, setVersions] = useState<AppVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await api<{ versions: AppVersion[]; canEdit: boolean }>("/api/admin/versions");
      setVersions(json.versions ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load versions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Host-driven edit (the /about changelog "Edit" button).
  useEffect(() => {
    if (!editRequest) return;
    setDraft({
      id: editRequest.id,
      versionNumber: editRequest.versionNumber,
      releaseTitle: editRequest.releaseTitle,
      releaseType: editRequest.releaseType,
      releaseDate: editRequest.releaseDate.slice(0, 10),
      summary: editRequest.summary,
      changes: editRequest.changes.length ? editRequest.changes : [{ tag: "added", text: "" }],
      status: editRequest.status,
    });
  }, [editRequest]);

  const active = useMemo(() => versions.find((v) => v.status === "published") ?? null, [versions]);
  const counts = useMemo(
    () => ({ published: versions.filter((v) => v.status === "published").length, draft: versions.filter((v) => v.status === "draft").length }),
    [versions],
  );

  function openCreate() {
    setDraft({ ...EMPTY_DRAFT, versionNumber: "", changes: [{ tag: "added", text: "" }], releaseDate: new Date().toISOString().slice(0, 10) });
  }

  function openEdit(v: AppVersion) {
    setDraft({
      id: v.id,
      versionNumber: v.versionNumber,
      releaseTitle: v.releaseTitle,
      releaseType: v.releaseType,
      releaseDate: v.releaseDate.slice(0, 10),
      summary: v.summary,
      changes: v.changes.length ? v.changes : [{ tag: "added", text: "" }],
      status: v.status,
    });
  }

  function setChange(index: number, patch: Partial<{ tag: ChangeTag; text: string }>) {
    setDraft((cur) => (cur ? { ...cur, changes: cur.changes.map((c, i) => (i === index ? { ...c, ...patch } : c)) } : cur));
  }

  /**
   * Saves the draft. `overrideStatus` is what the two explicit buttons use:
   * "Save draft" forces Draft, "Publish version" forces Published — so the
   * action is unambiguous no matter what the Status select currently shows.
   */
  async function save(overrideStatus?: "draft" | "published") {
    if (!draft) return;
    const changes = parseChanges(draft.changes);
    if (!draft.versionNumber.trim()) return toast.error("Version number is required (e.g. v2.4.0)");
    if (draft.releaseTitle.trim().length < 2) return toast.error("Release title must be at least 2 characters");
    if (changes.length === 0) return toast.error("Add at least one change entry");
    const targetStatus = overrideStatus ?? draft.status;
    setBusy(true);
    try {
      const payload = {
        versionNumber: draft.versionNumber.trim(),
        releaseTitle: draft.releaseTitle.trim(),
        releaseType: draft.releaseType,
        releaseDate: draft.releaseDate,
        summary: draft.summary.trim(),
        changes,
        status: targetStatus,
      };
      await api(draft.id ? "/api/admin/versions" : "/api/admin/versions", {
        method: draft.id ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft.id ? { id: draft.id, ...payload } : payload),
      });
      toast.success(targetStatus === "published" ? "Version published" : "Draft saved");
      setDraft(null);
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the version");
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(v: AppVersion) {
    setBusyId(v.id);
    try {
      const next = v.status === "published" ? "draft" : "published";
      await api("/api/admin/versions", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: v.id, status: next }),
      });
      toast.success(next === "published" ? `${v.versionNumber} published` : `${v.versionNumber} moved to draft`);
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change the status");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(v: AppVersion) {
    if (typeof window !== "undefined" && !window.confirm(`Delete ${v.versionNumber} — “${v.releaseTitle}”? This also removes it from the /about changelog.`)) return;
    setBusyId(v.id);
    try {
      await api(`/api/admin/versions?id=${v.id}`, { method: "DELETE" });
      toast.success(`${v.versionNumber} deleted`);
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the version");
    } finally {
      setBusyId(null);
    }
  }

  const body = (
    <>
      {showList ? (
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        Publish a release with its title, type (<strong>Major / Minor / Patch / Hotfix</strong>), date, summary and a
        tagged change list (<strong>Added / Fixed / Improved / Security</strong>). The newest <strong>published</strong>{" "}
        version is the active one — it drives the sidebar version badge and the full changelog on the{" "}
        <a href="/about" className="font-semibold text-blue-600 underline">About</a> page. Stored in Supabase{" "}
        <code className="rounded bg-slate-100 px-1">app_versions</code>; every publish / edit / delete is logged to Turso{" "}
        <code className="rounded bg-slate-100 px-1">turso_audit_logs</code>.
      </p>

      ) : null}

      {showList ? (
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!canEdit} onClick={openCreate}>
          <FilePlus2 className="h-3.5 w-3.5" /> Add / publish version
        </Button>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh
        </Button>
        {!canEdit ? <span className="text-[11px] text-muted-foreground">Only an Admin can publish or edit versions.</span> : null}
      </div>
      ) : null}

      {error ? (
        <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700">{error}</p>
      ) : null}

      {draft ? (
        <div className="mb-3 rounded-xl border bg-slate-50/70 p-3">
          <p className="mb-2 flex items-center justify-between text-xs font-bold">
            {draft.id ? "Edit version" : "New version"}
            <button type="button" onClick={() => setDraft(null)} className="rounded p-1 text-slate-500 hover:bg-slate-200" aria-label="Close form">
              <X className="h-3.5 w-3.5" />
            </button>
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label>Version number *</Label>
              <Input value={draft.versionNumber} onChange={(e) => setDraft({ ...draft, versionNumber: e.target.value })} placeholder="v2.4.0" />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>Release title *</Label>
              <Input value={draft.releaseTitle} onChange={(e) => setDraft({ ...draft, releaseTitle: e.target.value })} placeholder="Notification control centre" maxLength={140} />
            </div>
            <div className="space-y-1">
              <Label>Release date</Label>
              <Input type="date" value={draft.releaseDate} onChange={(e) => setDraft({ ...draft, releaseDate: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Release type</Label>
              <NativeSelect value={draft.releaseType} onChange={(e) => setDraft({ ...draft, releaseType: e.target.value as ReleaseType })}>
                {RELEASE_TYPES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>Status</Label>
              <NativeSelect value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as "draft" | "published" })}>
                <option value="published">Published (live badge + changelog)</option>
                <option value="draft">Draft (staff only)</option>
              </NativeSelect>
            </div>
            <div className="space-y-1 sm:col-span-2 lg:col-span-4">
              <Label>Summary</Label>
              <Textarea rows={2} value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} placeholder="One or two lines that headline this release…" maxLength={2000} />
            </div>
          </div>

          <div className="mt-3">
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Changes</p>
            <div className="space-y-1.5">
              {draft.changes.map((c, i) => (
                <div key={`change-${i}`} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
                  <NativeSelect
                    value={c.tag}
                    onChange={(e) => setChange(i, { tag: e.target.value as ChangeTag })}
                    className="w-32 shrink-0 text-xs"
                    aria-label={`Change ${i + 1} tag`}
                  >
                    {CHANGE_TAGS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </NativeSelect>
                  <Input value={c.text} onChange={(e) => setChange(i, { text: e.target.value })} placeholder="What changed for the user…" className="min-w-0 flex-1 text-xs" maxLength={400} />
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setDraft({ ...draft, changes: draft.changes.length > 1 ? draft.changes.filter((_, x) => x !== i) : c ? [{ tag: "added", text: "" }] : [] })}
                    aria-label={`Remove change ${i + 1}`}
                  >
                    <Trash2 className="h-3 w-3 text-rose-600" />
                  </Button>
                </div>
              ))}
            </div>
            <Button size="xs" variant="outline" className="mt-2" onClick={() => setDraft({ ...draft, changes: [...draft.changes, { tag: "added", text: "" }] })}>
              + Add change
            </Button>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy || !canEdit} onClick={() => void save("draft")}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save draft
            </Button>
            <Button size="sm" disabled={busy || !canEdit} onClick={() => void save("published")}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />} Publish version
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {!showList ? null : loading && versions.length === 0 ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading release history…
        </p>
      ) : versions.length === 0 ? (
        <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-xs text-muted-foreground">
          No versions yet. Use <strong>Add / publish version</strong> to record your first release.
        </p>
      ) : (
        <ul className="space-y-2">
          {versions.map((v) => (
            <li key={v.id} className="rounded-xl border bg-white p-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-extrabold">{v.versionNumber}</span>
                    <Badge className={cn("border", RELEASE_TYPE_CLASS[v.releaseType])}>{v.releaseType}</Badge>
                    {v.status === "draft" ? (
                      <Badge variant="warn">Draft</Badge>
                    ) : active?.id === v.id ? (
                      <Badge variant="success">Active</Badge>
                    ) : (
                      <Badge variant="muted">Published</Badge>
                    )}
                    <span className="text-[10px] text-muted-foreground">{formatReleaseDate(v.releaseDate)}</span>
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900">{v.releaseTitle}</p>
                  {v.summary ? <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{v.summary}</p> : null}
                  {v.changes.length > 0 ? (
                    <ul className="mt-1.5 space-y-1">
                      {v.changes.slice(0, 4).map((c, i) => (
                        <li key={`${v.id}-c-${i}`} className="flex items-start gap-1.5 text-[11px]">
                          <span className={cn("shrink-0 rounded border px-1 py-0.5 text-[9px] font-bold uppercase", CHANGE_TAG_CLASS[c.tag])}>{c.tag}</span>
                          <span className="min-w-0 break-words text-slate-700">{c.text}</span>
                        </li>
                      ))}
                      {v.changes.length > 4 ? <li className="text-[10px] text-muted-foreground">+{v.changes.length - 4} more change(s)</li> : null}
                    </ul>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  <Button size="xs" variant="outline" disabled={!canEdit || busyId === v.id} onClick={() => void toggleStatus(v)}>
                    {busyId === v.id ? <Loader2 className="h-3 w-3 animate-spin" /> : v.status === "published" ? null : <CheckCircle2 className="h-3 w-3" />}
                    {v.status === "published" ? "Move to draft" : "Publish"}
                  </Button>
                  <Button size="xs" variant="outline" disabled={!canEdit} onClick={() => openEdit(v)} aria-label={`Edit ${v.versionNumber}`}>
                    <Pencil className="h-3 w-3" />
                  </Button>
                  <Button size="xs" variant="ghost" disabled={!canEdit || busyId === v.id} onClick={() => void remove(v)} aria-label={`Delete ${v.versionNumber}`}>
                    <Trash2 className="h-3 w-3 text-rose-600" />
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  // Embedded in /about: just the "+ Add / publish" action and its form, so the
  // host page keeps ownership of the changelog list (no duplicated list).
  if (!showList) {
    return (
      <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
            <Rocket className="h-3.5 w-3.5 text-blue-600" /> Add / publish a new version
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] text-muted-foreground">
              Active {active?.versionNumber ?? "—"} · {counts.published} published · {counts.draft} draft
            </span>
            <Button size="xs" disabled={!canEdit} onClick={() => { setDraft(null); openCreate(); }}>
              <FilePlus2 className="h-3 w-3" /> + Add Version
            </Button>
            <Button size="xs" variant="outline" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Refresh
            </Button>
          </div>
        </div>
        {!canEdit ? (
          <p className="mt-1.5 text-[11px] text-muted-foreground">Only an Admin can publish, edit or delete versions.</p>
        ) : null}
        {error ? (
          <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700">{error}</p>
        ) : null}
        {draft ? <div className="mt-2">{body}</div> : null}
      </div>
    );
  }

  return (
    <SectionCard
      title={`App Version & Release History (${versions.length})`}
      icon={<Rocket className="h-3.5 w-3.5" />}
      action={
        <Badge variant="muted">
          Active {active?.versionNumber ?? "—"} · {counts.published} published · {counts.draft} draft
        </Badge>
      }
    >
      {body}
    </SectionCard>
  );
}
