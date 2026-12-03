import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, CheckCircle2, FileImage, GitCompareArrows, Info, Mail, MessageCircleQuestion, Pencil, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import { EmptyState, Spinner } from "../components/ui";
import { useApp } from "../store/useApp";
import type { Conflict, Project, Question } from "../types";

function ChangedRows({ ids, project }: { ids: string[]; project: Project }) {
  if (!ids.length) return null;
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-3 space-y-1.5">
      {ids.map((id) => {
        const r = project.rows.find((x) => x.id === id);
        if (!r) return null;
        return (
          <motion.div
            key={id}
            initial={{ opacity: 0, x: -8, backgroundColor: "rgba(14,159,154,0.18)" }}
            animate={{ opacity: 1, x: 0, backgroundColor: "rgba(14,159,154,0.05)" }}
            transition={{ duration: 0.8 }}
            className="flex items-center gap-2 rounded-lg border border-teal/20 px-2.5 py-1.5 text-xs"
          >
            <span className="chip bg-teal text-white border-teal tnum">{id}</span>
            <span className="font-medium">{r.element}</span>
            <ArrowRight size={12} className="text-ink-muted" />
            <span className="min-w-0 truncate font-semibold text-teal-700">{r.new_value}</span>
          </motion.div>
        );
      })}
    </motion.div>
  );
}

function ConflictCard({ c, project }: { c: Conflict; project: Project }) {
  const { setProject, toast, setRecentlyChanged } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const [showCustom, setShowCustom] = useState(false);
  const [changed, setChanged] = useState<string[]>([]);
  const [editing, setEditing] = useState(!c.resolution);

  async function pick(option_id: string, custom_text?: string) {
    setBusy(option_id);
    try {
      const r = await api.resolve(project.id, c.id, custom_text ? { custom_text } : { option_id });
      setProject(r.project);
      setChanged(r.changed_row_ids);
      setRecentlyChanged(r.changed_row_ids);
      setEditing(false);
      toast({ kind: "success", title: `${c.id} resolved`, body: r.changed_row_ids.length ? `Updated ${r.changed_row_ids.join(", ")}` : undefined });
    } catch (e) {
      toast({ kind: "error", title: "Couldn't resolve conflict", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className={`card p-4 ${c.resolution ? "" : "ring-1 ring-amber/40"}`} aria-labelledby={`${c.id}-t`}>
      <div className="flex items-start gap-2">
        {c.resolution ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-ok" aria-label="Resolved" />
          : <GitCompareArrows size={18} className="mt-0.5 shrink-0 text-amber" aria-label="Conflict" />}
        <h3 id={`${c.id}-t`} className="font-semibold leading-snug">{c.title}</h3>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-hair bg-canvas px-3 py-2" title={c.email_claim}>
          <p className="label flex items-center gap-1.5"><Mail size={12} /> Email</p>
          <p className="mt-0.5 line-clamp-2 text-sm break-words">{c.email_claim}</p>
        </div>
        <div className="rounded-lg border border-amber/30 bg-amber-50/60 px-3 py-2" title={c.artwork_finding}>
          <p className="label flex items-center gap-1.5 text-amber-700"><FileImage size={12} /> Pack</p>
          <p className="mt-0.5 line-clamp-2 text-sm break-words">{c.artwork_finding}</p>
        </div>
      </div>

      {c.resolution && !editing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-ok-50 px-3 py-2 text-sm text-ok-700">
          <CheckCircle2 size={15} />
          <span className="font-medium min-w-0 flex-1">{c.resolution.label}</span>
          <button className="btn-ghost btn-sm" onClick={() => setEditing(true)}><Pencil size={12} /> Change</button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`Options for ${c.id}`}>
          {c.options.map((o) =>
            o.id === "custom" ? (
              <button key={o.id} className="btn-ghost btn-sm" onClick={() => setShowCustom((v) => !v)} aria-expanded={showCustom}>
                <Pencil size={12} /> Other
              </button>
            ) : (
              <button
                key={o.id}
                className={`btn-sm btn border text-left ${c.resolution?.option_id === o.id ? "border-teal bg-teal-50 text-teal-700" : "border-hair bg-white hover:border-teal hover:bg-teal-50"}`}
                onClick={() => pick(o.id)}
                disabled={busy !== null}
                title={o.resolves_to}
              >
                {busy === o.id && <Spinner size={12} />} {o.label}
              </button>
            ),
          )}
        </div>
      )}
      <AnimatePresence>
        {showCustom && editing && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (custom.trim()) void pick("custom", custom.trim());
            }}
          >
            <label className="sr-only" htmlFor={`${c.id}-custom`}>Your resolution</label>
            <input id={`${c.id}-custom`} className="input" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="What should happen?" />
            <button className="btn-teal" disabled={!custom.trim() || busy !== null}>Save</button>
          </motion.form>
        )}
      </AnimatePresence>
      <ChangedRows ids={changed} project={project} />
    </article>
  );
}

function QuestionCard({ q, project }: { q: Question; project: Project }) {
  const { setProject, toast, setRecentlyChanged } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [showOther, setShowOther] = useState(q.input_type === "text");
  const [changed, setChanged] = useState<string[]>([]);
  const [editing, setEditing] = useState(!q.answer);

  async function send(answer: string) {
    setBusy(answer);
    try {
      const r = await api.answer(project.id, q.id, answer);
      setProject(r.project);
      setChanged(r.changed_row_ids);
      setRecentlyChanged(r.changed_row_ids);
      setEditing(false);
      setText("");
      toast({ kind: "success", title: `${q.id} answered`, body: r.changed_row_ids.length ? `Updated ${r.changed_row_ids.join(", ")}` : undefined });
    } catch (e) {
      toast({ kind: "error", title: "Couldn't save the answer", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className={`card p-4 ${q.answer ? "" : "ring-1 ring-teal/25"}`} aria-labelledby={`${q.id}-t`}>
      <div className="flex items-start gap-2">
        {q.answer ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-ok" aria-label="Answered" />
          : <MessageCircleQuestion size={18} className="mt-0.5 shrink-0 text-teal" aria-label="Question" />}
        <h3 id={`${q.id}-t`} className="min-w-0 flex-1 font-semibold leading-snug">{q.text}</h3>
        {q.needs_human_review && <span title="Legal text. Needs specialist approval." aria-label="Needs sign-off"><ShieldAlert size={16} className="mt-0.5 text-amber" /></span>}
        <span title={q.why_needed} aria-label={`Why: ${q.why_needed}`}><Info size={16} className="mt-0.5 text-ink-muted" /></span>
      </div>

      {q.answer && !editing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-ok-50 px-3 py-2 text-sm text-ok-700">
          <CheckCircle2 size={15} />
          <span className="font-medium min-w-0 flex-1 break-words">{q.answer}</span>
          <button className="btn-ghost btn-sm" onClick={() => setEditing(true)}><Pencil size={12} /> Change</button>
        </div>
      ) : (
        <>
          {q.choices && q.choices.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`Choices for ${q.id}`}>
              {q.choices.map((c) => (
                <button
                  key={c}
                  className={`btn-sm btn rounded-full border ${q.answer === c ? "border-teal bg-teal-50 text-teal-700" : "border-hair bg-white hover:border-teal hover:bg-teal-50"}`}
                  onClick={() => send(c)}
                  disabled={busy !== null}
                >
                  {busy === c && <Spinner size={12} />} {c}
                </button>
              ))}
              <button className="btn-sm btn rounded-full border border-dashed border-hair bg-white text-ink-muted hover:text-ink" onClick={() => setShowOther((v) => !v)} aria-expanded={showOther}>
                <Pencil size={12} /> Other
              </button>
            </div>
          )}
          {showOther && (
            <form
              className="mt-3 flex flex-col gap-2 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) void send(text.trim());
              }}
            >
              <label className="sr-only" htmlFor={`${q.id}-a`}>Answer to {q.id}</label>
              {q.kind === "nutrition" ? (
                <textarea id={`${q.id}-a`} className="input min-h-[90px]" value={text} onChange={(e) => setText(e.target.value)}
                  placeholder="e.g. Energy 1850kJ, Fat 14g, Sugars 16g…" />
              ) : (
                <input id={`${q.id}-a`} className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answer" />
              )}
              <button className="btn-teal shrink-0" disabled={!text.trim() || busy !== null}>
                {busy && <Spinner size={14} />} Save
              </button>
            </form>
          )}
        </>
      )}
      <ChangedRows ids={changed} project={project} />
    </article>
  );
}

export default function QuestionsPage() {
  const { project, go } = useApp();
  if (!project) return null;
  const total = project.questions.length + project.conflicts.length;
  const done = project.questions.filter((q) => q.answer).length + project.conflicts.filter((c) => c.resolution).length;

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <h1 className="text-2xl font-semibold sm:text-3xl">Questions</h1>
        <div className="flex items-center gap-2" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div className="h-2 w-32 overflow-hidden rounded-full bg-hair">
            <motion.div className="h-full rounded-full bg-teal" initial={false} animate={{ width: `${total ? (done / total) * 100 : 100}%` }} />
          </div>
          <span className="text-xs font-semibold tnum text-ink-soft">{done}/{total} done</span>
        </div>
        <button className="btn-primary ml-auto" onClick={() => go("review")}>Review <ArrowRight size={16} /></button>
      </div>

      {total === 0 && (
        <div className="card">
          <EmptyState icon={<CheckCircle2 size={22} />} title="Nothing to answer" />
        </div>
      )}

      {project.conflicts.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 font-semibold">Conflicts</h2>
          <div className="space-y-3">{project.conflicts.map((c) => <ConflictCard key={c.id} c={c} project={project} />)}</div>
        </section>
      )}
      {project.questions.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">Missing info</h2>
          <div className="space-y-3">{project.questions.map((q) => <QuestionCard key={q.id} q={q} project={project} />)}</div>
        </section>
      )}
    </div>
  );
}
