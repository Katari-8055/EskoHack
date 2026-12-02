"""Stage 3: read the artwork.

Order of trust: native PDF text > OCR (Tesseract, optional) > Gemini vision.
Vision supplies roles/panels and fills gaps; its boxes are snapped onto real text
boxes where they overlap and are otherwise marked as vision (approximate).
"""
from __future__ import annotations

import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Literal, Optional, Tuple

import numpy as np
import pymupdf
from PIL import Image
from pydantic import BaseModel, Field
from rapidfuzz import fuzz

from .. import llm, store
from ..models import ArtworkElement, ArtworkPage, BBox, Word

SPARSE_WORDS = 20


# ----------------------------------------------------------------- raw lines
@dataclass
class RawWord:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    size: float = 0.0
    style: str = ""   # font + colour, so differently styled lines aren't merged


@dataclass
class RawLine:
    page: int
    words: List[RawWord]
    block: int = 0

    @property
    def x0(self): return min(w.x0 for w in self.words)
    @property
    def x1(self): return max(w.x1 for w in self.words)
    @property
    def y0(self): return min(w.y0 for w in self.words)
    @property
    def y1(self): return max(w.y1 for w in self.words)
    @property
    def size(self): return max(w.size for w in self.words)


@dataclass
class RawBlock:
    page: int
    lines: List[RawLine] = field(default_factory=list)
    method: str = "native"
    conf: Optional[float] = None

    @property
    def x0(self): return min(l.x0 for l in self.lines)
    @property
    def x1(self): return max(l.x1 for l in self.lines)
    @property
    def y0(self): return min(l.y0 for l in self.lines)
    @property
    def y1(self): return max(l.y1 for l in self.lines)
    @property
    def size(self): return max(l.size for l in self.lines)


def _split_line_on_gaps(words: List[RawWord]) -> List[List[RawWord]]:
    """Split a visual line where the horizontal gap is far larger than the font size."""
    if not words:
        return []
    words = sorted(words, key=lambda w: w.x0)
    out, cur = [], [words[0]]
    for w in words[1:]:
        gap = w.x0 - cur[-1].x1
        size = max(cur[-1].size, w.size, 1.0)
        if gap > 2.2 * size:
            out.append(cur)
            cur = [w]
        else:
            cur.append(w)
    out.append(cur)
    return out


# --- packaging-PDF structure (dieline layers, CAD panels, hidden text) -------------
# Non-printing layer names used by Esko/ArtiosCAD/Illustrator dielines.
NONPRINT_LAYER = re.compile(
    r"\b(cut|crease|creases|fold\w*|die\s?lines?|dieline|dimensions?|glue|bleed|coating|varnish|3d|assist|technical|"
    r"annotations?|notes?|guides?|slug|keyline|structural|registration|ink\s?free|artwork panels?|template)\b|\.ard\b", re.I)
STRUCT_GROUP = re.compile(r"\.ard\b|carton|die\s?line|dieline|structur|\bcad\b|template|technical", re.I)
CREASE_LAYER = re.compile(r"\b(cut|crease|creases|fold\w*|die\s?lines?|dieline|keyline)\b", re.I)
BARCODE_LAYER = re.compile(r"\b(upc|ean|gtin|barcode)\b", re.I)
PANEL_LABEL = re.compile(r"^\s*(front|back|left|right|side|top|bottom)\s+panel\b", re.I)
# Dieline annotations that sometimes live on the artwork layer itself.
DIELINE_TEXT = re.compile(
    r"^(art\s+)?orientation$|^(front|back|left|right|side|top|bottom|end)\s+panel(\s+orientation)?$|"
    r"^principal\s+display\s+panel$|^copy\s?free(\s+orientation)?$|^ink\s?free$|^gl\d+$|^\d,\d[0-9A-Z]{5,}(\s+\w+)*$|"
    r"^glue(\s+area)?$|^non[- ]?printing", re.I)
TEXT_FLAGS = pymupdf.TEXTFLAGS_RAWDICT | pymupdf.TEXT_INHIBIT_SPACES  # no fake spaces in letter-spaced type


@dataclass
class NativeResult:
    blocks: List[RawBlock]
    sizes: List[Tuple[int, float, float]]
    images: List[Tuple[int, Tuple[float, float, float, float]]]
    panel_cols: dict = field(default_factory=dict)      # page -> [(x0, x1, panel)] in points
    barcode_rects: List[Tuple[int, Tuple[float, float, float, float]]] = field(default_factory=list)
    hidden_layers: List[str] = field(default_factory=list)
    hidden_spans: int = 0
    deduped_chars: int = 0
    arc_words: int = 0


def _layers_to_hide(doc) -> List[dict]:
    """Structural groups (e.g. 'FOLDING CARTON.ARD') and their children, plus any non-printing layer."""
    try:
        ui = doc.layer_ui_configs()
    except Exception:
        return []
    off, group_depth = [], None
    for c in ui:
        depth, name = c.get("depth", 0), c.get("text", "")
        if group_depth is not None and depth > group_depth:
            off.append(c)
            continue
        group_depth = None
        if STRUCT_GROUP.search(name):
            off.append(c)
            group_depth = depth
        elif NONPRINT_LAYER.search(name):
            off.append(c)
    return off


def _panel_columns(page, labels: List[Tuple[str, float, float]], off_names: set) -> List[Tuple[float, float, str]]:
    """Exact panel x-ranges from vertical crease/cut lines, named by the dieline's own panel labels."""
    W, H = page.rect.width, page.rect.height
    xs = {0.0, W}
    for dr in page.get_drawings():
        layer = dr.get("layer") or ""
        if not (CREASE_LAYER.search(layer) or (layer in off_names and dr.get("fill") is None)):
            continue
        for it in dr["items"]:
            if it[0] == "l":
                a, b = it[1], it[2]
                if abs(a.x - b.x) < 0.5 and abs(a.y - b.y) > 0.25 * H:
                    xs.add(round(a.x, 1))
    edges = sorted(xs)
    cols = []
    main = [l for l in labels if l[0] in ("front", "back", "left", "right", "side")]
    if not main:
        return []
    for x0, x1 in zip(edges, edges[1:]):
        if x1 - x0 < 0.03 * W:
            continue
        inside = [l for l in main if x0 <= l[1] <= x1]
        if inside:
            # several labels (main panel + its flap) share a column: take the most common name
            names = [l[0] for l in inside]
            cols.append((x0, x1, max(set(names), key=names.count)))
    return cols


def native_blocks(pdf_path: Path) -> NativeResult:
    """Printing text only: dieline layers switched off, covered text dropped, stacked copies merged."""
    res = NativeResult(blocks=[], sizes=[], images=[])
    with pymupdf.open(pdf_path) as doc:
        # 1) read the dieline's panel labels while every layer is still visible
        labels_by_page: dict = {}
        for pno, page in enumerate(doc, start=1):
            labs = []
            for b in page.get_text("dict", flags=pymupdf.TEXT_INHIBIT_SPACES)["blocks"]:
                for ln in b.get("lines", []):
                    t = "".join(s["text"] for s in ln["spans"]).strip()
                    m = PANEL_LABEL.match(t)
                    if m:
                        x0, y0, x1, y1 = ln["bbox"]
                        labs.append((m.group(1).lower(), (x0 + x1) / 2, (y0 + y1) / 2))
            labels_by_page[pno] = labs
        off = _layers_to_hide(doc)
        off_names = {c["text"] for c in off}
        # crease lines and the barcode layer are themselves non-printing: read them before hiding
        for pno, page in enumerate(doc, start=1):
            res.panel_cols[pno] = _panel_columns(page, labels_by_page.get(pno, []), off_names)
            bc = [dr["rect"] for dr in page.get_drawings() if BARCODE_LAYER.search(dr.get("layer") or "")]
            if bc:
                u = bc[0]
                for r in bc[1:]:
                    u |= r
                if u.width > 5 and u.height > 5:
                    res.barcode_rects.append((pno, (u.x0, u.y0, u.x1, u.y1)))
        # 2) switch off non-printing layers (text extraction honours optional-content state)
        for c in off:
            try:
                doc.set_layer_ui_config(c["number"], action=2)
            except Exception:
                pass
        res.hidden_layers = sorted(off_names)

        for pno, page in enumerate(doc, start=1):
            W, H = page.rect.width, page.rect.height
            res.sizes.append((pno, W, H))
            drawings = page.get_drawings()
            # 3) text covered by a later opaque fill (e.g. an old table under a new label) is not visible
            covers = [dr for dr in drawings if dr.get("fill") is not None and (dr.get("fill_opacity") or 1) >= 0.99
                      and (dr.get("layer") or "") not in off_names]
            hidden: List[pymupdf.Rect] = []
            try:
                for sp in page.get_texttrace():
                    r = pymupdf.Rect(sp["bbox"]) + (1, 1, -1, -1)
                    if r.is_empty:
                        continue
                    if any(dr["seqno"] > sp["seqno"] and dr["rect"].contains(r) for dr in covers):
                        hidden.append(pymupdf.Rect(sp["bbox"]))
            except Exception:
                hidden = []
            res.hidden_spans += len(hidden)

            seen: set = set()
            raw = page.get_text("rawdict", flags=TEXT_FLAGS)
            for b in raw["blocks"]:
                if b.get("type") == 1:
                    x0, y0, x1, y1 = b["bbox"]
                    if (x1 - x0) * (y1 - y0) > 0.002 * W * H:
                        res.images.append((pno, (x0, y0, x1, y1)))
                    continue
                rb = RawBlock(page=pno)
                for ln in b.get("lines", []):
                    horizontal = abs(ln.get("dir", (1, 0))[1]) < 0.1
                    chars = []
                    for span in ln.get("spans", []):
                        size = float(span.get("size", 0))
                        style = f"{span.get('font', '')}#{span.get('color', 0):06x}"
                        for ch in span.get("chars", []):
                            c = ch["c"]
                            cx0, cy0, cx1, cy1 = ch["bbox"]
                            if not c.isspace():
                                cx, cy = (cx0 + cx1) / 2, (cy0 + cy1) / 2
                                if any(h.contains(pymupdf.Point(cx, cy)) for h in hidden):
                                    continue
                                key = (c, round(cx0), round(cy0))
                                if key in seen:  # stacked copy (outline / shadow / white underlay)
                                    res.deduped_chars += 1
                                    continue
                                seen.add(key)
                            chars.append((c, cx0, cy0, cx1, cy1, size, style))
                    for seg in _split_line_on_gaps(_chars_to_words(chars, horizontal)):
                        rb.lines.append(RawLine(page=pno, words=seg))
                if rb.lines:
                    res.blocks.append(rb)
    # remove dieline annotations that sit on an artwork layer, then rebuild letter-by-letter (curved) text
    res.blocks = [b for b in res.blocks if not _is_dieline_text(b)]
    res.blocks, res.arc_words = _merge_arc_letters(res.blocks)
    # duplicate embedded images (same picture placed twice)
    uniq = {}
    for pno, bb in res.images:
        uniq.setdefault((pno, tuple(round(v) for v in bb)), (pno, bb))
    res.images = list(uniq.values())
    return res


def _chars_to_words(chars, horizontal: bool) -> List[RawWord]:
    """Split on real spaces, and on gaps much wider than the line's own letter spacing (tracking-aware)."""
    words: List[RawWord] = []
    gaps = []
    prev = None
    for c, x0, y0, x1, y1, s, _st in chars:
        if not c.isspace() and prev is not None:
            gaps.append(x0 - prev)
        prev = None if c.isspace() else x1
    pos = sorted(g for g in gaps if g > 0)
    median = pos[len(pos) // 2] if len(pos) >= 3 else 0.0
    cur: Optional[RawWord] = None
    for c, x0, y0, x1, y1, s, st in chars:
        if c.isspace():
            if cur:
                words.append(cur)
            cur = None
            continue
        if cur is not None and horizontal:
            gap = x0 - cur.x1
            if gap > max(0.3 * max(s, 1), 2.5 * median):
                words.append(cur)
                cur = None
        if cur is None:
            cur = RawWord(c, x0, y0, x1, y1, s, st)
        else:
            cur.text += c
            cur.x1, cur.y0, cur.y1, cur.size = max(cur.x1, x1), min(cur.y0, y0), max(cur.y1, y1), max(cur.size, s)
    if cur:
        words.append(cur)
    return words


def _block_text(b: RawBlock) -> str:
    return " ".join(w.text for l in b.lines for w in l.words)


def _is_dieline_text(b: RawBlock) -> bool:
    lines = [" ".join(w.text for w in l.words).strip() for l in b.lines]
    return bool(lines) and all(DIELINE_TEXT.match(t) for t in lines if t)


def _merge_arc_letters(blocks: List[RawBlock]) -> Tuple[List[RawBlock], int]:
    """Curved headlines are set one letter per block: chain nearby letters back into words."""
    singles = [b for b in blocks if len(_block_text(b).replace(" ", "")) <= 2 and _block_text(b).replace(" ", "").isalpha()]
    if len(singles) < 3:
        return blocks, 0
    parent = list(range(len(singles)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    cen = [((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, max(b.size, 1)) for b in singles]
    for i in range(len(singles)):
        for j in range(i + 1, len(singles)):
            if singles[i].page != singles[j].page:
                continue
            (xi, yi, si), (xj, yj, sj) = cen[i], cen[j]
            if max(si, sj) / min(si, sj) > 1.3:
                continue
            if ((xi - xj) ** 2 + (yi - yj) ** 2) ** 0.5 <= 1.9 * max(si, sj):
                parent[find(i)] = find(j)
    groups: dict = {}
    for i in range(len(singles)):
        groups.setdefault(find(i), []).append(i)
    used, out_blocks, words_made = set(), [], 0
    for idxs in groups.values():
        if len(idxs) < 3:
            continue
        # chain order: start at an end of the arc, walk to the nearest unvisited letter
        pts = {i: cen[i] for i in idxs}
        far = max(((a, b) for a in idxs for b in idxs), key=lambda p: (pts[p[0]][0] - pts[p[1]][0]) ** 2 + (pts[p[0]][1] - pts[p[1]][1]) ** 2)
        start = far[0] if pts[far[0]][0] <= pts[far[1]][0] else far[1]
        order, left = [start], set(idxs) - {start}
        while left:
            lx, ly, _ = pts[order[-1]]
            nxt = min(left, key=lambda k: (pts[k][0] - lx) ** 2 + (pts[k][1] - ly) ** 2)
            order.append(nxt)
            left.remove(nxt)
        dists = [((pts[a][0] - pts[b][0]) ** 2 + (pts[a][1] - pts[b][1]) ** 2) ** 0.5 for a, b in zip(order, order[1:])]
        med = sorted(dists)[len(dists) // 2] if dists else 0
        words: List[RawWord] = []
        for k, i in enumerate(order):
            b = singles[i]
            t = _block_text(b).replace(" ", "")
            if words and (k == 0 or dists[k - 1] <= 1.5 * med):
                w = words[-1]
                w.text += t
                w.x0, w.y0, w.x1, w.y1 = min(w.x0, b.x0), min(w.y0, b.y0), max(w.x1, b.x1), max(w.y1, b.y1)
            else:
                words.append(RawWord(t, b.x0, b.y0, b.x1, b.y1, b.size))
        out_blocks.append(RawBlock(page=singles[idxs[0]].page, lines=[RawLine(page=singles[idxs[0]].page, words=words)]))
        used.update(id(singles[i]) for i in idxs)
        words_made += len(words)
    return [b for b in blocks if id(b) not in used] + out_blocks, words_made


def _merge_blocks(blocks: List[RawBlock]) -> List[RawBlock]:
    """Merge vertically adjacent blocks that look like one wrapped paragraph."""
    blocks = sorted(blocks, key=lambda b: (b.page, b.y0, b.x0))
    merged: List[RawBlock] = []
    for b in blocks:
        target = None
        for m in reversed(merged[-6:]):
            if m.page != b.page or m.method != b.method:
                continue
            size_ok = abs(m.lines[-1].size - b.lines[0].size) <= 0.12 * max(m.lines[-1].size, 1)
            st_a, st_b = m.lines[-1].words[-1].style, b.lines[0].words[0].style
            size_ok = size_ok and (not st_a or not st_b or st_a == st_b)  # same font and colour
            gap = b.y0 - m.y1
            # tight leading makes line boxes overlap; accept that as long as the next line starts lower
            gap_ok = -0.6 * b.size <= gap <= 0.6 * b.size and b.lines[0].y0 > m.lines[-1].y0 + 0.4 * b.size
            overlap = min(m.x1, b.x1) - max(m.x0, b.x0)
            narrower = min(m.x1 - m.x0, b.x1 - b.x0)
            ovl_ok = narrower > 0 and overlap >= 0.5 * narrower
            last_text = " ".join(w.text for w in m.lines[-1].words)
            ends_sentence = last_text.rstrip().endswith((".", "!", "?"))
            if size_ok and gap_ok and ovl_ok and not ends_sentence:
                target = m
                break
        if target:
            target.lines.extend(b.lines)
        else:
            merged.append(RawBlock(page=b.page, lines=list(b.lines), method=b.method, conf=b.conf))
    return _merge_fragments(merged)


def _merge_fragments(blocks: List[RawBlock]) -> List[RawBlock]:
    """Short, same-styled pieces that touch (e.g. 'NO ADDED' / 'SUGAR' in a round badge) become one element."""
    def short(b):
        return len(_block_text(b)) <= 20

    changed = True
    while changed:
        changed = False
        for i, a in enumerate(blocks):
            if not short(a):
                continue
            for j in range(i + 1, len(blocks)):
                b = blocks[j]
                if b.page != a.page or not short(b) or len(_block_text(a)) + len(_block_text(b)) > 32:
                    continue
                sa, sb = a.lines[0].words[0].style, b.lines[0].words[0].style
                if not sa or sa != sb or abs(a.size - b.size) > 0.15 * max(a.size, b.size):
                    continue
                gx = max(0.0, max(a.x0, b.x0) - min(a.x1, b.x1))
                gy = max(0.0, max(a.y0, b.y0) - min(a.y1, b.y1))
                if gx <= 0.5 * a.size and gy <= 0.5 * a.size:
                    lines = sorted(a.lines + b.lines, key=lambda l: (round(l.y0), l.x0))
                    blocks[i] = RawBlock(page=a.page, lines=lines, method=a.method, conf=a.conf)
                    del blocks[j]
                    changed = True
                    break
            if changed:
                break
    return blocks


# ----------------------------------------------------------------- OCR
def tesseract_available() -> bool:
    try:
        import pytesseract

        cmd = shutil.which("tesseract")
        if not cmd:
            for cand in (r"C:\Program Files\Tesseract-OCR\tesseract.exe", r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"):
                if Path(cand).exists():
                    pytesseract.pytesseract.tesseract_cmd = cand
                    cmd = cand
                    break
        if not cmd:
            return False
        pytesseract.get_tesseract_version()
        return True
    except Exception:
        return False


def ocr_blocks(png_path: Path, page_no: int) -> List[RawBlock]:
    import pytesseract

    img = Image.open(png_path).convert("RGB")
    data = pytesseract.image_to_data(img, output_type=pytesseract.Output.DICT, config="--psm 11")
    groups: dict = {}
    for i, txt in enumerate(data["text"]):
        txt = (txt or "").strip()
        conf = float(data["conf"][i])
        if not txt or conf < 30:
            continue
        key = (data["block_num"][i], data["par_num"][i])
        lk = data["line_num"][i]
        x, y, w, h = data["left"][i], data["top"][i], data["width"][i], data["height"][i]
        groups.setdefault(key, {}).setdefault(lk, []).append((RawWord(txt, x, y, x + w, y + h, h * 72 / 200), conf))
    blocks = []
    for key in sorted(groups):
        rb = RawBlock(page=page_no, method="ocr")
        confs = []
        for lk in sorted(groups[key]):
            ws = [w for w, _ in groups[key][lk]]
            confs += [c for _, c in groups[key][lk]]
            for seg in _split_line_on_gaps(ws):
                rb.lines.append(RawLine(page=page_no, words=seg))
        rb.conf = round(sum(confs) / len(confs), 1) if confs else None
        if rb.lines:
            blocks.append(rb)
    return blocks


# ----------------------------------------------------------------- vision
VisionRole = Literal[
    "brand", "flavour", "tagline", "weight", "ingredients", "nutrition", "allergen",
    "barcode", "claims", "manufacturer", "best_before", "recycling", "illustration", "other",
]


class VisionRegion(BaseModel):
    text: str = Field(default="", description="Exact transcription of the text in this region; empty for pure images")
    role: VisionRole
    panel: Literal["front", "back", "side", "unknown"] = "unknown"
    description: str = Field(default="", description="For illustrations/images: what is depicted, e.g. 'cartoon bee'")
    box_2d: List[int] = Field(description="[ymin, xmin, ymax, xmax] on a 0-1000 scale")


class VisionResult(BaseModel):
    regions: List[VisionRegion]


VISION_PROMPT = """You are reading a packaging artwork image for a design brief.
List every distinct region: each text block (brand, flavour name, taglines, weights,
ingredients, nutrition table, allergen statements, claims, manufacturer address,
best-before, recycling text, barcode) and every illustration/image/logo.
For each region give: the exact text as printed (preserve punctuation and case),
its role, which panel it is on (front/back/side/unknown; a single image may show
several panels side by side), a short description for illustrations (what is depicted,
e.g. 'cartoon bee', 'fish logo', 'bowl of granola'), and box_2d as
[ymin, xmin, ymax, xmax] normalised to 0-1000. Do not invent text you cannot read."""


def vision_regions(png_path: Path) -> VisionResult:
    return llm.generate(VISION_PROMPT, VisionResult, images=[png_path.read_bytes()], purpose="artwork vision")


# ----------------------------------------------------------------- helpers
def _bbox_norm(page, x0, y0, x1, y1, w, h) -> BBox:
    return BBox(page=page, x0=max(0.0, x0 / w), y0=max(0.0, y0 / h), x1=min(1.0, x1 / w), y1=min(1.0, y1 / h))


def area(b: BBox) -> float:
    return max(0.0, b.x1 - b.x0) * max(0.0, b.y1 - b.y0)


def intersect(a: BBox, b: BBox) -> float:
    if a.page != b.page:
        return 0.0
    return max(0.0, min(a.x1, b.x1) - max(a.x0, b.x0)) * max(0.0, min(a.y1, b.y1) - max(a.y0, b.y0))


def union(boxes: List[BBox]) -> BBox:
    return BBox(page=boxes[0].page, x0=min(b.x0 for b in boxes), y0=min(b.y0 for b in boxes),
                x1=max(b.x1 for b in boxes), y1=max(b.y1 for b in boxes))


def block_to_element(eid: str, b: RawBlock, w: float, h: float) -> ArtworkElement:
    words: List[Word] = []
    parts: List[str] = []
    pos = 0
    for li, line in enumerate(b.lines):
        for rw in line.words:
            if parts:
                parts.append(" ")
                pos += 1
            start = pos
            parts.append(rw.text)
            pos += len(rw.text)
            words.append(Word(text=rw.text, bbox=_bbox_norm(b.page, rw.x0, rw.y0, rw.x1, rw.y1, w, h), line=li, start=start, end=pos))
    return ArtworkElement(
        id=eid,
        text="".join(parts),
        bbox=_bbox_norm(b.page, b.x0, b.y0, b.x1, b.y1, w, h),
        method="ocr" if b.method == "ocr" else "native",
        ocr_confidence=b.conf,
        font_size=round(b.size, 2),
        words=words,
    )


# ----------------------------------------------------------------- roles
ROLE_RULES: List[Tuple[str, re.Pattern]] = [
    ("ingredients", re.compile(r"^\s*ingredients?\b|\bingredients?\s*:", re.I)),
    ("nutrition", re.compile(r"\bnutrition|\btypical values\b|\benergy\b.*\b(kj|kcal)\b|\bper\s*100\s*(g|ml)\b", re.I)),
    ("allergen", re.compile(r"\ballerg|\bcontains\s*:|\bmay contain\b", re.I)),
    ("best_before", re.compile(r"\bbest before\b|\bbbe\b|\buse by\b|\bbatch\b|\blot\s*(no|number)?\b", re.I)),
    ("recycling", re.compile(r"\brecycl|\bwidely recycled\b|\bdispose\b|\boprl\b", re.I)),
    ("manufacturer", re.compile(r"\b(ltd|limited|inc|llc|gmbh|plc)\b|\bco\.,|\bwww\.|@\w|\bproduced (by|in)\b|\bmanufactured\b|\bpacked (by|in)\b|\b[A-Z]{1,2}\d{1,2}[A-Z]?\s*\d[A-Z]{2}\b", re.I)),
]
# a pack weight: whole number of 2+ digits (so nutrient values like '1.1g' don't count)
WEIGHT_ONLY = re.compile(r"^\s*(net\s*(weight|wt\.?)?\s*:?)?\s*\d{2,}\s?(?:g|kg|ml|cl|l|oz|lbs?)\b\s*(\u212e|e)?[\s/()\d.,a-z]*$", re.I)
NUTRIENT_BADGE = re.compile(r"^\s*(calories|energy|fat|saturates|sugars|salt|sodium|protein|fibre|fiber|carbohydrates?)\b.*\d|^\s*\d+\s?(kj|kcal)\b", re.I)
# US Nutrition Facts / EU table body: two or more nutrient terms
NUTRITION_TERMS = re.compile(r"total fat|saturated fat|trans fat|cholesterol|sodium|carbohydrate|dietary fib|total sugars|added sugars|"
                             r"protein|vitamin [a-z]|calcium|iron|potassium|amount per serving|calories|daily value|serving size|"
                             r"servings per|saturates|fibre|salt", re.I)
PERCENT_ONLY = re.compile(r"^\s*\d+(?:[.,]\d+)?\s?%\s*$")
BARCODE_DIGITS = re.compile(r"^\s*\d(?:[\s-]?\d){7,13}\s*$")
CLAIM = re.compile(r"\b(free|no added|no artificial|high in|high[- ]\w+|source of|rich in|vegan|vegetarian|plant[- ]based|gluten|natural|"
                   r"organic|wholegrain|whole grain|low in|reduced|suitable for|oven[- ]baked|baked|certified|non[- ]gmo|gmo|keto|protein)\b", re.I)
NUTRIENT_WORDS = re.compile(r"\b(energy|fat|saturates|carbohydrate|sugars|fibre|fiber|protein|salt|sodium|kcal|kj)\b", re.I)
NUTRIENT_VALUES = re.compile(r"^[\s\d.,<>~/()%a-zA-Z]*\d+(?:[.,]\d+)?\s?(g|mg|kj|kcal|%)\b", re.I)
HEADING_ROLES = {"ingredients", "nutrition"}


def classify(elements: List[ArtworkElement]) -> None:
    for el in elements:
        if el.role_source != "rules" or el.method in ("vision", "raster") or el.role == "illustration":
            continue
        t = el.text
        role = "other"
        if BARCODE_DIGITS.match(t):
            role = "barcode"
        else:
            for r, pat in ROLE_RULES:
                if pat.search(t):
                    role = r
                    break
            if role == "other" and NUTRIENT_BADGE.match(t) and len(t) < 40:
                role = "nutrition"  # front-of-pack reference-intake badges ("Fat 3.8g")
            if role == "other" and len(set(m.group(0).lower() for m in NUTRITION_TERMS.finditer(t))) >= 2:
                role = "nutrition"
            if role == "other" and WEIGHT_ONLY.match(t) and len(t) < 40:
                role = "weight"
            if role == "other" and CLAIM.search(t) and len(t) < 120:
                role = "claims"
        el.role = role

    # small fragments ("4%", "Calories", "1.1g") touching a nutrition element belong to it
    for _ in range(3):
        for el in elements:
            if el.role != "other" or len(el.text) > 14 or el.text.startswith("["):
                continue
            if not (PERCENT_ONLY.match(el.text) or re.search(r"\d", el.text) or NUTRITION_TERMS.search(el.text)):
                continue
            h = max(el.bbox.y1 - el.bbox.y0, 0.004)
            for o in elements:
                if o is el or o.role != "nutrition" or o.bbox.page != el.bbox.page:
                    continue
                gx = max(0.0, max(o.bbox.x0, el.bbox.x0) - min(o.bbox.x1, el.bbox.x1))
                gy = max(0.0, max(o.bbox.y0, el.bbox.y0) - min(o.bbox.y1, el.bbox.y1))
                if gx < 2.5 * h and gy < 0.8 * h:
                    el.role = "nutrition"
                    break

    # headings pass their role down to the block directly below (and nutrition tables chain)
    by_page = sorted(elements, key=lambda e: (e.bbox.page, e.bbox.y0))
    for el in by_page:
        if el.role not in HEADING_ROLES or len(el.text) > 40:
            continue
        cur = el
        for _ in range(12):
            below = _next_below(cur, by_page)
            if below is None or below.role not in ("other", "claims", "weight"):
                break
            if el.role == "nutrition" and not (NUTRIENT_WORDS.search(below.text) or NUTRIENT_VALUES.match(below.text) or "per" in below.text.lower()):
                break
            below.role = el.role
            cur = below
            if el.role == "ingredients":
                break

    # brand / flavour: biggest type on each page (front-of-pack hierarchy)
    for page in {e.bbox.page for e in elements}:
        texts = [e for e in elements if e.bbox.page == page and e.font_size and e.role == "other"
                 and len(e.text.split()) <= 5 and e.method != "vision" and sum(c.isalpha() for c in e.text) >= 3]
        texts.sort(key=lambda e: -(e.font_size or 0))
        if texts:
            texts[0].role = "brand"
            if len(texts) > 1 and (texts[1].font_size or 0) >= 0.6 * (texts[0].font_size or 1):
                texts[1].role = "flavour"


def _next_below(el: ArtworkElement, ordered: List[ArtworkElement]) -> Optional[ArtworkElement]:
    best, best_gap = None, 1e9
    h = max(el.bbox.y1 - el.bbox.y0, 0.005)
    for o in ordered:
        if o is el or o.bbox.page != el.bbox.page or o.bbox.y0 < el.bbox.y1 - 0.3 * h:
            continue
        overlap = min(o.bbox.x1, el.bbox.x1) - max(o.bbox.x0, el.bbox.x0)
        if overlap <= 0 and abs(o.bbox.x0 - el.bbox.x0) > 0.02:
            continue
        gap = o.bbox.y0 - el.bbox.y1
        if gap < best_gap and gap < 4 * h:
            best, best_gap = o, gap
    return best


FRONT_ROLES = {"brand", "flavour", "tagline", "illustration"}
BACK_ROLES = {"ingredients", "nutrition", "allergen", "manufacturer", "best_before", "recycling", "barcode"}


def assign_panels(elements: List[ArtworkElement]) -> List[str]:
    """Rule-based panel assignment for elements that vision did not label. Returns notes."""
    notes = []
    for page in sorted({e.bbox.page for e in elements}):
        els = [e for e in elements if e.bbox.page == page]
        unl = [e for e in els if e.panel == "unknown"]
        if not unl:
            continue
        cx = lambda e: (e.bbox.x0 + e.bbox.x1) / 2  # noqa: E731
        cy = lambda e: (e.bbox.y0 + e.bbox.y1) / 2  # noqa: E731
        front = [e for e in els if e.role in FRONT_ROLES]
        back = [e for e in els if e.role in BACK_ROLES]
        if front and back:
            # try a vertical split (side-by-side panels), then a horizontal one
            for axis, get in (("x", cx), ("y", cy)):
                fmax, bmin = max(get(e) for e in front), min(get(e) for e in back)
                fmin, bmax = min(get(e) for e in front), max(get(e) for e in back)
                split = None
                if fmax < bmin:
                    split, front_low = (fmax + bmin) / 2, True
                elif bmax < fmin:
                    split, front_low = (bmax + fmin) / 2, False
                if split is not None:
                    for e in unl:
                        low = get(e) < split
                        e.panel = "front" if low == front_low else "back"
                    notes.append(f"Page {page}: panels split on {axis}={split:.2f} from detected roles")
                    break
            else:
                for e in unl:
                    e.panel = "front" if e.role in FRONT_ROLES else ("back" if e.role in BACK_ROLES else "unknown")
        elif back and not front:
            for e in unl:
                e.panel = "back"
        elif front and not back:
            for e in unl:
                e.panel = "front"
    return notes


# ----------------------------------------------------------------- barcode bars
def detect_barcode_bars(png_path: Path, digits: BBox) -> Optional[BBox]:
    """Find the bar pattern directly above (or around) barcode digits in the raster."""
    img = Image.open(png_path).convert("L")
    W, H = img.size
    dx0, dx1 = digits.x0 * W, digits.x1 * W
    dy0, dy1 = digits.y0 * H, digits.y1 * H
    dw = dx1 - dx0
    x0 = int(max(0, dx0 - 0.25 * dw))
    x1 = int(min(W, dx1 + 0.25 * dw))
    top = int(max(0, dy0 - 1.6 * dw))
    bottom = int(min(H, dy0 + 0.15 * (dy1 - dy0)))  # stop above the digit glyphs
    if x1 - x0 < 10 or bottom - top < 10:
        return None
    crop = np.asarray(img.crop((x0, top, x1, bottom)), dtype=np.uint8)
    dark = crop < 110
    transitions = np.abs(np.diff(dark.astype(np.int8), axis=1)).sum(axis=1)
    bar_rows = transitions >= 24
    if bar_rows.sum() < 5:
        return None
    rows = np.where(bar_rows)[0]
    # contiguous run nearest to the digits (bottom of crop)
    run_end = rows[-1]
    run_start = run_end
    for r in reversed(rows[:-1]):
        if run_start - r <= 2:
            run_start = r
        else:
            break
    cols = np.where(dark[run_start:run_end + 1].any(axis=0))[0]
    if len(cols) == 0:
        return None
    bx0, bx1 = x0 + cols[0], x0 + cols[-1] + 1
    by0, by1 = top + run_start, top + run_end + 1
    by1 = max(by1, int(dy1))  # include the digits (they sit in the bars' guard area)
    return BBox(page=digits.page, x0=bx0 / W, y0=by0 / H, x1=bx1 / W, y1=by1 / H)


def find_barcodes_raster(png_path: Path, page: int) -> List[BBox]:
    """Locate barcode-like regions with no help from text: many vertical bars (dense left-right
    transitions) and almost no up-down transitions inside the region. Best candidate first."""
    img = Image.open(png_path).convert("L")
    scale = min(1.0, 1600 / max(img.size))
    if scale < 1:
        img = img.resize((int(img.width * scale), int(img.height * scale)))
    a = np.asarray(img, dtype=np.uint8) < 110
    H, W = a.shape
    cell = 6
    Hc, Wc = H // cell, W // cell
    if Hc < 4 or Wc < 4:
        return []
    h_tr = np.abs(np.diff(a.astype(np.int8), axis=1))[: Hc * cell, : Wc * cell - 1]
    v_tr = np.abs(np.diff(a.astype(np.int8), axis=0))[: Hc * cell - 1, : Wc * cell]
    h_tr = np.pad(h_tr, ((0, 0), (0, 1)))
    v_tr = np.pad(v_tr, ((0, 1), (0, 0)))
    hd = h_tr.reshape(Hc, cell, Wc, cell).mean(axis=(1, 3))
    vd = v_tr.reshape(Hc, cell, Wc, cell).mean(axis=(1, 3))
    mask = (hd > 0.12) & (vd < 0.035)
    seen = np.zeros_like(mask, dtype=bool)
    found = []
    for y in range(Hc):
        for x in range(Wc):
            if not mask[y, x] or seen[y, x]:
                continue
            stack, cells = [(y, x)], []
            seen[y, x] = True
            while stack:
                cy, cx = stack.pop()
                cells.append((cy, cx))
                for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                    if 0 <= ny < Hc and 0 <= nx < Wc and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
            ys = [c[0] for c in cells]
            xs = [c[1] for c in cells]
            bw, bh = (max(xs) - min(xs) + 1) * cell, (max(ys) - min(ys) + 1) * cell
            fill = len(cells) / ((max(xs) - min(xs) + 1) * (max(ys) - min(ys) + 1))
            if bw >= 40 and bh >= 18 and 0.5 <= bw / bh <= 5 and fill >= 0.45:
                found.append((len(cells) * fill, BBox(page=page, x0=min(xs) * cell / W, y0=min(ys) * cell / H,
                                                    x1=(max(xs) + 1) * cell / W, y1=(max(ys) + 1) * cell / H)))
    return [b for _, b in sorted(found, key=lambda t: -t[0])]


# ----------------------------------------------------------------- reconcile
def reconcile_vision(elements: List[ArtworkElement], regions: List[VisionRegion], page: int, next_id) -> Tuple[int, int, int]:
    snapped = added = labelled = 0
    for r in regions:
        if len(r.box_2d) != 4:
            continue
        ymin, xmin, ymax, xmax = [max(0, min(1000, v)) / 1000 for v in r.box_2d]
        if xmax <= xmin or ymax <= ymin:
            continue
        vb = BBox(page=page, x0=xmin, y0=ymin, x1=xmax, y1=ymax)
        hits = []
        for e in elements:
            if e.bbox.page != page or e.method in ("vision",):
                continue
            is_image = e.text.startswith("[")
            if r.role == "illustration" and not is_image:
                continue  # a picture region must never relabel the copy printed over it
            if r.role != "illustration" and is_image:
                continue
            inter = intersect(vb, e.bbox)
            if inter <= 0:
                if r.text and len(r.text) >= 6 and fuzz.ratio(r.text.lower(), e.text.lower()) >= 88:
                    hits.append(e)
                continue
            comparable = area(vb) <= 4 * max(area(e.bbox), 1e-9)  # boxes of similar size
            text_ok = bool(r.text) and fuzz.partial_ratio(r.text.lower(), e.text.lower()) >= 80
            if is_image or (inter >= 0.5 * area(e.bbox) and (comparable or text_ok)):
                hits.append(e)
        if hits:
            for e in hits:
                if r.role != "other" and e.role_source != "raster":
                    e.role = r.role
                    e.role_source = "vision"
                    labelled += 1
                if e.role == "illustration" and r.description and e.text == "[illustration]":
                    e.text = f"[illustration: {r.description.strip()[:120]}]"  # lets the imagery check see what it shows
                if r.panel != "unknown":
                    e.panel = r.panel
            snapped += 1
            continue
        text = r.text.strip() if r.text else ""
        if r.role == "illustration":
            text = f"[illustration: {r.description or 'image'}]"
        if not text:
            continue
        elements.append(ArtworkElement(
            id=next_id(), text=text, bbox=vb, method="vision", role=r.role, role_source="vision",
            panel=r.panel, words=[Word(text=text, bbox=vb, line=0, start=0, end=len(text))],
        ))
        added += 1
    return snapped, added, labelled


# ----------------------------------------------------------------- main entry
@dataclass
class ArtworkResult:
    elements: List[ArtworkElement]
    detail: str
    warnings: List[str]


def mark_product_name(elements: List[ArtworkElement], email_text: str) -> Optional[str]:
    """The flavour/product name is the short artwork text the email itself names (e.g. 'Berry Crunch')."""
    from .locate import normalize

    em = normalize(email_text or "")
    hits = [e for e in elements if not e.text.startswith("[") and 1 <= len(e.text.split()) <= 4
            and sum(c.isalpha() for c in e.text) >= 4 and normalize(e.text) and normalize(e.text) in em
            and e.role in ("other", "brand", "flavour")]
    for e in hits:
        e.role = "flavour"
    if hits:
        names = {normalize(h.text) for h in hits}
        for e in elements:  # the type-size flavour guess no longer applies; the brand guess stays
            if e in hits or e.role_source != "rules":
                continue
            if e.role == "flavour" or (e.role == "brand" and normalize(e.text) in names):
                e.role = "other"
    return hits[0].text if hits else None


def read_artwork(pid: str, original: Path, pages: List[ArtworkPage], use_vision: bool, email_text: str = "") -> ArtworkResult:
    warnings: List[str] = []
    counter = [0]

    def next_id():
        counter[0] += 1
        return f"A{counter[0]:03d}"

    blocks: List[RawBlock] = []
    page_dims: dict[int, Tuple[float, float]] = {}
    image_boxes = []
    nat: Optional[NativeResult] = None
    if original.suffix == ".pdf":
        nat = native_blocks(original)
        for pno, w, h in nat.sizes:
            page_dims[pno] = (w, h)
        blocks.extend(nat.blocks)
        image_boxes = nat.images

    have_tess = tesseract_available()
    native_counts = {p.n: 0 for p in pages}
    for b in blocks:
        native_counts[b.page] = native_counts.get(b.page, 0) + sum(len(l.words) for l in b.lines)
    for p in pages:
        p.word_count = native_counts.get(p.n, 0)
        p.text_source = "native" if p.word_count else "none"
        if p.word_count < SPARSE_WORDS:
            if have_tess:
                ob = ocr_blocks(store.page_png_path(pid, p.n), p.n)
                blocks = [b for b in blocks if b.page != p.n] + ob
                page_dims[p.n] = (p.width_px, p.height_px)
                p.word_count = sum(len(l.words) for b in ob for l in b.lines)
                p.text_source = "ocr"
            else:
                warnings.append(
                    f"Page {p.n}: little or no native text ({p.word_count} words) and Tesseract is not installed, so OCR was skipped"
                    + ("; relying on Gemini vision boxes (approximate)" if use_vision else "")
                )
        if p.n not in page_dims:
            page_dims[p.n] = (p.width_px, p.height_px)

    blocks = _merge_blocks(blocks)
    elements: List[ArtworkElement] = []
    for b in blocks:
        w, h = page_dims[b.page]
        elements.append(block_to_element(next_id(), b, w, h))
    for pno, (x0, y0, x1, y1) in image_boxes:
        w, h = page_dims[pno]
        bb = _bbox_norm(pno, x0, y0, x1, y1, w, h)
        elements.append(ArtworkElement(id=next_id(), text="[illustration]", bbox=bb, method="native", role="illustration", words=[]))

    classify(elements)
    mark_product_name(elements, email_text)

    # barcode: (1) its own PDF layer, (2) bars above native/OCR digits, (3) stripe pattern in the raster
    for pno, (x0, y0, x1, y1) in (nat.barcode_rects if nat else []):
        w, h = page_dims[pno]
        elements.append(ArtworkElement(id=next_id(), text="[barcode]", bbox=_bbox_norm(pno, x0, y0, x1, y1, w, h),
                                       method="native", role="barcode", role_source="rules", words=[]))
    if not any(e.role == "barcode" and e.text.startswith("[") for e in elements):
        for el in list(elements):
            if el.role == "barcode" and el.method in ("native", "ocr"):
                bars = detect_barcode_bars(store.page_png_path(pid, el.bbox.page), el.bbox)
                if bars:
                    elements.append(ArtworkElement(
                        id=next_id(), text="[barcode bars]", bbox=bars, method="raster", role="barcode",
                        role_source="raster", panel=el.panel, words=[],
                    ))
    if not any(e.role == "barcode" for e in elements):
        for p in pages:
            for bb in find_barcodes_raster(store.page_png_path(pid, p.n), p.n)[:1]:
                elements.append(ArtworkElement(id=next_id(), text="[barcode bars]", bbox=bb, method="raster",
                                               role="barcode", role_source="raster", words=[]))

    vision_note = ""
    if use_vision:
        try:
            s = a = l = 0
            for p in pages:
                res = vision_regions(store.page_png_path(pid, p.n))
                ds, da, dl = reconcile_vision(elements, res.regions, p.n, next_id)
                s, a, l = s + ds, a + da, l + dl
                if p.text_source == "none" and da:
                    p.text_source = "vision"
            vision_note = f"; Gemini vision: {s} regions snapped to real text, {a} added as approximate, {l} roles labelled"
        except llm.LLMError as e:
            warnings.append(f"{e}. Continuing with native/OCR text and rule-based roles.")
            vision_note = "; vision skipped (Gemini error)"
    else:
        vision_note = f"; vision skipped ({llm.unavailable_reason()}), roles from rules"

    # panels from the dieline itself are ground truth: they override vision and rules
    cad = 0
    for e in elements:
        cols = (nat.panel_cols.get(e.bbox.page) if nat else None) or []
        if not cols:
            continue
        w, _ = page_dims[e.bbox.page]
        cx = (e.bbox.x0 + e.bbox.x1) / 2 * w
        for x0, x1, name in cols:
            if x0 <= cx <= x1:
                e.panel = name
                cad += 1
                break
    panel_notes = [] if cad else assign_panels(elements)
    elements.sort(key=lambda e: (e.bbox.page, round(e.bbox.y0, 3), e.bbox.x0))
    for i, e in enumerate(elements, start=1):
        e.id = f"A{i:03d}"

    srcs = ", ".join(f"p{p.n}: {p.word_count} words ({p.text_source})" for p in pages)
    detail = f"{len(elements)} elements; {srcs}{vision_note}"
    if nat:
        extras = []
        if nat.hidden_layers:
            extras.append(f"{len(nat.hidden_layers)} non-printing layers ignored ({', '.join(nat.hidden_layers[:4])}{'…' if len(nat.hidden_layers) > 4 else ''})")
        if nat.hidden_spans:
            extras.append(f"{nat.hidden_spans} covered text lines skipped")
        if nat.deduped_chars:
            extras.append(f"{nat.deduped_chars} stacked duplicate letters merged")
        if nat.arc_words:
            extras.append(f"{nat.arc_words} curved-text words rebuilt")
        if cad:
            names = sorted({n for cols in nat.panel_cols.values() for _, _, n in cols})
            extras.append(f"panels from dieline: {', '.join(names)}")
        if extras:
            detail += "; " + "; ".join(extras)
    if not have_tess:
        detail += "; Tesseract not installed (OCR off)"
    if panel_notes:
        warnings_detail = "; ".join(panel_notes)
        detail += f"; {warnings_detail}"
    if not any(e.text and not e.text.startswith("[") for e in elements):
        warnings.append("No readable text was found on the artwork. Install Tesseract or set GEMINI_API_KEY to read flattened artwork.")
    return ArtworkResult(elements=elements, detail=detail, warnings=warnings)
