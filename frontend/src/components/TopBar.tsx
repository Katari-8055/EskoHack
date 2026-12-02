import { Check, FlaskConical } from "lucide-react";
import { useApp } from "../store/useApp";
import type { Project, Step } from "../types";

interface WorkflowStep {
  key: Step;
  label: string;
  hint: string;
  covers: Step[];
  open?: (p: Project) => number;
}

/** The workflow, in the order a user goes through it. Several routes can belong to one step. */
export const WORKFLOW: WorkflowStep[] = [
  { key: "upload", label: "Upload", hint: "Add the current artwork and the product-team email", covers: ["upload", "analysis"] },
  { key: "understand", label: "Understand changes", hint: "What the email asks for, and what else it affects", covers: ["understand", "impacts"] },
  { key: "questions", label: "Answer questions", hint: "Missing information and email-vs-artwork conflicts", covers: ["questions"],
    open: (p) => p.questions.filter((q) => !q.answer).length + p.conflicts.filter((c) => !c.resolution).length },
  { key: "review", label: "Review & approve", hint: "Check each change on the artwork and approve, edit or reject it", covers: ["review"],
    open: (p) => p.rows.filter((r) => r.status === "pending").length },
  { key: "export", label: "Revision brief", hint: "Download the brief for the design agency", covers: ["export"] },
];

export default function TopBar() {
  const { step, go, project, config } = useApp();
  const active = Math.max(0, WORKFLOW.findIndex((s) => s.covers.includes(step)));
  const analysed = project && !["CREATED", "ANALYZING", "FAILED"].includes(project.state);
  const demo = config?.demo_mode || project?.demo;

  return (
    <header className="sticky top-0 z-40 border-b border-hair bg-canvas/90 backdrop-blur">
      <div className="mx-auto flex max-w-[1680px] items-center gap-4 px-4 py-3">
        <button onClick={() => go("upload", null)} className="flex items-center gap-2 rounded-lg" aria-label="PackPilot AI: start a new review">
          <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-ink">
            <svg viewBox="0 0 32 32" width="20" height="20" aria-hidden>
              <path d="M8 22l8-13 8 13" stroke="#0E9F9A" strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="16" cy="22" r="2.4" fill="#FF6B5B" />
            </svg>
          </span>
          <span className="font-display text-[17px] font-bold tracking-tight">PackPilot <span className="text-teal">AI</span></span>
        </button>

        <nav aria-label="Workflow" className="mx-auto hidden lg:block">
          <ol className="flex items-center">
            {WORKFLOW.map((s, i) => {
              const current = i === active;
              const open = project && s.open && analysed ? s.open(project) : 0;
              const done = i < active && !open;
              const enabled = s.key === "upload" || (analysed && (s.key !== "export" || project?.state === "FINALIZED"));
              return (
                <li key={s.key} className="flex items-center">
                  <button
                    disabled={!enabled}
                    onClick={() => go(s.key)}
                    aria-current={current ? "step" : undefined}
                    title={`${s.hint}${open ? ` · ${open} still open` : ""}${!enabled ? " · available later" : ""}`}
                    className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium transition
                      ${current ? "bg-ink text-white" : "text-ink-soft hover:bg-white"} disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent`}
                  >
                    <span className={`grid h-5 w-5 place-items-center rounded-full text-[11px] tnum
                      ${current ? "bg-teal text-white" : done ? "bg-ok text-white" : "bg-hair text-ink-muted"}`}>
                      {done ? <Check size={12} strokeWidth={3} aria-label="done" /> : i + 1}
                    </span>
                    {s.label}
                    {open > 0 && (
                      <span className="grid h-5 min-w-5 place-items-center rounded-full bg-amber px-1.5 text-[11px] font-bold text-white tnum" aria-label={`${open} open`}>
                        {open}
                      </span>
                    )}
                  </button>
                  {i < WORKFLOW.length - 1 && <span className={`mx-1 h-px w-5 ${i < active ? "bg-ok" : "bg-hair"}`} aria-hidden />}
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="ml-auto flex items-center gap-2 lg:ml-0">
          {demo && (
            <span className="chip border-coral/30 bg-coral-50 text-coral-600" title="Precomputed demo of a real run. No Gemini calls are made.">
              <FlaskConical size={12} /> Demo mode
            </span>
          )}
          {config && !config.llm_available && !demo && (
            <span className="chip hidden border-hair bg-white text-ink-muted sm:inline-flex" title={config.llm_reason ?? ""}>Rules only</span>
          )}
        </div>
      </div>
      <div className="px-4 pb-2 text-xs text-ink-muted lg:hidden">
        Step {active + 1} of {WORKFLOW.length} · <span className="font-semibold text-ink">{WORKFLOW[active].label}</span>
      </div>
    </header>
  );
}
