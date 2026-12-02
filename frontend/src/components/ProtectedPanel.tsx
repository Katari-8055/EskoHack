import { AnimatePresence, motion } from "framer-motion";
import { Ban, ChevronDown, Lock, MapPin, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import { useApp } from "../store/useApp";
import type { Project, ProtectedItem } from "../types";

function Item({ it, project }: { it: ProtectedItem; project: Project }) {
  const { focusProtected, focusedProtectedId, setProject, toast } = useApp();
  const [why, setWhy] = useState(it.why_protected);
  const active = it.status === "active";

  async function patch(body: { why_protected?: string; status?: string }) {
    try {
      const r = await api.patchProtected(project.id, it.id, body);
      setProject({ ...project, state: r.state, protected_items: project.protected_items.map((x) => (x.id === it.id ? r.item : x)) });
    } catch (e) {
      toast({ kind: "error", title: "Couldn't update", body: (e as Error).message });
    }
  }

  return (
    <li className={`rounded-xl border p-3 ${focusedProtectedId === it.id ? "border-teal bg-teal-50/50" : "border-hair bg-white"} ${active ? "" : "opacity-50"}`}>
      <div className="flex items-start gap-2">
        <span className={`mt-0.5 ${it.kind === "leave_empty" ? "text-bad" : "text-ink-muted"}`}>{it.kind === "leave_empty" ? <Ban size={14} /> : <Lock size={14} />}</span>
        <button className="min-w-0 flex-1 text-left" onClick={() => focusProtected(it.id)} disabled={!it.locations.some((l) => l.bboxes.length)}>
          <p className={`text-[13px] font-semibold ${active ? "" : "line-through"}`}>{it.element}</p>
          {it.locations.map((l, i) => (
            <p key={i} className="mt-0.5 flex items-start gap-1 text-[11.5px] text-ink-muted"><MapPin size={11} className="mt-0.5 shrink-0" />{l.label}</p>
          ))}
        </button>
        <button
          className="rounded-md p-1 text-ink-muted hover:bg-canvas hover:text-ink"
          onClick={() => patch({ status: active ? "removed_by_user" : "active" })}
          aria-label={active ? `Remove ${it.element} from the protected list` : `Restore ${it.element}`}
          title={active ? "Remove from list" : "Restore"}
        >
          {active ? <Trash2 size={13} /> : <RotateCcw size={13} />}
        </button>
      </div>
      <label className="sr-only" htmlFor={`why-${it.id}`}>Why protected</label>
      <textarea
        id={`why-${it.id}`}
        className="mt-2 w-full resize-none rounded-lg border border-transparent bg-canvas px-2 py-1.5 text-[11.5px] text-ink-soft hover:border-hair focus:border-teal focus:bg-white focus:outline-none"
        rows={2}
        value={why}
        disabled={!active}
        onChange={(e) => setWhy(e.target.value)}
        onBlur={() => why.trim() && why !== it.why_protected && patch({ why_protected: why })}
      />
    </li>
  );
}

export default function ProtectedPanel({ project }: { project: Project }) {
  const [open, setOpen] = useState(true);
  const items = project.protected_items;
  return (
    <section className="card overflow-hidden" aria-labelledby="dnc">
      <button className="flex w-full items-center gap-2 px-4 py-3 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <Lock size={16} className="text-slate-500" />
        <h2 id="dnc" className="whitespace-nowrap font-semibold">Do not change</h2>
        <span className="chip border-hair bg-canvas text-ink-soft tnum">{items.filter((i) => i.status === "active").length}</span>
        <span className="ml-2 hidden text-xs text-ink-muted sm:inline">Not affected: the designer keeps these exactly as printed (grey dashed on the artwork). Click one to see it.</span>
        <ChevronDown size={16} className={`ml-auto transition ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="grid gap-2 border-t border-hair p-3 sm:grid-cols-2"
          >
            {items.map((it) => <Item key={it.id} it={it} project={project} />)}
          </motion.ul>
        )}
      </AnimatePresence>
    </section>
  );
}
