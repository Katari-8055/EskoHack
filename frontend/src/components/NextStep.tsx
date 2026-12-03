import { ArrowRight, CheckCircle2, MessageCircleQuestion, MousePointerClick } from "lucide-react";
import { useApp } from "../store/useApp";
import type { Project, Step } from "../types";
import { useFinalize } from "./ReadinessFooter";
import { Spinner } from "./ui";

/** What to do next: a few words and one button, driven by the real project state. */
export default function NextStep({ project, here }: { project: Project; here: Step }) {
  const { go, selectRow } = useApp();
  const { finalize, busy } = useFinalize(project);
  const openQ = project.questions.filter((q) => !q.answer).length + project.conflicts.filter((c) => !c.resolution).length;
  const pending = project.rows.filter((r) => r.status === "pending");

  let tone = "border-amber/40 bg-amber-50";
  let icon = <MessageCircleQuestion size={18} className="shrink-0 text-amber" />;
  let text: React.ReactNode;
  let cta: React.ReactNode = null;

  if (project.state === "FINALIZED") {
    tone = "border-ok/30 bg-ok-50";
    icon = <CheckCircle2 size={18} className="shrink-0 text-ok" />;
    text = <b>Brief ready</b>;
    if (here !== "export") cta = <button className="btn-teal btn-sm" onClick={() => go("export")}>Open brief <ArrowRight size={14} /></button>;
  } else if (openQ > 0) {
    text = <><b>{openQ} question{openQ > 1 ? "s" : ""}</b> need{openQ > 1 ? "" : "s"} your answer</>;
    if (here !== "questions") cta = <button className="btn-sm btn bg-amber text-white hover:bg-amber-700" onClick={() => go("questions")}>Answer <ArrowRight size={14} /></button>;
  } else if (pending.length > 0) {
    tone = "border-teal/30 bg-teal-50";
    icon = <MousePointerClick size={18} className="shrink-0 text-teal" />;
    text = <><b>{pending.length} change{pending.length > 1 ? "s" : ""}</b> to review</>;
    cta = here === "review"
      ? <button className="btn-teal btn-sm" onClick={() => selectRow(pending[0].id)}>Next change <ArrowRight size={14} /></button>
      : <button className="btn-teal btn-sm" onClick={() => go("review")}>Review <ArrowRight size={14} /></button>;
  } else {
    tone = "border-ok/30 bg-ok-50";
    icon = <CheckCircle2 size={18} className="shrink-0 text-ok" />;
    text = <><b>All reviewed</b></>;
    cta = <button className="btn-teal btn-sm" onClick={finalize} disabled={busy}>{busy && <Spinner size={13} />} Generate brief <ArrowRight size={14} /></button>;
  }

  return (
    <div className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm text-ink ${tone}`} role="status">
      {icon}
      <p className="min-w-0 flex-1">{text}</p>
      {cta}
    </div>
  );
}
