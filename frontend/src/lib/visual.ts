/**
 * The single visual language of PackPilot. Every colour, icon and label used for a change,
 * a warning or a status comes from here, so the artwork viewer, the change list, the legend
 * and the exported brief always mean the same thing.
 */
import {
  AlertTriangle, Ban, CheckCircle2, CircleDashed, Equal, GitCompareArrows, Lock, MessageCircleQuestion, Minus,
  Pencil, Plus, Replace, ShieldAlert, XCircle, type LucideIcon,
} from "lucide-react";
import type { BriefRow, Project } from "../types";

// ------------------------------------------------------------------ what happens to the element
export type Category = "change" | "add" | "remove" | "empty" | "keep" | "protect";

export interface CategoryMeta {
  key: Category;
  label: string;        // short name used everywhere
  meaning: string;      // one-line explanation for the legend / tooltips
  hex: string;          // the one colour for this category (boxes, pins, accents)
  chip: string;         // tailwind classes for chips
  Icon: LucideIcon;
}

export const CATEGORY: Record<Category, CategoryMeta> = {
  change: {
    key: "change", label: "Change", meaning: "Replace the printed text with a new value.",
    hex: "#0E9F9A", chip: "bg-teal-50 text-teal-700 border-teal/30", Icon: Replace,
  },
  add: {
    key: "add", label: "Add", meaning: "New text or element to add to the pack.",
    hex: "#6D5BD0", chip: "bg-violet-50 text-violet-700 border-violet-300", Icon: Plus,
  },
  remove: {
    key: "remove", label: "Remove", meaning: "Delete this text or element from the pack.",
    hex: "#D64541", chip: "bg-bad-50 text-bad-700 border-bad/30", Icon: Minus,
  },
  empty: {
    key: "empty", label: "Leave empty", meaning: "Clear this area and do not redraw anything in it.",
    hex: "#D64541", chip: "bg-bad-50 text-bad-700 border-bad/30", Icon: Ban,
  },
  keep: {
    key: "keep", label: "No change", meaning: "Checked, and it stays exactly as printed.",
    hex: "#64748B", chip: "bg-slate-100 text-slate-700 border-slate-300", Icon: Equal,
  },
  protect: {
    key: "protect", label: "Do not change", meaning: "Not affected. The designer must keep it exactly as printed.",
    hex: "#64748B", chip: "bg-slate-50 text-slate-600 border-slate-300", Icon: Lock,
  },
};

export function rowCategory(r: BriefRow): Category {
  if (r.action === "leave_empty" || r.new_value_status === "leave_empty") return "empty";
  if (r.action === "remove" || r.new_value_status === "removed") return "remove";
  if (r.action === "add") return "add";
  if (r.action === "review") return "keep";
  return "change";
}

// ------------------------------------------------------------------ why it needs attention (always amber)
export const ATTENTION_HEX = "#D98C00";

export type AttentionKey = "input" | "conflict" | "signoff" | "uncertain";

export interface Attention {
  key: AttentionKey;
  label: string;
  meaning: string;
  Icon: LucideIcon;
  link?: { step: "questions"; id: string };
}

export const ATTENTION: Record<AttentionKey, Omit<Attention, "link">> = {
  input: { key: "input", label: "Needs your answer", meaning: "The new value is missing. Answer the question to fill it in.", Icon: MessageCircleQuestion },
  conflict: { key: "conflict", label: "Conflict", meaning: "The email and the artwork disagree. Choose what is right.", Icon: GitCompareArrows },
  signoff: { key: "signoff", label: "Needs sign-off", meaning: "Legal or regulatory content (nutrition, claims, allergens). A specialist must approve it.", Icon: ShieldAlert },
  uncertain: { key: "uncertain", label: "Check location", meaning: "PackPilot could not pin the exact text. The box is an estimate.", Icon: AlertTriangle },
};

export function rowAttention(r: BriefRow, p: Project): Attention[] {
  const out: Attention[] = [];
  if (r.new_value_status === "tbc") {
    out.push({ ...ATTENTION.input, link: r.depends_on_question_id ? { step: "questions", id: r.depends_on_question_id } : undefined });
  }
  if (r.depends_on_conflict_id && p.conflicts.find((c) => c.id === r.depends_on_conflict_id && !c.resolution)) {
    out.push({ ...ATTENTION.conflict, link: { step: "questions", id: r.depends_on_conflict_id } });
  }
  if (r.needs_human_review) out.push({ ...ATTENTION.signoff });
  if (r.locations.length === 0 || r.locations.some((l) => l.status !== "exact")) out.push({ ...ATTENTION.uncertain });
  return out;
}

// ------------------------------------------------------------------ review status (what the user decided)
export type DisplayStatus = "pending" | "verify" | "approved" | "edited" | "rejected";

export const STATUS: Record<DisplayStatus, { label: string; meaning: string; chip: string; Icon: LucideIcon }> = {
  pending: { label: "To review", meaning: "Waiting for you to approve, edit or reject.", chip: "bg-white text-ink-soft border-hair", Icon: CircleDashed },
  verify: { label: "Needs verification", meaning: "Waiting for you, and something needs checking first (see the amber notes).", chip: "bg-amber-50 text-amber-700 border-amber/40", Icon: AlertTriangle },
  approved: { label: "Approved", meaning: "Goes into the revision brief as shown.", chip: "bg-ok-50 text-ok-700 border-ok/30", Icon: CheckCircle2 },
  edited: { label: "Approved with edits", meaning: "You changed the wording; your version goes into the brief.", chip: "bg-ok-50 text-ok-700 border-ok/30", Icon: Pencil },
  rejected: { label: "Rejected", meaning: "Left out of the brief (listed in its appendix for reference).", chip: "bg-slate-100 text-slate-600 border-slate-300", Icon: XCircle },
};

export function displayStatus(r: BriefRow, p: Project): DisplayStatus {
  if (r.status === "accepted") return "approved";
  if (r.status === "edited") return "edited";
  if (r.status === "rejected") return "rejected";
  return rowAttention(r, p).length ? "verify" : "pending";
}

// ------------------------------------------------------------------ relationships between rows
export function relatedRows(r: BriefRow, p: Project): { causedBy?: BriefRow; affects: BriefRow[] } {
  if (r.type === "follow_on") {
    const causedBy = p.rows.find((x) => x.type === "direct" && x.triggered_by_change_id === r.triggered_by_change_id);
    return { causedBy, affects: [] };
  }
  return { affects: p.rows.filter((x) => x.type === "follow_on" && x.triggered_by_change_id === r.triggered_by_change_id) };
}

export const rowNumber = (r: BriefRow) => r.id.replace(/^R/, "");
