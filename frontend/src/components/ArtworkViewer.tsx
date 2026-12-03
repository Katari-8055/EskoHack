import { AnimatePresence, motion } from "framer-motion";
import { Check, Lock, Maximize2, Minus, MousePointerClick, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { ATTENTION_HEX, CATEGORY, STATUS, displayStatus, rowAttention, rowCategory, rowNumber, type Category } from "../lib/visual";
import { useApp } from "../store/useApp";
import type { BBox, BriefRow, Project } from "../types";
import type { RowAction } from "./BriefTable";
import { Pin } from "./ChangeCard";
import { LegendBar } from "./Legend";
import { Spinner } from "./ui";

interface Box {
  key: string;
  rowId?: string;
  protectedId?: string;
  num?: string;
  b: BBox;
  cat: Category;
  uncertain: boolean;
  attention: boolean;
  label: string;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const isWholePage = (b: BBox) => b.x0 === 0 && b.y0 === 0 && b.x1 === 1 && b.y1 === 1;

/** The pop-up on the artwork: a glance, not a page. Old → new on one line; details live in the card. */
function CompactChange({ row, project, busy, onClose, onQuick }: {
  row: BriefRow; project: Project; busy: string | null; onClose: () => void;
  onQuick: (row: BriefRow, s: "accepted" | "rejected") => void;
}) {
  const cat = rowCategory(row);
  const m = CATEGORY[cat];
  const st = STATUS[displayStatus(row, project)];
  const tbc = row.new_value_status === "tbc";
  const pending = row.status === "pending";
  const after = tbc ? null
    : cat === "empty" ? "Leave empty" : cat === "remove" ? "Remove" : cat === "keep" ? "No change" : row.new_value;
  const strike = !tbc && (cat === "change" || cat === "remove" || cat === "empty");
  const attention = pending ? rowAttention(row, project).filter((a) => a.key !== "input") : [];

  return (
    <>
      <div className="flex items-center gap-1.5">
        <Pin row={row} size={20} />
        <p className="min-w-0 flex-1 truncate text-[13px] font-semibold" title={`${m.label}: ${row.element}`}>{row.element}</p>
        <span title={st.label} aria-label={st.label}>
          <st.Icon size={14} className={st.label.startsWith("Approved") ? "text-ok" : st.label === "Rejected" ? "text-slate-500" : "text-ink-muted"} />
        </span>
        <button onClick={onClose} className="rounded p-0.5 text-ink-muted hover:text-ink" aria-label="Close"><X size={13} /></button>
      </div>
      <p className="mt-1.5 text-[13px] leading-snug">
        <span className={`text-ink-muted ${strike ? "line-through decoration-bad/50" : ""}`}>{row.current_value}</span>
        <span className="mx-1 text-ink-muted" aria-label="becomes">→</span>
        {tbc
          ? <span className="font-semibold text-amber-700">needs your answer</span>
          : <span className="font-semibold" style={{ color: cat === "keep" ? "#475569" : cat === "remove" || cat === "empty" ? "#A32E2A" : "#0F1B2D" }}>{after}</span>}
      </p>
      {attention.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {attention.map((a) => (
            <span key={a.key} className="chip border-amber/40 bg-amber-50 py-0 text-[10.5px] text-amber-700" title={a.meaning}><a.Icon size={10} />{a.label}</span>
          ))}
        </div>
      )}
      {pending && (
        <div className="mt-2 flex gap-1.5">
          <button className="btn-sm btn flex-1 bg-ok py-1 text-white hover:bg-ok-700" disabled={!!busy || tbc}
            onClick={() => onQuick(row, "accepted")} title={tbc ? "Answer the question first" : "Approve"}>
            {busy === "accepted" ? <Spinner size={11} /> : <Check size={12} />} Approve
          </button>
          <button className="btn-sm btn-ghost flex-1 py-1 text-bad-700" disabled={!!busy} onClick={() => onQuick(row, "rejected")}>
            {busy === "rejected" ? <Spinner size={11} /> : <X size={12} />} Reject
          </button>
        </div>
      )}
    </>
  );
}

export default function ArtworkViewer({ project, act }: { project: Project; act: RowAction }) {
  const { selectedRowId, focusedProtectedId, focusTick, selectRow, focusProtected } = useApp();
  const [page, setPage] = useState(project.artwork_pages[0]?.n ?? 1);
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const [animate, setAnimate] = useState(false);
  const [hidden, setHidden] = useState<Set<Category>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const pg = project.artwork_pages.find((p) => p.n === page) ?? project.artwork_pages[0];
  const W = pg?.width_px ?? 1000;
  const H = pg?.height_px ?? 1000;

  const fitScale = useCallback(() => {
    const el = wrap.current;
    if (!el || !el.clientWidth || !el.clientHeight) return 1;
    return Math.min(el.clientWidth / W, el.clientHeight / H) * 0.96;
  }, [W, H]);

  const fit = useCallback(() => {
    const el = wrap.current;
    if (!el || !el.clientWidth || !el.clientHeight) return;
    const s = fitScale();
    setAnimate(true);
    setT({ s, x: (el.clientWidth - W * s) / 2, y: (el.clientHeight - H * s) / 2 });
  }, [W, H, fitScale]);

  useEffect(() => {
    fit();
    const ro = new ResizeObserver(() => fit());
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [fit, page]);

  const selectedRow = selectedRowId ? project.rows.find((r) => r.id === selectedRowId) ?? null : null;
  const selectedProt = focusedProtectedId ? project.protected_items.find((i) => i.id === focusedProtectedId) ?? null : null;

  // ---------------------------------------------------------------- boxes in category colours
  const { boxes, counts } = useMemo(() => {
    const out: Box[] = [];
    const counts: Partial<Record<Category, number>> = {};
    for (const it of project.protected_items) {
      if (it.status !== "active" || it.kind !== "protect") continue;
      counts.protect = (counts.protect ?? 0) + 1;
      it.locations.forEach((l, li) =>
        l.bboxes.forEach((b, bi) => {
          if (isWholePage(b)) return;
          out.push({ key: `${it.id}-${li}-${bi}`, protectedId: it.id, b, cat: "protect", uncertain: false, attention: false,
            label: `Do not change: ${it.element}` });
        }),
      );
    }
    for (const r of project.rows) {
      if (r.status === "rejected") continue;
      const cat = rowCategory(r);
      counts[cat] = (counts[cat] ?? 0) + 1;
      const attention = rowAttention(r, project).length > 0;
      r.locations.forEach((l, li) =>
        l.bboxes.forEach((b, bi) =>
          out.push({
            key: `${r.id}-${li}-${bi}`, rowId: r.id, num: bi === 0 ? rowNumber(r) : undefined, b, cat,
            uncertain: l.status !== "exact", attention, label: `${rowNumber(r)} · ${CATEGORY[cat].label}: ${r.element}`,
          }),
        ),
      );
    }
    return { boxes: out, counts };
  }, [project]);

  const visible = boxes.filter((bx) => bx.b.page === page && !hidden.has(bx.cat));

  // ---------------------------------------------------------------- pins that never overlap
  const r = 11 / t.s;
  const pins = useMemo(() => {
    const placed: { x: number; y: number; ax: number; ay: number; bx: Box }[] = [];
    const ordered = visible.filter((bx) => bx.num).sort((a, b) => a.b.y0 - b.b.y0 || a.b.x0 - b.b.x0);
    for (const bx of ordered) {
      const ax = bx.b.x0 * W - 3 / t.s;
      const ay = bx.b.y0 * H - 3 / t.s;
      let x = ax, y = ay;
      for (let k = 0; k < 12 && placed.some((p) => Math.hypot(p.x - x, p.y - y) < 2.3 * r); k++) {
        x -= 2.3 * r; // step left along the box edge until free
      }
      placed.push({ x, y, ax, ay, bx });
    }
    return placed;
  }, [visible, W, H, t.s, r]);

  // ---------------------------------------------------------------- pan/zoom to a selection
  useEffect(() => {
    if (!focusTick) return;
    const targets = (selectedRow?.locations.flatMap((l) => l.bboxes) ?? selectedProt?.locations.flatMap((l) => l.bboxes) ?? [])
      .filter((b) => !isWholePage(b));
    if (!targets.length) return;
    if (targets[0].page !== page) {
      setPage(targets[0].page);
      return;
    }
    const onPage = targets.filter((b) => b.page === page);
    const el = wrap.current;
    if (!el || !onPage.length || !el.clientWidth) return;
    const u = { x0: Math.min(...onPage.map((b) => b.x0)), y0: Math.min(...onPage.map((b) => b.y0)), x1: Math.max(...onPage.map((b) => b.x1)), y1: Math.max(...onPage.map((b) => b.y1)) };
    const bw = Math.max((u.x1 - u.x0) * W, 40);
    const bh = Math.max((u.y1 - u.y0) * H, 30);
    const fs = fitScale();
    const s = clamp(Math.min((el.clientWidth * 0.42) / bw, (el.clientHeight * 0.38) / bh), fs, fs * 5);
    // keep the box left of centre so the pop-up has room on the right
    setAnimate(true);
    setT({ s, x: el.clientWidth * 0.36 - ((u.x0 + u.x1) / 2) * W * s, y: el.clientHeight / 2 - ((u.y0 + u.y1) / 2) * H * s });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTick, page]);

  function onWheel(e: React.WheelEvent) {
    const el = wrap.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const fs = fitScale();
    const ns = clamp(t.s * (e.deltaY < 0 ? 1.12 : 1 / 1.12), fs * 0.6, fs * 8);
    setAnimate(false);
    setT({ s: ns, x: mx - (mx - t.x) * (ns / t.s), y: my - (my - t.y) * (ns / t.s) });
  }
  function zoom(f: number) {
    const el = wrap.current;
    if (!el) return;
    const fs = fitScale();
    const ns = clamp(t.s * f, fs * 0.6, fs * 8);
    const mx = el.clientWidth / 2, my = el.clientHeight / 2;
    setAnimate(true);
    setT({ s: ns, x: mx - (mx - t.x) * (ns / t.s), y: my - (my - t.y) * (ns / t.s) });
  }

  // ---------------------------------------------------------------- selection spotlight + pop-up position
  const selBoxes = (selectedRow ? selectedRow.locations.flatMap((l) => l.bboxes) : selectedProt?.locations.flatMap((l) => l.bboxes) ?? [])
    .filter((b) => b.page === page && !isWholePage(b));
  const sel = selBoxes.length
    ? { x0: Math.min(...selBoxes.map((b) => b.x0)), y0: Math.min(...selBoxes.map((b) => b.y0)), x1: Math.max(...selBoxes.map((b) => b.x1)), y1: Math.max(...selBoxes.map((b) => b.y1)) }
    : null;
  const cw = wrap.current?.clientWidth ?? 0;
  const ch = wrap.current?.clientHeight ?? 0;
  let pop: { left: number; top: number } | null = null;
  if (sel && cw) {
    const sx1 = sel.x1 * W * t.s + t.x, sx0 = sel.x0 * W * t.s + t.x;
    const sy0 = sel.y0 * H * t.s + t.y, sy1 = sel.y1 * H * t.s + t.y;
    const PW = Math.min(260, cw - 24);
    const left = sx1 + 16 + PW < cw ? sx1 + 16 : sx0 - 16 - PW > 0 ? sx0 - 16 - PW : clamp(sx0, 12, cw - PW - 12);
    const top = sx1 + 16 + PW < cw || sx0 - 16 - PW > 0 ? clamp(sy0 - 8, 12, ch - 150) : clamp(sy1 + 12, 12, ch - 150);
    pop = { left, top };
  }

  async function quick(row: BriefRow, status: "accepted" | "rejected") {
    setBusy(status);
    await act(row, { status });
    setBusy(null);
  }

  const toggle = (c: Category) => setHidden((h) => {
    const n = new Set(h);
    if (n.has(c)) n.delete(c);
    else n.add(c);
    return n;
  });

  return (
    <div className="card relative flex h-full min-h-[440px] flex-col overflow-hidden">
      {/* header: legend (doubles as filter) */}
      <div className="border-b border-hair px-3 py-2.5">
        <LegendBar counts={counts} hidden={hidden} onToggle={toggle} />
      </div>

      <div
        ref={wrap}
        className="relative flex-1 cursor-grab touch-none overflow-hidden bg-[#F1EEE8] active:cursor-grabbing"
        onWheel={onWheel}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("[data-popover]")) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, ox: t.x, oy: t.y, moved: false };
          setAnimate(false);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
          setT((p) => ({ ...p, x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }));
        }}
        onPointerUp={() => setTimeout(() => (drag.current = null), 0)}
        aria-label="Artwork. Click a numbered box to see the change. Scroll to zoom, drag to move."
      >
        {!loaded && <div className="absolute inset-6 animate-pulse rounded-xl bg-hair/50" aria-hidden />}
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ width: W, height: H, transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transition: animate ? "transform 450ms cubic-bezier(.2,.8,.2,1)" : "none" }}
        >
          <img src={api.pageUrl(project.id, page)} alt={`Original artwork, page ${page}`} width={W} height={H} draggable={false}
            onLoad={() => setLoaded(true)} className="block select-none shadow-lift" />
          <svg className="absolute inset-0" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
            <defs>
              <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="10" height="10" fill="rgba(214,69,65,0.10)" />
                <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(214,69,65,0.55)" strokeWidth="3" />
              </pattern>
              {sel && (
                <mask id="spot">
                  <rect width={W} height={H} fill="white" />
                  {selBoxes.map((b, i) => (
                    <rect key={i} x={b.x0 * W - 10 / t.s} y={b.y0 * H - 10 / t.s} width={(b.x1 - b.x0) * W + 20 / t.s} height={(b.y1 - b.y0) * H + 20 / t.s} rx={6 / t.s} fill="black" />
                  ))}
                </mask>
              )}
            </defs>

            {/* spotlight: the rest of the artwork steps back while one change is selected */}
            {sel && <rect width={W} height={H} fill="#0F1B2D" opacity={0.42} mask="url(#spot)" pointerEvents="none" />}

            {visible.map((bx) => {
              const m = CATEGORY[bx.cat];
              const isSel = (bx.rowId && bx.rowId === selectedRowId) || (bx.protectedId && bx.protectedId === focusedProtectedId);
              const x = bx.b.x0 * W - 3 / t.s, y = bx.b.y0 * H - 3 / t.s;
              const w = (bx.b.x1 - bx.b.x0) * W + 6 / t.s, h = (bx.b.y1 - bx.b.y0) * H + 6 / t.s;
              const protect = bx.cat === "protect";
              const fill = bx.cat === "empty" ? "url(#hatch)" : protect || bx.cat === "keep" ? "transparent" : `${m.hex}1F`;
              return (
                <g
                  key={`${bx.key}-${isSel ? focusTick : 0}`}
                  className={`cursor-pointer ${isSel ? "animate-pulsebox" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (drag.current?.moved) return;
                    if (bx.rowId) selectRow(bx.rowId);
                    else if (bx.protectedId) focusProtected(bx.protectedId);
                  }}
                  opacity={sel && !isSel ? (protect ? 0.45 : 0.55) : 1}
                >
                  <title>{bx.label}</title>
                  {protect && (
                    // white halo under the dashed line so it reads on dark, busy or photo backgrounds
                    <rect x={x} y={y} width={w} height={h} rx={3 / t.s} fill="none" stroke="#FFFFFF"
                      strokeWidth={isSel ? 5.5 : 4} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
                  )}
                  <rect x={x} y={y} width={w} height={h} rx={3 / t.s} fill={protect ? "rgba(71,85,105,0.06)" : fill} stroke={m.hex}
                    strokeWidth={isSel ? 3 : 2} strokeDasharray={protect ? "7 4" : undefined} vectorEffect="non-scaling-stroke" />
                  {bx.uncertain && (
                    <rect x={x - 3 / t.s} y={y - 3 / t.s} width={w + 6 / t.s} height={h + 6 / t.s} rx={5 / t.s} fill="none"
                      stroke={ATTENTION_HEX} strokeWidth={1.6} strokeDasharray="6 3" vectorEffect="non-scaling-stroke" />
                  )}
                </g>
              );
            })}

            {/* numbered pins (one per location), with a leader line when nudged */}
            {pins.map(({ x, y, ax, ay, bx }) => {
              const m = CATEGORY[bx.cat];
              const isSel = bx.rowId === selectedRowId;
              return (
                <g key={`pin-${bx.key}`} className="cursor-pointer" opacity={sel && !isSel ? 0.6 : 1}
                  onClick={(e) => { e.stopPropagation(); if (bx.rowId) selectRow(bx.rowId); }}>
                  {(x !== ax || y !== ay) && <line x1={x} y1={y} x2={ax} y2={ay} stroke={m.hex} strokeWidth={1.2} vectorEffect="non-scaling-stroke" />}
                  <circle cx={x} cy={y} r={isSel ? r * 1.2 : r} fill={m.hex} stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                  <text x={x} y={y + r * 0.37} textAnchor="middle" fontSize={r * 1.05} fontWeight={700} fill="#fff" fontFamily="Inter, sans-serif" pointerEvents="none">{bx.num}</text>
                  {bx.attention && <circle cx={x + r * 0.8} cy={y - r * 0.8} r={r * 0.38} fill={ATTENTION_HEX} stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
                </g>
              );
            })}
          </svg>
        </div>

        {/* pop-up: what this box means */}
        <AnimatePresence>
          {pop && (selectedRow || selectedProt) && (
            <motion.div
              data-popover
              key={selectedRow?.id ?? selectedProt?.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="absolute z-20 w-[min(260px,calc(100%-24px))] rounded-xl border border-hair bg-white p-2.5 shadow-lift"
              style={{ left: pop.left, top: pop.top }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {selectedRow ? <CompactChange row={selectedRow} project={project} busy={busy} onClose={() => selectRow(null, false)} onQuick={quick} />
                : selectedProt ? (
                  <>
                    <div className="flex items-center gap-1.5">
                      <Lock size={13} className="shrink-0 text-slate-500" aria-label="Do not change" />
                      <p className="min-w-0 flex-1 truncate text-[13px] font-semibold" title={selectedProt.element}>{selectedProt.element}</p>
                      <button onClick={() => focusProtected(null)} className="rounded p-0.5 text-ink-muted hover:text-ink" aria-label="Close"><X size={13} /></button>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-ink-muted" title={selectedProt.why_protected}>Keep as printed. {selectedProt.why_protected}</p>
                  </>
                ) : null}
            </motion.div>
          )}
        </AnimatePresence>

        {/* zoom controls */}
        <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1 rounded-xl border border-hair bg-white/95 p-1 shadow-soft">
          {project.artwork_pages.length > 1 && project.artwork_pages.map((p) => (
            <button key={p.n} onClick={() => setPage(p.n)} aria-pressed={p.n === page}
              className={`btn-sm btn ${p.n === page ? "bg-ink text-white" : "text-ink-soft"}`}>p{p.n}</button>
          ))}
          <button className="btn-sm btn text-ink-soft hover:bg-canvas" onClick={() => zoom(1 / 1.3)} aria-label="Zoom out"><Minus size={14} /></button>
          <span className="w-11 text-center text-xs tnum text-ink-muted">{Math.round((t.s / (fitScale() || 1)) * 100)}%</span>
          <button className="btn-sm btn text-ink-soft hover:bg-canvas" onClick={() => zoom(1.3)} aria-label="Zoom in"><Plus size={14} /></button>
          <button className="btn-sm btn text-ink-soft hover:bg-canvas" onClick={() => { fit(); selectRow(null, false); focusProtected(null); }} aria-label="Fit whole artwork" title="Show the whole artwork">
            <Maximize2 size={14} />
          </button>
        </div>
        <p className="pointer-events-none absolute bottom-3 left-3 z-10 hidden items-center gap-1.5 rounded-lg bg-white/90 px-2 py-1 text-[11px] text-ink-muted shadow-soft sm:flex">
          <MousePointerClick size={12} /> Click a box to see the change · scroll to zoom · drag to move
        </p>
      </div>
    </div>
  );
}
