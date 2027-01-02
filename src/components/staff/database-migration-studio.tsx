"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  TriangleAlert,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

type Engine = "supabase_postgres" | "turso_libsql";

type MaskedProfile = {
  id: number;
  nickname: string;
  engine: Engine;
  engineLabel: string;
  source: "env" | "stored";
  envKey: string | null;
  host: string | null;
  tokenMask: string | null;
  hasUrl: boolean;
  notes: string | null;
  updatedAt?: string | null;
};

type SourceTable = {
  name: string;
  rowCount: number | null;
  columnCount: number;
  sizeBytes: number | null;
  existsInTarget: boolean | null;
  targetColumns: number | null;
};

type PreviewItem = {
  table: string;
  rowCount?: number | null;
  sourceColumns?: number;
  targetExists?: boolean;
  targetColumns?: number;
  copyColumns?: number;
  columnsToCopy?: string[];
  missingInTarget?: string[];
  extraInTarget?: string[];
  willCreateTable?: boolean;
  schemaMatch?: boolean;
  error?: string;
};

type Progress = { table: string; processed: number; total: number; done: boolean; error?: string };

/* ------------------------------------------------------------------ */
/* Fetch helpers — always JSON, never throw on plain text              */
/* ------------------------------------------------------------------ */

const TIMEOUT_MS = 6_000;

/** Fetches JSON with a hard AbortController deadline and a safe parser. */
async function fetchJson<T>(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init?.timeoutMs ?? TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { error: text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180) || `Unexpected response (${res.status})` };
      }
    }
    if (!res.ok) throw new Error(String(json?.error ?? `Request failed (HTTP ${res.status})`));
    return json as T;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new Error("The database did not answer within 6 seconds — check the connection and try again");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const fmtRows = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-IN"));
const fmtBytes = (n: number | null | undefined) => {
  if (!n) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
};

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export function DatabaseMigrationStudio({ canEdit }: { canEdit: boolean }) {
  const [profiles, setProfiles] = useState<MaskedProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [profilesError, setProfilesError] = useState<string | null>(null);

  // add / edit form
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    nickname: "",
    engine: "supabase_postgres" as Engine,
    url: "",
    authToken: "",
    envKey: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [testResults, setTestResults] = useState<Record<number, { ok: boolean; latencyMs: number; version: string | null; error: string | null }>>({});

  // from → to
  const [fromId, setFromId] = useState<number>(0);
  const [toId, setToId] = useState<number>(0);
  const [tables, setTables] = useState<SourceTable[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tableFilter, setTableFilter] = useState("");

  // preview + run
  const [preview, setPreview] = useState<PreviewItem[] | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [log, setLog] = useState<string[]>([]);
  const cancelRef = useRef(false);

  const appendLog = useCallback((line: string) => {
    setLog((cur) => [`${new Date().toLocaleTimeString("en-IN", { hour12: false })}  ${line}`, ...cur].slice(0, 220));
  }, []);

  const loadProfiles = useCallback(async () => {
    setLoadingProfiles(true);
    setProfilesError(null);
    try {
      const json = await fetchJson<{ profiles: MaskedProfile[] }>("/api/admin/databases");
      setProfiles(json.profiles ?? []);
    } catch (e) {
      setProfilesError(e instanceof Error ? e.message : "Could not load database profiles");
    } finally {
      setLoadingProfiles(false);
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const loadTables = useCallback(
    async (from: number, to: number) => {
      if (!from) return;
      setLoadingTables(true);
      setTablesError(null);
      try {
        const qs = new URLSearchParams({ from: String(from), ...(to && to !== from ? { to: String(to) } : {}) });
        const json = await fetchJson<{ tables: SourceTable[]; error?: string }>(`/api/admin/migrations?${qs}`, { timeoutMs: 45_000 });
        if (json?.error) throw new Error(json?.error);
        setTables(json.tables ?? []);
      } catch (e) {
        setTables([]);
        setTablesError(e instanceof Error ? e.message : "Could not read the source database");
      } finally {
        setLoadingTables(false);
      }
    },
    [],
  );

  useEffect(() => {
    setSelected(new Set());
    setPreview(null);
    setProgress({});
    if (fromId) void loadTables(fromId, toId);
    else setTables([]);
  }, [fromId, toId, loadTables]);

  const filtered = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    return q ? tables.filter((t) => t.name.toLowerCase().includes(q)) : tables;
  }, [tables, tableFilter]);

  const selectedTables = useMemo(() => tables.filter((t) => selected.has(t.name)).map((t) => t.name), [tables, selected]);
  const totalSelectedRows = useMemo(
    () => tables.filter((t) => selected.has(t.name)).reduce((sum, t) => sum + (t.rowCount ?? 0), 0),
    [tables, selected],
  );

  /* ---------------------------- profile CRUD ---------------------------- */

  function openAdd() {
    setEditingId(null);
    setForm({ nickname: "", engine: "supabase_postgres", url: "", authToken: "", envKey: "", notes: "" });
    setFormOpen(true);
  }

  function openEdit(p: MaskedProfile) {
    setEditingId(p.id);
    setForm({
      nickname: p.nickname,
      engine: p.engine,
      url: "",
      authToken: "",
      envKey: p.envKey ?? "",
      notes: p.notes ?? "",
    });
    setFormOpen(true);
  }

  async function saveProfile() {
    if (form.nickname.trim().length < 2) {
      toast.error("Nickname must be at least 2 characters");
      return;
    }
    if (!form.envKey.trim() && !form.url.trim() && !editingId) {
      toast.error("Provide a connection URL or an environment variable name");
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await fetchJson("/api/admin/databases", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: editingId,
            nickname: form.nickname.trim(),
            engine: form.engine,
            url: form.url.trim(),
            authToken: form.authToken.trim(),
            envKey: form.envKey.trim(),
            notes: form.notes.trim(),
          }),
        });
        toast.success("Database profile updated");
      } else {
        await fetchJson("/api/admin/databases", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            nickname: form.nickname.trim(),
            engine: form.engine,
            url: form.url.trim(),
            authToken: form.authToken.trim(),
            envKey: form.envKey.trim(),
            notes: form.notes.trim(),
          }),
        });
        toast.success("Database profile added");
      }
      setFormOpen(false);
      setEditingId(null);
      await loadProfiles();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the profile");
    } finally {
      setSaving(false);
    }
  }

  async function deleteProfile(p: MaskedProfile) {
    if (typeof window !== "undefined" && !window.confirm(`Delete the database profile “${p.nickname}”? The database itself is not touched.`)) return;
    try {
      await fetchJson(`/api/admin/databases?id=${p.id}`, { method: "DELETE" });
      toast.success("Database profile deleted");
      if (fromId === p.id) setFromId(0);
      if (toId === p.id) setToId(0);
      await loadProfiles();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the profile");
    }
  }

  async function testProfile(p: MaskedProfile) {
    setTestingId(p.id);
    try {
      const json = await fetchJson<{ ok: boolean; latencyMs: number; version: string | null; error: string | null }>(
        "/api/admin/databases/test",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: p.id }), timeoutMs: 12_000 },
      );
      setTestResults((cur) => ({ ...cur, [p.id]: { ok: json.ok, latencyMs: json.latencyMs, version: json.version, error: json?.error } }));
      if (json.ok) toast.success(`${p.nickname} connected in ${json.latencyMs} ms`);
      else toast.error(json?.error ?? `${p.nickname} did not answer`);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Connection test failed";
      setTestResults((cur) => ({ ...cur, [p.id]: { ok: false, latencyMs: 0, version: null, error: message } }));
      toast.error(message);
    } finally {
      setTestingId(null);
    }
  }

  /* ------------------------------ migration ----------------------------- */

  async function runPreview() {
    if (selectedTables.length === 0) {
      toast.error("Select at least one table");
      return;
    }
    setPreviewBusy(true);
    try {
      const json = await fetchJson<{ items: PreviewItem[] }>("/api/admin/migrations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "preview", from: fromId, to: toId, tables: selectedTables }),
        timeoutMs: 50_000,
      });
      setPreview(json.items ?? []);
      toast.success(`Preview ready for ${json.items?.length ?? 0} table(s)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setPreviewBusy(false);
    }
  }

  async function runMigration() {
    if (selectedTables.length === 0) {
      toast.error("Select at least one table to migrate");
      return;
    }
    if (!toId || toId === fromId) {
      toast.error("Pick a different TO database");
      return;
    }
    setRunning(true);
    cancelRef.current = false;
    setLog([]);
    appendLog(`Migration started: ${selectedTables.length} table(s) selected`);

    const CHUNK = 250;
    for (const table of selectedTables) {
      if (cancelRef.current) {
        appendLog("Cancelled by the Admin");
        break;
      }
      let offset = 0;
      let total = tables.find((t) => t.name === table)?.rowCount ?? 0;
      setProgress((cur) => ({ ...cur, [table]: { table, processed: 0, total, done: false } }));

      // Loop chunk-by-chunk: one request per chunk keeps every call short, so
      // a big table can never hit a gateway timeout.
      for (let guard = 0; guard < 400; guard += 1) {
        if (cancelRef.current) break;
        let res: { processed?: number; total?: number; done?: boolean; copied?: number; skipped?: number; error?: string; skippedColumns?: string[] };
        try {
          res = await fetchJson("/api/admin/migrations", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ op: "run", from: fromId, to: toId, table, offset, limit: CHUNK }),
            timeoutMs: 55_000,
          });
        } catch (e) {
          const message = e instanceof Error ? e.message : "Chunk failed";
          setProgress((cur) => ({ ...cur, [table]: { table, processed: offset, total, done: true, error: message } }));
          appendLog(`✗ ${table}: ${message}`);
          break;
        }
        if (res.error) {
          setProgress((cur) => ({ ...cur, [table]: { table, processed: offset, total, done: true, error: res.error } }));
          appendLog(`✗ ${table}: ${res.error}`);
          break;
        }
        const processed = Number(res.processed ?? offset);
        total = Number(res.total ?? total);
        setProgress((cur) => ({ ...cur, [table]: { table, processed, total, done: Boolean(res.done) } }));
        if (res.done) {
          appendLog(`✓ ${table}: ${total.toLocaleString("en-IN")} row(s) — copied ${Number(res.copied ?? 0)} in the last chunk, skipped ${Number(res.skipped ?? 0)} duplicate(s)`);
          if (res.skippedColumns?.length) appendLog(`  · ${table}: column(s) not in target: ${res.skippedColumns.join(", ")}`);
          break;
        }
        offset = processed;
      }
    }

    appendLog("Migration finished");
    setRunning(false);
    toast.success("Migration run finished — see the log below");
    // Refresh the sync badges for the tables we just wrote.
    if (fromId) void loadTables(fromId, toId);
  }

  /* -------------------------------- render ------------------------------ */

  return (
    <div className="space-y-4">
      {/* ---------------- 1. Saved database connections ---------------- */}
      <SectionCard
        title={`Saved database connections (${profiles.length})`}
        icon={<Database className="h-3.5 w-3.5" />}
        action={
          canEdit ? (
            <Button size="xs" variant="outline" onClick={openAdd}>
              <Plus className="h-3 w-3" /> Add database
            </Button>
          ) : (
            <Badge variant="muted">read-only</Badge>
          )
        }
      >
        <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
          Register every database you may want to copy <strong>from</strong> or <strong>to</strong> — 2, 3 or more. Profiles
          live in Supabase <code className="rounded bg-slate-100 px-1">database_connections</code>; URLs and tokens are stored
          server-side and are <strong>never</strong> sent back to the browser (only the host and a masked token suffix are
          shown). Leave the secret fields blank while editing to keep the stored credentials.
        </p>

        {loadingProfiles ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading database profiles…
          </p>
        ) : profilesError ? (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700">{profilesError}</p>
        ) : profiles.length === 0 ? (
          <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-xs text-muted-foreground">
            No database profiles yet. Use <strong>Add database</strong> to register one.
          </p>
        ) : (
          <div className="grid gap-2 lg:grid-cols-2">
            {profiles.map((p) => {
              const t = testResults[p.id];
              return (
                <div key={p.id} className="rounded-xl border bg-white p-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                        <span className="truncate">{p.nickname}</span>
                        <Badge variant="muted">{p.engineLabel}</Badge>
                        {p.source === "env" ? <Badge variant="outline">env: {p.envKey}</Badge> : <Badge variant="muted">stored URL</Badge>}
                      </p>
                      <p className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground">
                        {p.host ?? (p.hasUrl ? "host hidden" : "no URL")}
                        {p.tokenMask ? ` · token ${p.tokenMask}` : ""}
                      </p>
                      {p.notes ? <p className="mt-0.5 text-[10px] text-muted-foreground">{p.notes}</p> : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      <Button size="xs" variant="outline" disabled={testingId === p.id} onClick={() => void testProfile(p)}>
                        {testingId === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plug className="h-3 w-3" />} Test
                      </Button>
                      {canEdit ? (
                        <>
                          <Button size="xs" variant="outline" onClick={() => openEdit(p)} aria-label={`Edit ${p.nickname}`}>
                            <Pencil className="h-3 w-3" />
                          </Button>
                          <Button size="xs" variant="ghost" onClick={() => void deleteProfile(p)} aria-label={`Delete ${p.nickname}`}>
                            <Trash2 className="h-3 w-3 text-rose-600" />
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {t ? (
                    <p
                      className={cn(
                        "mt-2 flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold",
                        t.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700",
                      )}
                    >
                      {t.ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                      {t.ok ? `Connected in ${t.latencyMs} ms${t.version ? ` · ${t.version}` : ""}` : (t.error ?? "Connection failed")}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {formOpen ? (
          <div className="mt-3 rounded-xl border bg-slate-50/70 p-3">
            <p className="mb-2 flex items-center justify-between text-xs font-bold">
              {editingId ? "Edit database profile" : "Add database profile"}
              <button type="button" onClick={() => setFormOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-200" aria-label="Close form">
                <X className="h-3.5 w-3.5" />
              </button>
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Nickname / Brand name *</Label>
                <Input
                  value={form.nickname}
                  onChange={(e) => setForm({ ...form, nickname: e.target.value })}
                  placeholder="Primary Prod DB"
                  maxLength={80}
                />
              </div>
              <div className="space-y-1">
                <Label>Engine *</Label>
                <NativeSelect value={form.engine} onChange={(e) => setForm({ ...form, engine: e.target.value as Engine })}>
                  <option value="supabase_postgres">Supabase PostgreSQL</option>
                  <option value="turso_libsql">Turso libSQL</option>
                </NativeSelect>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Connection URL / Host {editingId ? "(leave blank to keep)" : ""}</Label>
                <Input
                  value={form.url}
                  onChange={(e) => setForm({ ...form, url: e.target.value })}
                  placeholder={form.engine === "turso_libsql" ? "libsql://your-db.turso.io" : "postgresql://user:pass@host:5432/postgres"}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div className="space-y-1">
                <Label>…or reference an Env key</Label>
                <Input
                  value={form.envKey}
                  onChange={(e) => setForm({ ...form, envKey: e.target.value })}
                  placeholder="DATABASE_URL"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div className="space-y-1">
                <Label>Auth token / Service key {editingId ? "(blank = keep)" : "(optional)"}</Label>
                <Input
                  type="password"
                  value={form.authToken}
                  onChange={(e) => setForm({ ...form, authToken: e.target.value })}
                  placeholder="••••••••"
                  autoComplete="new-password"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Notes (optional)</Label>
                <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Backup of production, read-only user…" maxLength={160} />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" disabled={saving} onClick={() => void saveProfile()}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {editingId ? "Save changes" : "Add database"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <span className="self-center text-[10px] text-muted-foreground">Secrets are stored server-side and never returned to the browser.</span>
            </div>
          </div>
        ) : null}
      </SectionCard>

      {/* ---------------- 2. FROM → TO + table inspector ---------------- */}
      <SectionCard title="Migrate tables: FROM → TO" icon={<ArrowRight className="h-3.5 w-3.5" />}>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr]">
          <div className="space-y-1">
            <Label>FROM (source database)</Label>
            <NativeSelect value={fromId} onChange={(e) => setFromId(Number(e.target.value))} aria-label="Source database">
              <option value={0}>— select source —</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nickname} — {p.engineLabel}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex items-end justify-center pb-1.5 text-slate-400">
            <ArrowRight className="h-4 w-4" aria-hidden />
          </div>
          <div className="space-y-1">
            <Label>TO (target database)</Label>
            <NativeSelect value={toId} onChange={(e) => setToId(Number(e.target.value))} aria-label="Target database">
              <option value={0}>— select target —</option>
              {profiles
                .filter((p) => p.id !== fromId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nickname} — {p.engineLabel}
                  </option>
                ))}
            </NativeSelect>
          </div>
        </div>

        {fromId ? (
          <div className="mt-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Input
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Filter tables…"
                className="h-8 w-full max-w-56 text-xs"
                aria-label="Filter tables"
              />
              <Button size="xs" variant="outline" onClick={() => setSelected(new Set(filtered.map((t) => t.name)))} disabled={filtered.length === 0}>
                Select all
              </Button>
              <Button size="xs" variant="outline" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
                Deselect all
              </Button>
              <Button size="xs" variant="outline" onClick={() => void loadTables(fromId, toId)} disabled={loadingTables}>
                {loadingTables ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Refresh
              </Button>
              <span className="text-[11px] text-muted-foreground">
                {selected.size} selected · {fmtRows(totalSelectedRows)} rows
              </span>
            </div>

            {loadingTables ? (
              <p className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading the table list from the source database…
              </p>
            ) : tablesError ? (
              <p className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {tablesError}
              </p>
            ) : tables.length === 0 ? (
              <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-xs text-muted-foreground">No tables found in this database.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full min-w-[620px] border-collapse text-left text-xs">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="p-2">
                        <input
                          type="checkbox"
                          aria-label="Select all visible tables"
                          checked={filtered.length > 0 && filtered.every((t) => selected.has(t.name))}
                          onChange={(e) =>
                            setSelected((cur) => {
                              const next = new Set(cur);
                              for (const t of filtered) {
                                if (e.target.checked) next.add(t.name);
                                else next.delete(t.name);
                              }
                              return next;
                            })
                          }
                        />
                      </th>
                      {["Table", "Rows", "Columns", "Size", "In TO database"].map((h) => (
                        <th key={h} className="whitespace-nowrap p-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((t) => (
                      <tr key={t.name} className="border-t">
                        <td className="p-2 align-top">
                          <input
                            type="checkbox"
                            aria-label={`Select ${t.name}`}
                            checked={selected.has(t.name)}
                            onChange={(e) =>
                              setSelected((cur) => {
                                const next = new Set(cur);
                                if (e.target.checked) next.add(t.name);
                                else next.delete(t.name);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td className="p-2 align-top font-mono text-[11px] font-semibold">{t.name}</td>
                        <td className="p-2 align-top tabular-nums">{fmtRows(t.rowCount)}</td>
                        <td className="p-2 align-top tabular-nums">{t.columnCount}</td>
                        <td className="p-2 align-top tabular-nums text-muted-foreground">{fmtBytes(t.sizeBytes)}</td>
                        <td className="p-2 align-top">
                          {t.existsInTarget === null ? (
                            <Badge variant="muted">select TO</Badge>
                          ) : t.existsInTarget ? (
                            <Badge variant="success">exists · {t.targetColumns ?? 0} cols</Badge>
                          ) : (
                            <Badge variant="warn">will be created</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={previewBusy || selected.size === 0 || !toId} onClick={() => void runPreview()}>
                {previewBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Preview migration
              </Button>
              <Button size="sm" disabled={running || selected.size === 0 || !toId || toId === fromId || !canEdit} onClick={() => void runMigration()}>
                {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
                Migrate selected tables →
              </Button>
              {running ? (
                <Button size="sm" variant="destructive" onClick={() => { cancelRef.current = true; }}>
                  Stop
                </Button>
              ) : null}
              {!toId ? <span className="self-center text-[11px] text-muted-foreground">Choose a TO database to preview or migrate.</span> : null}
              {toId === fromId && toId !== 0 ? <span className="self-center text-[11px] font-semibold text-rose-600">FROM and TO must differ.</span> : null}
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[11px] text-muted-foreground">Pick a FROM database to inspect its tables.</p>
        )}
      </SectionCard>

      {/* ---------------- 3. Preview ---------------- */}
      {preview ? (
        <SectionCard
          title={`Migration preview (${preview.length})`}
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
          action={
            <Button size="xs" variant="outline" onClick={() => setPreview(null)}>
              Clear
            </Button>
          }
        >
          <div className="grid gap-2 lg:grid-cols-2">
            {preview.map((it) => (
              <div key={it.table} className="rounded-xl border bg-white p-2.5 text-xs">
                <p className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold">
                  {it.table}
                  {it.error ? (
                    <Badge variant="danger">error</Badge>
                  ) : it.schemaMatch ? (
                    <Badge variant="success">schema match</Badge>
                  ) : it.willCreateTable ? (
                    <Badge variant="warn">table will be created</Badge>
                  ) : (
                    <Badge variant="warn">{(it.missingInTarget ?? []).length} column(s) missing</Badge>
                  )}
                </p>
                {it.error ? (
                  <p className="mt-1 text-rose-600">{it.error}</p>
                ) : (
                  <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Rows</dt>
                      <dd className="font-semibold tabular-nums">{fmtRows(it.rowCount)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Source cols</dt>
                      <dd className="font-semibold tabular-nums">{it.sourceColumns ?? "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Copy cols</dt>
                      <dd className="font-semibold tabular-nums">{it.copyColumns ?? 0}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Target cols</dt>
                      <dd className="font-semibold tabular-nums">{it.targetColumns ?? 0}</dd>
                    </div>
                  </dl>
                )}
                {(it.missingInTarget ?? []).length > 0 ? (
                  <p className="mt-1.5 break-words text-[10px] text-amber-700">
                    Missing in target: {(it.missingInTarget ?? []).slice(0, 12).join(", ")}
                    {(it.missingInTarget ?? []).length > 12 ? ` …+${(it.missingInTarget ?? []).length - 12}` : ""}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Only columns present in <strong>both</strong> databases are copied, and inserts use <code>ON CONFLICT DO NOTHING</code>{" "}
            / <code>INSERT OR IGNORE</code> — re-running is safe and nothing is ever dropped or overwritten.
          </p>
        </SectionCard>
      ) : null}

      {/* ---------------- 4. Progress + log ---------------- */}
      {Object.keys(progress).length > 0 ? (
        <SectionCard title="Migration progress" icon={<Loader2 className={cn("h-3.5 w-3.5", running && "animate-spin")} />}>
          <ul className="space-y-2">
            {Object.values(progress).map((p) => {
              const pct = p.total > 0 ? Math.min(100, Math.round((p.processed / p.total) * 100)) : p.done ? 100 : 0;
              return (
                <li key={p.table} className="text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold">{p.table}</span>
                    <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      {fmtRows(p.processed)} / {fmtRows(p.total)} rows · {pct}%
                      {p.error ? <Badge variant="danger">failed</Badge> : p.done ? <Badge variant="success">done</Badge> : <Badge variant="muted">running</Badge>}
                    </span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={cn("h-full rounded-full transition-all", p.error ? "bg-rose-500" : p.done ? "bg-emerald-500" : "bg-blue-500")}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {p.error ? <p className="mt-1 break-words text-[11px] font-semibold text-rose-600">{p.error}</p> : null}
                </li>
              );
            })}
          </ul>

          {log.length > 0 ? (
            <div className="thin-scroll mt-3 max-h-52 overflow-y-auto rounded-lg bg-slate-900 p-2 font-mono text-[10px] leading-relaxed text-slate-100">
              {log.map((line, i) => (
                <p key={`${i}-${line.slice(0, 24)}`} className={cn(line.includes("✗") && "text-rose-300", line.includes("✓") && "text-emerald-300")}>
                  {line}
                </p>
              ))}
            </div>
          ) : null}
        </SectionCard>
      ) : null}
    </div>
  );
}
