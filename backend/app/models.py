"""Pydantic v2 data models for PackPilot AI. Mirrored in frontend/src/types/index.ts."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------- primitives
class BBox(BaseModel):
    page: int = 1
    x0: float
    y0: float
    x1: float
    y1: float


class EmailSentence(BaseModel):
    id: str
    text: str


class Word(BaseModel):
    text: str
    bbox: BBox
    line: int = 0          # line index inside the element
    start: int = 0         # char offset inside element.text
    end: int = 0


Role = Literal[
    "brand", "flavour", "tagline", "weight", "ingredients", "nutrition", "allergen",
    "barcode", "claims", "manufacturer", "best_before", "recycling", "illustration", "other",
]
Panel = Literal["front", "back", "side", "unknown"]


class ArtworkElement(BaseModel):
    id: str
    text: str
    original_text: Optional[str] = None
    bbox: BBox
    method: Literal["native", "ocr", "vision", "raster"]
    extraction_method: Optional[Literal["native_pdf", "tesseract", "gemini_vision", "raster"]] = None
    ocr_confidence: Optional[float] = None
    confidence_level: Optional[Literal["high", "medium", "low"]] = None
    needs_verification: bool = False
    verification_status: Literal["unverified", "verified", "corrected"] = "unverified"
    verified_at: Optional[str] = None
    role: Role = "other"
    role_source: Literal["rules", "vision", "raster"] = "rules"
    panel: Panel = "unknown"
    font_size: Optional[float] = None
    words: List[Word] = Field(default_factory=list)


class ExtractionSummary(BaseModel):
    total_elements: int = 0
    native_pdf_elements: int = 0
    ocr_elements: int = 0
    vision_elements: int = 0
    low_confidence_elements: int = 0
    medium_confidence_elements: int = 0
    high_confidence_elements: int = 0
    unverified_low_confidence_elements: int = 0
    verified_elements: int = 0
    corrected_elements: int = 0
    tesseract_available: bool = False
    tesseract_error: Optional[str] = None
    thresholds: dict = Field(default_factory=lambda: {"high": 85, "medium": 60})


class ArtworkPage(BaseModel):
    n: int
    width_px: int
    height_px: int
    word_count: int = 0
    text_source: Literal["native", "ocr", "vision", "none"] = "none"


# ---------------------------------------------------------------- changes
ElementKey = Literal["weight", "oil", "sweetener", "tagline", "barcode", "other"]
Action = Literal["replace", "remove", "add", "leave_empty"]


class ExtractedChange(BaseModel):
    id: str
    element_key: ElementKey
    description: str
    old_value: Optional[str] = None
    new_value: Optional[str] = None
    action: Action
    source_sentence_ids: List[str] = Field(default_factory=list)
    exclusive: bool = False          # email says "X only"
    old_value_quoted: bool = False   # old value was a verbatim quote in the email
    extracted_by: Literal["gemini", "rules", "fixture"] = "rules"


# ---------------------------------------------------------------- brief
LocationStatus = Literal["exact", "approximate", "unconfirmed"]


class Location(BaseModel):
    bboxes: List[BBox] = Field(default_factory=list)
    label: str
    status: LocationStatus
    matched_text: Optional[str] = None
    match_method: Optional[Literal["exact", "normalized", "fuzzy", "vision", "raster", "role"]] = None
    element_id: Optional[str] = None


class BriefRow(BaseModel):
    id: str
    element: str
    instruction: str = ""            # imperative designer-facing sentence
    action: Literal["replace", "remove", "add", "leave_empty", "update", "review"] = "replace"
    current_value: str
    new_value: str
    new_value_status: Literal["final", "tbc", "leave_empty", "removed"]
    locations: List[Location] = Field(default_factory=list)
    reason: str
    source: str
    source_detail: Optional[str] = None   # exact email sentence / answer text, for the popover
    evidence: Optional[str] = None
    type: Literal["direct", "follow_on"]
    triggered_by_change_id: Optional[str] = None
    confidence: Literal["high", "check", "unconfirmed"]
    status: Literal["pending", "accepted", "edited", "rejected"] = "pending"
    needs_human_review: bool = False
    depends_on_question_id: Optional[str] = None
    depends_on_conflict_id: Optional[str] = None
    note: Optional[str] = None
    original: Optional[dict] = None       # snapshot before user edit


class RowEffect(BaseModel):
    """What happens to one row when an option / choice is picked."""
    row_id: str
    new_value: Optional[str] = None
    new_value_status: Optional[Literal["final", "tbc", "leave_empty", "removed"]] = None
    current_value: Optional[str] = None
    action: Optional[Literal["replace", "remove", "add", "leave_empty", "update", "review"]] = None
    instruction: Optional[str] = None
    reason_note: Optional[str] = None
    locations: Optional[List[Location]] = None


class ConflictOption(BaseModel):
    id: str
    label: str
    resolves_to: str
    effects: List[RowEffect] = Field(default_factory=list)


class ConflictResolution(BaseModel):
    option_id: Optional[str] = None
    custom_text: Optional[str] = None
    label: str
    resolved_at: str = Field(default_factory=now_iso)


class Conflict(BaseModel):
    id: str
    kind: str
    title: str
    email_claim: str
    artwork_finding: str
    options: List[ConflictOption]
    related_row_ids: List[str] = Field(default_factory=list)
    resolution: Optional[ConflictResolution] = None
    source_sentence_ids: List[str] = Field(default_factory=list)


class QuestionChoice(BaseModel):
    label: str
    effects: List[RowEffect] = Field(default_factory=list)


class Question(BaseModel):
    id: str
    kind: str
    text: str
    why_needed: str
    input_type: Literal["text", "choice"]
    choices: Optional[List[str]] = None
    choice_effects: List[QuestionChoice] = Field(default_factory=list)
    answer: Optional[str] = None
    answered_at: Optional[str] = None
    related_row_ids: List[str] = Field(default_factory=list)
    needs_human_review: bool = False


class ProtectedItem(BaseModel):
    id: str
    element: str
    locations: List[Location] = Field(default_factory=list)
    why_protected: str
    status: Literal["active", "removed_by_user"] = "active"
    kind: Literal["protect", "leave_empty"] = "protect"


class ImpactCheck(BaseModel):
    category: str
    check_id: str
    label: str
    triggered_by_change_id: Optional[str] = None
    result: Literal["found", "not_found", "not_checked"]
    evidence: Optional[str] = None
    detail: Optional[str] = None
    row_ids: List[str] = Field(default_factory=list)


class Stage(BaseModel):
    name: str
    key: str
    status: Literal["pending", "running", "done", "failed"] = "pending"
    detail: str = ""


class Event(BaseModel):
    ts: str = Field(default_factory=now_iso)
    kind: str
    message: str


ProjectState = Literal["CREATED", "ANALYZING", "VERIFY_ARTWORK", "NEEDS_INPUT", "REVIEW", "FINALIZED", "FAILED"]

STAGE_DEFS = [
    ("ingest", "Ingest artwork"),
    ("split", "Split email into sentences"),
    ("artwork", "Read artwork"),
    ("extract", "Extract requested changes"),
    ("locate", "Locate elements on artwork"),
    ("impacts", "Find follow-on impacts"),
    ("conflicts", "Detect conflicts"),
    ("questions", "Prepare follow-up questions"),
    ("brief", "Build brief"),
]


def default_stages() -> List[Stage]:
    return [Stage(key=k, name=n) for k, n in STAGE_DEFS]


class Project(BaseModel):
    id: str
    created_at: str = Field(default_factory=now_iso)
    updated_at: str = Field(default_factory=now_iso)
    state: ProjectState = "CREATED"
    demo: bool = False
    product_name: str = ""
    file_name: str = ""
    file_ext: str = ""
    email_text: str = ""
    stages: List[Stage] = Field(default_factory=default_stages)
    assumptions: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    error: Optional[str] = None
    llm_used: bool = False
    email_sentences: List[EmailSentence] = Field(default_factory=list)
    artwork_pages: List[ArtworkPage] = Field(default_factory=list)
    elements: List[ArtworkElement] = Field(default_factory=list)
    extraction_summary: Optional[ExtractionSummary] = None
    changes: List[ExtractedChange] = Field(default_factory=list)
    rows: List[BriefRow] = Field(default_factory=list)
    conflicts: List[Conflict] = Field(default_factory=list)
    questions: List[Question] = Field(default_factory=list)
    protected_items: List[ProtectedItem] = Field(default_factory=list)
    impact_checks: List[ImpactCheck] = Field(default_factory=list)
    event_log: List[Event] = Field(default_factory=list)
    finalized_at: Optional[str] = None

    def log(self, kind: str, message: str) -> None:
        self.event_log.append(Event(kind=kind, message=message))

    def stage(self, key: str) -> Stage:
        for s in self.stages:
            if s.key == key:
                return s
        raise KeyError(key)


# ---------------------------------------------------------------- API bodies
class RowPatch(BaseModel):
    status: Optional[Literal["pending", "accepted", "rejected"]] = None
    edited_values: Optional[dict] = None


class AnswerBody(BaseModel):
    answer: str = Field(min_length=1, max_length=2000)


class ResolveBody(BaseModel):
    option_id: Optional[str] = None
    custom_text: Optional[str] = Field(default=None, max_length=2000)


class ProtectedPatch(BaseModel):
    why_protected: Optional[str] = Field(default=None, max_length=1000)
    status: Optional[Literal["active", "removed_by_user"]] = None


class ElementPatch(BaseModel):
    text: Optional[str] = Field(default=None, max_length=5000)
    verification_status: Optional[Literal["unverified", "verified", "corrected"]] = None


class Readiness(BaseModel):
    ready: bool
    rows_total: int
    rows_decided: int
    questions_total: int
    questions_answered: int
    conflicts_total: int
    conflicts_resolved: int
    blockers: List[str]
