import { AnimatePresence, motion } from "framer-motion";
import { AlertOctagon, CheckCircle2, Info, X } from "lucide-react";
import { useApp } from "../store/useApp";

export default function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="pointer-events-none fixed bottom-[84px] right-4 z-[60] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            className="card flex items-start gap-3 p-3.5 shadow-lift"
            role={t.kind === "error" ? "alert" : "status"}
          >
            <span className={t.kind === "error" ? "text-bad" : t.kind === "success" ? "text-ok" : "text-teal"}>
              {t.kind === "error" ? <AlertOctagon size={18} /> : t.kind === "success" ? <CheckCircle2 size={18} /> : <Info size={18} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{t.title}</p>
              {t.body && <p className="mt-0.5 text-xs text-ink-muted break-words">{t.body}</p>}
            </div>
            <button onClick={() => dismiss(t.id)} className="pointer-events-auto rounded p-0.5 text-ink-muted hover:text-ink" aria-label="Dismiss">
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
