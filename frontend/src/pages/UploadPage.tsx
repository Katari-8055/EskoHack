import { ArrowRight, CheckCircle2, FileText, PlayCircle, UploadCloud, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { Spinner } from "../components/ui";
import { useApp } from "../store/useApp";

const OK_EXT = [".pdf", ".png", ".jpg", ".jpeg"];

export default function UploadPage() {
  const { config, go, toast, setProject } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [thumb, setThumb] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<"analyse" | "demo" | null>(null);
  const [errors, setErrors] = useState<{ file?: string; email?: string; form?: string }>({});
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setThumb(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const maxMb = config?.limits.max_mb ?? 20;
  function pick(f: File | undefined | null) {
    if (!f) return;
    const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
    if (!OK_EXT.includes(ext)) return setErrors((e) => ({ ...e, file: "PDF, PNG or JPG only" }));
    if (f.size > maxMb * 1024 * 1024) return setErrors((e) => ({ ...e, file: `Max ${maxMb} MB` }));
    setErrors((e) => ({ ...e, file: undefined, form: undefined }));
    setFile(f);
  }

  async function analyse() {
    const errs: typeof errors = {};
    if (!file) errs.file = "Add the artwork";
    if (!email.trim()) errs.email = "Paste the email";
    setErrors(errs);
    if (errs.file || errs.email) return;
    setBusy("analyse");
    try {
      const { project_id } = await api.create(file!, email);
      await api.analyze(project_id);
      setProject(await api.get(project_id));
      go("analysis", project_id);
    } catch (e) {
      setErrors({ form: (e as Error).message });
      toast({ kind: "error", title: "Upload failed", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function demo() {
    setBusy("demo");
    try {
      const { project_id } = await api.demo();
      setProject(await api.get(project_id));
      go("analysis", project_id);
    } catch (e) {
      toast({ kind: "error", title: "Demo unavailable", body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const aiTip = config
    ? config.llm_available ? `AI on (${config.model})` : `AI off: ${config.llm_reason ?? "rules only"}`
    : "Connecting…";

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-12 sm:pt-16">
      <h1 className="text-[34px] font-semibold leading-tight sm:text-[42px]">
        Email + artwork → <span className="text-teal">designer brief</span>
      </h1>
      <p className="mt-2 text-[15px] text-ink-muted">See every change on the pack. Approve. Send.</p>

      <section className="card mt-8 overflow-hidden shadow-lift" aria-label="Start">
        <div className="grid lg:grid-cols-2">
          {/* artwork */}
          <div className="border-b border-hair p-5 lg:border-b-0 lg:border-r">
            <h2 className="mb-3 flex items-center gap-2 font-semibold">
              Artwork {file && <CheckCircle2 size={16} className="text-ok" aria-label="added" />}
            </h2>
            <div
              role="button"
              tabIndex={0}
              aria-label="Upload artwork"
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                pick(e.dataTransfer.files?.[0]);
              }}
              className={`group flex min-h-[220px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed transition
                ${drag ? "border-teal bg-teal-50" : errors.file ? "border-bad/50 bg-bad-50/40" : "border-hair bg-canvas hover:border-teal/60 hover:bg-teal-50/40"}`}
            >
              <input ref={input} type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                onChange={(e) => pick(e.target.files?.[0])} />
              {file ? (
                <div className="flex w-full items-center gap-4 p-5">
                  <div className="grid h-28 w-24 shrink-0 place-items-center overflow-hidden rounded-xl border border-hair bg-white">
                    {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" /> : <FileText size={32} className="text-teal" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold" title={file.name}>{file.name}</p>
                    <p className="text-xs text-ink-muted tnum">{(file.size / 1024 / 1024).toFixed(1)} MB</p>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); setFile(null); }}
                    className="self-start rounded-lg p-1.5 text-ink-muted hover:bg-white hover:text-ink" aria-label="Remove file">
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <>
                  <UploadCloud size={30} className="text-teal" />
                  <p className="mt-3 font-semibold">Drop PDF, PNG or JPG</p>
                  <p className="text-xs text-ink-muted">or click</p>
                </>
              )}
            </div>
            {errors.file && <p className="mt-2 text-xs font-medium text-bad" role="alert">{errors.file}</p>}
          </div>

          {/* email */}
          <div className="flex flex-col p-5">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="flex items-center gap-2 font-semibold">
                Email {email.trim() && <CheckCircle2 size={16} className="text-ok" aria-label="added" />}
              </h2>
              <button className="ml-auto text-xs font-semibold text-teal-700 hover:underline" disabled={!config}
                onClick={() => { setEmail(config?.sample_email ?? ""); setErrors((e) => ({ ...e, email: undefined })); }}>
                Use sample
              </button>
            </div>
            <label htmlFor="email" className="sr-only">Product-team email</label>
            <textarea
              id="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (e.target.value.trim()) setErrors((x) => ({ ...x, email: undefined }));
              }}
              placeholder="Paste the product-team email"
              className={`input min-h-[220px] flex-1 resize-y bg-canvas/50 leading-relaxed ${errors.email ? "border-bad/50" : ""}`}
              aria-invalid={!!errors.email}
            />
            {errors.email && <p className="mt-2 text-xs font-medium text-bad" role="alert">{errors.email}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-hair bg-canvas/60 px-5 py-4">
          <button className="btn-primary px-6 py-3 text-[15px]" onClick={analyse} disabled={busy !== null}>
            {busy === "analyse" ? <Spinner /> : <ArrowRight size={18} />} Analyse
          </button>
          <button className="btn-ghost px-5 py-3" onClick={demo} disabled={busy !== null || config?.demo_fixture === false}>
            {busy === "demo" ? <Spinner /> : <PlayCircle size={18} className="text-coral" />} Try demo
          </button>
          <span className="ml-auto flex items-center gap-1.5 text-xs text-ink-muted" title={aiTip}>
            <span className={`h-2 w-2 rounded-full ${config?.llm_available ? "bg-ok" : "bg-amber"}`} aria-hidden />
            {config?.llm_available ? "AI on" : "AI off"}
          </span>
        </div>
        {errors.form && <p className="border-t border-bad/20 bg-bad-50 px-5 py-3 text-sm text-bad-700" role="alert">{errors.form}</p>}
      </section>
    </div>
  );
}
