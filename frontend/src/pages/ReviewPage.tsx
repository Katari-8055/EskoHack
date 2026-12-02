import { Keyboard, LayoutList, PanelLeft, PanelRight, Search, Table2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import ArtworkViewer from "../components/ArtworkViewer";
import BriefTable, { type RowAction } from "../components/BriefTable";
import ChangeCard from "../components/ChangeCard";
import NextStep from "../components/NextStep";
import ProtectedPanel from "../components/ProtectedPanel";
import ReadinessFooter from "../components/ReadinessFooter";
import { EmptyState } from "../components/ui";
import { displayStatus, rowAttention } from "../lib/visual";
import { useApp } from "../store/useApp";
import type { BriefRow } from "../types";

type Filter = "all" | "todo" | "attention" | "found" | "approved" | "rejected";

const FILTERS: { key: Filter; label: string; hint: string }[] = [
  { key: "all", label: "All", hint: "Every proposed change" },
  { key: "todo", label: "To review", hint: "Not approved or rejected yet" },
  { key: "attention", label: "Needs attention", hint: "Waiting for an answer, in conflict, needs sign-off or location uncertain" },
  { key: "found", label: "Found by PackPilot", hint: "Not in the email: they follow from a requested change" },
  { key: "approved", label: "Approved", hint: "Will go into the brief" },
  { key: "rejected", label: "Rejected", hint: "Left out of the brief" },
];

export default function ReviewPage() {
  const { project, setProject, toast, selectedRowId, selectRow, recentlyChanged } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"cards" | "table">("cards");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tab, setTab] = useState<"artwork" | "changes">("changes");
  const [layout, setLayout] = useState<"artwork" | "brief">(() => {
    try {
      return (localStorage.getItem("pp.layout") as "artwork" | "brief") || "artwork";
    } catch {
      return "artwork";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("pp.layout", layout);
    } catch {
      /* storage unavailable */
    }
  }, [layout]);

  const matches = useCallback((r: BriefRow, f: Filter) => {
    if (!project) return false;
    const s = displayStatus(r, project);
    switch (f) {
      case "todo": return s === "pending" || s === "verify";
      case "attention": return r.status !== "rejected" && rowAttention(r, project).length > 0;
      case "found": return r.type === "follow_on";
      case "approved": return s === "approved" || s === "edited";
      case "rejected": return s === "rejected";
      default: return true;
    }
  }, [project]);

  const rows = useMemo(() => (project ? project.rows.filter((r) => matches(r, filter)) : []), [project, filter, matches]);

  const act: RowAction = useCallback(
    async (row: BriefRow, body) => {
      if (!project) return false;
      try {
        const res = await api.patchRow(project.id, row.id, body);
        const cur = useApp.getState().project!;
        setProject({ ...cur, state: res.state, readiness: res.readiness, protected_items: res.protected_items,
          rows: cur.rows.map((r) => (r.id === row.id ? res.row : r)) });
        return true;
      } catch (e) {
        toast({ kind: "error", title: `Couldn't update change ${row.id.replace("R", "")}`, body: (e as Error).message });
        return false;
      }
    },
    [project, setProject, toast],
  );

  // keep the selected card in view
  const refs = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    if (selectedRowId) refs.current[selectedRowId]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedRowId]);

  // keyboard: J/K move, A approve, E edit, R reject
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || e.metaKey || e.ctrlKey || e.altKey || editingId) return;
      if (!rows.length) return;
      const idx = Math.max(0, rows.findIndex((r) => r.id === selectedRowId));
      const row = rows.find((r) => r.id === selectedRowId);
      const k = e.key.toLowerCase();
      if (k === "j" || k === "arrowdown") {
        e.preventDefault();
        selectRow(rows[selectedRowId ? Math.min(rows.length - 1, idx + 1) : 0].id);
      } else if (k === "k" || k === "arrowup") {
        e.preventDefault();
        selectRow(rows[Math.max(0, idx - 1)].id);
      } else if (row && k === "a") {
        if (row.new_value_status === "tbc") toast({ kind: "info", title: "Waiting for your answer", body: `Answer ${row.depends_on_question_id ?? "its question"} first, or edit the value.` });
        else void act(row, { status: row.status === "accepted" ? "pending" : "accepted" });
      } else if (row && k === "r") void act(row, { status: row.status === "rejected" ? "pending" : "rejected" });
      else if (row && k === "e") {
        e.preventDefault();
        setEditingId(row.id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, selectedRowId, selectRow, act, editingId, toast]);

  if (!project) return null;
  const count = (f: Filter) => project.rows.filter((r) => matches(r, f)).length;
  const decided = project.rows.filter((r) => r.status !== "pending").length;
  const approved = project.rows.filter((r) => r.status === "accepted" || r.status === "edited").length;
  const rejected = project.rows.filter((r) => r.status === "rejected").length;
  const pct = (n: number) => `${project.rows.length ? (n / project.rows.length) * 100 : 0}%`;
  const gridCols = layout === "artwork" ? "lg:grid-cols-[minmax(0,56fr)_minmax(0,44fr)]" : "lg:grid-cols-[minmax(0,40fr)_minmax(0,60fr)]";
  const direct = rows.filter((r) => r.type === "direct");
  const found = rows.filter((r) => r.type === "follow_on");

  const card = (r: BriefRow) => (
    <ChangeCard key={r.id} ref={(el) => (refs.current[r.id] = el)} row={r} project={project} selected={selectedRowId === r.id}
      editing={editingId === r.id} flash={recentlyChanged.includes(r.id)} setEditing={(v) => setEditingId(v ? r.id : null)} act={act} />
  );

  return (
    <div className="flex min-h-[calc(100vh-59px)] flex-col">
      <div className="mx-auto w-full max-w-[1680px] flex-1 px-4 py-5">
        {/* title + progress */}
        <div className="mb-3 flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="min-w-0">
            <p className="label text-teal">Step 4 of 5 · Review &amp; approve</p>
            <h1 className="truncate text-2xl font-semibold">{project.product_name || "Artwork review"}</h1>
          </div>
          <div className="min-w-[240px] flex-1 sm:max-w-sm" aria-label="Review progress">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold tnum">{decided} of {project.rows.length} changes reviewed</span>
              <span className="text-ink-muted tnum">{approved} approved · {rejected} rejected</span>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-hair">
              <div className="h-full bg-ok transition-all duration-500" style={{ width: pct(approved) }} />
              <div className="h-full bg-slate-400 transition-all duration-500" style={{ width: pct(rejected) }} />
            </div>
          </div>
          <div className="ml-auto hidden rounded-xl border border-hair bg-white p-0.5 lg:flex" role="radiogroup" aria-label="Layout">
            {([["artwork", PanelLeft, "Bigger artwork"], ["brief", PanelRight, "Bigger change list"]] as const).map(([k, Icon, label]) => (
              <button key={k} role="radio" aria-checked={layout === k} onClick={() => setLayout(k)} title={label}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${layout === k ? "bg-ink text-white" : "text-ink-soft hover:bg-canvas"}`}>
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4"><NextStep project={project} here="review" /></div>

        <div className="mb-3 flex rounded-xl border border-hair bg-white p-1 lg:hidden" role="tablist">
          {(["changes", "artwork"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`flex-1 rounded-lg py-1.5 text-sm font-semibold capitalize ${tab === t ? "bg-ink text-white" : "text-ink-soft"}`}>{t}</button>
          ))}
        </div>

        <div className={`grid gap-4 ${gridCols}`}>
          {/* where: the artwork */}
          <div className={`${tab === "artwork" ? "block" : "hidden"} h-[70vh] lg:sticky lg:top-[72px] lg:block lg:h-[calc(100vh-150px)]`}>
            <ArtworkViewer project={project} act={act} />
          </div>

          {/* what & why: the changes */}
          <div className={`${tab === "changes" ? "block" : "hidden"} min-w-0 space-y-4 lg:block`}>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1" role="tablist" aria-label="Show">
                {FILTERS.map((f) => {
                  const n = count(f.key);
                  if (n === 0 && f.key !== "all" && f.key !== filter) return null;
                  return (
                    <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)} title={f.hint}
                      className={`chip py-1.5 ${filter === f.key ? "border-ink bg-ink text-white" : f.key === "attention" ? "border-amber/40 bg-amber-50 text-amber-700" : "border-hair bg-white text-ink-soft hover:bg-canvas"}`}>
                      {f.label} <span className="tnum opacity-70">{n}</span>
                    </button>
                  );
                })}
              </div>
              <div className="ml-auto flex rounded-lg border border-hair bg-white p-0.5" role="radiogroup" aria-label="View">
                <button role="radio" aria-checked={view === "cards"} onClick={() => setView("cards")} title="Easy-to-read change cards"
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${view === "cards" ? "bg-ink text-white" : "text-ink-soft"}`}><LayoutList size={13} /> Cards</button>
                <button role="radio" aria-checked={view === "table"} onClick={() => setView("table")} title="The brief table with the six agreed columns"
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${view === "table" ? "bg-ink text-white" : "text-ink-soft"}`}><Table2 size={13} /> Brief table</button>
              </div>
            </div>

            {!rows.length ? (
              <div className="card"><EmptyState icon={<Search size={22} />} title="Nothing here" body={filter === "todo" ? "Every change has a decision." : "No changes match this filter."} /></div>
            ) : view === "table" ? (
              <section className="card overflow-hidden">
                <BriefTable rows={rows} project={project} act={act} editingId={editingId} setEditingId={setEditingId} />
              </section>
            ) : (
              <>
                {direct.length > 0 && (
                  <section aria-labelledby="h-direct" className="space-y-3">
                    <h2 id="h-direct" className="flex items-baseline gap-2 text-sm font-semibold">
                      Requested in the email <span className="font-normal text-ink-muted">· {direct.length}</span>
                    </h2>
                    {direct.map(card)}
                  </section>
                )}
                {found.length > 0 && (
                  <section aria-labelledby="h-found" className="space-y-3">
                    <h2 id="h-found" className="flex flex-wrap items-baseline gap-2 text-sm font-semibold">
                      Found by PackPilot <span className="font-normal text-ink-muted">· {found.length} · not in the email, but they follow from it</span>
                    </h2>
                    {found.map(card)}
                  </section>
                )}
              </>
            )}

            <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
              <Keyboard size={12} /> Shortcuts:
              <kbd className="rounded border border-hair bg-white px-1">J</kbd>/<kbd className="rounded border border-hair bg-white px-1">K</kbd> next / previous ·
              <kbd className="rounded border border-hair bg-white px-1">A</kbd> approve · <kbd className="rounded border border-hair bg-white px-1">E</kbd> edit ·
              <kbd className="rounded border border-hair bg-white px-1">R</kbd> reject
            </p>
            <ProtectedPanel project={project} />
          </div>
        </div>
      </div>
      <ReadinessFooter project={project} />
    </div>
  );
}
