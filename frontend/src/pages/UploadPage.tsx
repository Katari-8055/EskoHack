import { motion } from "framer-motion";
import {
  ArrowRight, Ban, CheckCircle2, FileSearch, FileText, GitCompareArrows, ListChecks, Mail, MapPin,
  MessageCircleQuestion, PlayCircle, ShieldCheck, Sparkles, UploadCloud, Wand2, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { Spinner } from "../components/ui";
import { useApp } from "../store/useApp";

const OK_EXT = [".pdf", ".png", ".jpg", ".jpeg"];

const PROMISES = [
  { icon: <Sparkles size={16} />, title: "Finds what the email forgot", body: "Oz equivalents, servings, claims and nutrition that follow from each change." },
  { icon: <MessageCircleQuestion size={16} />, title: "Asks instead of guessing", body: "Missing facts and email-vs-artwork conflicts come back to you as questions." },
  { icon: <MapPin size={16} />, title: "Every change pinned to the art", body: "Exact boxes from the file itself, with plain-English locations." },
];

const STEPS = [
  { icon: <FileSearch size={18} />, title: "Read", body: "Splits the email and reads every word on the artwork." },
  { icon: <GitCompareArrows size={18} />, title: "Cross-check", body: "Locates each change and scans for knock-on effects." },
  { icon: <MessageCircleQuestion size={18} />, title: "Ask", body: "Raises conflicts and missing info, never silently decides." },
  { icon: <ListChecks size={18} />, title: "Brief", body: "You accept, edit or reject each row, then export the PDF." },
];

/** Decorative preview of the output: a mini artwork with callouts plus brief rows. */
function BriefPreview() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16, rotate: 1.5 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ delay: 0.15, duration: 0.6, ease: "easeOut" }}
      className="relative"
      aria-hidden
    >
      <div className="absolute -inset-4 rounded-[28px] bg-gradient-to-br from-teal/20 via-transparent to-coral/20 blur-2xl" />
      <div className="relative card overflow-hidden shadow-lift">
        <div className="flex items-center gap-1.5 border-b border-hair bg-canvas/70 px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-coral/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-teal/70" />
          <span className="ml-3 text-[11px] font-semibold text-ink-muted">Revision brief · Berry Crunch</span>
        </div>
        <div className="grid grid-cols-[150px_1fr] gap-4 p-4">
          {/* mini artwork */}
          <div className="relative h-[190px] rounded-xl border border-hair bg-[#FFF6E8] p-3">
            <div className="mx-auto h-2.5 w-20 rounded bg-ink/80" />
            <div className="mx-auto mt-1 h-1.5 w-10 rounded bg-ink/30" />
            <div className="mx-auto mt-4 h-10 w-16 rounded-full bg-teal/70" />
            <div className="mx-auto mt-3 h-2.5 w-16 rounded bg-coral/80" />
            <motion.div
              className="absolute left-4 right-4 top-[118px] h-4 rounded border-2 border-teal bg-teal/10"
              animate={{ opacity: [1, 0.45, 1] }}
              transition={{ repeat: Infinity, duration: 2.2 }}
            />
            <span className="absolute left-2 top-[110px] grid h-4 w-4 place-items-center rounded-full bg-teal text-[9px] font-bold text-white">4</span>
            <div className="absolute bottom-3 left-3 h-4 w-10 rounded border-2 border-teal bg-teal/10" />
            <span className="absolute bottom-6 left-1 grid h-4 w-4 place-items-center rounded-full bg-teal text-[9px] font-bold text-white">1</span>
            <div className="absolute bottom-3 right-3 h-7 w-12 rounded border-2 border-bad bg-[repeating-linear-gradient(45deg,rgba(214,69,65,.45)_0_2px,transparent_2px_5px)]" />
          </div>
          {/* rows */}
          <div className="space-y-2.5 text-[11.5px]">
            {[
              { n: 1, c: "bg-teal", t: "Replace '480g' with '600g'", s: "Front panel, bottom-left · 2 locations", chip: null },
              { n: 6, c: "bg-amber", t: "16.9oz → TBC: awaiting Q1", s: "Follow-on the email didn't mention", chip: "follow" },
              { n: 4, c: "bg-teal", t: "Tagline wording differs from email", s: "'&' vs 'and', missing '!'", chip: "conflict" },
              { n: 5, c: "bg-bad", t: "Barcode: leave empty, do not redraw", s: "Back panel, bottom-right", chip: "empty" },
            ].map((r, i) => (
              <motion.div
                key={r.n}
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.35 + i * 0.12 }}
                className="flex items-start gap-2 rounded-lg border border-hair bg-white p-2"
              >
                <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white ${r.c}`}>{r.n}</span>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{r.t}</p>
                  <p className="truncate text-ink-muted">{r.s}</p>
                </div>
                {r.chip === "follow" && <span className="chip ml-auto bg-amber-50 text-amber-700 border-amber/30"><Sparkles size={10} /></span>}
                {r.chip === "conflict" && <span className="chip ml-auto bg-coral-50 text-coral-600 border-coral/30"><GitCompareArrows size={10} /></span>}
                {r.chip === "empty" && <span className="chip ml-auto bg-bad-50 text-bad-700 border-bad/20"><Ban size={10} /></span>}
              </motion.div>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 border-t border-hair bg-canvas/70 px-4 py-2.5 text-[11px] text-ink-muted">
          <CheckCircle2 size={13} className="text-ok" /> 11 rows · 3 conflicts resolved · ready to export
        </div>
      </div>
    </motion.div>
  );
}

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
      <div className="hero-glow pointer-events-none absolute inset-x-0 top-0 h-[620px]" aria-hidden />
      <div className="grid-dots pointer-events-none absolute inset-x-0 top-0 h-[620px] [mask-image:linear-gradient(to_bottom,black,transparent)]" aria-hidden />

      <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-10 sm:pt-16">
        {/* hero */}
        <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_1fr]">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            <p className="chip mb-5 border-teal/20 bg-white/80 py-1 text-teal-700 shadow-soft backdrop-blur">
              <Wand2 size={12} /> Packaging revision briefs, without guesswork
            </p>
            <h1 className="text-[42px] font-semibold leading-[1.02] sm:text-[56px]">
              From a product email to a <span className="text-gradient">designer-ready</span> brief.
            </h1>
            <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-ink-muted">
              Drop in the current artwork and paste the email. PackPilot tells your agency exactly what to change, where it is on the
              pack, and what to leave alone.
            </p>
            <ul className="mt-7 space-y-3">
              {PROMISES.map((p, i) => (
                <motion.li
                  key={p.title}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.1 + i * 0.08 }}
                  className="flex items-start gap-3"
                >
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-white text-teal shadow-soft ring-1 ring-hair">{p.icon}</span>
                  <span>
                    <span className="block text-sm font-semibold">{p.title}</span>
                    <span className="block text-sm text-ink-muted">{p.body}</span>
                  </span>
                </motion.li>
              ))}
            </ul>
          </motion.div>
          <div className="hidden lg:block">
            <BriefPreview />
          </div>
        </div>

        {/* composer */}
        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="card mt-12 overflow-hidden shadow-lift"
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
                className={`group relative flex min-h-[240px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed transition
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
                className={`input min-h-[240px] flex-1 resize-y bg-canvas/50 leading-relaxed ${errors.email ? "border-bad/50" : ""}`}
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

        {/* how it works */}
        <section className="mt-14" aria-labelledby="how">
          <h2 id="how" className="label mb-4 text-center">How it works</h2>
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
