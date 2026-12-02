import { AnimatePresence, motion } from "framer-motion";
import { HelpCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ATTENTION, ATTENTION_HEX, CATEGORY, STATUS, type Category } from "../lib/visual";

/** The swatch drawn exactly like the box on the artwork, so the legend matches what you see. */
export function Swatch({ cat, uncertain = false }: { cat: Category; uncertain?: boolean }) {
  const m = CATEGORY[cat];
  const style: React.CSSProperties = { borderColor: uncertain ? ATTENTION_HEX : m.hex };
  if (cat === "empty") {
    style.backgroundImage = `repeating-linear-gradient(45deg, ${m.hex}88 0 2px, transparent 2px 5px)`;
  } else if (cat !== "protect" && cat !== "keep") {
    style.backgroundColor = `${m.hex}22`;
  }
  return (
    <span
      aria-hidden
      className={`inline-block h-3.5 w-5 shrink-0 rounded-[3px] ${cat === "protect" || uncertain ? "border-[1.5px] border-dashed" : "border-2"}`}
      style={style}
    />
  );
}

const VIEWER_ITEMS: Category[] = ["change", "add", "remove", "empty", "keep", "protect"];

/** Explanation of every colour, mark and status. Used on the upload page and in the viewer's help popover. */
export function LegendExplainer({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`grid gap-5 ${compact ? "" : "sm:grid-cols-3"}`}>
      <section>
        <p className="label mb-2">What happens to it</p>
        <ul className="space-y-2">
          {VIEWER_ITEMS.map((k) => {
            const m = CATEGORY[k];
            return (
              <li key={k} className="flex items-start gap-2.5 text-sm">
                <span className="mt-1"><Swatch cat={k} /></span>
                <span><span className="font-semibold">{m.label}</span> <span className="text-ink-muted">· {m.meaning}</span></span>
              </li>
            );
          })}
        </ul>
      </section>
      <section>
        <p className="label mb-2">Needs attention (always amber)</p>
        <ul className="space-y-2">
          {Object.values(ATTENTION).map((a) => (
            <li key={a.key} className="flex items-start gap-2.5 text-sm">
              <a.Icon size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden />
              <span><span className="font-semibold">{a.label}</span> <span className="text-ink-muted">· {a.meaning}</span></span>
            </li>
          ))}
          <li className="flex items-start gap-2.5 text-sm">
            <span className="mt-1"><Swatch cat="change" uncertain /></span>
            <span className="text-ink-muted">A dashed amber outline on the artwork means the box is approximate.</span>
          </li>
        </ul>
      </section>
      <section>
        <p className="label mb-2">Your decision</p>
        <ul className="space-y-2">
          {(["pending", "verify", "approved", "edited", "rejected"] as const).map((k) => {
            const s = STATUS[k];
            return (
              <li key={k} className="flex items-start gap-2.5 text-sm">
                <span className={`chip shrink-0 ${s.chip}`}><s.Icon size={11} aria-hidden />{s.label}</span>
                <span className="text-ink-muted">{s.meaning}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

/** Compact legend above the artwork. Each item is also a show/hide toggle. */
export function LegendBar({
  counts, hidden, onToggle,
}: { counts: Partial<Record<Category, number>>; hidden: Set<Category>; onToggle: (c: Category) => void }) {
  const [help, setHelp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!help) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setHelp(false);
    document.addEventListener("keydown", esc);
    dialog.current?.focus();
    return () => document.removeEventListener("keydown", esc);
  }, [help]);

  const items = VIEWER_ITEMS.filter((k) => (counts[k] ?? 0) > 0);
  return (
    <div ref={ref} className="relative flex flex-wrap items-center gap-1.5" role="group" aria-label="Legend: click to show or hide">
      {items.map((k) => {
        const m = CATEGORY[k];
        const off = hidden.has(k);
        return (
          <button
            key={k}
            onClick={() => onToggle(k)}
            aria-pressed={!off}
            title={`${m.label}: ${m.meaning} Click to ${off ? "show" : "hide"}.`}
            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px] font-semibold transition
              ${off ? "border-dashed border-hair bg-transparent text-ink-muted line-through opacity-60" : "border-hair bg-white text-ink hover:border-ink/30"}`}
          >
            <Swatch cat={k} />
            {m.label}
            <span className="tnum font-normal text-ink-muted">{counts[k]}</span>
          </button>
        );
      })}
      <span className="mx-0.5 h-4 w-px bg-hair" aria-hidden />
      <span className="flex items-center gap-1.5 px-1 text-[11.5px] text-ink-soft" title="Amber marks something you need to check or answer.">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: ATTENTION_HEX }} aria-hidden />
        Needs attention
      </span>
      <button
        onClick={() => setHelp((v) => !v)}
        aria-expanded={help}
        className="ml-auto flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-semibold text-teal-700 hover:bg-teal-50"
      >
        <HelpCircle size={13} /> What do the colours mean?
      </button>
      {createPortal(
        <AnimatePresence>
          {help && (
            <motion.div
              className="fixed inset-0 z-[70] grid place-items-start bg-ink/30 px-4 pt-24 backdrop-blur-[1px]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onMouseDown={(e) => e.target === e.currentTarget && setHelp(false)}
            >
              <motion.div
                ref={dialog}
                role="dialog"
                aria-modal="true"
                aria-label="Colour legend"
                initial={{ y: -6 }}
                animate={{ y: 0 }}
                className="mx-auto max-h-[75vh] w-full max-w-[880px] overflow-y-auto rounded-2xl border border-hair bg-white p-5 shadow-lift"
              >
                <div className="mb-3 flex items-center justify-between">
                  <p className="font-semibold">How to read the review</p>
                  <button onClick={() => setHelp(false)} className="rounded p-1 text-ink-muted hover:text-ink" aria-label="Close"><X size={15} /></button>
                </div>
                <LegendExplainer />
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}
