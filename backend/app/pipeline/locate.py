"""Stage 5: locate text on the artwork.

Search order per element: exact (case-insensitive, same characters) -> normalized
(ignores case, punctuation, whitespace; '&' == 'and') -> rapidfuzz partial alignment
(score >= 85). All occurrences are returned. Boxes come from real word boxes.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional, Tuple

from pydantic import BaseModel
from rapidfuzz import fuzz

from .. import llm, store
from ..models import ArtworkElement, BBox, Location
from .artwork import area, intersect, union
from .context import Ctx, format_like, match_case, snippet

FUZZY_THRESHOLD = 85


@dataclass
class Match:
    element: ArtworkElement
    start: int
    end: int
    method: str        # exact | normalized | fuzzy
    score: float

    @property
    def text(self) -> str:
        return self.element.text[self.start:self.end]


# ------------------------------------------------------------ normalisation
def normalize_with_map(text: str) -> Tuple[str, List[int]]:
    """Lowercase alnum-only string with a map back to original char indices."""
    out: List[str] = []
    idx: List[int] = []
    for i, ch in enumerate(text):
        if ch == "&":
            for c in "and":
                out.append(c)
                idx.append(i)
        elif ch.isalnum():
            out.append(ch.lower())
            idx.append(i)
    return "".join(out), idx


def normalize(text: str) -> str:
    return normalize_with_map(text)[0]


def _ws(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def _boundary_ok(text: str, start: int, end: int) -> bool:
    before = text[start - 1] if start > 0 else " "
    after = text[end] if end < len(text) else " "
    first, last = text[start] if start < len(text) else " ", text[end - 1] if end > 0 else " "
    if first.isalnum() and before.isalnum():
        return False
    if last.isalnum() and after.isalnum():
        return False
    return True


# ------------------------------------------------------------ search
def find_all(elements: Iterable[ArtworkElement], needle: str, fuzzy: bool = True,
             roles: Optional[set] = None, exclude_roles: Optional[set] = None) -> List[Match]:
    needle = _ws(needle or "")
    if not needle:
        return []
    els = [e for e in elements if e.text and not e.text.startswith("[")
           and (roles is None or e.role in roles) and (exclude_roles is None or e.role not in exclude_roles)]
    exact: List[Match] = []
    nl = needle.lower()
    for e in els:
        low = e.text.lower()
        pos = low.find(nl)
        while pos != -1:
            if _boundary_ok(e.text, pos, pos + len(needle)):
                exact.append(Match(e, pos, pos + len(needle), "exact", 100.0))
            pos = low.find(nl, pos + 1)

    nn = normalize(needle)
    normalized: List[Match] = []
    if nn:
        for e in els:
            nt, imap = normalize_with_map(e.text)
            pos = nt.find(nn)
            while pos != -1:
                s, t = imap[pos], imap[pos + len(nn) - 1] + 1
                if _boundary_ok(e.text, s, t) and not any(m.element.id == e.id and m.start <= s < m.end for m in exact):
                    normalized.append(Match(e, s, t, "normalized", 100.0))
                pos = nt.find(nn, pos + 1)
    hits = exact + normalized
    if hits or not fuzzy or len(nn) < 8:
        return hits

    fuzzy_hits: List[Match] = []
    for e in els:
        nt, imap = normalize_with_map(e.text)
        if len(nt) < 0.5 * len(nn):
            continue
        al = fuzz.partial_ratio_alignment(nn, nt, score_cutoff=FUZZY_THRESHOLD)
        if al is None:
            continue
        ds, de = al.dest_start, al.dest_end
        if de <= ds:
            continue
        s, t = imap[ds], imap[de - 1] + 1
        # extend to whole words and trailing punctuation that belongs to the phrase
        while s > 0 and e.text[s - 1].isalnum():
            s -= 1
        while t < len(e.text) and e.text[t].isalnum():
            t += 1
        if t < len(e.text) and e.text[t] in ".!?" and needle[-1] in ".!?":
            t += 1
        fuzzy_hits.append(Match(e, s, t, "fuzzy", round(al.score, 1)))
    return sorted(fuzzy_hits, key=lambda m: -m.score)


# ------------------------------------------------------------ boxes
def match_boxes(m: Match) -> List[BBox]:
    """One box per printed line covered by the match (word-accurate)."""
    words = [w for w in m.element.words if w.end > m.start and w.start < m.end]
    if not words:
        return [m.element.bbox]
    lines: Dict[int, List[BBox]] = {}
    for w in words:
        lines.setdefault(w.line, []).append(w.bbox)
    return [union(bs) for _, bs in sorted(lines.items())]


def match_line_numbers(m: Match) -> List[int]:
    return sorted({w.line + 1 for w in m.element.words if w.end > m.start and w.start < m.end})


# ------------------------------------------------------------ labels
ROLE_NAMES = {
    "ingredients": "ingredients list", "nutrition": "nutrition table", "allergen": "allergen statement",
    "manufacturer": "manufacturer address", "recycling": "recycling text", "best_before": "best-before text",
}


def panel_bounds(elements: List[ArtworkElement], page: int, panel: str) -> BBox:
    els = [e for e in elements if e.bbox.page == page and (e.panel == panel or panel == "unknown")]
    if not els:
        return BBox(page=page, x0=0, y0=0, x1=1, y1=1)
    u = union([e.bbox for e in els])
    # pad slightly so positions describe the panel, not the text extent
    return BBox(page=page, x0=max(0, u.x0 - 0.02), y0=max(0, u.y0 - 0.02), x1=min(1, u.x1 + 0.02), y1=min(1, u.y1 + 0.02))


def _grid(b: BBox, bounds: BBox) -> str:
    cx = ((b.x0 + b.x1) / 2 - bounds.x0) / max(bounds.x1 - bounds.x0, 1e-6)
    cy = ((b.y0 + b.y1) / 2 - bounds.y0) / max(bounds.y1 - bounds.y0, 1e-6)
    v = "top" if cy < 1 / 3 else ("middle" if cy < 2 / 3 else "bottom")
    h = "left" if cx < 1 / 3 else ("centre" if cx < 2 / 3 else "right")
    if v == "middle" and h == "centre":
        return "centre"
    return f"{v}-{h}"


def _short(t: str, n: int = 32) -> str:
    t = _ws(t)
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def _landmark(b: BBox, element: Optional[ArtworkElement], elements: List[ArtworkElement]) -> str:
    cands = [e for e in elements if e.bbox.page == b.page and (element is None or e.id != element.id)
             and e.text and not e.text.startswith("[barcode")]
    above, below = None, None
    best_a = best_b = 1e9
    for e in cands:
        ov = min(e.bbox.x1, b.x1) - max(e.bbox.x0, b.x0)
        if ov <= -0.05:
            continue
        if e.bbox.y1 <= b.y0 + 0.002:
            gap = b.y0 - e.bbox.y1
            if gap < best_a:
                above, best_a = e, gap
        elif e.bbox.y0 >= b.y1 - 0.002:
            gap = e.bbox.y0 - b.y1
            if gap < best_b:
                below, best_b = e, gap
    def name(e):
        if e.text.startswith("[illustration"):
            return "the illustration"
        if e.role == "flavour":
            return f"the flavour name '{_short(e.text)}'"
        if e.role == "brand":
            return f"the brand name '{_short(e.text)}'"
        return f"'{_short(e.text)}'"
    if above is not None and best_a < 0.25:
        return f"below {name(above)}"
    if below is not None and best_b < 0.25:
        return f"above {name(below)}"
    return ""


def describe(b: BBox, elements: List[ArtworkElement], element: Optional[ArtworkElement] = None,
             line_numbers: Optional[List[int]] = None, multipage: bool = False) -> str:
    panel = element.panel if element else "unknown"
    if element is None:
        # infer the panel from the element that contains the box centre
        cx, cy = (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2
        for e in elements:
            if e.bbox.page == b.page and e.bbox.x0 <= cx <= e.bbox.x1 and e.bbox.y0 <= cy <= e.bbox.y1:
                panel = e.panel
                break
    bounds = panel_bounds(elements, b.page, panel)
    head = f"{panel.capitalize()} panel" if panel != "unknown" else "Artwork"
    if multipage:
        head = f"Page {b.page}, {head[0].lower() + head[1:]}"
    pos = _grid(b, bounds)
    if element is not None and element.role in ROLE_NAMES and line_numbers and len(element.words) and (
        max(w.line for w in element.words) > 0 or len(element.text) > 40
    ):
        if len(line_numbers) <= 3:
            where = ("line " if len(line_numbers) == 1 else "lines ") + ", ".join(str(n) for n in line_numbers)
        else:
            where = f"lines {line_numbers[0]}–{line_numbers[-1]}"
        return f"{head}, {pos}, in the {ROLE_NAMES[element.role]} ({where})"
    lm = _landmark(b, element, elements)
    return f"{head}, {pos}" + (f", {lm}" if lm else "")


def match_to_location(m: Match, elements: List[ArtworkElement], multipage: bool = False, label_prefix: str = "") -> Location:
    boxes = match_boxes(m)
    lines = match_line_numbers(m)
    label = describe(union(boxes), elements, m.element, lines, multipage)
    if label_prefix:
        label = f"{label_prefix}: {label}"
    status = "approximate" if m.element.method == "vision" else "exact"
    method = "vision" if m.element.method == "vision" else m.method
    return Location(bboxes=boxes, label=label, status=status, matched_text=m.text, match_method=method, element_id=m.element.id)


def element_location(e: ArtworkElement, elements: List[ArtworkElement], multipage: bool = False) -> Location:
    status = "approximate" if e.method == "vision" else "exact"
    method = {"vision": "vision", "raster": "raster"}.get(e.method, "role")
    return Location(bboxes=[e.bbox], label=describe(e.bbox, elements, e, None, multipage), status=status,
                    matched_text=None if e.text.startswith("[") else e.text, match_method=method, element_id=e.id)


def unconfirmed_location(what: str) -> Location:
    return Location(bboxes=[], label=f"Not found on artwork: {what}", status="unconfirmed")


def confidence_for(locations: List[Location], conflict_open: bool = False) -> str:
    """Rule-based: high = exact text match; check = normalized/fuzzy/approximate; unconfirmed = none/conflict."""
    if conflict_open or not locations or all(l.status == "unconfirmed" for l in locations):
        return "unconfirmed"
    if any(l.status != "exact" or l.match_method in ("normalized", "fuzzy", "vision") for l in locations):
        return "check"
    return "high"


# ============================================================ stage 5: direct rows
class _VisionGuess(BaseModel):
    found: bool
    box_2d: List[int] = []
    seen_text: str = ""


def vision_guess(pid: str, ctx: Ctx, what: str) -> Optional[Location]:
    """Ask Gemini for a likely region; snap to real text boxes when they overlap. Always 'approximate'."""
    if not llm.available():
        return None
    for p in ctx.project.artwork_pages:
        try:
            g = llm.generate(
                f"Find the region on this packaging artwork that shows: {what!r}. If it is not visible, set found=false. "
                "box_2d = [ymin, xmin, ymax, xmax] on a 0-1000 scale; seen_text = the exact text you see there.",
                _VisionGuess, images=[store.page_png_path(pid, p.n).read_bytes()], purpose="locate fallback")
        except llm.LLMError:
            return None
        if not g.found or len(g.box_2d) != 4:
            continue
        ymin, xmin, ymax, xmax = [max(0, min(1000, v)) / 1000 for v in g.box_2d]
        if xmax <= xmin or ymax <= ymin:
            continue
        vb = BBox(page=p.n, x0=xmin, y0=ymin, x1=xmax, y1=ymax)
        overl = [e for e in ctx.elements if e.bbox.page == p.n and not e.text.startswith("[")
                 and intersect(vb, e.bbox) > 0.3 * area(e.bbox)]
        if overl:
            vb = union([e.bbox for e in overl])
        return Location(bboxes=[vb], label=describe(vb, ctx.elements, None, None, ctx.multipage) + " (AI estimate)",
                        status="approximate", matched_text=g.seen_text or None, match_method="vision",
                        element_id=overl[0].id if overl else None)
    return None


ING_ROLES = {"ingredients"}
PANEL_ORDER = {"front": 0, "side": 1, "back": 2, "unknown": 3}


def _items(ctx: Ctx, cat: dict) -> List[Match]:
    """Enumerate class items (e.g. every '<x> oil') using the checklist's item pattern."""
    pat = re.compile(cat["item_pattern"], re.I)
    stop = set(cat.get("item_stopwords", []))
    scope = [e for e in ctx.elements if e.role in ING_ROLES] or [e for e in ctx.elements if not e.text.startswith("[")]
    out: List[Match] = []
    for e in scope:
        for m in pat.finditer(e.text):
            s, t = m.span(1)
            words = e.text[s:t].split()
            while words and words[0].lower() in stop:
                s += len(words[0]) + 1
                words = words[1:]
            if len(words) >= 2:
                # a blend names its sources in brackets: "Vegetable Oil (Rapeseed and Sunflower ...)"
                par = re.match(r"\s*\([^)]{0,160}\)", e.text[t:])
                if par:
                    t += par.end()
                out.append(Match(e, s, t, "exact", 100.0))
    return out


def item_components(text: str, cat: dict) -> List[str]:
    """Named sources in an item: 'Vegetable Oil (Rapeseed and Sunflower ...)' -> ['Rapeseed', 'Sunflower']."""
    inner = re.search(r"\(([^)]*)\)", text)
    if not inner:
        return [text.strip()]
    found = []
    for src in cat.get("item_sources", []):
        m = re.search(rf"\b{re.escape(src)}\b", inner.group(1), re.I)
        if m:
            found.append((m.start(), inner.group(1)[m.start():m.end()]))
    return [w for _, w in sorted(found)] or [text.strip()]


def category_for(ctx: Ctx, key: str) -> Optional[dict]:
    return next((c for c in ctx.checklist["categories"] if c["trigger"] == key), None)


def element_name(ch) -> str:
    return {"weight": "Net weight", "oil": "Ingredients: oil", "sweetener": "Ingredients: sweetener",
            "tagline": "Tagline", "barcode": "Barcode"}.get(ch.element_key, (ch.description or "Text")[:60])


def instruction(action: str, cur: Optional[str], new: Optional[str], n: int = 1) -> str:
    where = f" at all {n} locations" if n > 1 else ""
    if action == "remove":
        return f"Delete '{cur}'{where}."
    if action == "add":
        return f"Add '{new}'."
    return f"Replace '{cur}' with '{new}'{where}."


def build_direct_rows(ctx: Ctx, pid: str) -> str:
    notes = []
    for ch in ctx.project.changes:
        common = dict(source=ctx.source_for(ch), source_detail=ctx.source_detail_for(ch), type="direct",
                      triggered_by_change_id=ch.id)
        reason = ch.description.rstrip(".") + ", as requested in the email."
        if ch.action == "leave_empty":
            _leave_empty_row(ctx, ch, pid, common, reason)
            notes.append(f"{ch.element_key}: leave empty")
            continue
        cat = category_for(ctx, ch.element_key)
        if ch.old_value is None and cat and cat.get("item_pattern"):
            notes.append(_item_class_row(ctx, ch, cat, pid, common, reason))
            continue
        if ch.old_value is None:
            row = ctx.add_row(element=element_name(ch), action="add", instruction=instruction("add", None, ch.new_value),
                              current_value="(not on artwork)", new_value=ch.new_value or "TBC",
                              new_value_status="final" if ch.new_value else "tbc",
                              locations=[unconfirmed_location("placement not specified in the email")], reason=reason,
                              confidence="unconfirmed", **common)
            ctx.need("placement", row.id, [row.id], ch.id, new=ch.new_value)
            ctx.direct_row_for[ch.id] = row.id
            notes.append(f"add '{ch.new_value}': placement unknown")
            continue

        is_quote = ch.old_value_quoted or ch.element_key == "tagline"
        roles = ING_ROLES if ch.element_key in ("sweetener", "oil") and any(e.role in ING_ROLES for e in ctx.elements) else None
        excl = {"nutrition", "ingredients"} if ch.element_key == "weight" else None
        matches = find_all(ctx.elements, ch.old_value, fuzzy=is_quote, roles=roles, exclude_roles=excl)
        if not matches:
            guess = vision_guess(pid, ctx, ch.old_value)
            locs = [guess] if guess else [unconfirmed_location(f"'{ch.old_value}'")]
            action = "replace" if ch.new_value else "remove"
            row = ctx.add_row(element=element_name(ch), action=action,
                              instruction=instruction(action, ch.old_value, ch.new_value),
                              current_value=(guess.matched_text if guess and guess.matched_text else f"Not found: '{ch.old_value}'"),
                              new_value=ch.new_value or "(remove)",
                              new_value_status="final" if ch.new_value else "removed",
                              locations=locs, reason=reason, confidence="unconfirmed", **common)
            ctx.find("old_not_found", ch.id, row.id, old=ch.old_value, new=ch.new_value)
            ctx.direct_row_for[ch.id] = row.id
            notes.append(f"'{ch.old_value}' not found")
            continue

        matches.sort(key=lambda m: (PANEL_ORDER.get(m.element.panel, 9), m.element.bbox.page, m.element.bbox.y0))
        locs = [match_to_location(m, ctx.elements, ctx.multipage) for m in matches]
        texts = [m.text for m in matches]
        distinct = list(dict.fromkeys(texts))
        if len(distinct) == 1:
            current = distinct[0]
        else:
            current = " / ".join(
                f"'{t}' ({next(l.label.split(',')[0] for l, m in zip(locs, matches) if m.text == t)})" for t in distinct)
        if ch.action == "remove" or not ch.new_value:
            new_value, status, action = "(remove)", "removed", "remove"
        elif ch.element_key == "weight":
            styled = list(dict.fromkeys(format_like(t, ch.old_value, ch.new_value) for t in distinct))
            new_value = styled[0] if len(styled) == 1 else ch.new_value
            status, action = "final", "replace"
        elif ch.element_key in ("sweetener", "oil"):
            new_value, status, action = match_case(distinct[0], ch.new_value), "final", "replace"
        else:
            new_value, status, action = ch.new_value, "final", "replace"
        ev = " | ".join(dict.fromkeys(snippet(m.element.text, m.start, m.end) for m in matches))
        row = ctx.add_row(element=element_name(ch), action=action,
                          instruction=instruction(action, current if len(distinct) == 1 else ch.old_value, new_value, len(locs)),
                          current_value=current, new_value=new_value, new_value_status=status, locations=locs,
                          reason=reason, evidence=ev, confidence=confidence_for(locs), **common)
        ctx.direct_row_for[ch.id] = row.id
        notes.append(f"'{ch.old_value}' found x{len(locs)}")
        if ch.element_key == "weight" and len(distinct) > 1:
            ctx.find("inconsistent_format", ch.id, row.id, variants=[[m.text, l.label] for m, l in zip(matches, locs)],
                     old=ch.old_value, new=ch.new_value)
        if is_quote and any(m.text != ch.old_value for m in matches):
            worst = next(m for m in matches if m.text != ch.old_value)
            ctx.find("quote_mismatch", ch.id, row.id, email=ch.old_value, artwork=worst.text,
                     label=match_to_location(worst, ctx.elements, ctx.multipage).label, method=worst.method)
    return "; ".join(notes)


def _leave_empty_row(ctx: Ctx, ch, pid: str, common: dict, reason: str) -> None:
    key = ch.element_key
    els = [e for e in ctx.elements if e.role == key] if key != "other" else []
    locs: List[Location] = []
    for e in sorted(els, key=lambda e: 0 if e.method == "raster" else 1):
        loc = element_location(e, ctx.elements, ctx.multipage)
        if key == "barcode":
            loc.label = ("Bars: " if e.text.startswith("[") else "Digits: ") + loc.label
        locs.append(loc)
    if not locs:
        g = vision_guess(pid, ctx, key)
        locs = [g] if g else [unconfirmed_location(key)]
    digits = next((e.text for e in els if not e.text.startswith("[")), None)
    if key == "barcode" and digits:
        current = f"Barcode with digits '{digits}'"
    elif locs[0].status != "unconfirmed":
        current = "Existing barcode (bars and digits)" if key == "barcode" else f"Existing {key}"
    else:
        current = f"Not found: {key}"
    ctx.direct_row_for[ch.id] = ctx.add_row(
        element=element_name(ch), action="leave_empty",
        instruction=("Remove the existing barcode bars and digits and leave the area empty. Do not draw a new barcode, "
                     "placeholder bars or digits. Keep the area and its quiet zone clear." if key == "barcode"
                     else f"Leave the {key} area empty. Do not redraw."),
        current_value=current, new_value="Leave empty, do not redraw", new_value_status="leave_empty",
        locations=locs, reason=reason, confidence=confidence_for(locs), **common,
    ).id


def _item_class_row(ctx: Ctx, ch, cat: dict, pid: str, common: dict, reason: str) -> str:
    """New value given but not the old one (e.g. 'the oil is now sunflower oil only')."""
    items = _items(ctx, cat)
    if not items:
        guess = vision_guess(pid, ctx, f"{ch.element_key} in the ingredients list")
        row = ctx.add_row(element=element_name(ch), action="add", instruction=instruction("add", None, ch.new_value),
                          current_value=f"No {ch.element_key} found on artwork", new_value=ch.new_value or "TBC",
                          new_value_status="final", locations=[guess] if guess else [unconfirmed_location(ch.element_key)],
                          reason=reason, confidence="unconfirmed", **common)
        ctx.find("old_not_found", ch.id, row.id, old=ch.element_key, new=ch.new_value)
        ctx.direct_row_for[ch.id] = row.id
        return f"no {ch.element_key} found"
    by_el: dict = {}
    for m in items:
        by_el.setdefault(m.element.id, []).append(m)
    spans: List[Match] = []
    for ms in by_el.values():
        ms.sort(key=lambda m: m.start)
        spans.append(Match(ms[0].element, ms[0].start, ms[-1].end, "exact", 100.0))
    locs = [match_to_location(s, ctx.elements, ctx.multipage) for s in spans]
    item_texts = list(dict.fromkeys(m.text for m in items))
    # compare by source ('sunflower'), so a blend that includes it still shows its other sources
    new_src = normalize(re.sub(r"\boils?\b", "", ch.new_value or "", flags=re.I))
    components = list(dict.fromkeys(c for t in item_texts for c in item_components(t, cat)))
    others = [c for c in components if not (new_src and new_src in normalize(c))]
    current = " / ".join(dict.fromkeys(s.text for s in spans))
    new_value = match_case(re.sub(r"\s*\(.*", "", items[0].text), ch.new_value or "")
    ev = " | ".join(snippet(s.element.text, s.start, s.end) for s in spans)
    if not others:
        row = ctx.add_row(element=element_name(ch), action="review",
                          instruction=f"No change needed: the artwork already lists '{current}' only. Confirm.",
                          current_value=current, new_value=current, new_value_status="final", locations=locs,
                          reason=reason + " The artwork already matches.", evidence=ev, confidence=confidence_for(locs), **common)
    else:
        row = ctx.add_row(element=element_name(ch), action="replace", instruction=instruction("replace", current, new_value),
                          current_value=current, new_value=new_value, new_value_status="final", locations=locs,
                          reason=reason, evidence=ev, confidence=confidence_for(locs), **common)
        if len(components) > 1 or len(item_texts) > 1 or ch.exclusive:
            ctx.find("exclusive_extra", ch.id, row.id, items=item_texts, others=others, new=new_value,
                     exclusive=ch.exclusive, current=current, components=components)
    ctx.direct_row_for[ch.id] = row.id
    return f"{ch.element_key}: found {', '.join(item_texts)}"
