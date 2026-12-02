import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, CheckCircle2, FileImage, GitCompareArrows, Mail, MessageCircleQuestion, Pencil, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import { EmptyState, PageHeader, Spinner } from "../components/ui";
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
    <article className={`card p-5 ${c.resolution ? "" : "ring-1 ring-amber/40"}`} aria-labelledby={`${c.id}-t`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`chip ${c.resolution ? "bg-ok-50 text-ok-700 border-ok/20" : "bg-amber-50 text-amber-700 border-amber/40"}`}>
          {c.resolution ? <CheckCircle2 size={12} /> : <GitCompareArrows size={12} />} {c.id} · {c.resolution ? "Resolved" : "Conflict: choose one"}
        </span>
        <h3 id={`${c.id}-t`} className="font-semibold">{c.title}</h3>
        {c.related_row_ids.length > 0 && <span className="ml-auto text-xs text-ink-muted tnum">Affects {c.related_row_ids.join(", ")}</span>}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-hair bg-canvas p-3">
          <p className="label flex items-center gap-1.5"><Mail size={12} /> Email says</p>
          <p className="mt-1 text-sm break-words">{c.email_claim}</p>
        </div>
        <div className="rounded-xl border border-amber/30 bg-amber-50/60 p-3">
          <p className="label flex items-center gap-1.5 text-amber-700"><FileImage size={12} /> Artwork shows</p>
          <p className="mt-1 text-sm break-words">{c.artwork_finding}</p>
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
                <Pencil size={12} /> {o.label}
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
            <input id={`${c.id}-custom`} className="input" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Tell the designer what to do…" />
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
    <article className={`card p-5 ${q.answer ? "" : "ring-1 ring-teal/25"}`} aria-labelledby={`${q.id}-t`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`chip ${q.answer ? "bg-ok-50 text-ok-700 border-ok/20" : "bg-teal-50 text-teal-700 border-teal/20"}`}>
          {q.answer ? <CheckCircle2 size={12} /> : <MessageCircleQuestion size={12} />} {q.id}
        </span>
        {q.needs_human_review && (
          <span className="chip bg-amber-50 text-amber-700 border-amber/40"><ShieldAlert size={11} /> Needs sign-off</span>
        )}
        <span className="ml-auto text-xs text-ink-muted tnum">Rows {q.related_row_ids.join(", ")}</span>
      </div>
      <h3 id={`${q.id}-t`} className="mt-2 font-semibold leading-snug">{q.text}</h3>
      <p className="mt-1 text-xs text-ink-muted"><span className="font-semibold text-ink-soft">Why we ask:</span> {q.why_needed}</p>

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
                <Pencil size={12} /> Something else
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
                  placeholder="e.g. Per 100g: Energy 1850kJ/440kcal, Fat 14.0g, of which saturates 1.6g, … Per 45g serving: …" />
              ) : (
                <input id={`${q.id}-a`} className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your answer…" />
              )}
              <button className="btn-teal shrink-0" disabled={!text.trim() || busy !== null}>
                {busy && <Spinner size={14} />} Save answer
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
      <PageHeader
        eyebrow="Step 3 of 5 · Answer questions"
        title="A few things only you can decide"
        sub="PackPilot never guesses product facts or silently picks between the email and the artwork. Your answers flow straight into the affected rows."
        right={
          <button className="btn-primary" onClick={() => go("review")}>
            Next: Review &amp; approve <ArrowRight size={16} />
          </button>
        }
      />
      <div className="card mb-6 p-4">
        <div className="flex items-center justify-between text-sm">
          <p className="font-semibold tnum">{done} of {total} resolved</p>
          <p className="text-xs text-ink-muted">{total - done > 0 ? `${total - done} still blocking export` : "Nothing blocking from here"}</p>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-hair" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <motion.div className="h-full rounded-full bg-teal" initial={false} animate={{ width: `${total ? (done / total) * 100 : 100}%` }} />
        </div>
      </div>

      {total === 0 && (
        <div className="card">
          <EmptyState icon={<CheckCircle2 size={22} />} title="No questions or conflicts" body="The email and the artwork agree, and nothing is missing." />
        </div>
      )}

      {project.conflicts.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-semibold">Conflicts between the email and the artwork</h2>
          <div className="space-y-4">{project.conflicts.map((c) => <ConflictCard key={c.id} c={c} project={project} />)}</div>
        </section>
      )}
      {project.questions.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Missing information</h2>
          <div className="space-y-4">{project.questions.map((q) => <QuestionCard key={q.id} q={q} project={project} />)}</div>
        </section>
      )}
    </div>
  );
}
