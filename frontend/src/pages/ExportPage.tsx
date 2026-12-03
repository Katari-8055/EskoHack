import { ArrowLeft, CheckCircle2, Download, Lock } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import { EmptyState, Skeleton } from "../components/ui";
import { useApp } from "../store/useApp";

export default function ExportPage() {
  const { project, go } = useApp();
  const [previewOk, setPreviewOk] = useState<boolean | null>(null);
  if (!project) return null;

  if (project.state !== "FINALIZED") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <div className="card">
          <EmptyState
            icon={<Lock size={22} />}
            title="Not ready yet"
            body={project.readiness.blockers.join(" · ")}
            action={<button className="btn-primary" onClick={() => go("review")}><ArrowLeft size={16} /> Review</button>}
          />
        </div>
      </div>
    );
  }

  const kept = project.rows.filter((r) => r.status === "accepted" || r.status === "edited");
  const found = kept.filter((r) => r.type === "follow_on").length;

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="flex flex-wrap items-center gap-3">
        <CheckCircle2 size={28} className="text-ok" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold sm:text-3xl">Brief ready</h1>
          <p className="text-sm text-ink-muted tnum">{kept.length} changes · {found} found by PackPilot</p>
        </div>
        <button className="btn-ghost" onClick={() => go("review")}><ArrowLeft size={16} /> Review</button>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <a href={api.exportUrl(project.id, "pdf")} download className="btn-teal px-6 py-3 text-[15px]">
          <Download size={18} /> Download PDF
        </a>
        <a href={api.exportUrl(project.id, "annotated.png")} download className="btn-ghost" title="Artwork with numbered boxes">
          <Download size={15} /> Artwork PNG
        </a>
        <a href={api.exportUrl(project.id, "json")} download className="btn-ghost" title="For other tools">
          <Download size={15} /> JSON
        </a>
      </div>
      <p className="mt-2 text-xs text-ink-muted">Draft · needs designer and regulatory review</p>

      <div className="card mt-6 overflow-hidden p-3">
        {previewOk === null && <Skeleton className="aspect-[1.41] w-full" />}
        {previewOk === false && <p className="p-6 text-sm text-bad">No preview. The download still works.</p>}
        <img
          src={api.exportUrl(project.id, "preview.png")}
          alt="Brief PDF, page 1"
          className={`w-full rounded-lg border border-hair ${previewOk ? "" : "hidden"}`}
          onLoad={() => setPreviewOk(true)}
          onError={() => setPreviewOk(false)}
        />
      </div>
    </div>
  );
}
