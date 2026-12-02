"""Stage 9: assemble the brief, the "Do NOT change" list, readiness, and user operations.

User operations (answer, resolve, edit) recompute only the affected rows; the
pipeline is never re-run. Rows are never auto-accepted.
"""
from __future__ import annotations

from typing import List, Optional

from ..models import (ArtworkElement, BBox, BriefRow, Location, Project, ProtectedItem, Question, Readiness,
                      RowEffect, ConflictResolution, Word, now_iso)
from . import artwork
from .context import Ctx
from .locate import confidence_for, element_location

BRIEF_COLUMNS = ["Element", "Current value on artwork", "New value", "Location on artwork",
                 "Reason for change", "Source (email line or user answer)"]
EXTRA_COLUMNS = ["Type", "Confidence", "Status"]

PROTECT_WHY = {
    "brand": ("Brand name / logo", "Brand identity. Not mentioned in the email; keep artwork, colour, size and position exactly as is."),
    "flavour": ("Flavour name", "The product name is unchanged; keep wording, colour and position."),
    "illustration": ("Illustration", "Not affected by any requested change. Do not redraw, recolour or move."),
    "manufacturer": ("Manufacturer name and address", "Legal information, unchanged by the email."),
    "best_before": ("Best-before / storage text", "Date-coding and storage text is outside the scope of this change."),
    "recycling": ("Recycling information", "Packaging format is unchanged, so recycling text stays."),
    "allergen": ("Allergen statement", "Not affected by the requested changes. Regulatory text: do not edit."),
    "claims": ("Claim", "Not touched by any change. Claims are regulated; do not alter wording."),
    "nutrition": ("Nutrition table", "No change requested to nutrition values."),
    "ingredients": ("Ingredients list", "Not touched by any change."),
    "weight": ("Weight text", "Not touched by any change."),
    "tagline": ("Copy", "Not touched by any change."),
    "other": ("Other copy", "Not mentioned in the email; keep as printed."),
}


def _loc_element_ids(rows: List[BriefRow]) -> set:
    return {l.element_id for r in rows if r.status != "rejected" for l in r.locations if l.element_id}


def build_protected(project: Project) -> List[ProtectedItem]:
    els = project.elements
    multipage = len(project.artwork_pages) > 1
    touched = _loc_element_ids(project.rows)
    items: List[ProtectedItem] = []

    def add(element, locs, why, kind="protect"):
        items.append(ProtectedItem(id=f"P{len(items) + 1}", element=element, locations=locs, why_protected=why, kind=kind))

    # barcode: leave empty, do not redraw (from the leave-empty row if any)
    for r in project.rows:
        if r.action == "leave_empty":
            add(f"{r.element} area: leave empty, do not redraw", r.locations,
                "Requested in the email (" + r.source + "). Do not generate, draw or reuse a barcode or digits; keep the quiet zone clear.",
                kind="leave_empty")

    partial: dict = {}  # role -> (locations, row ids) for elements only partly changed
    for e in els:
        if e.role == "barcode" or (e.text.startswith("[barcode")):
            continue
        if e.id in touched:
            if e.role in ("ingredients", "nutrition", "allergen") or len(e.text) > 60:
                rids = [r.id for r in project.rows if r.status != "rejected" and any(l.element_id == e.id for l in r.locations)]
                locs, ids = partial.setdefault(e.role, ([], []))
                locs.append(element_location(e, els, multipage))
                ids.extend(x for x in rids if x not in ids)
            continue
        name, why = PROTECT_WHY.get(e.role, PROTECT_WHY["other"])
        txt = e.text if not e.text.startswith("[") else ""
        short = (txt[:50] + "…") if len(txt) > 50 else txt
        label = f"{name}: '{short}'" if short else (name if e.text == "[illustration]" else f"{name}: {e.text.strip('[]').replace('illustration: ', '')}")
        add(label, [element_location(e, els, multipage)], why)

    for role, (locs, rids) in partial.items():
        label = PROTECT_WHY.get(role, PROTECT_WHY["other"])[0]
        add(f"{label}: all other wording", locs,
            f"Only the parts named in row(s) {', '.join(rids)} change. Keep every other word, the order, "
            "percentages, bold allergen emphasis and typography exactly as printed.")

    for p in project.artwork_pages:
        add(f"Overall layout, colour palette and typography (page {p.n})" if multipage else "Overall layout, colour palette and typography",
            [Location(bboxes=[BBox(page=p.n, x0=0, y0=0, x1=1, y1=1)], label="Entire artwork", status="exact", match_method="role")],
            "Only the rows in the brief change. Keep the grid, colours, fonts, imagery and spacing of everything else.")
    return items


def build(ctx: Ctx) -> str:
    p = ctx.project
    # direct rows first (email order), then follow-ons in the order found
    direct = [r for r in ctx.rows if r.type == "direct"]
    follow = [r for r in ctx.rows if r.type == "follow_on"]
    ordered = direct + follow
    remap = {r.id: f"R{i}" for i, r in enumerate(ordered, start=1)}
    for r in ordered:
        r.id = remap[r.id]
        if not r.instruction:
            r.instruction = f"Awaiting answer to {r.depends_on_question_id}." if r.depends_on_question_id else "Review."
        if r.depends_on_conflict_id:
            r.confidence = "unconfirmed"
        # Do not let unverified low-confidence OCR/vision text silently become confirmed facts
        el_map = {e.id: e for e in p.elements}
        for loc in r.locations:
            if loc.element_id and loc.element_id in el_map:
                el = el_map[loc.element_id]
                if el.needs_verification and el.verification_status == "unverified":
                    r.needs_human_review = True
                    r.confidence = "unconfirmed"
                    warn_note = "Matched unverified low-confidence artwork text; verify before finalizing."
                    r.note = f"{r.note} {warn_note}".strip() if r.note else warn_note
                    break
        r.status = "pending"
    for q in ctx.questions:
        q.related_row_ids = [remap[x] for x in q.related_row_ids]
        for c in q.choice_effects:
            for e in c.effects:
                e.row_id = remap[e.row_id]
    for c in ctx.conflicts:
        c.related_row_ids = [remap[x] for x in c.related_row_ids]
        for o in c.options:
            for e in o.effects:
                e.row_id = remap[e.row_id]
    for chk in ctx.checks:
        chk.row_ids = [remap[x] for x in chk.row_ids if x in remap]
    p.rows = ordered
    p.questions = ctx.questions
    p.conflicts = ctx.conflicts
    p.impact_checks = ctx.checks
    p.protected_items = build_protected(p)
    flav = next((e.text for e in p.elements if e.role == "flavour"), "")
    brand = next((e.text for e in p.elements if e.role == "brand"), "")
    p.product_name = " ".join(x for x in (brand.title() if brand.isupper() else brand, flav) if x) or p.file_name
    review = sum(1 for r in p.rows if r.needs_human_review)
    return (f"{len(p.rows)} rows ({len(direct)} direct, {len(follow)} follow-on, {review} need regulatory review); "
            f"{len(p.protected_items)} protected items")


# ====================================================================== readiness
def readiness(p: Project) -> Readiness:
    blockers: List[str] = []
    pending = [r.id for r in p.rows if r.status == "pending"]
    open_q = [q.id for q in p.questions if not q.answer]
    open_c = [c.id for c in p.conflicts if not c.resolution]
    if p.state in ("CREATED", "ANALYZING", "FAILED"):
        blockers.append(f"Analysis is not complete (state {p.state}).")
    if pending:
        blockers.append(f"{len(pending)} row(s) still pending: {', '.join(pending)}")
    if open_q:
        blockers.append(f"{len(open_q)} question(s) unanswered: {', '.join(open_q)}")
    if open_c:
        blockers.append(f"{len(open_c)} conflict(s) unresolved: {', '.join(open_c)}")
    tbc = [r.id for r in p.rows if r.status != "rejected" and r.new_value_status == "tbc"]
    if tbc:
        blockers.append(f"{len(tbc)} row(s) still TBC: {', '.join(tbc)}")
    if not p.rows:
        blockers.append("The brief has no rows.")
    return Readiness(
        ready=not blockers, rows_total=len(p.rows), rows_decided=len(p.rows) - len(pending),
        questions_total=len(p.questions), questions_answered=len(p.questions) - len(open_q),
        conflicts_total=len(p.conflicts), conflicts_resolved=len(p.conflicts) - len(open_c), blockers=blockers,
    )


def settle_state(p: Project) -> None:
    if p.state in ("CREATED", "ANALYZING", "FAILED"):
        return
    unresolved = any(not q.answer for q in p.questions) or any(not c.resolution for c in p.conflicts)
    p.state = "NEEDS_INPUT" if unresolved else "REVIEW"
    p.finalized_at = None


# ====================================================================== user operations
class OpError(ValueError):
    def __init__(self, message: str, code: int = 400):
        super().__init__(message)
        self.code = code


def _row(p: Project, rid: str) -> BriefRow:
    r = next((r for r in p.rows if r.id == rid), None)
    if r is None:
        raise OpError(f"Row {rid} not found", 404)
    return r


def _recompute_confidence(p: Project, r: BriefRow) -> None:
    open_conflict = False
    if r.depends_on_conflict_id:
        c = next((c for c in p.conflicts if c.id == r.depends_on_conflict_id), None)
        open_conflict = bool(c and not c.resolution)
    r.confidence = confidence_for(r.locations, open_conflict) if r.locations else ("unconfirmed" if open_conflict else r.confidence)


def _apply_effect(p: Project, eff: RowEffect, source: str, source_detail: str) -> Optional[str]:
    r = _row(p, eff.row_id)
    if r.status == "edited":
        r.note = ((r.note + " ") if r.note else "") + f"{source} arrived after your edit; your edit was kept."
        return None
    if eff.locations is not None:
        r.locations = eff.locations
    if eff.current_value is not None:
        r.current_value = eff.current_value
    if eff.new_value is not None:
        r.new_value = eff.new_value
    if eff.new_value_status is not None:
        r.new_value_status = eff.new_value_status
    if eff.action is not None:
        r.action = eff.action
    if eff.instruction is not None:
        r.instruction = eff.instruction
    elif eff.current_value is not None and r.action == "replace":
        r.instruction = f"Replace '{r.current_value}' with '{r.new_value}'."
    if eff.reason_note:
        if eff.reason_note not in r.reason:
            r.reason = r.reason.rstrip() + " " + eff.reason_note
    r.source = source
    r.source_detail = source_detail
    if r.status == "accepted":
        r.status = "pending"  # value changed under an accepted row: ask again
        p.log("row", f"{r.id} returned to pending after {source}")
    _recompute_confidence(p, r)
    return r.id


def answer_question(p: Project, qid: str, answer: str) -> List[str]:
    q: Optional[Question] = next((q for q in p.questions if q.id == qid), None)
    if q is None:
        raise OpError(f"Question {qid} not found", 404)
    if p.state in ("ANALYZING", "CREATED"):
        raise OpError("Analysis is still running", 409)
    answer = answer.strip()
    q.answer = answer
    q.answered_at = now_iso()
    source = f"User answer {q.id}"
    detail = f"{q.text} → {answer}"
    changed: List[str] = []
    choice = next((c for c in q.choice_effects if c.label == answer), None)
    if choice:
        for eff in choice.effects:
            rid = _apply_effect(p, eff, source, detail)
            if rid:
                changed.append(rid)
    else:
        # free-text answer: becomes the new value for TBC rows, or a note otherwise
        from .context import load_checklist
        tq = load_checklist()["questions"].get(q.kind, {})
        for rid in q.related_row_ids:
            r = _row(p, rid)
            if tq.get("answer_note"):
                eff = RowEffect(row_id=rid, reason_note=tq["answer_note"].replace("{answer}", answer))
            elif r.new_value_status == "tbc" or q.input_type == "text":
                value = tq.get("answer_format", "{answer}").replace("{answer}", answer)
                if r.element == "Nutrition table values":
                    instr = "Replace the nutrition values with the figures supplied (see New value). Keep the table layout."
                elif r.action == "add":
                    instr = f"Add: {value}."
                else:
                    instr = f"Replace '{r.current_value}' with '{value}'."
                eff = RowEffect(row_id=rid, new_value=value, new_value_status="final",
                                action="add" if r.action == "add" else "replace", instruction=instr)
            else:
                eff = RowEffect(row_id=rid, reason_note=f"User instruction ({q.id}): {answer}")
            if _apply_effect(p, eff, source, detail):
                changed.append(rid)
    p.log("answer", f"{q.id} answered: {answer[:80]}; rows updated: {', '.join(changed) or 'none'}")
    settle_state(p)
    return changed


def resolve_conflict(p: Project, cid: str, option_id: Optional[str], custom_text: Optional[str]) -> List[str]:
    c = next((c for c in p.conflicts if c.id == cid), None)
    if c is None:
        raise OpError(f"Conflict {cid} not found", 404)
    if p.state in ("ANALYZING", "CREATED"):
        raise OpError("Analysis is still running", 409)
    source = f"User answer {c.id}"
    changed: List[str] = []
    if option_id and option_id != "custom":
        opt = next((o for o in c.options if o.id == option_id), None)
        if opt is None:
            raise OpError(f"Option {option_id} not found", 404)
        c.resolution = ConflictResolution(option_id=opt.id, label=opt.label)
        for eff in opt.effects:
            if _apply_effect(p, eff, source, f"{c.title} → {opt.label}"):
                changed.append(eff.row_id)
    else:
        text = (custom_text or "").strip()
        if not text:
            raise OpError("Please type how this conflict should be resolved.")
        c.resolution = ConflictResolution(option_id="custom", custom_text=text, label=text)
        for rid in c.related_row_ids:
            if _apply_effect(p, RowEffect(row_id=rid, reason_note=f"User resolution ({c.id}): {text}"), source, f"{c.title} → {text}"):
                changed.append(rid)
    for rid in c.related_row_ids:
        _recompute_confidence(p, _row(p, rid))
    p.log("conflict", f"{c.id} resolved: {c.resolution.label[:80]}")
    settle_state(p)
    return changed


EDITABLE = {"element", "current_value", "new_value", "reason", "instruction"}


def patch_row(p: Project, rid: str, status: Optional[str], edited: Optional[dict]) -> BriefRow:
    r = _row(p, rid)
    if p.state in ("ANALYZING", "CREATED"):
        raise OpError("Analysis is still running", 409)
    if edited:
        bad = set(edited) - EDITABLE - {"location_label"}
        if bad:
            raise OpError(f"Cannot edit: {', '.join(sorted(bad))}")
        if r.original is None:
            r.original = r.model_dump(include=EDITABLE | {"source", "new_value_status"})
        for k, v in edited.items():
            if not isinstance(v, str):
                raise OpError(f"{k} must be text")
            v = v.strip()[:2000]
            if k == "location_label":
                if r.locations:
                    r.locations[0].label = v
                else:
                    r.locations = [Location(bboxes=[], label=v, status="unconfirmed")]
            else:
                setattr(r, k, v)
        if "new_value" in edited:
            r.new_value_status = "final" if r.new_value and not r.new_value.upper().startswith("TBC") else r.new_value_status
        r.status = "edited"
        r.source = "User edit"
        r.source_detail = "Edited in review: " + ", ".join(sorted(edited))
        p.log("row", f"{rid} edited ({', '.join(sorted(edited))})")
    elif status:
        if status == "accepted" and r.new_value_status == "tbc":
            q = r.depends_on_question_id
            raise OpError(f"{rid} is still TBC{f' (answer {q} first)' if q else ''}. Edit or reject it instead.", 409)
        r.status = status
        p.log("row", f"{rid} {status}")
    else:
        raise OpError("Nothing to change")
    if p.state == "FINALIZED":
        settle_state(p)
    p.protected_items = _refresh_protected(p)
    return r


def _refresh_protected(p: Project) -> List[ProtectedItem]:
    """Rebuild the list but keep user edits/removals for items that still exist."""
    def key(i: ProtectedItem):
        return (i.element, i.locations[0].label if i.locations else "")

    old = {key(i): i for i in p.protected_items}
    fresh = build_protected(p)
    used = {i.id for i in p.protected_items}
    next_n = max([int(x[1:]) for x in used if x[1:].isdigit()] + [0]) + 1
    for i in fresh:
        if key(i) in old:
            o = old[key(i)]
            i.id, i.why_protected, i.status = o.id, o.why_protected, o.status
        else:
            i.id = f"P{next_n}"
            next_n += 1
    return fresh


def _rebuild_words(el: ArtworkElement, new_text: str) -> List[Word]:
    """Rebuild Word spans for corrected element text, reusing original word bboxes proportionally."""
    tokens = new_text.split()
    old_words = el.words
    out: List[Word] = []
    pos = 0
    for idx, tok in enumerate(tokens):
        start = new_text.find(tok, pos)
        if start == -1:
            start = pos
        end = start + len(tok)
        pos = end
        if old_words:
            mapped_idx = min(len(old_words) - 1, int(idx * len(old_words) / max(len(tokens), 1)))
            bbox = old_words[mapped_idx].bbox
            line = old_words[mapped_idx].line
        else:
            bbox = el.bbox
            line = 0
        out.append(Word(text=tok, bbox=bbox, line=line, start=start, end=end))
    return out


def patch_element(
    p: Project,
    element_id: str,
    text: Optional[str] = None,
    verification_status: Optional[str] = None,
) -> ArtworkElement:
    el = next((e for e in p.elements if e.id == element_id), None)
    if el is None:
        raise OpError(f"Artwork element {element_id} not found", 404)
    if text is not None:
        cleaned = text.strip()
        if not cleaned:
            raise OpError("Element text cannot be empty", 422)
        if el.original_text is None:
            el.original_text = el.text
        el.text = cleaned
        el.words = _rebuild_words(el, cleaned)
        el.verification_status = "corrected"
        el.needs_verification = False
        el.verified_at = now_iso()
        p.log("artwork_verify", f"{element_id} corrected: '{el.original_text}' -> '{cleaned}'")
    elif verification_status is not None:
        el.verification_status = verification_status  # type: ignore[assignment]
        el.needs_verification = verification_status == "unverified" and (
            el.confidence_level == "low" or el.method == "vision"
        )
        el.verified_at = now_iso() if verification_status in ("verified", "corrected") else None
        p.log("artwork_verify", f"{element_id} marked {verification_status}")
    else:
        raise OpError("Nothing to change", 422)
    p.extraction_summary = artwork.compute_extraction_summary(p.elements)
    return el
