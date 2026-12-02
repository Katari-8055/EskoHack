import { ArrowRight, CheckCircle2, MessageCircleQuestion, MousePointerClick } from "lucide-react";
import { useApp } from "../store/useApp";
import type { Project, Step } from "../types";
import { useFinalize } from "./ReadinessFooter";
import { Spinner } from "./ui";

/** One sentence telling the user what to do next, with the button that does it. Driven by real project state. */
export default function NextStep({ project, here }: { project: Project; here: Step }) {
  const { go, selectRow } = useApp();
  const { finalize, busy } = useFinalize(project);
  const openQ = project.questions.filter((q) => !q.answer).length + project.conflicts.filter((c) => !c.resolution).length;
  const waiting = project.rows.filter((r) => r.new_value_status === "tbc" && r.status !== "rejected").length;
  const pending = project.rows.filter((r) => r.status === "pending");
  const finalized = project.state === "FINALIZED";

  let tone = "border-amber/40 bg-amber-50 text-amber-700";
  let icon = <MessageCircleQuestion size={18} className="shrink-0 text-amber" />;
  let text: React.ReactNode;
  let cta: React.ReactNode = null;

  if (finalized) {
    tone = "border-ok/30 bg-ok-50 text-ok-700";
    icon = <CheckCircle2 size={18} className="shrink-0 text-ok" />;
    text = <><b>The revision brief is ready.</b> Download it for your design agency.</>;
    if (here !== "export") cta = <button className="btn-teal btn-sm" onClick={() => go("export")}>Open revision brief <ArrowRight size={14} /></button>;
  } else if (openQ > 0) {
    text = <><b>Next: answer {openQ} question{openQ > 1 ? "s" : ""}.</b> {waiting > 0 ? `${waiting} change${waiting > 1 ? "s are" : " is"} waiting for information only you have.` : "PackPilot needs a decision before the brief can be finished."}</>;
    if (here !== "questions") cta = <button className="btn-sm btn bg-amber text-white hover:bg-amber-700" onClick={() => go("questions")}>Answer questions <ArrowRight size={14} /></button>;
  } else if (pending.length > 0) {
    tone = "border-teal/30 bg-teal-50 text-ink";
    icon = <MousePointerClick size={18} className="shrink-0 text-teal" />;
    text = <><b>Next: review {pending.length} change{pending.length > 1 ? "s" : ""}.</b> Approve, edit or reject each one.</>;
    cta = here === "review"
      ? <button className="btn-teal btn-sm" onClick={() => selectRow(pending[0].id)}>Show next change <ArrowRight size={14} /></button>
      : <button className="btn-teal btn-sm" onClick={() => go("review")}>Review changes <ArrowRight size={14} /></button>;
  } else {
    tone = "border-ok/30 bg-ok-50 text-ok-700";
    icon = <CheckCircle2 size={18} className="shrink-0 text-ok" />;
    text = <><b>Everything is reviewed.</b> Generate the revision brief for the designer.</>;
    cta = <button className="btn-teal btn-sm" onClick={finalize} disabled={busy}>{busy && <Spinner size={13} />} Generate revision brief <ArrowRight size={14} /></button>;
  }

  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 text-sm ${tone}`} role="status">
      {icon}
      <p className="min-w-0 flex-1">{text}</p>
      {cta}
    </div>
  );
}
