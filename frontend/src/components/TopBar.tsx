import { Check, FlaskConical } from "lucide-react";
import { useApp } from "../store/useApp";
import type { Step } from "../types";

const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Upload" },
  { key: "verify", label: "Verify Art" },
  { key: "understand", label: "Understand" },
  { key: "impacts", label: "Impacts" },
  { key: "questions", label: "Questions" },
  { key: "review", label: "Review" },
  { key: "export", label: "Export" },
];

export default function TopBar() {
  const { step, go, project, config } = useApp();
  const active = step === "analysis" ? 0 : STEPS.findIndex((s) => s.key === step);
  const analysed = project && !["CREATED", "ANALYZING", "FAILED", "VERIFY_ARTWORK"].includes(project.state);
  const artworkExtracted = Boolean(project && (project.elements.length > 0 || project.state === "VERIFY_ARTWORK"));
  const demo = config?.demo_mode || project?.demo;

  return (
    <header className="sticky top-0 z-40 border-b border-hair bg-canvas/85 backdrop-blur">
      <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-3">
        <button onClick={() => go("upload", null)} className="flex items-center gap-2 rounded-lg" aria-label="PackPilot AI home">
          <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-ink">
            <svg viewBox="0 0 32 32" width="20" height="20" aria-hidden>
              <path d="M8 22l8-13 8 13" stroke="#0E9F9A" strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="16" cy="22" r="2.4" fill="#FF6B5B" />
            </svg>
          </span>
          <span className="font-display text-[17px] font-bold tracking-tight">
            PackPilot <span className="text-teal">AI</span>
          </span>
        </button>

        <nav aria-label="Progress" className="mx-auto hidden md:block">
          <ol className="flex items-center gap-1">
            {STEPS.map((s, i) => {
              const done = i < active;
              const current = i === active;
              const enabled =
                s.key === "upload" ||
                (s.key === "verify" && artworkExtracted) ||
                (analysed && (s.key !== "export" || project?.state === "FINALIZED"));
              return (
                <li key={s.key} className="flex items-center">
                  <button
                    disabled={!enabled}
                    onClick={() => go(s.key)}
                    aria-current={current ? "step" : undefined}
                    className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium transition
                      ${current ? "bg-ink text-white" : done ? "text-ink hover:bg-white" : "text-ink-muted hover:bg-white"}
                      disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent`}
                  >
                    <span
                      className={`grid h-5 w-5 place-items-center rounded-full text-[11px] tnum
                        ${current ? "bg-teal text-white" : done ? "bg-teal-100 text-teal-700" : "bg-hair text-ink-muted"}`}
                    >
                      {done ? <Check size={12} strokeWidth={3} /> : i + 1}
                    </span>
                    {s.label}
                  </button>
                  {i < STEPS.length - 1 && <span className="mx-0.5 h-px w-4 bg-hair" aria-hidden />}
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="ml-auto flex items-center gap-2 md:ml-0">
          {demo && (
            <span className="chip bg-coral-50 text-coral-600 border-coral/30" title="Precomputed demo data; no Gemini calls">
              <FlaskConical size={12} />
              Demo mode
            </span>
          )}
          {config && !config.llm_available && !demo && (
            <span className="chip bg-white text-ink-muted border-hair hidden sm:inline-flex" title={config.llm_reason ?? ""}>
              Rules only
            </span>
          )}
        </div>
      </div>
      <div className="md:hidden px-4 pb-2 text-xs text-ink-muted">
        Step {Math.max(active, 0) + 1} of {STEPS.length} · <span className="font-semibold text-ink">{STEPS[Math.max(active, 0)].label}</span>
      </div>
      {/* overall progress line */}
      <div className="h-[2px] w-full bg-transparent" aria-hidden>
        <div
          className="h-full bg-gradient-to-r from-teal via-teal to-coral transition-[width] duration-700 ease-out"
          style={{ width: `${(Math.max(active, 0) / (STEPS.length - 1)) * 100}%` }}
        />
      </div>
    </header>
  );
}
