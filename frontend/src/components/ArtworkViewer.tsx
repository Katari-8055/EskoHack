import { Eye, EyeOff, Maximize2, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { useApp } from "../store/useApp";
import type { BBox, Project } from "../types";

interface Box {
  key: string;
  rowId?: string;
  protectedId?: string;
  elementId?: string;
  num?: string;
  b: BBox;
  kind: "change" | "approx" | "protect" | "empty" | "ocr_high" | "ocr_medium" | "ocr_low";
  label: string;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export default function ArtworkViewer({ project, mode = "review" }: { project: Project; mode?: "review" | "verify" }) {
  const { selectedRowId, focusedProtectedId, focusedElementId, focusTick, selectRow, focusProtected, focusElement } = useApp();
  const [page, setPage] = useState(project.artwork_pages[0]?.n ?? 1);
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const [animate, setAnimate] = useState(false);
  const [showProtected, setShowProtected] = useState(true);
  const [loaded, setLoaded] = useState(false);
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
    if (!el || !el.clientWidth || !el.clientHeight) return; // hidden (e.g. mobile tab): keep last transform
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

  const boxes = useMemo<Box[]>(() => {
    const out: Box[] = [];
    if (mode === "verify") {
      for (const el of project.elements) {
        if (el.text.startsWith("[")) continue;
        let kind: Box["kind"] = "change";
        if (el.method === "ocr" || el.extraction_method === "tesseract") {
          kind = el.confidence_level === "high" ? "ocr_high" : el.confidence_level === "medium" ? "ocr_medium" : "ocr_low";
        } else if (el.method === "vision" || el.extraction_method === "gemini_vision") {
          kind = "approx";
        }
        out.push({
          key: el.id,
          elementId: el.id,
          num: el.id.replace("A", ""),
          b: el.bbox,
          kind,
          label: `${el.id} (${el.extraction_method ?? el.method}): ${el.text.slice(0, 60)}`,
        });
      }
      return out;
    }
    if (showProtected || focusedProtectedId) {
      for (const it of project.protected_items) {
        if (it.status !== "active" || it.kind !== "protect") continue;
        if (!showProtected && it.id !== focusedProtectedId) continue;
        it.locations.forEach((l, li) =>
          l.bboxes.forEach((b, bi) => {
            if (b.x0 === 0 && b.y0 === 0 && b.x1 === 1 && b.y1 === 1) return;
            out.push({ key: `${it.id}-${li}-${bi}`, protectedId: it.id, b, kind: "protect", label: `${it.element} (do not change)` });
          }),
        );
      }
    }
    for (const r of project.rows) {
      if (r.status === "rejected") continue;
      r.locations.forEach((l, li) =>
        l.bboxes.forEach((b, bi) =>
          out.push({
            key: `${r.id}-${li}-${bi}`, rowId: r.id, num: r.id.replace("R", ""), b,
            kind: r.action === "leave_empty" ? "empty" : l.status === "exact" ? "change" : "approx",
            label: `${r.id} ${r.element}: ${l.label}`,
          }),
        ),
      );
    }
    return out;
  }, [project, showProtected, focusedProtectedId]);

  // pan/zoom to the selected row or protected item, switching page if needed
  useEffect(() => {
    if (!focusTick) return;
    const targets = selectedRowId
      ? project.rows.find((r) => r.id === selectedRowId)?.locations.flatMap((l) => l.bboxes) ?? []
      : focusedProtectedId
        ? project.protected_items.find((i) => i.id === focusedProtectedId)?.locations.flatMap((l) => l.bboxes) ?? []
        : focusedElementId
          ? (() => {
              const el = project.elements.find((e) => e.id === focusedElementId);
              return el ? [el.bbox] : [];
            })()
          : [];
    if (!targets.length) return;
    const tp = targets[0].page;
    if (tp !== page) {
      setPage(tp);
      return; // effect re-runs after page change via `page` dep
    }
    const onPage = targets.filter((b) => b.page === page);
    const el = wrap.current;
    if (!el || !onPage.length || !el.clientWidth || !el.clientHeight) return;
    const u = {
      x0: Math.min(...onPage.map((b) => b.x0)), y0: Math.min(...onPage.map((b) => b.y0)),
      x1: Math.max(...onPage.map((b) => b.x1)), y1: Math.max(...onPage.map((b) => b.y1)),
    };
    const bw = Math.max((u.x1 - u.x0) * W, 40);
    const bh = Math.max((u.y1 - u.y0) * H, 30);
    const fs = fitScale();
    const s = clamp(Math.min((el.clientWidth * 0.5) / bw, (el.clientHeight * 0.45) / bh), fs, fs * 5);
    const cx = ((u.x0 + u.x1) / 2) * W;
    const cy = ((u.y0 + u.y1) / 2) * H;
    setAnimate(true);
    setT({ s, x: el.clientWidth / 2 - cx * s, y: el.clientHeight / 2 - cy * s });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTick, page]);

  function onWheel(e: React.WheelEvent) {
    const el = wrap.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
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
    const mx = el.clientWidth / 2;
    const my = el.clientHeight / 2;
    setAnimate(true);
    setT({ s: ns, x: mx - (mx - t.x) * (ns / t.s), y: my - (my - t.y) * (ns / t.s) });
  }

  const stroke = {
    change: "#0E9F9A",
    approx: "#D98C00",
    protect: "#8A93A3",
    empty: "#D64541",
    ocr_high: "#16A34A",
    ocr_medium: "#D98C00",
    ocr_low: "#D64541",
  } as const;
  const fill = {
    change: "rgba(14,159,154,0.12)",
    approx: "rgba(217,140,0,0.14)",
    protect: "rgba(0,0,0,0)",
    empty: "url(#hatch)",
    ocr_high: "rgba(22,163,74,0.12)",
    ocr_medium: "rgba(217,140,0,0.14)",
    ocr_low: "rgba(214,69,65,0.16)",
  } as const;
  const r = 11 / t.s;

  return (
    <div className="card relative flex h-full min-h-[420px] flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-hair px-3 py-2">
        <p className="text-sm font-semibold">Artwork</p>
        {project.artwork_pages.length > 1 && (
          <div className="flex gap-1" role="tablist" aria-label="Pages">
            {project.artwork_pages.map((p) => (
              <button key={p.n} role="tab" aria-selected={p.n === page} onClick={() => setPage(p.n)}
                className={`btn-sm btn border ${p.n === page ? "border-ink bg-ink text-white" : "border-hair bg-white"}`}>
                Page {p.n}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button className="btn-ghost btn-sm" onClick={() => setShowProtected((v) => !v)} aria-pressed={showProtected} title="Toggle protected regions">
            {showProtected ? <Eye size={14} /> : <EyeOff size={14} />} <span className="hidden sm:inline">Protected</span>
          </button>
          <button className="btn-ghost btn-sm" onClick={() => zoom(1 / 1.3)} aria-label="Zoom out"><Minus size={14} /></button>
          <span className="w-12 text-center text-xs tnum text-ink-muted">{Math.round((t.s / (fitScale() || 1)) * 100)}%</span>
          <button className="btn-ghost btn-sm" onClick={() => zoom(1.3)} aria-label="Zoom in"><Plus size={14} /></button>
          <button className="btn-ghost btn-sm" onClick={fit} aria-label="Fit to view"><Maximize2 size={14} /></button>
        </div>
      </div>

      <div
        ref={wrap}
        className="relative flex-1 cursor-grab touch-none overflow-hidden bg-[radial-gradient(circle_at_1px_1px,#e7e1d8_1px,transparent_0)] [background-size:18px_18px] active:cursor-grabbing"
        onWheel={onWheel}
        onPointerDown={(e) => {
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
        aria-label="Artwork viewer. Scroll to zoom, drag to pan."
      >
        {!loaded && <div className="absolute inset-6 animate-pulse rounded-xl bg-hair/50" aria-hidden />}
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{
            width: W, height: H, transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`,
            transition: animate ? "transform 450ms cubic-bezier(.2,.8,.2,1)" : "none",
          }}
        >
          <img
            src={api.pageUrl(project.id, page)}
            alt={`Artwork page ${page}`}
            width={W}
            height={H}
            draggable={false}
            onLoad={() => setLoaded(true)}
            className="block select-none shadow-lift"
          />
          <svg className="absolute inset-0" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden={false} role="group">
            <defs>
              <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="10" height="10" fill="rgba(214,69,65,0.10)" />
                <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(214,69,65,0.55)" strokeWidth="3" />
              </pattern>
            </defs>
            {boxes.filter((b) => b.b.page === page).map((bx) => {
              const sel =
                (bx.rowId && bx.rowId === selectedRowId) ||
                (bx.protectedId && bx.protectedId === focusedProtectedId) ||
                (bx.elementId && bx.elementId === focusedElementId);
              const x = bx.b.x0 * W - 3, y = bx.b.y0 * H - 3, w = (bx.b.x1 - bx.b.x0) * W + 6, h = (bx.b.y1 - bx.b.y0) * H + 6;
              return (
                <g
                  key={`${bx.key}-${sel ? focusTick : 0}`}
                  className={`cursor-pointer ${sel ? "animate-pulsebox" : ""}`}
                  onClick={() => {
                    if (drag.current?.moved) return;
                    if (bx.rowId) selectRow(bx.rowId, false);
                    else if (bx.protectedId) focusProtected(bx.protectedId);
                    else if (bx.elementId) focusElement(bx.elementId, false);
                  }}
                >
                  <title>{bx.label}</title>
                  <rect
                    x={x} y={y} width={w} height={h} rx={4 / t.s}
                    fill={fill[bx.kind]} stroke={stroke[bx.kind]}
                    strokeWidth={sel ? 3.5 : bx.kind === "protect" ? 1.3 : 2}
                    strokeDasharray={bx.kind === "protect" ? "6 4" : bx.kind === "approx" ? "10 4" : undefined}
                    vectorEffect="non-scaling-stroke"
                    opacity={bx.kind === "protect" && !sel ? 0.8 : 1}
                  />
                  {sel && <rect x={x - 4 / t.s} y={y - 4 / t.s} width={w + 8 / t.s} height={h + 8 / t.s} rx={6 / t.s} fill="none" stroke={stroke[bx.kind]} strokeOpacity={0.35} strokeWidth={6} vectorEffect="non-scaling-stroke" />}
                  {bx.num && (
                    <>
                      <circle cx={x} cy={y} r={r} fill={stroke[bx.kind]} stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                      <text x={x} y={y + r * 0.36} textAnchor="middle" fontSize={r * 1.05} fontWeight={700} fill="#fff" fontFamily="Inter, sans-serif">{bx.num}</text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {mode === "verify" ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-hair px-3 py-2 text-[11px] text-ink-soft" aria-label="Legend">
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-teal bg-teal/10" /> Native PDF</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-[#16A34A] bg-[#16A34A]/10" /> OCR High (85–100)</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-amber bg-amber/10" /> OCR Medium (60–84)</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-bad bg-bad/10" /> OCR Low (&lt;60)</span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-hair px-3 py-2 text-[11px] text-ink-soft" aria-label="Legend">
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-teal bg-teal/10" /> Change (exact)</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-dashed border-amber bg-amber/10" /> Approximate</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border border-dashed border-ink-muted" /> Do not change</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-bad bg-[repeating-linear-gradient(45deg,rgba(214,69,65,.5)_0_2px,transparent_2px_5px)]" /> Leave empty</span>
        </div>
      )}
    </div>
  );
}
