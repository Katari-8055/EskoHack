import { CheckCircle2, CircleDashed, FileCheck2, Lock } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../api/client";
import { useApp } from "../store/useApp";
import type { Project } from "../types";
import { Spinner } from "./ui";

/** Finalize = lock the reviewed brief and unlock the exports. Shared by the footer and the next-step banner. */
export function useFinalize(project: Project) {
  const { setProject, go, toast } = useApp();
  const [busy, setBusy] = useState(false);
  async function finalize() {
    setBusy(true);
    try {
      const p = await api.finalize(project.id);
      setProject(p);
      toast({ kind: "success", title: "Revision brief generated", body: "Download the PDF for your design agency." });
      go("export");
    } catch (e) {
      const err = e as ApiError;
      toast({ kind: "error", title: "Not ready yet", body: err.blockers?.join(" · ") ?? err.message });
    } finally {
      setBusy(false);
    }
  }
  return { finalize, busy };
}

export default function ReadinessFooter({ project }: { project: Project }) {
  const { finalize, busy } = useFinalize(project);
  const r = project.readiness;
  const items = [
    { ok: r.questions_answered === r.questions_total && r.conflicts_resolved === r.conflicts_total,
      text: `${r.questions_answered + r.conflicts_resolved}/${r.questions_total + r.conflicts_total} questions answered` },
    { ok: r.rows_decided === r.rows_total, text: `${r.rows_decided}/${r.rows_total} changes reviewed` },
  ];

  return (
    <div className="sticky bottom-0 z-30 border-t border-hair bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]" aria-label="Before you can generate the brief">
          {items.map((i) => (
            <li key={i.text} className={`flex items-center gap-1.5 tnum ${i.ok ? "text-ok-700" : "text-ink-soft"}`}>
              {i.ok ? <CheckCircle2 size={15} /> : <CircleDashed size={15} className="text-amber" />}
              {i.text}
              <span className="sr-only">{i.ok ? "(done)" : "(not done)"}</span>
            </li>
          ))}
        </ul>
        <div className="group relative ml-auto">
          <button className="btn-teal px-5" onClick={finalize} disabled={!r.ready || busy} aria-describedby={!r.ready ? "blockers" : undefined}>
            {busy ? <Spinner /> : r.ready ? <FileCheck2 size={16} /> : <Lock size={16} />}
            Generate revision brief
          </button>
          {!r.ready && (
            <div
              id="blockers"
              role="tooltip"
              className="pointer-events-none absolute bottom-full right-0 mb-2 w-80 rounded-xl bg-ink p-3 text-xs text-white opacity-0 shadow-lift transition group-hover:opacity-100 group-focus-within:opacity-100"
            >
              <p className="mb-1 font-semibold">Available once:</p>
              <ul className="list-disc space-y-0.5 pl-4 text-white/85">
                {r.blockers.map((b) => <li key={b}>{b}</li>)}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
