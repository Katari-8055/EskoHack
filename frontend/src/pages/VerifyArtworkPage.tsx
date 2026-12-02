import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  Eye,
  FileText,
  Pencil,
  RotateCcw,
  ScanText,
  ShieldAlert,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../api/client";
import ArtworkViewer from "../components/ArtworkViewer";
import { PageHeader, Spinner } from "../components/ui";
import { useApp } from "../store/useApp";
import type { ArtworkElement } from "../types";

type Filter = "all" | "needs_review" | "ocr" | "native" | "corrected";

function methodLabel(el: ArtworkElement): string {
  if (el.extraction_method) return el.extraction_method;
  if (el.method === "ocr") return "tesseract";
  if (el.method === "vision") return "gemini_vision";
  if (el.method === "raster") return "raster";
  return "native_pdf";
}

function OcrConfidenceBadge({ el }: { el: ArtworkElement }) {
  const m = methodLabel(el);
  if (m === "native_pdf") {
    return (
      <span className="chip bg-teal-50 text-teal-700 border-teal/20" title="Extracted deterministically from PDF text layer">
        <FileText size={11} />
        Native PDF
      </span>
    );
  }
  if (m === "gemini_vision") {
    return (
      <span className="chip bg-amber-50 text-amber-700 border-amber/30" title="Estimated by Gemini Vision (approximate)">
        <Eye size={11} />
        Vision (approx.)
      </span>
    );
  }
  const conf = el.ocr_confidence;
  const lvl = el.confidence_level;
  if (conf == null || !lvl) {
    return (
      <span className="chip bg-bad-50 text-bad-700 border-bad/20" title="OCR confidence unavailable; verify manually">
        <AlertTriangle size={11} />
        OCR · N/A
      </span>
    );
  }
  const cls =
    lvl === "high"
      ? "bg-ok-50 text-ok-700 border-ok/20"
      : lvl === "medium"
        ? "bg-amber-50 text-amber-700 border-amber/30"
        : "bg-bad-50 text-bad-700 border-bad/20";
  const label = lvl === "high" ? "High" : lvl === "medium" ? "Medium" : "Low";
  return (
    <span className={`chip ${cls} tnum`} title={`Tesseract OCR confidence: ${conf}% (${label})`}>
      <ScanText size={11} />
      {label} · {conf.toFixed(0)}%
    </span>
  );
}

function VerificationBadge({ el }: { el: ArtworkElement }) {
  const status = el.verification_status ?? "unverified";
  if (status === "corrected") {
    return (
      <span className="chip bg-teal-50 text-teal-700 border-teal/20">
        <Pencil size={11} />
        Corrected
      </span>
    );
  }
  if (status === "verified") {
    return (
      <span className="chip bg-ok-50 text-ok-700 border-ok/20">
        <CheckCircle2 size={11} />
        Verified
      </span>
    );
  }
  return (
    <span className="chip bg-canvas text-ink-muted border-hair">
      Unverified
    </span>
  );
}

export default function VerifyArtworkPage() {
  const { project, setProject, toast, focusedElementId, focusElement, go } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [continuing, setContinuing] = useState(false);

  const textElements = useMemo(
    () => (project?.elements ?? []).filter((e) => e.text && !e.text.startsWith("[")),
    [project?.elements],
  );

  const summary = project?.extraction_summary;

  const filtered = useMemo(() => {
    return textElements.filter((e) => {
      if (filter === "needs_review") return e.needs_verification || e.confidence_level === "low";
      if (filter === "ocr") return e.method === "ocr" || e.extraction_method === "tesseract";
      if (filter === "native") return e.method === "native" || e.extraction_method === "native_pdf";
      if (filter === "corrected") return e.verification_status === "corrected";
      return true;
    });
  }, [textElements, filter]);

  if (!project) return null;

  const isPausedForVerify = project.state === "VERIFY_ARTWORK";
  const unverifiedLow = summary?.unverified_low_confidence_elements ?? 0;

  async function saveEdit(el: ArtworkElement) {
    const trimmed = draft.trim();
    if (!trimmed) {
      toast({ kind: "error", title: "Text cannot be empty" });
      return;
    }
    setSavingId(el.id);
    try {
      const res = await api.patchElement(project!.id, el.id, { text: trimmed });
      const cur = useApp.getState().project!;
      setProject({
        ...cur,
        elements: cur.elements.map((item) => (item.id === el.id ? res.element : item)),
        extraction_summary: res.extraction_summary ?? cur.extraction_summary,
      });
      setEditingId(null);
      toast({ kind: "success", title: `${el.id} updated`, body: "Correction saved for downstream analysis." });
    } catch (e) {
      toast({ kind: "error", title: `Couldn't save ${el.id}`, body: (e as Error).message });
    } finally {
      setSavingId(null);
    }
  }

  async function markVerified(el: ArtworkElement) {
    setSavingId(el.id);
    try {
      const res = await api.patchElement(project!.id, el.id, { verification_status: "verified" });
      const cur = useApp.getState().project!;
      setProject({
        ...cur,
        elements: cur.elements.map((item) => (item.id === el.id ? res.element : item)),
        extraction_summary: res.extraction_summary ?? cur.extraction_summary,
      });
    } catch (e) {
      toast({ kind: "error", title: `Couldn't verify ${el.id}`, body: (e as Error).message });
    } finally {
      setSavingId(null);
    }
  }

  async function handleContinue() {
    if (project!.demo) {
      go("understand");
      return;
    }
    setContinuing(true);
    try {
      await api.continueAnalysis(project!.id);
      const cur = useApp.getState().project!;
      setProject({ ...cur, state: "ANALYZING" });
      go("analysis");
    } catch (e) {
      toast({ kind: "error", title: "Couldn't continue analysis", body: (e as Error).message });
      setContinuing(false);
    }
  }

  const counts = {
    all: textElements.length,
    needs_review: textElements.filter((e) => e.needs_verification || e.confidence_level === "low").length,
    ocr: textElements.filter((e) => e.method === "ocr" || e.extraction_method === "tesseract").length,
    native: textElements.filter((e) => e.method === "native" || e.extraction_method === "native_pdf").length,
    corrected: textElements.filter((e) => e.verification_status === "corrected").length,
  };

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-6">
      <PageHeader
        eyebrow="Artwork Extraction & Verification"
        title="Inspect & verify extracted artwork text"
        sub="Review extracted text, OCR confidence scores, and bounding boxes. Any manual corrections are used by all downstream change detection, conflict detection, and brief generation."
        right={
          <div className="flex flex-wrap items-center gap-2">
            {!isPausedForVerify && !project.demo && (
              <button className="btn-ghost" onClick={() => go("understand")}>
                Skip to Understand
              </button>
            )}
            <button className="btn-primary" disabled={continuing} onClick={() => void handleContinue()}>
              {continuing ? (
                <>
                  <Spinner size={15} /> Starting…
                </>
              ) : isPausedForVerify ? (
                <>
                  Continue analysis <ArrowRight size={16} />
                </>
              ) : (
                <>
                  <RotateCcw size={15} /> Re-run analysis with edits
                </>
              )}
            </button>
          </div>
        }
      />

      {/* Summary bar */}
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="card px-4 py-3">
          <p className="label">Total elements</p>
          <p className="mt-0.5 font-display text-2xl font-semibold tnum">{summary?.total_elements ?? textElements.length}</p>
        </div>
        <div className="card px-4 py-3">
          <p className="label">Native PDF</p>
          <p className="mt-0.5 font-display text-2xl font-semibold text-teal tnum">{summary?.native_pdf_elements ?? counts.native}</p>
        </div>
        <div className="card px-4 py-3">
          <p className="label">Tesseract OCR</p>
          <p className="mt-0.5 font-display text-2xl font-semibold tnum">{summary?.ocr_elements ?? counts.ocr}</p>
        </div>
        <div className="card px-4 py-3">
          <p className="label">Low confidence</p>
          <p className={`mt-0.5 font-display text-2xl font-semibold tnum ${unverifiedLow > 0 ? "text-bad" : "text-ok"}`}>
            {summary?.low_confidence_elements ?? counts.needs_review}
            {unverifiedLow > 0 && <span className="ml-1.5 text-xs font-normal text-bad">({unverifiedLow} unverified)</span>}
          </p>
        </div>
        <div className="card px-4 py-3">
          <p className="label">Tesseract status</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm font-medium">
            <Cpu size={14} className={summary?.tesseract_available ? "text-ok" : "text-amber"} />
            {summary?.tesseract_available ? "Available" : "Unavailable"}
          </p>
          {summary?.tesseract_error && <p className="mt-0.5 truncate text-[11px] text-ink-muted" title={summary.tesseract_error}>{summary.tesseract_error}</p>}
        </div>
      </div>

      {unverifiedLow > 0 && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-bad/30 bg-bad-50 px-4 py-3 text-sm text-bad-700" role="alert">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">{unverifiedLow} low-confidence OCR element(s) need verification</p>
            <p className="text-xs opacity-90">
              Review red-badged items below, correct any OCR misreads, or mark them verified before continuing. Unverified low-confidence items will remain flagged in the brief.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.05fr_1fr] lg:items-start">
        {/* Artwork Preview */}
        <div className="lg:sticky lg:top-[84px] lg:h-[calc(100vh-110px)]">
          <ArtworkViewer project={project} mode="verify" />
        </div>

        {/* Extracted Elements List */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `All (${counts.all})`],
                ["needs_review", `Needs review (${counts.needs_review})`],
                ["ocr", `OCR (${counts.ocr})`],
                ["native", `Native PDF (${counts.native})`],
                ["corrected", `Corrected (${counts.corrected})`],
              ] as [Filter, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`btn-sm btn border ${filter === k ? "border-ink bg-ink text-white" : "border-hair bg-white text-ink-soft"}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            {filtered.map((el) => {
              const selected = focusedElementId === el.id;
              const isEditing = editingId === el.id;
              const isSaving = savingId === el.id;
              const xPct = Math.round(el.bbox.x0 * 100);
              const yPct = Math.round(el.bbox.y0 * 100);

              return (
                <article
                  key={el.id}
                  onClick={() => focusElement(el.id)}
                  className={`card cursor-pointer p-4 transition ${
                    selected ? "ring-2 ring-teal shadow-lift" : "hover:border-ink/20"
                  } ${el.needs_verification && el.verification_status === "unverified" ? "border-bad/40" : ""}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="chip bg-ink text-white tnum">{el.id}</span>
                    <span className="chip bg-canvas border-hair text-ink-soft capitalize">{el.role.replace("_", " ")}</span>
                    {el.panel !== "unknown" && (
                      <span className="chip bg-canvas border-hair text-ink-muted capitalize">{el.panel} panel</span>
                    )}
                    <OcrConfidenceBadge el={el} />
                    <VerificationBadge el={el} />
                    <span className="ml-auto text-[11px] text-ink-muted tnum">
                      Page {el.bbox.page} · ({xPct}%, {yPct}%)
                    </span>
                  </div>

                  {isEditing ? (
                    <div className="mt-3 space-y-2" onClick={(e) => e.stopPropagation()}>
                      <textarea
                        rows={3}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        className="w-full rounded-xl border border-teal bg-white p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal/30"
                        aria-label={`Edit text for ${el.id}`}
                      />
                      <div className="flex items-center gap-2">
                        <button
                          className="btn-primary btn-sm"
                          disabled={isSaving}
                          onClick={() => void saveEdit(el)}
                        >
                          {isSaving ? <Spinner size={13} /> : <Check size={13} />} Save correction
                        </button>
                        <button
                          className="btn-ghost btn-sm"
                          disabled={isSaving}
                          onClick={() => setEditingId(null)}
                        >
                          <X size={13} /> Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="mt-2.5 whitespace-pre-wrap break-words text-sm font-medium text-ink">{el.text}</p>
                      {el.original_text && el.original_text !== el.text && (
                        <p className="mt-1.5 text-xs text-ink-muted">
                          <span className="font-semibold">Original OCR:</span> {el.original_text}
                        </p>
                      )}
                      {!project.demo && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hair pt-2.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            className="btn-ghost btn-sm"
                            onClick={() => {
                              setEditingId(el.id);
                              setDraft(el.text);
                              focusElement(el.id);
                            }}
                          >
                            <Pencil size={12} /> Edit text
                          </button>
                          {el.verification_status !== "verified" && el.verification_status !== "corrected" && (
                            <button
                              className="btn-ghost btn-sm text-ok-700 hover:bg-ok-50"
                              disabled={isSaving}
                              onClick={() => void markVerified(el)}
                            >
                              {isSaving ? <Spinner size={12} /> : <CheckCircle2 size={12} />} Mark verified
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })}
            {filtered.length === 0 && (
              <div className="card p-6 text-center text-sm text-ink-muted">
                No extracted elements match this filter.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
