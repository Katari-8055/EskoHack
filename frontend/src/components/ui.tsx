import { AlertTriangle, Ban, CheckCircle2, CircleDashed, CircleHelp, Loader2, Pencil, ShieldAlert, Sparkles, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import type { Confidence, RowStatus } from "../types";

export function ConfidenceChip({ c }: { c: Confidence }) {
  const m = {
    high: { cls: "bg-ok-50 text-ok-700 border-ok/20", icon: <CheckCircle2 size={12} />, text: "High" },
    check: { cls: "bg-amber-50 text-amber-700 border-amber/30", icon: <AlertTriangle size={12} />, text: "Check" },
    unconfirmed: { cls: "bg-bad-50 text-bad-700 border-bad/20", icon: <CircleHelp size={12} />, text: "Unconfirmed" },
  }[c];
  return (
    <span className={`chip ${m.cls}`} title={`Confidence: ${m.text}`}>
      {m.icon}
      {m.text}
    </span>
  );
}

export function StatusChip({ s }: { s: RowStatus }) {
  const m = {
    pending: { cls: "bg-canvas text-ink-soft border-hair", icon: <CircleDashed size={12} />, text: "To review" },
    accepted: { cls: "bg-ok-50 text-ok-700 border-ok/20", icon: <CheckCircle2 size={12} />, text: "Approved" },
    edited: { cls: "bg-ok-50 text-ok-700 border-ok/20", icon: <Pencil size={12} />, text: "Approved with edits" },
    rejected: { cls: "bg-slate-100 text-slate-600 border-slate-300", icon: <XCircle size={12} />, text: "Rejected" },
  }[s];
  return (
    <span className={`chip ${m.cls}`}>
      {m.icon}
      {m.text}
    </span>
  );
}

export function TypeChip({ t }: { t: "direct" | "follow_on" }) {
  return t === "direct" ? (
    <span className="chip bg-ink/5 text-ink border-ink/10">Direct</span>
  ) : (
    <span className="chip bg-canvas text-ink-soft border-hair" title="Not in the email: follows from a requested change">
      <Sparkles size={11} />
      Found by PackPilot
    </span>
  );
}

export function ReviewChip() {
  return (
    <span className="chip bg-amber-50 text-amber-700 border-amber/40" title="Legal or regulatory content (nutrition, claims, allergens). A specialist must approve it.">
      <ShieldAlert size={11} />
      Needs sign-off
    </span>
  );
}

export function LeaveEmptyChip() {
  return (
    <span className="chip bg-bad-50 text-bad-700 border-bad/20">
      <Ban size={11} />
      Leave empty
    </span>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 size={size} className="animate-spin" aria-hidden />;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-hair/60 ${className}`} aria-hidden />;
}

export function PageSkeleton() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-9 w-80" />
      <Skeleton className="h-4 w-[28rem]" />
      <div className="grid md:grid-cols-2 gap-4 pt-4">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-teal-50 text-teal">{icon}</div>
      <p className="font-display text-lg font-semibold">{title}</p>
      {body && <p className="mt-1 max-w-md text-sm text-ink-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PageHeader({ eyebrow, title, sub, right }: { eyebrow?: string; title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div>
        {eyebrow && <p className="label mb-1.5 text-teal">{eyebrow}</p>}
        <h1 className="text-2xl sm:text-3xl font-semibold">{title}</h1>
        {sub && <p className="mt-1.5 text-sm text-ink-muted max-w-2xl">{sub}</p>}
      </div>
      {right}
    </div>
  );
}
