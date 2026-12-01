import { AnimatePresence, motion } from "framer-motion";
import { Check, CornerDownRight, Link2, Pencil, RotateCcw, X } from "lucide-react";
import { forwardRef, useEffect, useRef, useState } from "react";
import { useApp } from "../store/useApp";
import { BRIEF_COLUMNS, type BriefRow, type Project } from "../types";
import { ConfidenceChip, LeaveEmptyChip, ReviewChip, Spinner, StatusChip, TypeChip } from "./ui";

export type RowAction = (row: BriefRow, body: { status?: string; edited_values?: Record<string, string> }) => Promise<boolean>;

function SourceChip({ row }: { row: BriefRow }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const tone = row.source.startsWith("Email") ? "bg-ink/5 text-ink border-ink/10" : row.source.startsWith("User edit") ? "bg-teal-50 text-teal-700 border-teal/20" : "bg-ok-50 text-ok-700 border-ok/20";
  return (
    <div className="relative" ref={ref}>
      <button
        className={`chip ${tone} hover:shadow-soft`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <Link2 size={11} /> {row.source}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label={`Source of ${row.id}`}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-hair bg-white p-3 text-xs shadow-lift"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="label mb-1">{row.source}</p>
            <p className="leading-relaxed text-ink-soft">{row.source_detail || "No further detail."}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const Field = ({ value, onChange, label, rows = 2 }: { value: string; onChange: (v: string) => void; label: string; rows?: number }) => (
  <textarea aria-label={label} className="input min-w-[140px] px-2 py-1.5 text-xs" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} onClick={(e) => e.stopPropagation()} />
);

interface RowProps {
  row: BriefRow;
  selected: boolean;
  editing: boolean;
  flash: boolean;
  setEditing: (v: boolean) => void;
  act: RowAction;
  project: Project;
}

const Row = forwardRef<HTMLTableRowElement, RowProps>(function Row({ row, selected, editing, flash, setEditing, act, project }, ref) {
  const { selectRow } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState({ element: "", current_value: "", new_value: "", location_label: "", reason: "" });
  useEffect(() => {
    if (editing)
      setDraft({ element: row.element, current_value: row.current_value, new_value: row.new_value, location_label: row.locations[0]?.label ?? "", reason: row.reason });
  }, [editing, row]);

  async function run(kind: string, body: Parameters<RowAction>[1]) {
    setBusy(kind);
    const ok = await act(row, body);
    setBusy(null);
    if (ok && kind === "save") setEditing(false);
  }
  function saveEdit() {
    const changed: Record<string, string> = {};
    if (draft.element !== row.element) changed.element = draft.element;
    if (draft.current_value !== row.current_value) changed.current_value = draft.current_value;
    if (draft.new_value !== row.new_value) changed.new_value = draft.new_value;
    if (draft.reason !== row.reason) changed.reason = draft.reason;
    if (draft.location_label !== (row.locations[0]?.label ?? "")) changed.location_label = draft.location_label;
    if (!Object.keys(changed).length) return setEditing(false);
    void run("save", { edited_values: changed });
  }

  const tbc = row.new_value_status === "tbc";
  const q = row.depends_on_question_id ? project.questions.find((x) => x.id === row.depends_on_question_id) : null;
  const rejected = row.status === "rejected";

  return (
    <motion.tr
      ref={ref}
      layout="position"
      onClick={() => !editing && selectRow(row.id)}
      aria-selected={selected}
      className={`group cursor-pointer border-b border-hair align-top text-[12.5px] transition-colors
        ${selected ? "bg-teal-50/70" : "hover:bg-canvas"} ${rejected ? "opacity-55" : ""}`}
      animate={flash ? { backgroundColor: ["rgba(14,159,154,0.25)", "rgba(14,159,154,0)"] } : {}}
      transition={{ duration: 1.6 }}
    >
      <td className={`sticky left-0 z-10 w-10 px-2 py-3 ${selected ? "bg-teal-50" : "bg-white group-hover:bg-canvas"}`}>
        <span className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold text-white tnum
          ${row.action === "leave_empty" ? "bg-bad" : row.locations.some((l) => l.status !== "exact") ? "bg-amber" : "bg-teal"}`}>
          {row.id.slice(1)}
        </span>
      </td>
      <td className="min-w-[170px] px-2 py-3">
        {editing ? <Field label="Element" value={draft.element} onChange={(v) => setDraft({ ...draft, element: v })} rows={1} /> : (
          <>
            <p className={`font-semibold ${rejected ? "line-through" : ""}`}>{row.element}</p>
            <p className="mt-1 text-[11.5px] leading-snug text-teal-700"><CornerDownRight size={11} className="mr-0.5 inline" />{row.instruction}</p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {row.needs_human_review && <ReviewChip />}
              {row.action === "leave_empty" && <LeaveEmptyChip />}
            </div>
          </>
        )}
      </td>
      <td className="min-w-[120px] px-2 py-3">
        {editing ? <Field label="Current value" value={draft.current_value} onChange={(v) => setDraft({ ...draft, current_value: v })} /> : (
          <p className="break-words font-mono text-[11.5px] text-ink-soft">{row.current_value}</p>
        )}
      </td>
      <td className="min-w-[130px] px-2 py-3">
        {editing ? <Field label="New value" value={draft.new_value} onChange={(v) => setDraft({ ...draft, new_value: v })} /> : tbc ? (
          <div className="rounded-lg border border-amber/40 bg-amber-50 px-2 py-1.5 text-[11.5px] font-semibold text-amber-700">
            {row.new_value}
            {q && <p className="mt-0.5 font-normal text-amber-700/90">{q.text}</p>}
          </div>
        ) : (
          <p className={`break-words font-semibold ${row.new_value_status === "removed" ? "text-bad-700" : row.new_value_status === "leave_empty" ? "text-bad-700" : "text-ink"}`}>{row.new_value}</p>
        )}
      </td>
      <td className="min-w-[160px] px-2 py-3">
        {editing ? <Field label="Location" value={draft.location_label} onChange={(v) => setDraft({ ...draft, location_label: v })} /> : (
          <ul className="space-y-1">
            {row.locations.map((l, i) => (
              <li key={i} className="text-[11.5px] leading-snug">
                {l.label}
                {l.status !== "exact" && (
                  <span className={`ml-1 chip ${l.status === "approximate" ? "bg-amber-50 text-amber-700 border-amber/30" : "bg-bad-50 text-bad-700 border-bad/20"}`}>{l.status}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="min-w-[230px] px-2 py-3">
        {editing ? <Field label="Reason" value={draft.reason} onChange={(v) => setDraft({ ...draft, reason: v })} rows={3} /> : (
          <>
            <p className="leading-snug text-ink-soft">{row.reason}</p>
            {row.evidence && (
              <p className="mt-1.5 rounded-md border-l-2 border-teal/40 bg-canvas px-2 py-1 font-mono text-[10.5px] text-ink-muted" title="Matched artwork text">
                {row.evidence}
              </p>
            )}
            {row.note && <p className="mt-1 text-[11px] italic text-ink-muted">{row.note}</p>}
          </>
        )}
      </td>
      <td className="px-2 py-3"><SourceChip row={row} /></td>
      <td className="w-[112px] px-2 py-3">
        <div className="flex flex-col items-start gap-1">
          <TypeChip t={row.type} />
          <ConfidenceChip c={row.confidence} />
          <StatusChip s={row.status} />
        </div>
      </td>
      <td className={`sticky right-0 z-10 px-2 py-3 ${selected ? "bg-teal-50" : "bg-white group-hover:bg-canvas"}`} onClick={(e) => e.stopPropagation()}>
        {editing ? (
          <div className="flex flex-col gap-1">
            <button className="btn-teal btn-sm" onClick={saveEdit} disabled={!!busy}>{busy === "save" ? <Spinner size={12} /> : <Check size={12} />} Save</button>
            <button className="btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        ) : (
          <div className="flex gap-1">
            <button
              className={`btn-sm btn border ${row.status === "accepted" ? "border-ok bg-ok text-white" : "border-hair bg-white hover:border-ok hover:text-ok-700"}`}
              onClick={() => run("accept", { status: row.status === "accepted" ? "pending" : "accepted" })}
              disabled={!!busy || (tbc && row.status !== "accepted")}
              title={tbc ? `Answer ${row.depends_on_question_id ?? "the question"} first, or edit the value` : "Accept (A)"}
              aria-label={`Accept ${row.id}`}
            >
              {busy === "accept" ? <Spinner size={12} /> : <Check size={13} />}
            </button>
            <button className="btn-sm btn border border-hair bg-white hover:border-teal hover:text-teal-700" onClick={() => setEditing(true)} title="Edit (E)" aria-label={`Edit ${row.id}`}>
              <Pencil size={13} />
            </button>
            <button
              className={`btn-sm btn border ${rejected ? "border-bad bg-bad text-white" : "border-hair bg-white hover:border-bad hover:text-bad-700"}`}
              onClick={() => run("reject", { status: rejected ? "pending" : "rejected" })}
              disabled={!!busy}
              title={rejected ? "Undo reject" : "Reject (R)"}
              aria-label={rejected ? `Undo reject ${row.id}` : `Reject ${row.id}`}
            >
              {busy === "reject" ? <Spinner size={12} /> : rejected ? <RotateCcw size={13} /> : <X size={13} />}
            </button>
          </div>
        )}
      </td>
    </motion.tr>
  );
});

export default function BriefTable({ rows, project, act, editingId, setEditingId }: {
  rows: BriefRow[]; project: Project; act: RowAction; editingId: string | null; setEditingId: (id: string | null) => void;
}) {
  const { selectedRowId, recentlyChanged } = useApp();
  const refs = useRef<Record<string, HTMLTableRowElement | null>>({});
  useEffect(() => {
    if (selectedRowId) refs.current[selectedRowId]?.scrollIntoView({ block: "nearest", inline: "start", behavior: "smooth" });
  }, [selectedRowId]);

  return (
    <div className="scrollbar-thin overflow-auto lg:max-h-[calc(100vh-330px)]">
      <table className="w-full min-w-[1040px] border-collapse text-left">
        <thead className="sticky top-0 z-20 bg-white shadow-[0_1px_0_#E7E1D8]">
          <tr className="border-b border-hair text-[11px] uppercase tracking-wide text-ink-muted">
            <th className="sticky left-0 z-20 bg-white px-2 py-2.5 font-semibold">#</th>
            {BRIEF_COLUMNS.map((c) => <th key={c} className="px-2 py-2.5 font-semibold">{c}</th>)}
            <th className="px-2 py-2.5 font-semibold">Type · Confidence · Status</th>
            <th className="sticky right-0 z-20 bg-white px-2 py-2.5 font-semibold">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Row
              key={r.id}
              ref={(el) => (refs.current[r.id] = el)}
              row={r}
              project={project}
              selected={selectedRowId === r.id}
              editing={editingId === r.id}
              flash={recentlyChanged.includes(r.id)}
              setEditing={(v) => setEditingId(v ? r.id : null)}
              act={act}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
