import { Ban, Check, ChevronDown, Lock, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import { useApp } from "../store/useApp";
import type { Project, ProtectedItem } from "../types";

const short = (it: ProtectedItem) => {
  const l = it.locations[0]?.label ?? "";
  return l === "Entire artwork" ? "Whole pack" : l.split(",")[0].replace(/^(Bars|Digits): /, "");
};

function Item({ it, project }: { it: ProtectedItem; project: Project }) {
  const { focusProtected, focusedProtectedId, setProject, toast } = useApp();
  const [editing, setEditing] = useState(false);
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
    <li className={`${focusedProtectedId === it.id ? "bg-teal-50/60" : ""} ${active ? "" : "opacity-50"}`}>
      <div className="group flex items-center gap-2 px-4 py-2">
        <span className={it.kind === "leave_empty" ? "text-bad" : "text-slate-400"} aria-hidden>{it.kind === "leave_empty" ? <Ban size={14} /> : <Lock size={13} />}</span>
        <button className="min-w-0 flex-1 truncate text-left text-sm hover:text-teal-700 disabled:hover:text-ink" title={`${it.element}\n${it.why_protected}`}
          onClick={() => focusProtected(it.id)} disabled={!it.locations.some((l) => l.bboxes.length)}>
          <span className={active ? "" : "line-through"}>{it.element}</span>
        </button>
        <span className="shrink-0 text-xs text-ink-muted">{short(it)}</span>
        <button className="rounded p-1 text-ink-muted opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100" onClick={() => setEditing((v) => !v)}
          aria-label="Edit reason" title="Edit reason" disabled={!active}><Pencil size={12} /></button>
        <button className="rounded p-1 text-ink-muted opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100"
          onClick={() => patch({ status: active ? "removed_by_user" : "active" })}
          aria-label={active ? "Remove from list" : "Restore"} title={active ? "Remove from list" : "Restore"}>
          {active ? <Trash2 size={12} /> : <RotateCcw size={12} />}
        </button>
      </div>
      {editing && (
        <div className="flex gap-2 px-4 pb-2.5">
          <label className="sr-only" htmlFor={`why-${it.id}`}>Reason</label>
          <input id={`why-${it.id}`} className="input py-1.5 text-xs" value={why} onChange={(e) => setWhy(e.target.value)} />
          <button className="btn-teal btn-sm" onClick={() => { if (why.trim() && why !== it.why_protected) void patch({ why_protected: why }); setEditing(false); }}>
            <Check size={12} />
          </button>
        </div>
      )}
    </li>
  );
}

export default function ProtectedPanel({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const items = project.protected_items;
  return (
    <section className="card overflow-hidden" aria-labelledby="dnc">
      <button className="flex w-full items-center gap-2 px-4 py-3 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        title="Not affected. Keep exactly as printed (grey dashed on the artwork).">
        <Lock size={15} className="text-slate-500" />
        <h2 id="dnc" className="font-semibold">Do not change</h2>
        <span className="text-sm text-ink-muted tnum">{items.filter((i) => i.status === "active").length}</span>
        <ChevronDown size={16} className={`ml-auto transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="divide-y divide-hair border-t border-hair">
          {items.map((it) => <Item key={it.id} it={it} project={project} />)}
        </ul>
      )}
    </section>
  );
}
