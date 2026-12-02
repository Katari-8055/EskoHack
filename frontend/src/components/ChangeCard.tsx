import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowRight, Check, ChevronDown, CornerDownRight, Link2, MapPin, Pencil, RotateCcw, X } from "lucide-react";
import { forwardRef, useEffect, useState } from "react";
import { ATTENTION_HEX, CATEGORY, STATUS, displayStatus, relatedRows, rowAttention, rowCategory, rowNumber } from "../lib/visual";
import { useApp } from "../store/useApp";
import type { BriefRow, Project } from "../types";
import type { RowAction } from "./BriefTable";
import { Spinner } from "./ui";

export function Pin({ row, size = 24 }: { row: BriefRow; size?: number }) {
  const m = CATEGORY[rowCategory(row)];
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full font-bold text-white tnum"
      style={{ background: m.hex, width: size, height: size, fontSize: size * 0.46 }}
      aria-label={`Change ${rowNumber(row)}`}
    >
      {rowNumber(row)}
    </span>
  );
}

export function CategoryChip({ row }: { row: BriefRow }) {
  const m = CATEGORY[rowCategory(row)];
  return (
    <span className={`chip ${m.chip}`} title={m.meaning}>
      <m.Icon size={11} aria-hidden /> {m.label}
    </span>
  );
}

export function StatusBadge({ row, project }: { row: BriefRow; project: Project }) {
  const s = STATUS[displayStatus(row, project)];
  return (
    <span className={`chip ${s.chip}`} title={s.meaning}>
      <s.Icon size={11} aria-hidden /> {s.label}
    </span>
  );
}

/** Original vs proposed, written the way a person would say it. */
export function ValueDiff({ row, compact = false }: { row: BriefRow; compact?: boolean }) {
  const { goToItem } = useApp();
  const cat = rowCategory(row);
  const tbc = row.new_value_status === "tbc";
  const before = row.current_value;
  const box = compact ? "px-2.5 py-1.5 text-[13px]" : "px-3 py-2 text-sm";

  let after: React.ReactNode;
  if (tbc) {
    after = (
      <span className="flex flex-wrap items-center gap-2 text-amber-700">
        <span className="font-semibold">Waiting for your answer</span>
        {row.depends_on_question_id && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              goToItem("questions", `${row.depends_on_question_id}-t`);
            }}
            className="chip border-amber/40 bg-white py-0.5 text-amber-700 hover:bg-amber-50"
          >
            Answer {row.depends_on_question_id} <ArrowRight size={11} />
          </button>
        )}
      </span>
    );
  } else if (cat === "empty") after = <span className="font-semibold text-bad-700">Leave the area empty. Do not redraw.</span>;
  else if (cat === "remove") after = <span className="font-semibold text-bad-700">Remove it</span>;
  else if (cat === "keep") after = <span className="font-semibold text-slate-600">Keep as printed (no change)</span>;
  else after = <span className="font-semibold text-ink">{row.new_value}</span>;

  const strike = cat === "change" || cat === "remove" || cat === "empty";
  return (
    <div className={`grid items-stretch gap-1.5 ${compact ? "grid-cols-1" : "sm:grid-cols-[1fr_auto_1fr]"}`}>
      <div className={`rounded-lg border border-hair bg-canvas ${box}`}>
        <p className="label mb-0.5 text-[10px]">On the artwork now</p>
        <p className={`break-words ${strike && !tbc ? "text-ink-soft line-through decoration-bad/50" : "text-ink-soft"}`}>{before}</p>
      </div>
      <div className="grid place-items-center text-ink-muted" aria-hidden>
        {compact ? <ArrowDown size={14} /> : <><ArrowRight size={16} className="hidden sm:block" /><ArrowDown size={14} className="sm:hidden" /></>}
      </div>
      <div
        className={`rounded-lg border ${box}`}
        style={{ borderColor: tbc ? `${ATTENTION_HEX}66` : `${CATEGORY[cat].hex}55`, background: tbc ? "#FFF6E3" : `${CATEGORY[cat].hex}0D` }}
      >
        <p className="label mb-0.5 text-[10px]">{cat === "add" ? "Add" : "Change to"}</p>
        <div className="break-words">{after}</div>
      </div>
    </div>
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

const ChangeCard = forwardRef<HTMLElement, Props>(function ChangeCard({ row, project, selected, editing, flash, setEditing, act }, ref) {
  const { selectRow } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState({ element: "", current_value: "", new_value: "", location_label: "", reason: "" });
  useEffect(() => {
    if (editing)
      setDraft({ element: row.element, current_value: row.current_value, new_value: row.new_value, location_label: row.locations[0]?.label ?? "", reason: row.reason });
  }, [editing, row]);

  const cat = rowCategory(row);
  const m = CATEGORY[cat];
  const attention = rowAttention(row, project);
  const { causedBy, affects } = relatedRows(row, project);
  const tbc = row.new_value_status === "tbc";
  const rejected = row.status === "rejected";
  const decided = row.status !== "pending";

  async function run(kind: string, body: Parameters<RowAction>[1]) {
    setBusy(kind);
    const ok = await act(row, body);
    setBusy(null);
    if (ok && kind === "save") setEditing(false);
  }
  function save() {
    const changed: Record<string, string> = {};
    (["element", "current_value", "new_value", "reason"] as const).forEach((k) => {
      if (draft[k] !== row[k]) changed[k] = draft[k];
    });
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
      className={`relative cursor-pointer rounded-2xl border bg-white transition-shadow ${selected ? "shadow-lift ring-2" : "shadow-soft hover:shadow-lift"} ${rejected ? "opacity-60" : ""}`}
      style={{ borderColor: selected ? m.hex : "#E7E1D8", ...(selected ? { ["--tw-ring-color" as string]: `${m.hex}40` } : {}) }}
      animate={flash ? { backgroundColor: ["#E8F6F5", "#FFFFFF"] } : {}}
      transition={{ duration: 1.4 }}
    >
      {/* category accent on the left edge */}
      <span className="absolute inset-y-3 left-0 w-1 rounded-r-full" style={{ background: m.hex }} aria-hidden />
      <div className="p-4 pl-5">
        {/* 1. what */}
        <div className="flex items-start gap-3">
          <Pin row={row} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className={`font-semibold leading-tight ${rejected ? "line-through" : ""}`}>{row.element}</h3>
              <CategoryChip row={row} />
              {row.type === "follow_on" && (
                <span className="chip border-hair bg-canvas text-ink-soft" title="The email didn't mention this. PackPilot found it because it follows from a requested change.">
                  Found by PackPilot
                </span>
              )}
            </div>
            {/* 3. where */}
            <p className="mt-1 flex items-start gap-1 text-xs text-ink-muted">
              <MapPin size={12} className="mt-0.5 shrink-0" style={{ color: m.hex }} aria-hidden />
              <span>{row.locations[0]?.label ?? "Location not found on the artwork"}{row.locations.length > 1 ? ` (+${row.locations.length - 1} more)` : ""}</span>
            </p>
          </div>
          <StatusBadge row={row} project={project} />
        </div>

        {/* 2. the change itself */}
        <div className="mt-3">
          {editing ? (
            <div className="grid gap-2.5 rounded-xl border border-teal/30 bg-teal-50/40 p-3" onClick={(e) => e.stopPropagation()}>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <Field label="On the artwork now" value={draft.current_value} onChange={(v) => setDraft({ ...draft, current_value: v })} />
                <Field label="Change to" value={draft.new_value} onChange={(v) => setDraft({ ...draft, new_value: v })} />
              </div>
              <Field label="Element" value={draft.element} onChange={(v) => setDraft({ ...draft, element: v })} rows={1} />
              <Field label="Where on the artwork" value={draft.location_label} onChange={(v) => setDraft({ ...draft, location_label: v })} rows={1} />
              <Field label="Why" value={draft.reason} onChange={(v) => setDraft({ ...draft, reason: v })} rows={3} />
              <div className="flex justify-end gap-2">
                <button className="btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
                <button className="btn-teal btn-sm" onClick={save} disabled={!!busy}>{busy === "save" ? <Spinner size={12} /> : <Check size={13} />} Save and approve</button>
              </div>
            </div>
          ) : (
            <ValueDiff row={row} />
          )}
        </div>

        {/* 4. why */}
        {!editing && <p className="mt-2.5 line-clamp-2 text-sm text-ink-soft" title={row.reason}>{row.reason}</p>}

        {/* attention notes: amber, each with its reason */}
        {attention.length > 0 && !rejected && (
          <ul className="mt-2.5 flex flex-wrap gap-1.5">
            {attention.map((a) => (
              <li key={a.key}>
                <span className="chip border-amber/40 bg-amber-50 text-amber-700" title={a.meaning}>
                  <a.Icon size={11} aria-hidden /> {a.label}
                </span>
              </li>
            ))}
          </ul>
        )}

        {/* 5. what else is affected */}
        {(causedBy || affects.length > 0) && (
          <p className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
            <CornerDownRight size={12} aria-hidden />
            {causedBy ? (
              <>
                Follows from
                <button onClick={(e) => { e.stopPropagation(); selectRow(causedBy.id); }} className="chip border-hair bg-white text-ink-soft hover:border-ink/30">
                  {rowNumber(causedBy)} · {causedBy.element}
                </button>
              </>
            ) : (
              <>
                Also affects
                {affects.map((a) => (
                  <button key={a.id} onClick={(e) => { e.stopPropagation(); selectRow(a.id); }} className="chip border-hair bg-white text-ink-soft hover:border-ink/30">
                    {rowNumber(a)} · {a.element}
                  </button>
                ))}
              </>
            )}
          </p>
        )}

        {/* actions */}
        {!editing && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hair pt-3" onClick={(e) => e.stopPropagation()}>
            {!decided || row.status === "rejected" ? (
              <>
                <button
                  className="btn-sm btn bg-ok text-white hover:bg-ok-700"
                  onClick={() => run("accept", { status: "accepted" })}
                  disabled={!!busy || tbc}
                  title={tbc ? `Answer ${row.depends_on_question_id ?? "the question"} first, or edit the value yourself` : "Approve: include this change in the brief (A)"}
                >
                  {busy === "accept" ? <Spinner size={12} /> : <Check size={13} />} Approve
                </button>
                <button className="btn-sm btn-ghost" onClick={() => setEditing(true)} title="Edit the wording, then approve (E)">
                  <Pencil size={12} /> Edit
                </button>
                {row.status !== "rejected" && (
                  <button className="btn-sm btn-ghost text-bad-700 hover:border-bad/40" onClick={() => run("reject", { status: "rejected" })} disabled={!!busy} title="Reject: leave this out of the brief (R)">
                    {busy === "reject" ? <Spinner size={12} /> : <X size={13} />} Reject
                  </button>
                )}
                {row.status === "rejected" && (
                  <button className="btn-sm btn-ghost" onClick={() => run("undo", { status: "pending" })} disabled={!!busy}>
                    <RotateCcw size={12} /> Undo reject
                  </button>
                )}
              </>
            ) : (
              <>
                <button className="btn-sm btn-ghost" onClick={() => run("undo", { status: "pending" })} disabled={!!busy} title="Move back to 'To review'">
                  {busy === "undo" ? <Spinner size={12} /> : <RotateCcw size={12} />} Undo
                </button>
                <button className="btn-sm btn-ghost" onClick={() => setEditing(true)}><Pencil size={12} /> Edit</button>
              </>
            )}
            <button className="ml-auto flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
              Details <ChevronDown size={13} className={`transition ${open ? "rotate-180" : ""}`} />
            </button>
          </div>
        )}

        {/* secondary / technical information */}
        <AnimatePresence initial={false}>
          {open && !editing && (
            <motion.dl
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="mt-3 grid gap-2.5 overflow-hidden rounded-xl bg-canvas p-3 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div><dt className="label">Instruction to the designer</dt><dd className="mt-0.5 text-ink">{row.instruction}</dd></div>
              <div><dt className="label">Full reason</dt><dd className="mt-0.5 text-ink-soft">{row.reason}</dd></div>
              {row.evidence && (
                <div><dt className="label">Text found on the artwork</dt><dd className="mt-0.5 font-mono text-[11px] text-ink-soft">{row.evidence}</dd></div>
              )}
              <div>
                <dt className="label">All locations</dt>
                <dd className="mt-0.5 space-y-0.5 text-ink-soft">
                  {row.locations.length ? row.locations.map((l, i) => (
                    <p key={i}>{l.label} {l.status !== "exact" && <span className="text-amber-700">({l.status === "approximate" ? "approximate box" : "not found"})</span>}</p>
                  )) : <p>Not found on the artwork</p>}
                </dd>
              </div>
              <div>
                <dt className="label">Source</dt>
                <dd className="mt-0.5 flex items-start gap-1 text-ink-soft"><Link2 size={11} className="mt-0.5 shrink-0" /><span><b>{row.source}</b>{row.source_detail ? `: ${row.source_detail}` : ""}</span></dd>
              </div>
              <div>
                <dt className="label">Match confidence</dt>
                <dd className="mt-0.5 text-ink-soft">
                  {row.confidence === "high" ? "High: the exact text was found on the artwork."
                    : row.confidence === "check" ? "Check: found with small differences (spacing, punctuation) or the box is approximate."
                      : "Unconfirmed: not found, or waiting for a conflict to be resolved."}
                </dd>
              </div>
            </motion.dl>
          )}
        </AnimatePresence>
      </div>
    </motion.article>
  );
});

export default ChangeCard;
