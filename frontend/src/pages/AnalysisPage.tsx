import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { PageHeader, Spinner } from "../components/ui";
import { useApp } from "../store/useApp";
import type { Stage } from "../types";

export default function AnalysisPage() {
  const { project, projectId, go, setProject, toast } = useApp();
  const [stages, setStages] = useState<Stage[]>(project?.stages ?? []);
  const [state, setState] = useState(project?.state ?? "ANALYZING");
  const [error, setError] = useState<string | null>(project?.error ?? null);
  const [warnings, setWarnings] = useState<string[]>(project?.warnings ?? []);
  const advanced = useRef(false);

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
            const nextStep = s.state === "VERIFY_ARTWORK" ? "verify" : "understand";
            setTimeout(() => alive && go(nextStep), 900);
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <PageHeader
        eyebrow="Live analysis"
        title={state === "FAILED" ? "Analysis stopped" : state === "ANALYZING" || state === "CREATED" ? "Reading the email and the artwork…" : "Analysis complete"}
        sub={project?.file_name ? `${project.file_name}${project.demo ? " · demo replay of a recorded run" : ""}` : undefined}
        right={
          <div className="text-right">
            <p className="font-display text-3xl font-semibold tnum">{pct}%</p>
            <p className="text-xs text-ink-muted tnum">{done} of {stages.length} stages</p>
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        <ol className="card divide-y divide-hair overflow-hidden" aria-label="Analysis stages">
          {stages.map((s, i) => (
            <motion.li
              key={s.key}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.03 }}
              className={`flex gap-3 px-4 py-3.5 ${s.status === "running" ? "bg-teal-50/60" : ""}`}
            >
              <span className="mt-0.5 shrink-0" aria-label={s.status}>
                {s.status === "done" ? (
                  <CheckCircle2 size={18} className="text-ok" />
                ) : s.status === "running" ? (
                  <span className="text-teal"><Spinner size={18} /></span>
                ) : s.status === "failed" ? (
                  <XCircle size={18} className="text-bad" />
                ) : (
                  <Circle size={18} className="text-hair" />
                )}
              </span>
              <div className="min-w-0">
                <p className={`text-sm font-semibold ${s.status === "pending" ? "text-ink-muted" : ""}`}>
                  <span className="tnum text-ink-muted mr-1.5">{i + 1}.</span>
                  {s.name}
                </p>
                <AnimatePresence mode="wait">
                  {s.detail && (
                    <motion.p
                      key={s.detail}
                      initial={{ opacity: 0, y: -2 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`mt-0.5 text-xs break-words ${s.status === "failed" ? "text-bad" : "text-ink-muted"}`}
                    >
                      {s.detail}
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>
            </motion.li>
          ))}
        </ol>

        <div className="card relative overflow-hidden p-3">
          <div className="relative overflow-hidden rounded-xl bg-canvas">
            {projectId && (
              <img src={api.pageUrl(projectId, 1)} alt="Artwork being analysed" className="w-full" onError={(e) => (e.currentTarget.style.opacity = "0")} />
            )}
            {(state === "ANALYZING" || state === "CREATED") && (
              <>
                <div className="absolute inset-0 bg-teal/5" />
                <div className="absolute left-0 right-0 h-16 animate-scan bg-gradient-to-b from-transparent via-teal/25 to-transparent">
                  <div className="absolute bottom-1/2 left-0 right-0 h-0.5 bg-teal shadow-[0_0_12px_2px_rgba(14,159,154,0.6)]" />
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {warnings.length > 0 && (
        <div className="mt-6 rounded-2xl border border-amber/30 bg-amber-50 p-4 text-sm text-amber-700">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle size={16} /> Heads-up</p>
          <ul className="mt-1 list-disc pl-5 text-xs space-y-0.5">
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </div>
      )}

      {state === "FAILED" && (
        <div className="mt-6 rounded-2xl border border-bad/20 bg-bad-50 p-5" role="alert">
          <p className="font-semibold text-bad-700">We couldn't finish the analysis.</p>
          <p className="mt-1 text-sm text-bad-700/90">{error}</p>
          <button className="btn-ghost mt-4" onClick={() => go("upload", null)}>
            <ArrowLeft size={16} /> Back to upload
          </button>
        </div>
      )}
    </div>
  );
}
