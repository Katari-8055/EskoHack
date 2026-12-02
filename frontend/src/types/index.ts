// Mirrors backend/app/models.py

export interface BBox { page: number; x0: number; y0: number; x1: number; y1: number }
export interface EmailSentence { id: string; text: string }

export type Role =
  | "brand" | "flavour" | "tagline" | "weight" | "ingredients" | "nutrition" | "allergen" | "barcode"
  | "claims" | "manufacturer" | "best_before" | "recycling" | "illustration" | "other";
export type Panel = "front" | "back" | "side" | "unknown";

export interface ArtworkElement {
  id: string; text: string; original_text?: string | null; bbox: BBox;
  method: "native" | "ocr" | "vision" | "raster";
  extraction_method?: "native_pdf" | "tesseract" | "gemini_vision" | "raster" | null;
  ocr_confidence?: number | null;
  confidence_level?: "high" | "medium" | "low" | null;
  needs_verification?: boolean;
  verification_status?: "unverified" | "verified" | "corrected";
  verified_at?: string | null;
  role: Role; role_source: string; panel: Panel; font_size?: number | null;
}
export interface ExtractionSummary {
  total_elements: number; native_pdf_elements: number; ocr_elements: number; vision_elements: number;
  low_confidence_elements: number; medium_confidence_elements: number; high_confidence_elements: number;
  unverified_low_confidence_elements: number; verified_elements: number; corrected_elements: number;
  tesseract_available: boolean; tesseract_error?: string | null;
  thresholds: { high: number; medium: number };
}
export interface ArtworkPage { n: number; width_px: number; height_px: number; word_count: number; text_source: string }

export type ElementKey = "weight" | "oil" | "sweetener" | "tagline" | "barcode" | "other";
export interface ExtractedChange {
  id: string; element_key: ElementKey; description: string; old_value?: string | null; new_value?: string | null;
  action: "replace" | "remove" | "add" | "leave_empty"; source_sentence_ids: string[]; exclusive: boolean;
  old_value_quoted: boolean; extracted_by: "gemini" | "rules" | "fixture";
}

export type LocationStatus = "exact" | "approximate" | "unconfirmed";
export interface Location {
  bboxes: BBox[]; label: string; status: LocationStatus; matched_text?: string | null;
  match_method?: string | null; element_id?: string | null;
}

export type RowStatus = "pending" | "accepted" | "edited" | "rejected";
export type Confidence = "high" | "check" | "unconfirmed";
export interface BriefRow {
  id: string; element: string; instruction: string;
  action: "replace" | "remove" | "add" | "leave_empty" | "update" | "review";
  current_value: string; new_value: string; new_value_status: "final" | "tbc" | "leave_empty" | "removed";
  locations: Location[]; reason: string; source: string; source_detail?: string | null; evidence?: string | null;
  type: "direct" | "follow_on"; triggered_by_change_id?: string | null; confidence: Confidence; status: RowStatus;
  needs_human_review: boolean; depends_on_question_id?: string | null; depends_on_conflict_id?: string | null;
  note?: string | null;
}

export interface ConflictOption { id: string; label: string; resolves_to: string }
export interface Conflict {
  id: string; kind: string; title: string; email_claim: string; artwork_finding: string; options: ConflictOption[];
  related_row_ids: string[]; resolution?: { option_id?: string | null; custom_text?: string | null; label: string } | null;
  source_sentence_ids: string[];
}
export interface Question {
  id: string; kind: string; text: string; why_needed: string; input_type: "text" | "choice"; choices?: string[] | null;
  answer?: string | null; related_row_ids: string[]; needs_human_review: boolean;
}
export interface ProtectedItem {
  id: string; element: string; locations: Location[]; why_protected: string; status: "active" | "removed_by_user";
  kind: "protect" | "leave_empty";
}
export interface ImpactCheck {
  category: string; check_id: string; label: string; triggered_by_change_id?: string | null;
  result: "found" | "not_found" | "not_checked"; evidence?: string | null; detail?: string | null; row_ids: string[];
}
export interface Stage { name: string; key: string; status: "pending" | "running" | "done" | "failed"; detail: string }
export interface Readiness {
  ready: boolean; rows_total: number; rows_decided: number; questions_total: number; questions_answered: number;
  conflicts_total: number; conflicts_resolved: number; blockers: string[];
}
export type ProjectState = "CREATED" | "ANALYZING" | "VERIFY_ARTWORK" | "NEEDS_INPUT" | "REVIEW" | "FINALIZED" | "FAILED";

export interface Project {
  id: string; created_at: string; state: ProjectState; demo: boolean; product_name: string; file_name: string;
  email_text: string; stages: Stage[]; assumptions: string[]; warnings: string[]; error?: string | null; llm_used: boolean;
  email_sentences: EmailSentence[]; artwork_pages: ArtworkPage[]; elements: ArtworkElement[];
  extraction_summary?: ExtractionSummary | null;
  changes: ExtractedChange[];
  rows: BriefRow[]; conflicts: Conflict[]; questions: Question[]; protected_items: ProtectedItem[];
  impact_checks: ImpactCheck[]; event_log: { ts: string; kind: string; message: string }[];
  finalized_at?: string | null; readiness: Readiness;
}

export interface TesseractStatus { available: boolean; cmd?: string | null; version?: string | null; error?: string | null }
export interface AppConfig {
  demo_mode: boolean; llm_available: boolean; llm_reason?: string | null; model?: string | null; tesseract: boolean;
  tesseract_status?: TesseractStatus; ocr_thresholds?: { high: number; medium: number };
  demo_fixture: boolean; sample_email: string; limits: { max_mb: number; max_pdf_pages: number; types: string[] };
}

export type Step = "upload" | "analysis" | "verify" | "understand" | "impacts" | "questions" | "review" | "export";

export const BRIEF_COLUMNS = [
  "Element", "Current value on artwork", "New value", "Location on artwork", "Reason for change",
  "Source (email line or user answer)",
] as const;
