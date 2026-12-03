import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Check, ChevronDown, ChevronRight, Pencil, RotateCcw, X } from "lucide-react";
import { forwardRef, useEffect, useState } from "react";
import { CATEGORY, STATUS, displayStatus, relatedRows, rowAttention, rowCategory, rowNumber } from "../lib/visual";
import { useApp } from "../store/useApp";
import type { BriefRow, Project } from "../types";
import type { RowAction } from "./BriefTable";
import { Spinner } from "./ui";

/** "Back panel, bottom-left, below …" -> "Back panel" */
export const place = (r: BriefRow) => {
  const l = r.locations[0]?.label;
  if (!l || l.startsWith("Not found")) return "Not located";
  return l.split(",")[0].replace(/^Bars: /, "");
};

export function Pin({ row, size = 24 }: { row: BriefRow; size?: number }) {
  const m = CATEGORY[rowCategory(row)];
  return (
    <span className="grid shrink-0 place-items-center rounded-full font-bold text-white tnum"
      style={{ background: m.hex, width: size, height: size, fontSize: size * 0.46 }}
      title={`${m.label}: ${m.meaning}`} aria-label={`Change ${rowNumber(row)}, ${m.label}`}>
      {rowNumber(row)}
    </span>
  );
}

export function CategoryChip({ row }: { row: BriefRow }) {
  const m = CATEGORY[rowCategory(row)];
  return <span className={`chip ${m.chip}`} title={m.meaning}><m.Icon size={11} aria-hidden /> {m.label}</span>;
}

export function StatusBadge({ row, project }: { row: BriefRow; project: Project }) {
  const s = STATUS[displayStatus(row, project)];
  return <span className={`chip ${s.chip}`} title={s.meaning}><s.Icon size={11} aria-hidden /> {s.label}</span>;
}

/** old → new on one line. The only place the change itself is spelled out. */
export function InlineDiff({ row, className = "" }: { row: BriefRow; className?: string }) {
  const { goToItem } = useApp();
  const cat = rowCategory(row);
  const tbc = row.new_value_status === "tbc";
  const strike = !tbc && (cat === "change" || cat === "remove" || cat === "empty");
  const after = cat === "empty" ? "Leave empty" : cat === "remove" ? "Remove" : cat === "keep" ? "No change" : row.new_value;
  const before = row.current_value.length > 44 ? `${row.current_value.slice(0, 42).trimEnd()}…` : row.current_value;
  return (
    <p className={`min-w-0 leading-snug ${className}`}>
      <span className={`text-ink-muted ${strike ? "line-through decoration-bad/50" : ""}`} title={row.current_value}>{before}</span>
      <ArrowRight size={13} className="mx-1.5 inline -translate-y-px text-ink-muted" aria-label="becomes" />
      {tbc ? (
        <button
          className="font-semibold text-amber-700 underline decoration-amber/40 underline-offset-2 hover:decoration-amber"
          onClick={(e) => { e.stopPropagation(); if (row.depends_on_question_id) goToItem("questions", `${row.depends_on_question_id}-t`); }}
        >
          Answer {row.depends_on_question_id ?? "question"}
        </button>
      ) : (
        <span className="font-semibold" style={{ color: cat === "keep" ? "#475569" : cat === "remove" || cat === "empty" ? "#A32E2A" : undefined }}>{after}</span>
      )}
    </p>
  );
}

/** Amber flags, short. The explanation is in the tooltip. */
function Flags({ row, project }: { row: BriefRow; project: Project }) {
  if (row.status !== "pending") return null;
  const flags = rowAttention(row, project).filter((a) => a.key !== "input");
  if (!flags.length) return null;
  return (
    <>
      {flags.map((a) => (
        <span key={a.key} className="chip border-amber/40 bg-amber-50 py-0 text-[11px] text-amber-700" title={a.meaning}>
          <a.Icon size={10} aria-hidden /> {a.label}
        </span>
      ))}
    </>
  );
}

/** One line per change, for overview lists. */
export function ChangeLine({ row, project, onOpen }: { row: BriefRow; project: Project; onOpen: () => void }) {
  return (
    <li>
      <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left hover:bg-canvas" title="Show on the artwork">
        <Pin row={row} size={24} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{row.element}</p>
          <InlineDiff row={row} className="text-sm" />
        </div>
        <div className="hidden shrink-0 flex-wrap items-center justify-end gap-1 sm:flex">
          <Flags row={row} project={project} />
          <span className="text-xs text-ink-muted">{place(row)}</span>
        </div>
        <ChevronRight size={16} className="shrink-0 text-ink-muted" aria-hidden />
      </div>
    </li>
  );
}

const Field = ({ label, value, onChange, rows = 2 }: { label: string; value: string; onChange: (v: string) => void; rows?: number }) => (
  <label className="block">
    <span className="label">{label}</span>
    <textarea className="input mt-1 px-2.5 py-1.5 text-sm" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} onClick={(e) => e.stopPropagation()} />
  </label>
);

interface Props {
  row: BriefRow;
  project: Project;
  selected: boolean;
  editing: boolean;
  flash: boolean;
  setEditing: (v: boolean) => void;
  act: RowAction;
}

/** Review card: what → where → decide. Everything else is under "Details". */
const ChangeCard = forwardRef<HTMLElement, Props>(function ChangeCard({ row, project, selected, editing, flash, setEditing, act }, ref) {
  const { selectRow } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState({ element: "", current_value: "", new_value: "", location_label: "", reason: "" });
  useEffect(() => {
    if (editing) setDraft({ element: row.element, current_value: row.current_value, new_value: row.new_value, location_label: row.locations[0]?.label ?? "", reason: row.reason });
  }, [editing, row]);

  const m = CATEGORY[rowCategory(row)];
  const st = STATUS[displayStatus(row, project)];
  const { causedBy, affects } = relatedRows(row, project);
  const tbc = row.new_value_status === "tbc";
  const pending = row.status === "pending";
  const rejected = row.status === "rejected";

  async function run(kind: string, body: Parameters<RowAction>[1]) {
    setBusy(kind);
    const ok = await act(row, body);
    setBusy(null);
    if (ok && kind === "save") setEditing(false);
  }
  function save() {
    const changed: Record<string, string> = {};
    (["element", "current_value", "new_value", "reason"] as const).forEach((k) => { if (draft[k] !== row[k]) changed[k] = draft[k]; });
    if (draft.location_label !== (row.locations[0]?.label ?? "")) changed.location_label = draft.location_label;
    if (!Object.keys(changed).length) return setEditing(false);
    void run("save", { edited_values: changed });
  }

  return (
    <motion.article
      ref={ref}
      layout="position"
      onClick={() => !editing && selectRow(row.id)}
      aria-selected={selected}
      aria-label={`Change ${rowNumber(row)}: ${row.element}`}
      className={`relative cursor-pointer rounded-xl border bg-white transition-shadow ${selected ? "shadow-lift ring-2" : "hover:shadow-soft"} ${rejected ? "opacity-55" : ""}`}
      style={{ borderColor: selected ? m.hex : "#E7E1D8", ...(selected ? { ["--tw-ring-color" as string]: `${m.hex}33` } : {}) }}
      animate={flash ? { backgroundColor: ["#E8F6F5", "#FFFFFF"] } : {}}
      transition={{ duration: 1.4 }}
    >
      <div className="p-3.5">
        {/* what */}
        <div className="flex items-start gap-3">
          <Pin row={row} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className={`min-w-0 flex-1 truncate text-[15px] font-semibold ${rejected ? "line-through" : ""}`}>{row.element}</h3>
              <span className={`chip shrink-0 ${st.chip}`} title={st.meaning}><st.Icon size={11} aria-hidden />{st.label}</span>
            </div>
            {!editing && <InlineDiff row={row} className="mt-1 text-[15px]" />}
            {/* where + flags + links, all on one quiet line */}
            {!editing && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                <span>{place(row)}</span>
                <Flags row={row} project={project} />
                {causedBy && (
                  <button onClick={(e) => { e.stopPropagation(); selectRow(causedBy.id); }} className="hover:text-ink" title={`Follows from change ${rowNumber(causedBy)}: ${causedBy.element}`}>
                    · from #{rowNumber(causedBy)}
                  </button>
                )}
                {affects.length > 0 && (
                  <span>· affects {affects.map((a) => (
                    <button key={a.id} onClick={(e) => { e.stopPropagation(); selectRow(a.id); }} className="mr-1 hover:text-ink" title={a.element}>#{rowNumber(a)}</button>
                  ))}</span>
                )}
              </div>
            )}
          </div>
        </div>

        {editing && (
          <div className="mt-3 grid gap-2.5 rounded-xl border border-teal/30 bg-teal-50/40 p-3" onClick={(e) => e.stopPropagation()}>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field label="Now" value={draft.current_value} onChange={(v) => setDraft({ ...draft, current_value: v })} />
              <Field label="New" value={draft.new_value} onChange={(v) => setDraft({ ...draft, new_value: v })} />
            </div>
            <Field label="Element" value={draft.element} onChange={(v) => setDraft({ ...draft, element: v })} rows={1} />
            <Field label="Where" value={draft.location_label} onChange={(v) => setDraft({ ...draft, location_label: v })} rows={1} />
            <Field label="Why" value={draft.reason} onChange={(v) => setDraft({ ...draft, reason: v })} rows={2} />
            <div className="flex justify-end gap-2">
              <button className="btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
              <button className="btn-teal btn-sm" onClick={save} disabled={!!busy}>{busy === "save" ? <Spinner size={12} /> : <Check size={13} />} Save</button>
            </div>
          </div>
        )}

        {/* decide */}
        {!editing && (
          <div className="mt-3 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            {pending || rejected ? (
              <>
                {!rejected && (
                  <button className="btn-sm btn bg-ok text-white hover:bg-ok-700" onClick={() => run("accept", { status: "accepted" })}
                    disabled={!!busy || tbc} title={tbc ? "Answer the question first" : "Approve (A)"}>
                    {busy === "accept" ? <Spinner size={12} /> : <Check size={13} />} Approve
                  </button>
                )}
                <button className="btn-sm btn-ghost" onClick={() => setEditing(true)} title="Edit (E)"><Pencil size={12} /> Edit</button>
                {rejected ? (
                  <button className="btn-sm btn-ghost" onClick={() => run("undo", { status: "pending" })} disabled={!!busy}><RotateCcw size={12} /> Undo</button>
                ) : (
                  <button className="btn-sm btn-ghost text-bad-700" onClick={() => run("reject", { status: "rejected" })} disabled={!!busy} title="Reject (R)">
                    {busy === "reject" ? <Spinner size={12} /> : <X size={13} />} Reject
                  </button>
                )}
              </>
            ) : (
              <>
                <button className="btn-sm btn-ghost" onClick={() => run("undo", { status: "pending" })} disabled={!!busy}>
                  {busy === "undo" ? <Spinner size={12} /> : <RotateCcw size={12} />} Undo
                </button>
                <button className="btn-sm btn-ghost" onClick={() => setEditing(true)}><Pencil size={12} /> Edit</button>
              </>
            )}
            <button className="ml-auto flex items-center gap-0.5 text-xs font-semibold text-ink-muted hover:text-ink" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
              Details <ChevronDown size={13} className={`transition ${open ? "rotate-180" : ""}`} />
            </button>
          </div>
        )}

        <AnimatePresence initial={false}>
          {open && !editing && (
            <motion.dl initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              className="mt-3 grid gap-2 overflow-hidden rounded-lg bg-canvas p-3 text-xs" onClick={(e) => e.stopPropagation()}>
              <Detail k="Why">{row.reason}</Detail>
              <Detail k="Where">{row.locations.map((l) => l.label).join(" · ") || "Not located"}</Detail>
              <Detail k="For the designer">{row.instruction}</Detail>
              {row.evidence && <Detail k="Found on pack"><span className="font-mono text-[11px]">{row.evidence}</span></Detail>}
              <Detail k="Source">{row.source}{row.source_detail ? `: ${row.source_detail}` : ""}</Detail>
            </motion.dl>
          )}
        </AnimatePresence>
      </div>
    </motion.article>
  );
});

function Detail({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-2">
      <dt className="font-semibold text-ink-muted">{k}</dt>
      <dd className="text-ink-soft">{children}</dd>
    </div>
  );
}

export default ChangeCard;
