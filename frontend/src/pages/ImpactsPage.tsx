import { motion } from "framer-motion";
import { ArrowRight, CheckCircle2, CircleSlash, HelpCircle, MapPin, Search, Sparkles } from "lucide-react";
import { useState } from "react";
import { ConfidenceChip, EmptyState, PageHeader, ReviewChip } from "../components/ui";
import { useApp } from "../store/useApp";

export default function ImpactsPage() {
  const { project, go } = useApp();
  const [showAll, setShowAll] = useState(false);
  if (!project) return null;
  const follow = project.rows.filter((r) => r.type === "follow_on");
  const changeDesc = (id?: string | null) => project.changes.find((c) => c.id === id)?.description ?? "";
  const checks = showAll ? project.impact_checks : project.impact_checks.filter((c) => c.result !== "not_found");
  const open = project.questions.filter((q) => !q.answer).length + project.conflicts.filter((c) => !c.resolution).length;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <PageHeader
        eyebrow="Step 3 · Impacts"
        title="You didn't mention this, but it follows"
        sub="PackPilot checked the artwork for knock-on effects of each change. Only things actually printed on the artwork become rows."
        right={
          <button className="btn-primary" onClick={() => go("questions")}>
            {open ? `Answer ${open} question${open > 1 ? "s" : ""} & conflicts` : "Continue"} <ArrowRight size={16} />
          </button>
        }
      />

      {follow.length === 0 ? (
        <div className="card">
          <EmptyState icon={<Search size={22} />} title="No follow-on changes found" body="None of the checklist items for these changes appear on this artwork." />
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {follow.map((r, i) => (
            <motion.article
              key={r.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.04 * i }}
              className="rounded-2xl border border-amber/30 bg-gradient-to-b from-amber-50 to-white p-4 shadow-soft"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip bg-amber text-white border-amber"><Sparkles size={11} /> {r.id}</span>
                <h3 className="font-semibold">{r.element}</h3>
                {r.needs_human_review && <ReviewChip />}
                <span className="ml-auto"><ConfidenceChip c={r.confidence} /></span>
              </div>
              <p className="mt-2 text-sm text-ink-soft">{r.reason}</p>
              <div className="mt-3 rounded-xl border border-hair bg-white px-3 py-2 text-sm">
                <p className="label">On the artwork now</p>
                <p className="mt-0.5 break-words">"{r.current_value}"</p>
              </div>
              <div className="mt-3 space-y-1 text-xs text-ink-muted">
                {r.locations.slice(0, 2).map((l, k) => (
                  <p key={k} className="flex items-start gap-1.5"><MapPin size={12} className="mt-0.5 shrink-0 text-teal" /> {l.label}</p>
                ))}
                <p>
                  Triggered by <span className="font-medium text-ink-soft">{changeDesc(r.triggered_by_change_id)}</span> ({r.source})
                </p>
                {r.depends_on_question_id && (
                  <p className="font-medium text-amber-700">New value needed: see {r.depends_on_question_id}</p>
                )}
              </div>
            </motion.article>
          ))}
        </div>
      )}

      <section className="card mt-8 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hair px-5 py-3">
          <div>
            <h2 className="font-semibold">Impact checklist</h2>
            <p className="text-xs text-ink-muted">Every check that ran, with what was found.</p>
          </div>
          <label className="flex items-center gap-2 text-xs text-ink-soft">
            <input type="checkbox" className="accent-teal" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Show checks with nothing found
          </label>
        </div>
        <ul className="divide-y divide-hair">
          {checks.map((c) => (
            <li key={`${c.category}-${c.check_id}-${c.triggered_by_change_id}`} className="flex gap-3 px-5 py-3 text-sm">
              <span className="mt-0.5">
                {c.result === "found" ? (
                  <CheckCircle2 size={16} className="text-teal" aria-label="found" />
                ) : c.result === "not_checked" ? (
                  <HelpCircle size={16} className="text-amber" aria-label="not checked" />
                ) : (
                  <CircleSlash size={16} className="text-ink-muted" aria-label="not found" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {c.label} <span className="ml-1 text-xs font-normal text-ink-muted">({c.category})</span>
                  <span className={`ml-2 text-xs font-semibold ${c.result === "found" ? "text-teal-700" : c.result === "not_checked" ? "text-amber-700" : "text-ink-muted"}`}>
                    {c.result.replace("_", " ")}
                  </span>
                </p>
                {c.evidence && <p className="mt-0.5 text-xs text-ink-soft break-words">{c.evidence}</p>}
                {c.detail && <p className="mt-0.5 text-xs text-ink-muted">{c.detail}</p>}
              </div>
              {c.row_ids.length > 0 && <span className="chip h-fit bg-canvas border-hair text-ink-soft tnum">{c.row_ids.join(", ")}</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
