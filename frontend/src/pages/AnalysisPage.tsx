import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { Spinner } from "../components/ui";
import { useApp } from "../store/useApp";
import type { Stage } from "../types";

const STEP_NAME: Record<string, string> = {
  ingest: "Open the artwork", split: "Read the email", artwork: "Read the artwork", extract: "Find the requested changes",
  locate: "Find them on the pack", impacts: "Check knock-on effects", conflicts: "Check for conflicts",
  questions: "Prepare questions", brief: "Build the brief",
};

export default function AnalysisPage() {
  const { project, projectId, go, setProject, toast } = useApp();
  const [stages, setStages] = useState<Stage[]>(project?.stages ?? []);
  const [state, setState] = useState(project?.state ?? "ANALYZING");
  const [error, setError] = useState<string | null>(project?.error ?? null);
  const [warnings, setWarnings] = useState<string[]>(project?.warnings ?? []);
  const advanced = useRef(false);
  const [details, setDetails] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    let fails = 0;
    async function tick() {
      try {
        const s = await api.status(projectId!);
        if (!alive) return;
        fails = 0;
        setStages(s.stages);
        setState(s.state);
        setError(s.error ?? null);
        setWarnings(s.warnings);
        if (s.state !== "ANALYZING" && s.state !== "CREATED") {
          const p = await api.get(projectId!);
          if (!alive) return;
          setProject(p);
          if (s.state !== "FAILED" && !advanced.current) {
            advanced.current = true;
            setTimeout(() => alive && go("understand"), 900);
          }
          return;
        }
      } catch (e) {
        if (++fails > 5) {
          toast({ kind: "error", title: "Lost connection to the server", body: (e as Error).message });
          return;
        }
      }
      setTimeout(tick, 450);
    }
    void tick();
    return () => {
      alive = false;
    };
  }, [projectId, go, setProject, toast]);

  const done = stages.filter((s) => s.status === "done").length;
  const pct = stages.length ? Math.round((done / stages.length) * 100) : 0;
  const running = state === "ANALYZING" || state === "CREATED";

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="mb-6 flex items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold sm:text-3xl">
          {state === "FAILED" ? "Analysis stopped" : running ? "Reading your files…" : "Done"}
        </h1>
        <p className="font-display text-3xl font-semibold tnum">{pct}%</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <ol className="card divide-y divide-hair overflow-hidden" aria-label="Progress">
            {stages.map((s) => {
              // only the step that is running or failed says more; the rest is behind "Details"
              const show = details || s.status === "running" || s.status === "failed";
              return (
                <li key={s.key} className={`flex gap-3 px-4 py-3 ${s.status === "running" ? "bg-teal-50/60" : ""}`}>
                  <span className="mt-0.5 shrink-0" aria-label={s.status}>
                    {s.status === "done" ? <CheckCircle2 size={18} className="text-ok" />
                      : s.status === "running" ? <span className="text-teal"><Spinner size={18} /></span>
                        : s.status === "failed" ? <XCircle size={18} className="text-bad" />
                          : <Circle size={18} className="text-hair" />}
                  </span>
                  <div className="min-w-0">
                    <p className={`text-sm font-semibold ${s.status === "pending" ? "text-ink-muted" : ""}`}>{STEP_NAME[s.key] ?? s.name}</p>
                    {show && s.detail && s.detail !== "Working…" && (
                      <p className={`mt-0.5 text-xs break-words ${s.status === "failed" ? "text-bad" : "text-ink-muted"}`}>{s.detail}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <button className="mt-2 text-xs font-semibold text-ink-muted hover:text-ink" onClick={() => setDetails((v) => !v)}>
            {details ? "Hide details" : "Details"}
          </button>
          {warnings.length > 0 && (
            <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-700" title={warnings.join(" · ")}>
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {warnings.length} note{warnings.length > 1 ? "s" : ""}{details ? `: ${warnings.join(" · ")}` : ""}
            </p>
          )}
        </div>

        <div className="card relative overflow-hidden p-3">
          <div className="relative overflow-hidden rounded-xl bg-canvas">
            {projectId && (
              <img src={api.pageUrl(projectId, 1)} alt="Your artwork" className="w-full" onError={(e) => (e.currentTarget.style.opacity = "0")} />
            )}
            {running && (
              <div className="absolute left-0 right-0 h-16 animate-scan bg-gradient-to-b from-transparent via-teal/25 to-transparent">
                <div className="absolute bottom-1/2 left-0 right-0 h-0.5 bg-teal" />
              </div>
            )}
          </div>
        </div>
      </div>

      {state === "FAILED" && (
        <div className="mt-6 rounded-2xl border border-bad/20 bg-bad-50 p-5" role="alert">
          <p className="font-semibold text-bad-700">Couldn't read the files</p>
          <p className="mt-1 text-sm text-bad-700/90">{error}</p>
          <button className="btn-ghost mt-4" onClick={() => go("upload", null)}><ArrowLeft size={16} /> Back</button>
        </div>
      )}
    </div>
  );
}
