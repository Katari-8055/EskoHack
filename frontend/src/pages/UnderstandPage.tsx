import { motion } from "framer-motion";
import { ArrowRight, Ban, Cpu, MapPin, Quote, Replace, Trash2 } from "lucide-react";
import { ConfidenceChip, PageHeader } from "../components/ui";
import { useApp } from "../store/useApp";
import type { ExtractedChange } from "../types";

const KEY_LABEL: Record<string, string> = {
  weight: "Weight", oil: "Oil", sweetener: "Sweetener", tagline: "Tagline", barcode: "Barcode", other: "Other",
};

function ActionIcon({ a }: { a: ExtractedChange["action"] }) {
  if (a === "leave_empty") return <Ban size={14} />;
  if (a === "remove") return <Trash2 size={14} />;
  return <Replace size={14} />;
}

export default function UnderstandPage() {
  const { project, go, hoverSentence, hoverChange, setHover } = useApp();
  if (!project) return null;
  const rowFor = (cid: string) => project.rows.find((r) => r.type === "direct" && r.triggered_by_change_id === cid);
  const extractedBy = project.changes[0]?.extracted_by;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <PageHeader
        eyebrow="Step 2 · Understand"
        title="Here's what the email asks for"
        sub={
          <>
            {project.email_sentences.length} sentences, {project.changes.length} requested changes. Hover a sentence or a card to see how
            they connect.{" "}
            <span className="inline-flex items-center gap-1 text-ink-soft">
              <Cpu size={12} /> Extracted by {extractedBy === "gemini" ? "Gemini" : extractedBy === "rules" ? "the rule-based extractor" : "the recorded run"}.
            </span>
          </>
        }
        right={
          <button className="btn-primary" onClick={() => go("impacts")}>
            See follow-on impacts <ArrowRight size={16} />
          </button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_1.15fr]">
        <section className="card p-5 lg:sticky lg:top-[84px] lg:self-start" aria-label="Email sentences">
          <p className="label mb-3">The email</p>
          <ol className="space-y-1.5">
            {project.email_sentences.map((s) => {
              const linked = project.changes.filter((c) => c.source_sentence_ids.includes(s.id));
              const lit = hoverSentence === s.id || (hoverChange && linked.some((c) => c.id === hoverChange));
              return (
                <li
                  key={s.id}
                  onMouseEnter={() => setHover(s.id, null)}
                  onMouseLeave={() => setHover(null, null)}
                  onFocus={() => setHover(s.id, null)}
                  onBlur={() => setHover(null, null)}
                  tabIndex={0}
                  className={`flex gap-3 rounded-xl p-2.5 text-sm leading-relaxed transition ${lit ? "bg-teal-50 ring-1 ring-teal/30" : linked.length ? "" : "opacity-60"}`}
                >
                  <span className="chip h-fit border-ink/10 bg-ink text-white tnum">{s.id}</span>
                  <span>{s.text}</span>
                </li>
              );
            })}
          </ol>
        </section>

        <section aria-label="Extracted changes" className="space-y-3">
          {project.changes.map((c, i) => {
            const row = rowFor(c.id);
            const lit = hoverChange === c.id || (hoverSentence && c.source_sentence_ids.includes(hoverSentence));
            return (
              <motion.article
                key={c.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 * i }}
                onMouseEnter={() => setHover(null, c.id)}
                onMouseLeave={() => setHover(null, null)}
                className={`card p-4 transition ${lit ? "ring-2 ring-teal/40 shadow-lift" : ""}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="chip bg-teal-50 text-teal-700 border-teal/20">
                    <ActionIcon a={c.action} /> {c.action.replace("_", " ")}
                  </span>
                  <span className="font-semibold">{KEY_LABEL[c.element_key]}</span>
                  {c.exclusive && <span className="chip bg-amber-50 text-amber-700 border-amber/30">"only"</span>}
                  <span className="ml-auto flex gap-1">
                    {c.source_sentence_ids.map((s) => (
                      <span key={s} className="chip bg-canvas border-hair text-ink-soft tnum">{s}</span>
                    ))}
                  </span>
                </div>
                <p className="mt-2 text-sm text-ink-soft">{c.description}</p>
                {(c.old_value || c.new_value) && (
                  <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
                    <div className="rounded-xl border border-hair bg-canvas px-3 py-2">
                      <p className="label">Old (email)</p>
                      <p className="mt-0.5 break-words">{c.old_value ? <>{c.old_value_quoted && <Quote size={11} className="inline mr-1 text-ink-muted" />}{c.old_value}</> : <span className="text-ink-muted italic">not stated, found on artwork</span>}</p>
                    </div>
                    <ArrowRight size={16} className="text-ink-muted" />
                    <div className="rounded-xl border border-teal/20 bg-teal-50 px-3 py-2">
                      <p className="label text-teal-700">New</p>
                      <p className="mt-0.5 font-semibold break-words">{c.new_value ?? <span className="italic font-normal text-ink-muted">leave empty</span>}</p>
                    </div>
                  </div>
                )}
                {row && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hair pt-3 text-xs text-ink-muted">
                    <MapPin size={13} className="text-teal" />
                    <span className="min-w-0 flex-1 truncate">
                      {row.locations[0]?.label ?? "Not located"}
                      {row.locations.length > 1 ? ` (+${row.locations.length - 1} more)` : ""}
                    </span>
                    <ConfidenceChip c={row.confidence} />
                  </div>
                )}
              </motion.article>
            );
          })}
        </section>
      </div>
    </div>
  );
}
