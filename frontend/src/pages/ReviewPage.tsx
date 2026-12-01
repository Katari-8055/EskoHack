import { AlertTriangle, ArrowRight, Keyboard, ListChecks, PanelLeft, PanelRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import ArtworkViewer from "../components/ArtworkViewer";
import BriefTable, { type RowAction } from "../components/BriefTable";
import ProtectedPanel from "../components/ProtectedPanel";
import ReadinessFooter from "../components/ReadinessFooter";
import { EmptyState } from "../components/ui";
import { useApp } from "../store/useApp";
import type { BriefRow } from "../types";

type Filter = "all" | "pending" | "follow_on" | "review";

export default function ReviewPage() {
  const { project, setProject, toast, selectedRowId, selectRow, go } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tab, setTab] = useState<"artwork" | "brief">("brief");
  const [layout, setLayout] = useState<"artwork" | "brief">(() => {
    try {
      return (localStorage.getItem("pp.layout") as "artwork" | "brief") || "brief";
    } catch {
      return "brief";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("pp.layout", layout);
    } catch {
      /* storage unavailable */
    }
  }, [layout]);

  const rows = useMemo(() => {
    if (!project) return [];
    return project.rows.filter((r) =>
      filter === "all" ? true : filter === "pending" ? r.status === "pending" : filter === "follow_on" ? r.type === "follow_on" : r.needs_human_review,
    );
  }, [project, filter]);

  const act: RowAction = useCallback(
    async (row: BriefRow, body) => {
      if (!project) return false;
      try {
        const res = await api.patchRow(project.id, row.id, body);
        const cur = useApp.getState().project!;
        setProject({
          ...cur,
          state: res.state,
          readiness: res.readiness,
          protected_items: res.protected_items,
          rows: cur.rows.map((r) => (r.id === row.id ? res.row : r)),
        });
        return true;
      } catch (e) {
        toast({ kind: "error", title: `Couldn't update ${row.id}`, body: (e as Error).message });
        return false;
      }
    },
    [project, setProject, toast],
  );

  // keyboard: J/K move, A accept, E edit, R reject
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
        if (row.new_value_status === "tbc") toast({ kind: "info", title: `${row.id} is TBC`, body: `Answer ${row.depends_on_question_id ?? "its question"} first, or edit the value.` });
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
  const counts = {
    all: project.rows.length,
    pending: project.rows.filter((r) => r.status === "pending").length,
    follow_on: project.rows.filter((r) => r.type === "follow_on").length,
    review: project.rows.filter((r) => r.needs_human_review).length,
  };
  const openInputs = project.questions.filter((q) => !q.answer).length + project.conflicts.filter((c) => !c.resolution).length;
  const decided = project.rows.length - counts.pending;
  const tally = {
    accepted: project.rows.filter((r) => r.status === "accepted").length,
    edited: project.rows.filter((r) => r.status === "edited").length,
    rejected: project.rows.filter((r) => r.status === "rejected").length,
  };
  const pct = (n: number) => `${project.rows.length ? (n / project.rows.length) * 100 : 0}%`;
  const gridCols = layout === "artwork" ? "lg:grid-cols-[minmax(0,58fr)_minmax(0,42fr)]" : "lg:grid-cols-[minmax(0,36fr)_minmax(0,64fr)]";

  return (
    <div className="flex min-h-[calc(100vh-59px)] flex-col">
      <div className="mx-auto w-full max-w-[1680px] flex-1 px-4 py-5">
        <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="min-w-0">
            <p className="label text-teal">Step 5 · Review</p>
            <h1 className="truncate text-2xl font-semibold">{project.product_name || "Revision brief"}</h1>
          </div>

          {/* decision progress */}
          <div className="min-w-[240px] flex-1 sm:max-w-md" aria-label="Decision progress">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold tnum">{decided} of {project.rows.length} rows decided</span>
              <span className="flex gap-3 text-ink-muted tnum">
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-ok" />{tally.accepted}</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-teal" />{tally.edited}</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-bad" />{tally.rejected}</span>
              </span>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-hair">
              <div className="h-full bg-ok transition-all duration-500" style={{ width: pct(tally.accepted) }} />
              <div className="h-full bg-teal transition-all duration-500" style={{ width: pct(tally.edited) }} />
              <div className="h-full bg-bad transition-all duration-500" style={{ width: pct(tally.rejected) }} />
            </div>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            {openInputs > 0 && (
              <button className="chip border-amber/30 bg-amber-50 py-1.5 text-amber-700 hover:shadow-soft" onClick={() => go("questions")}>
                <AlertTriangle size={12} /> {openInputs} open question{openInputs > 1 ? "s" : ""}
              </button>
            )}
            <div className="hidden rounded-xl border border-hair bg-white p-0.5 lg:flex" role="radiogroup" aria-label="Layout">
              {([["artwork", <PanelLeft size={14} key="a" />, "Artwork focus"], ["brief", <PanelRight size={14} key="b" />, "Brief focus"]] as const).map(([k, icon, label]) => (
                <button key={k} role="radio" aria-checked={layout === k} onClick={() => setLayout(k)} title={label}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${layout === k ? "bg-ink text-white" : "text-ink-soft hover:bg-canvas"}`}>
                  {icon} {label}
                </button>
              ))}
            </div>
            {project.state === "FINALIZED" && (
              <button className="btn-teal btn-sm" onClick={() => go("export")}>Go to export <ArrowRight size={14} /></button>
            )}
          </div>
        </div>

        <div className="mb-3 flex rounded-xl border border-hair bg-white p-1 lg:hidden" role="tablist">
          {(["artwork", "brief"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`flex-1 rounded-lg py-1.5 text-sm font-semibold capitalize ${tab === t ? "bg-ink text-white" : "text-ink-soft"}`}>
              {t}
            </button>
          ))}
        </div>

        <div className={`grid gap-4 ${gridCols}`}>
          <div className={`${tab === "artwork" ? "block" : "hidden"} lg:block lg:sticky lg:top-[72px] lg:h-[calc(100vh-200px)] h-[65vh]`}>
            <ArtworkViewer project={project} />
          </div>
          <div className={`${tab === "brief" ? "block" : "hidden"} lg:block min-w-0 space-y-4`}>
            <section className="card overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 border-b border-hair px-3 py-2.5">
                <ListChecks size={16} className="text-teal" />
                <h2 className="font-semibold">Brief</h2>
                <div className="ml-auto flex flex-wrap gap-1" role="tablist" aria-label="Filter rows">
                  {([["all", "All"], ["pending", "Pending"], ["follow_on", "Follow-on"], ["review", "Needs review"]] as [Filter, string][]).map(([k, l]) => (
                    <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
                      className={`chip py-1 ${filter === k ? "border-ink bg-ink text-white" : "border-hair bg-white text-ink-soft hover:bg-canvas"}`}>
                      {l} <span className="tnum opacity-70">{counts[k]}</span>
                    </button>
                  ))}
                </div>
              </div>
              {rows.length ? (
                <BriefTable rows={rows} project={project} act={act} editingId={editingId} setEditingId={setEditingId} />
              ) : (
                <EmptyState icon={<ListChecks size={22} />} title="Nothing in this filter" body={filter === "pending" ? "Every row has a decision. Nice." : "Try another filter."} />
              )}
              <p className="flex items-center gap-2 border-t border-hair px-3 py-2 text-[11px] text-ink-muted">
                <Keyboard size={12} /> <kbd className="rounded border border-hair px-1">J</kbd>/<kbd className="rounded border border-hair px-1">K</kbd> move ·
                <kbd className="rounded border border-hair px-1">A</kbd> accept · <kbd className="rounded border border-hair px-1">E</kbd> edit ·
                <kbd className="rounded border border-hair px-1">R</kbd> reject · click a row to find it on the artwork
              </p>
            </section>
            <ProtectedPanel project={project} />
          </div>
        </div>
      </div>
      <ReadinessFooter project={project} />
    </div>
  );
}
