import { ArrowRight, CheckCircle2, ChevronDown, CircleSlash, Mail } from "lucide-react";
import { useEffect, useState } from "react";
import { ChangeLine } from "../components/ChangeCard";
import NextStep from "../components/NextStep";
import { ATTENTION } from "../lib/visual";
import { useApp } from "../store/useApp";

export default function UnderstandPage({ focus }: { focus?: "impacts" }) {
  const { project, go, selectRow } = useApp();
  const [showEmail, setShowEmail] = useState(false);
  const [showChecks, setShowChecks] = useState(false);
  useEffect(() => {
    if (focus === "impacts") setTimeout(() => document.getElementById("also")?.scrollIntoView({ behavior: "smooth" }), 250);
  }, [focus]);
  if (!project) return null;

  const direct = project.rows.filter((r) => r.type === "direct");
  const follow = project.rows.filter((r) => r.type === "follow_on");
  const open = (id: string) => {
    go("review");
    setTimeout(() => selectRow(id), 300);
  };
  const nextIsQuestions = project.questions.some((q) => !q.answer) || project.conflicts.some((c) => !c.resolution);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-2xl font-semibold sm:text-3xl">What changes</h1>
      <p className="mt-1 text-sm text-ink-muted">{direct.length} from the email · {follow.length} found on the pack</p>
      <div className="mt-4"><NextStep project={project} here="understand" /></div>

      <section className="mt-7">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">From the email</h2>
          <button className="flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink" onClick={() => setShowEmail((v) => !v)} aria-expanded={showEmail}>
            <Mail size={13} /> {showEmail ? "Hide email" : "Show email"}
          </button>
        </div>
        {showEmail && (
          <ol className="card mb-3 space-y-1.5 p-4 text-sm">
            {project.email_sentences.map((s) => (
              <li key={s.id} className="flex gap-2.5"><span className="chip h-fit border-ink/10 bg-ink text-white tnum">{s.id}</span><span className="text-ink-soft">{s.text}</span></li>
            ))}
          </ol>
        )}
        <ul className="card divide-y divide-hair overflow-hidden">
          {direct.map((r) => <ChangeLine key={r.id} row={r} project={project} onOpen={() => open(r.id)} />)}
        </ul>
      </section>

      <section id="also" className="mt-7 scroll-mt-24">
        <h2 className="mb-2 font-semibold">Also affected <span className="font-normal text-ink-muted">· not in the email</span></h2>
        {follow.length ? (
          <ul className="card divide-y divide-hair overflow-hidden">
            {follow.map((r) => <ChangeLine key={r.id} row={r} project={project} onOpen={() => open(r.id)} />)}
          </ul>
        ) : (
          <p className="card p-4 text-sm text-ink-muted">Nothing else is affected.</p>
        )}
      </section>

      <section className="mt-7">
        <button className="flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink" onClick={() => setShowChecks((v) => !v)} aria-expanded={showChecks}>
          <ChevronDown size={13} className={`transition ${showChecks ? "rotate-180" : ""}`} /> How the pack was checked ({project.impact_checks.length})
        </button>
        {showChecks && (
          <ul className="card mt-2 divide-y divide-hair overflow-hidden">
            {project.impact_checks.map((c) => (
              <li key={`${c.category}-${c.check_id}-${c.triggered_by_change_id}`} className="flex items-start gap-2.5 px-4 py-2 text-sm" title={c.detail ?? c.evidence ?? ""}>
                {c.result === "found" ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-teal" aria-label="found" />
                  : c.result === "not_checked" ? <ATTENTION.uncertain.Icon size={15} className="mt-0.5 shrink-0 text-amber" aria-label="not checked" />
                    : <CircleSlash size={15} className="mt-0.5 shrink-0 text-ink-muted" aria-label="not found" />}
                <span className={c.result === "not_found" ? "text-ink-muted" : ""}>{c.label}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-8 flex justify-end">
        <button className="btn-primary" onClick={() => go(nextIsQuestions ? "questions" : "review")}>
          {nextIsQuestions ? "Answer questions" : "Review"} <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}
