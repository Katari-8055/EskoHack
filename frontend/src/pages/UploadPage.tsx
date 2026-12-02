import { motion } from "framer-motion";
import {
  ArrowRight, CheckCircle2, FileSearch, FileText, GitCompareArrows, ListChecks, Mail, MapPin,
  MessageCircleQuestion, PlayCircle, ShieldCheck, Sparkles, UploadCloud, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { LegendExplainer } from "../components/Legend";
import { Spinner } from "../components/ui";
import { useApp } from "../store/useApp";

const OK_EXT = [".pdf", ".png", ".jpg", ".jpeg"];

const PROMISES = [
  { icon: <Sparkles size={16} />, title: "Finds what the email forgot", body: "Oz equivalents, servings, claims and nutrition that follow from each change." },
  { icon: <MessageCircleQuestion size={16} />, title: "Asks instead of guessing", body: "Missing facts and email-vs-artwork conflicts come back to you as questions." },
  { icon: <MapPin size={16} />, title: "Every change pinned to the art", body: "Exact boxes from the file itself, with plain-English locations." },
];

const STEPS = [
  { icon: <UploadCloud size={18} />, title: "Upload", body: "The current artwork and the product-team email." },
  { icon: <FileSearch size={18} />, title: "Understand changes", body: "What the email asks for, and what else it affects." },
  { icon: <MessageCircleQuestion size={18} />, title: "Answer questions", body: "Fill in missing facts and settle conflicts." },
  { icon: <GitCompareArrows size={18} />, title: "Review & approve", body: "Check each change on the artwork; approve, edit or reject." },
  { icon: <ListChecks size={18} />, title: "Revision brief", body: "Download the PDF for your design agency." },
]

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
    if (!OK_EXT.includes(ext)) return setErrors((e) => ({ ...e, file: "Use a PDF, PNG or JPG file." }));
    if (f.size > maxMb * 1024 * 1024) return setErrors((e) => ({ ...e, file: `File is over ${maxMb} MB.` }));
    setErrors((e) => ({ ...e, file: undefined, form: undefined }));
    setFile(f);
  }

  async function analyse() {
    const errs: typeof errors = {};
    if (!file) errs.file = "Add the current artwork file.";
    if (!email.trim()) errs.email = "Paste the product-team email (or use the sample).";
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

  const ready = !!file && !!email.trim();
  const words = email.trim() ? email.trim().split(/\s+/).length : 0;

  return (
    <div className="relative">

      <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-10 sm:pt-16">
        {/* hero: what this is, in one line, then straight to the action */}
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="max-w-3xl">
          <h1 className="text-[36px] font-semibold leading-[1.05] sm:text-[46px]">
            From a product email to a <span className="text-teal">designer-ready</span> brief.
          </h1>
          <p className="mt-3 max-w-2xl text-[15.5px] leading-relaxed text-ink-muted">
            Add the current artwork and paste the email. PackPilot shows exactly what to change, where it is on the pack, and what to
            leave alone, then turns it into a brief for your design agency.
          </p>
        </motion.div>
        <ul className="mt-5 grid gap-3 sm:grid-cols-3">
          {PROMISES.map((p) => (
            <li key={p.title} className="flex items-start gap-2.5">
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white text-teal ring-1 ring-hair">{p.icon}</span>
              <span>
                <span className="block text-sm font-semibold">{p.title}</span>
                <span className="block text-[13px] text-ink-muted">{p.body}</span>
              </span>
            </li>
          ))}
        </ul>

        {/* composer */}
        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="card mt-6 overflow-hidden shadow-lift"
          aria-label="Start a brief"
        >
          <div className="grid lg:grid-cols-2">
            {/* artwork */}
            <div className="border-b border-hair p-5 lg:border-b-0 lg:border-r">
              <div className="mb-3 flex items-center gap-2">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-ink text-[11px] font-bold text-white">1</span>
                <h2 className="font-semibold">Current artwork</h2>
                {file && <CheckCircle2 size={16} className="text-ok" aria-label="added" />}
              </div>
              <div
                role="button"
                tabIndex={0}
                aria-label="Upload artwork: drop a file or press Enter to browse"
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
                className={`group relative flex min-h-[200px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed transition
                  ${drag ? "scale-[1.01] border-teal bg-teal-50" : errors.file ? "border-bad/50 bg-bad-50/40" : "border-hair bg-canvas hover:border-teal/60 hover:bg-teal-50/40"}`}
              >
                <input
                  ref={input}
                  type="file"
                  className="hidden"
                  accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                  onChange={(e) => pick(e.target.files?.[0])}
                />
                {file ? (
                  <div className="flex w-full items-center gap-4 p-5">
                    <div className="grid h-32 w-28 shrink-0 place-items-center overflow-hidden rounded-xl border border-hair bg-white shadow-soft">
                      {thumb ? <img src={thumb} alt="Artwork preview" className="h-full w-full object-cover" /> : <FileText size={36} className="text-teal" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{file.name}</p>
                      <p className="text-xs text-ink-muted tnum">{(file.size / 1024 / 1024).toFixed(2)} MB · {file.type || "file"}</p>
                      <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-muted">
                        <ShieldCheck size={13} className="text-teal" /> Stored read-only. PackPilot never edits it.
                      </p>
                      <p className="mt-1 text-xs font-medium text-teal-700">Click to replace</p>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setFile(null);
                      }}
                      className="self-start rounded-lg p-1.5 text-ink-muted hover:bg-white hover:text-ink"
                      aria-label="Remove file"
                    >
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="grid h-14 w-14 place-items-center rounded-2xl bg-white text-teal shadow-soft ring-1 ring-hair transition group-hover:-translate-y-0.5">
                      <UploadCloud size={26} />
                    </span>
                    <p className="mt-4 font-semibold">Drop the artwork here</p>
                    <p className="mt-1 text-xs text-ink-muted">or click to browse</p>
                    <div className="mt-4 flex gap-1.5">
                      {["PDF", "PNG", "JPG"].map((t) => (
                        <span key={t} className="chip border-hair bg-white text-ink-soft">{t}</span>
                      ))}
                      <span className="chip border-hair bg-white text-ink-muted">≤ {maxMb} MB</span>
                    </div>
                  </>
                )}
              </div>
              {errors.file && <p className="mt-2 text-xs font-medium text-bad" role="alert">{errors.file}</p>}
            </div>

            {/* email */}
            <div className="flex flex-col p-5">
              <div className="mb-3 flex items-center gap-2">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-ink text-[11px] font-bold text-white">2</span>
                <h2 className="font-semibold">Product-team email</h2>
                {email.trim() && <CheckCircle2 size={16} className="text-ok" aria-label="added" />}
                <button
                  className="btn-ghost btn-sm ml-auto"
                  onClick={() => {
                    setEmail(config?.sample_email ?? "");
                    setErrors((e) => ({ ...e, email: undefined }));
                  }}
                  disabled={!config}
                >
                  <Mail size={12} /> Use sample email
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
                placeholder={"Paste the email exactly as you received it.\n\ne.g. “Hi team, we are moving Berry Crunch from 480 g to 600 g…”"}
                className={`input min-h-[200px] flex-1 resize-y bg-canvas/50 leading-relaxed ${errors.email ? "border-bad/50" : ""}`}
                aria-invalid={!!errors.email}
              />
              <div className="mt-1.5 flex justify-between text-[11px] text-ink-muted">
                {errors.email ? <p className="font-medium text-bad" role="alert">{errors.email}</p> : <span>Quotes are kept word for word.</span>}
                <span className="tnum">{words} words</span>
              </div>
            </div>
          </div>

          {/* action bar */}
          <div className="flex flex-wrap items-center gap-3 border-t border-hair bg-canvas/60 px-5 py-4">
            <button className="btn-primary px-6 py-3 text-[15px] shadow-soft" onClick={analyse} disabled={busy !== null}>
              {busy === "analyse" ? <Spinner /> : <ArrowRight size={18} />}
              {ready ? "Analyse artwork & email" : "Analyse"}
            </button>
            <button className="btn-ghost px-5 py-3" onClick={demo} disabled={busy !== null || config?.demo_fixture === false}>
              {busy === "demo" ? <Spinner /> : <PlayCircle size={18} className="text-coral" />}
              Try full demo
            </button>
            <p className="ml-auto flex items-center gap-1.5 text-xs text-ink-muted">
              <span className={`h-2 w-2 rounded-full ${config?.llm_available ? "bg-ok" : "bg-amber"}`} aria-hidden />
              {config
                ? config.llm_available
                  ? `Gemini ${config.model} · PDF text${config.tesseract ? " · OCR" : ""}`
                  : `Rule-based mode${config.tesseract ? " · OCR" : ""}`
                : "Connecting…"}
            </p>
          </div>
          {errors.form && (
            <p className="border-t border-bad/20 bg-bad-50 px-5 py-3 text-sm text-bad-700" role="alert">{errors.form}</p>
          )}
        </motion.section>

        {/* how to read the results: the real colour system, explained once */}
        <section className="card mt-10 p-5" aria-labelledby="legend-h">
          <h2 id="legend-h" className="font-semibold">How to read the results</h2>
          <p className="mb-4 mt-0.5 text-sm text-ink-muted">Every change is boxed on your artwork and listed in the same colour. The same colours are used in the PDF brief.</p>
          <LegendExplainer />
        </section>

        {/* how it works */}
        <section className="mt-14" aria-labelledby="how">
          <h2 id="how" className="label mb-4">How it works · 5 steps</h2>
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {STEPS.map((s, i) => (
              <motion.li
                key={s.title}
                initial={{ opacity: 0, y: 10 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.06 }}
                className="card card-hover relative p-4"
              >
                <span className="absolute right-4 top-4 font-display text-3xl font-semibold text-hair tnum">{i + 1}</span>
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-teal-50 text-teal">{s.icon}</span>
                <p className="mt-3 font-semibold">{s.title}</p>
                <p className="mt-0.5 text-sm text-ink-muted">{s.body}</p>
              </motion.li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
