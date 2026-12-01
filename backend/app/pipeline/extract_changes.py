"""Stage 4: extract requested changes from the email.

Primary: Gemini with a Pydantic schema over numbered sentences (each change cites
sentence ids). Fallback when Gemini is unavailable or fails twice: generic
rule-based patterns (from X to Y, replace A with B, remove "quote", X only,
leave ... empty). Both outputs are validated against the sentences.
"""
from __future__ import annotations

import re
from typing import List, Literal, Optional, Tuple

from pydantic import BaseModel, Field

from .. import llm
from ..models import EmailSentence, ExtractedChange
from .email_split import quoted_strings

UNIT = r"(?:g|kg|ml|cl|l|oz|lbs?|grams?|kilograms?)"
QTY = rf"\d+(?:[.,]\d+)?\s?{UNIT}\b"

SWEETENER_WORDS = {"honey", "sugar", "syrup", "agave", "maple", "molasses", "treacle", "sweetener", "stevia",
                   "dextrose", "glucose", "fructose", "nectar", "jaggery", "date syrup", "golden syrup"}
OIL_WORDS = {"oil"}
TAGLINE_WORDS = {"line", "tagline", "copy", "slogan", "strapline", "claim", "headline"}


def classify_key(*texts: str) -> str:
    t = " ".join(x.lower() for x in texts if x)
    if re.search(r"\boils?\b", t):
        return "oil"
    if any(re.search(rf"\b{re.escape(w)}\b", t) for w in SWEETENER_WORDS):
        return "sweetener"
    if re.search(r"\bbarcode|\bean\b|\bgtin\b", t):
        return "barcode"
    if re.search(QTY, t):
        return "weight"
    return "other"


# ------------------------------------------------------------ Gemini
class LLMChange(BaseModel):
    element_key: Literal["weight", "oil", "sweetener", "tagline", "barcode", "other"]
    description: str = Field(description="Short imperative summary, e.g. 'Change net weight from 480 g to 600 g'")
    old_value: Optional[str] = Field(default=None, description="Text/value currently on pack as stated in the email; verbatim if quoted")
    new_value: Optional[str] = Field(default=None, description="New text/value; verbatim if quoted; null if unknown or to be left empty")
    action: Literal["replace", "remove", "add", "leave_empty"]
    source_sentence_ids: List[str]
    exclusive: bool = Field(default=False, description="True when the email says the new value is the ONLY one (e.g. 'X only')")


class LLMChanges(BaseModel):
    changes: List[LLMChange]


EXTRACT_PROMPT = """You extract artwork change requests from a product-team email for a packaging design brief.
Sentences are numbered. Return every requested change to the printed pack.
Rules:
- One change per element. If a line is removed AND new copy replaces it, return ONE change with action "replace" (old_value = removed line, new_value = new copy).
- Quote old/new text exactly as written in the email (keep punctuation and case). Never invent values.
- Use action "leave_empty" when the email says to leave something empty/blank.
- If the email names a new value but not the current one (e.g. "oil is now sunflower oil only"), set old_value null.
- exclusive=true only when the email says the new value is the only one (e.g. "X only").
- Cite the sentence ids each change comes from. Ignore greetings and scheduling details.
element_key: weight | oil | sweetener | tagline | barcode | other.

Email sentences:
{sentences}
"""


def extract_with_gemini(sentences: List[EmailSentence]) -> List[ExtractedChange]:
    numbered = "\n".join(f"{s.id}: {s.text}" for s in sentences)
    res = llm.generate(EXTRACT_PROMPT.format(sentences=numbered), LLMChanges, purpose="change extraction")
    return _validate([c.model_dump() for c in res.changes], sentences, "gemini")


# ------------------------------------------------------------ rules
def _clean(v: str) -> str:
    return re.sub(r"\s+", " ", v).strip(" ,.;:")


def extract_with_rules(sentences: List[EmailSentence]) -> List[ExtractedChange]:
    out: List[dict] = []
    for s in sentences:
        t = s.text
        low = t.lower()
        quotes = quoted_strings(t)
        used_spans: List[Tuple[int, int]] = []

        # weight / quantity: "from 480 g to 600 g"
        for m in re.finditer(rf"from\s+({QTY})\s+to\s+({QTY})", t, re.I):
            out.append(dict(element_key="weight", description=f"Change net weight from {m.group(1)} to {m.group(2)}",
                            old_value=m.group(1), new_value=m.group(2), action="replace", source_sentence_ids=[s.id]))
            used_spans.append(m.span())

        # "the oil is now sunflower oil only" / "X is now Y only"
        for m in re.finditer(r"(?:the\s+)?([a-z][a-z ]{1,30}?)\s+(?:is|are)\s+now\s+([a-z][a-z \-]{1,40}?)\s+only\b", t, re.I):
            subj, val = _clean(m.group(1)), _clean(m.group(2))
            out.append(dict(element_key=classify_key(subj, val), description=f"Use {val} only ({subj})",
                            old_value=None, new_value=val, action="replace", exclusive=True, source_sentence_ids=[s.id]))
            used_spans.append(m.span())

        # quoted line removal (+ optional replacement copy)
        if quotes and re.search(r"\b(remove|delete|drop|take out)\b", low):
            old = quotes[0]
            new = quotes[1] if len(quotes) > 1 and re.search(r"\breplac|\bnew copy\b|\binstead\b|\bwith\b", low) else None
            key = "tagline" if any(w in low for w in TAGLINE_WORDS) else classify_key(old)
            if key in ("weight", "oil", "sweetener"):
                key = "other"
            out.append(dict(element_key=key, description=("Replace line with new copy" if new else "Remove line"),
                            old_value=old, new_value=new, action="replace" if new else "remove", source_sentence_ids=[s.id]))
        elif len(quotes) == 2 and re.search(r"\b(change|replace|update|swap)\b", low):
            out.append(dict(element_key=classify_key(quotes[0], quotes[1]) if "line" not in low else "tagline",
                            description="Replace text", old_value=quotes[0], new_value=quotes[1], action="replace",
                            source_sentence_ids=[s.id]))
        elif quotes and re.search(r"\b(add|include|print)\b", low):
            out.append(dict(element_key="tagline" if any(w in low for w in TAGLINE_WORDS) else "other",
                            description="Add text", old_value=None, new_value=quotes[0], action="add", source_sentence_ids=[s.id]))

        # unquoted "replacing (the) A with B" / "swap A for B"
        if not quotes:
            for m in re.finditer(r"\b(?:replac(?:e|ing)|swap(?:ping)?|switch(?:ing)?)\s+(?:the\s+)?([a-z][a-z \-]{1,30}?)\s+(?:with|for|to)\s+([a-z][a-z \-]{1,30}?)(?=[,.;!?]|\s+(?:and|from|as|so)\b|$)", t, re.I):
                if any(a <= m.start() < b for a, b in used_spans):
                    continue
                old, new = _clean(m.group(1)), _clean(m.group(2))
                out.append(dict(element_key=classify_key(old, new), description=f"Replace {old} with {new}",
                                old_value=old, new_value=new, action="replace", source_sentence_ids=[s.id]))

        # leave something empty / blank
        m = re.search(r"\bleave\s+(?:that|it|this|the\s+\w+)?\s*(?:area\s+)?(?:empty|blank)\b", low)
        if m:
            subject = "barcode" if re.search(r"\bbarcode|\bean\b|\bgtin\b", low) else None
            out.append(dict(element_key="barcode" if subject else "other",
                            description=f"Leave the {subject or 'area'} empty for now",
                            old_value=None, new_value=None, action="leave_empty", source_sentence_ids=[s.id]))
    return _validate(out, sentences, "rules")


# ------------------------------------------------------------ validation
def _validate(raw: List[dict], sentences: List[EmailSentence], by: str) -> List[ExtractedChange]:
    ids = {s.id: s.text for s in sentences}
    result: List[ExtractedChange] = []
    for i, c in enumerate(raw, start=1):
        srcs = [x for x in c.get("source_sentence_ids", []) if x in ids]
        if not srcs:
            continue
        text = " ".join(ids[x] for x in srcs)
        quotes = [q for x in srcs for q in quoted_strings(ids[x])]
        old = c.get("old_value") or None
        new = c.get("new_value") or None
        # a quoted value must be reproduced verbatim from the email
        if old and quotes and old not in quotes:
            best = next((q for q in quotes if q.lower().strip(" .!") == old.lower().strip(" .!")), None)
            if best:
                old = best
        if new and quotes and new not in quotes:
            best = next((q for q in quotes if q.lower().strip(" .!") == new.lower().strip(" .!")), None)
            if best:
                new = best
        key = c.get("element_key", "other")
        action = c.get("action", "replace")
        if action == "leave_empty":
            new = None
        # never keep values that are not grounded in the cited text
        if old and old.lower() not in text.lower():
            old = None
        if new and new.lower() not in text.lower():
            new = None
        result.append(ExtractedChange(
            id=f"CH{len(result) + 1}", element_key=key, description=c.get("description", "").strip() or "Change",
            old_value=old, new_value=new, action=action, source_sentence_ids=srcs,
            exclusive=bool(c.get("exclusive", False)), old_value_quoted=bool(old and old in quotes), extracted_by=by,
        ))
    # merge duplicates (same key + same old value)
    merged: List[ExtractedChange] = []
    for ch in result:
        dup = next((m for m in merged if m.element_key == ch.element_key and (m.old_value or "").lower() == (ch.old_value or "").lower()
                    and (m.new_value or "").lower() == (ch.new_value or "").lower()), None)
        if dup:
            dup.source_sentence_ids = sorted(set(dup.source_sentence_ids + ch.source_sentence_ids), key=lambda x: int(x[1:]))
        else:
            merged.append(ch)
    for i, ch in enumerate(merged, start=1):
        ch.id = f"CH{i}"
    return merged


def extract_changes(sentences: List[EmailSentence]) -> Tuple[List[ExtractedChange], str, List[str]]:
    """Returns (changes, stage detail, warnings)."""
    warnings: List[str] = []
    if llm.available():
        try:
            changes = extract_with_gemini(sentences)
            if changes:
                return changes, f"{len(changes)} changes extracted by Gemini ({llm.last_model_used or llm.model_name()})", warnings
            warnings.append("Gemini returned no changes; used rule-based extractor instead.")
        except llm.LLMError as e:
            warnings.append(f"{e}. Fell back to the rule-based extractor.")
    else:
        warnings.append(f"Gemini not used for extraction ({llm.unavailable_reason()}); used the rule-based extractor.")
    changes = extract_with_rules(sentences)
    return changes, f"{len(changes)} changes extracted by rule-based extractor", warnings
