import { motion } from "framer-motion";
import { ArrowRight, CheckCircle2, ChevronDown, CircleSlash, CornerDownRight, HelpCircle, MapPin, Quote, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { CategoryChip, Pin, StatusBadge, ValueDiff } from "../components/ChangeCard";
import NextStep from "../components/NextStep";
import { EmptyState } from "../components/ui";
import { ATTENTION, CATEGORY, rowAttention, type Category } from "../lib/visual";
import { useApp } from "../store/useApp";
import type { ExtractedChange } from "../types";

const ACTION_CAT: Record<ExtractedChange["action"], Category> = { replace: "change", remove: "remove", add: "add", leave_empty: "empty" };
const KEY_LABEL: Record<string, string> = { weight: "Net weight", oil: "Oil", sweetener: "Sweetener", tagline: "Tagline", barcode: "Barcode", other: "Other" };

export default function UnderstandPage({ focus }: { focus?: "impacts" }) {
  const { project, go, hoverSentence, hoverChange, setHover, selectRow } = useApp();
  const [showChecks, setShowChecks] = useState(focus === "impacts");
  const [showEmpty, setShowEmpty] = useState(false);
  useEffect(() => {
    if (focus === "impacts") setTimeout(() => document.getElementById("also-affected")?.scrollIntoView({ behavior: "smooth" }), 250);
  }, [focus]);
  if (!project) return null;

  const rowFor = (cid: string) => project.rows.find((r) => r.type === "direct" && r.triggered_by_change_id === cid);
  const follow = project.rows.filter((r) => r.type === "follow_on");
  const changeDesc = (id?: string | null) => project.changes.find((c) => c.id === id)?.description ?? "";
  const checks = showEmpty ? project.impact_checks : project.impact_checks.filter((c) => c.result !== "not_found");
  const by = project.changes[0]?.extracted_by;

  const openRow = (id: string) => {
    go("review");
    setTimeout(() => selectRow(id), 300);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <p className="label text-teal">Step 2 of 5 · Understand changes</p>
      <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">Here's what needs to change</h1>
      <p className="mt-1.5 text-sm text-ink-muted">
        <b className="text-ink">{project.changes.length} changes</b> requested in the email, plus <b className="text-ink">{follow.length} more</b> found
        on the artwork that follow from them. Nothing is final yet: you'll approve each one in Review.
      </p>
      <div className="mt-4"><NextStep project={project} here="understand" /></div>

      {/* ---------------- requested in the email ---------------- */}
      <h2 className="mt-8 text-lg font-semibold">1. Requested in the email</h2>
      <p className="mb-3 text-sm text-ink-muted">Hover a sentence to see which change it produced.{by && ` Read by ${by === "gemini" ? "Gemini" : "PackPilot's rules"}.`}</p>
      <div className="grid gap-5 lg:grid-cols-[1fr_1.25fr]">
        <section className="card p-5 lg:sticky lg:top-[84px] lg:self-start" aria-label="The email, sentence by sentence">
          <p className="label mb-3">The email</p>
          <ol className="space-y-1">
            {project.email_sentences.map((s) => {
              const linked = project.changes.filter((c) => c.source_sentence_ids.includes(s.id));
              const lit = hoverSentence === s.id || (hoverChange && linked.some((c) => c.id === hoverChange));
              return (
                <li key={s.id} tabIndex={0}
                  onMouseEnter={() => setHover(s.id, null)} onMouseLeave={() => setHover(null, null)}
                  onFocus={() => setHover(s.id, null)} onBlur={() => setHover(null, null)}
                  className={`flex gap-3 rounded-xl p-2.5 text-sm leading-relaxed transition ${lit ? "bg-teal-50 ring-1 ring-teal/30" : linked.length ? "" : "text-ink-muted"}`}>
                  <span className="chip h-fit border-ink/10 bg-ink text-white tnum">{s.id}</span>
                  <span>{s.text}</span>
                </li>
              );
            })}
          </ol>
        </section>

        <div className="space-y-3">
          {project.changes.map((c, i) => {
            const row = rowFor(c.id);
            const cat = ACTION_CAT[c.action];
            const m = CATEGORY[cat];
            const lit = hoverChange === c.id || (hoverSentence && c.source_sentence_ids.includes(hoverSentence));
            const attention = row ? rowAttention(row, project) : [];
            const found = row && row.locations.some((l) => l.status !== "unconfirmed");
            return (
              <motion.article key={c.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.04 * i }}
                onMouseEnter={() => setHover(null, c.id)} onMouseLeave={() => setHover(null, null)}
                className={`relative rounded-2xl border bg-white p-4 pl-5 shadow-soft transition ${lit ? "shadow-lift" : ""}`}
                style={{ borderColor: lit ? m.hex : "#E7E1D8" }}>
                <span className="absolute inset-y-3 left-0 w-1 rounded-r-full" style={{ background: m.hex }} aria-hidden />
                <div className="flex flex-wrap items-center gap-2">
                  {row && <Pin row={row} size={22} />}
                  <h3 className="font-semibold">{KEY_LABEL[c.element_key] ?? c.element_key}</h3>
                  <span className={`chip ${m.chip}`}><m.Icon size={11} />{m.label}</span>
                  {c.exclusive && <span className="chip border-hair bg-canvas text-ink-soft" title="The email says this is the only one">"only"</span>}
                  <span className="ml-auto flex gap-1">{c.source_sentence_ids.map((s) => <span key={s} className="chip border-hair bg-canvas text-ink-soft tnum" title="Email sentence">{s}</span>)}</span>
                </div>
                <p className="mt-1.5 text-sm text-ink-soft">{c.description}</p>
                {row && <div className="mt-3"><ValueDiff row={row} /></div>}
                {c.old_value_quoted && <p className="mt-2 flex items-center gap-1 text-xs text-ink-muted"><Quote size={11} /> The email quotes the old text word for word.</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hair pt-3 text-xs">
                  {found ? (
                    <span className="flex items-center gap-1 text-ok-700"><CheckCircle2 size={13} /> Found on the artwork:</span>
                  ) : (
                    <span className="flex items-center gap-1 text-amber-700"><ATTENTION.uncertain.Icon size={13} /> Not pinned on the artwork:</span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-ink-muted"><MapPin size={11} className="mr-1 inline" />{row?.locations[0]?.label ?? "No location"}</span>
                  {row && <button className="font-semibold text-teal-700 hover:underline" onClick={() => openRow(row.id)}>Show on artwork →</button>}
                </div>
                {attention.filter((a) => a.key !== "uncertain").length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {attention.filter((a) => a.key !== "uncertain").map((a) => (
                      <span key={a.key} className="chip border-amber/40 bg-amber-50 text-amber-700" title={a.meaning}><a.Icon size={11} />{a.label}</span>
                    ))}
                  </div>
                )}
              </motion.article>
            );
          })}
        </div>
      </div>

      {/* ---------------- also affected ---------------- */}
      <h2 id="also-affected" className="mt-10 scroll-mt-24 text-lg font-semibold">2. Also affected, but not in the email</h2>
      <p className="mb-3 text-sm text-ink-muted">PackPilot checked the artwork for knock-on effects. Only things actually printed on the pack are listed.</p>
      {follow.length === 0 ? (
        <div className="card"><EmptyState icon={<Search size={22} />} title="Nothing else is affected" body="None of the knock-on checks found anything on this artwork." /></div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {follow.map((r) => {
            const m = CATEGORY.change;
            return (
              <article key={r.id} className="relative rounded-2xl border border-hair bg-white p-4 pl-5 shadow-soft">
                <span className="absolute inset-y-3 left-0 w-1 rounded-r-full" style={{ background: m.hex }} aria-hidden />
                <div className="flex flex-wrap items-center gap-2">
                  <Pin row={r} size={22} />
                  <h3 className="font-semibold">{r.element}</h3>
                  <CategoryChip row={r} />
                  <span className="ml-auto"><StatusBadge row={r} project={project} /></span>
                </div>
                <p className="mt-1.5 flex items-start gap-1 text-xs text-ink-muted"><CornerDownRight size={12} className="mt-0.5 shrink-0" />Because: {changeDesc(r.triggered_by_change_id)}</p>
                <div className="mt-3"><ValueDiff row={r} /></div>
                <p className="mt-2.5 line-clamp-3 text-sm text-ink-soft">{r.reason}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {rowAttention(r, project).filter((a) => a.key !== "uncertain" && a.key !== "input").map((a) => (
                    <span key={a.key} className="chip border-amber/40 bg-amber-50 text-amber-700" title={a.meaning}><a.Icon size={11} />{a.label}</span>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* ---------------- secondary: how it was checked ---------------- */}
      <section className="card mt-6 overflow-hidden">
        <button className="flex w-full items-center gap-2 px-5 py-3 text-left" onClick={() => setShowChecks((v) => !v)} aria-expanded={showChecks}>
          <HelpCircle size={16} className="text-ink-muted" />
          <span className="font-semibold">How PackPilot checked the artwork</span>
          <span className="text-xs text-ink-muted">· {project.impact_checks.length} checks</span>
          <ChevronDown size={16} className={`ml-auto transition ${showChecks ? "rotate-180" : ""}`} />
        </button>
        {showChecks && (
          <div className="border-t border-hair">
            <label className="flex items-center gap-2 px-5 py-2 text-xs text-ink-soft">
              <input type="checkbox" className="accent-teal" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} />
              Also show checks that found nothing
            </label>
            <ul className="divide-y divide-hair">
              {checks.map((c) => (
                <li key={`${c.category}-${c.check_id}-${c.triggered_by_change_id}`} className="flex gap-3 px-5 py-2.5 text-sm">
                  <span className="mt-0.5">
                    {c.result === "found" ? <CheckCircle2 size={15} className="text-teal" aria-label="found" />
                      : c.result === "not_checked" ? <ATTENTION.uncertain.Icon size={15} className="text-amber" aria-label="not checked" />
                        : <CircleSlash size={15} className="text-ink-muted" aria-label="not found" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{c.label} <span className="text-xs font-normal text-ink-muted">· {c.result.replace("_", " ")}</span></p>
                    {c.evidence && <p className="text-xs text-ink-soft break-words">{c.evidence}</p>}
                    {c.detail && <p className="text-xs text-ink-muted">{c.detail}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <div className="mt-8 flex justify-end">
        <button className="btn-primary" onClick={() => go(project.questions.some((q) => !q.answer) || project.conflicts.some((c) => !c.resolution) ? "questions" : "review")}>
          Continue <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}
