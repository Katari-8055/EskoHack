import { animate, motion } from "framer-motion";
import { ArrowLeft, Download, FileJson, FileText, ImageIcon, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { EmptyState, PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store/useApp";

function CountUp({ to }: { to: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const c = animate(0, to, { duration: 0.9, ease: "easeOut", onUpdate: (x) => setV(Math.round(x)) });
    return () => c.stop();
  }, [to]);
  return <span className="tnum">{v}</span>;
}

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
            title="The revision brief isn't generated yet"
            body={`Review every change first, then click "Generate revision brief". Still open: ${project.readiness.blockers.join(" · ")}`}
            action={<button className="btn-primary" onClick={() => go("review")}><ArrowLeft size={16} /> Back to review</button>}
          />
        </div>
      </div>
    );
  }

  const kept = project.rows.filter((r) => r.status === "accepted" || r.status === "edited");
  const stats = [
    { n: kept.length, label: "changes in the brief" },
    { n: kept.filter((r) => r.type === "follow_on").length, label: "follow-ons you didn't have to spot" },
    { n: project.questions.length + project.conflicts.length, label: "questions & conflicts settled" },
    { n: project.protected_items.filter((i) => i.status === "active").length, label: "items protected" },
  ];
  const downloads = [
    { kind: "pdf" as const, label: "Brief PDF", sub: "Table, Do NOT change list, annotated artwork, Q&A", icon: <FileText size={18} /> },
    { kind: "annotated.png" as const, label: "Annotated artwork", sub: "Numbered callouts matching the rows", icon: <ImageIcon size={18} /> },
    { kind: "json" as const, label: "Brief JSON", sub: "For handoff tools and audit", icon: <FileJson size={18} /> },
  ];

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <PageHeader
        eyebrow="Step 5 of 5 · Revision brief"
        title="Your brief is ready for the agency"
        sub={`Finalized ${project.finalized_at ? new Date(project.finalized_at).toLocaleString() : ""}. Draft brief: it still needs designer and regulatory review.`}
        right={<button className="btn-ghost" onClick={() => go("review")}><ArrowLeft size={16} /> Back to review</button>}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map((s, i) => (
          <motion.div key={s.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className="card p-4">
            <p className="font-display text-4xl font-semibold text-teal"><CountUp to={s.n} /></p>
            <p className="mt-1 text-xs text-ink-muted">{s.label}</p>
          </motion.div>
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="card overflow-hidden p-3">
          <p className="label mb-2 px-1">PDF preview, page 1</p>
          {previewOk === null && <Skeleton className="aspect-[1.41] w-full" />}
          {previewOk === false && <p className="p-6 text-sm text-bad">Preview couldn't be generated. The download may still work.</p>}
          <img
            src={api.exportUrl(project.id, "preview.png")}
            alt="First page of the brief PDF"
            className={`w-full rounded-lg border border-hair ${previewOk ? "" : "hidden"}`}
            onLoad={() => setPreviewOk(true)}
            onError={() => setPreviewOk(false)}
          />
        </div>
        <div className="space-y-3">
          <div className="card p-4">
            <p className="label mb-2">Inside the PDF</p>
            <ol className="space-y-1.5 text-sm">
              {[
                ["Brief table", `${kept.length} accepted or edited rows, in the six agreed columns`],
                ["Do NOT change", "Everything the designer must leave exactly as printed"],
                ["Annotated artwork", "Numbered callouts matching each row"],
                ["Questions and conflicts", "Every answer and resolution, for the audit trail"],
              ].map(([t, s], i) => (
                <li key={t} className="flex gap-2.5">
                  <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-teal-50 text-[11px] font-bold text-teal-700 tnum">{i + 1}</span>
                  <span><span className="font-semibold">{t}</span> <span className="text-ink-muted">· {s}</span></span>
                </li>
              ))}
            </ol>
          </div>
          {downloads.map((d) => (
            <a key={d.kind} href={api.exportUrl(project.id, d.kind)} download className="card flex items-center gap-4 p-4 transition hover:-translate-y-0.5 hover:shadow-lift">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-teal-50 text-teal">{d.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{d.label}</span>
                <span className="block text-xs text-ink-muted">{d.sub}</span>
              </span>
              <Download size={18} className="text-ink-muted" />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
