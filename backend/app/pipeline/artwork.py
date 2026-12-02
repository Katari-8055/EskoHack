"""Stage 3: read the artwork.

Order of trust: native PDF text > OCR (Tesseract, optional) > Gemini vision.
Vision supplies roles/panels and fills gaps; its boxes are snapped onto real text
boxes where they overlap and are otherwise marked as vision (approximate).
"""
from __future__ import annotations

import logging
import os
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Literal, Optional, Tuple, Union

import numpy as np
import pymupdf
from PIL import Image, ImageEnhance, ImageFilter, ImageOps
from pydantic import BaseModel, Field
from rapidfuzz import fuzz

from .. import llm, store
from ..models import ArtworkElement, ArtworkPage, BBox, ExtractionSummary, Word

log = logging.getLogger("packpilot.artwork")

SPARSE_WORDS = int(os.getenv("OCR_SPARSE_WORDS", "20"))
OCR_DPI = int(os.getenv("OCR_DPI", "300"))
MAX_OCR_EDGE = 5000
OCR_CONF_HIGH = float(os.getenv("OCR_CONF_HIGH", "85"))
OCR_CONF_MEDIUM = float(os.getenv("OCR_CONF_MEDIUM", "60"))


# ----------------------------------------------------------------- raw lines
@dataclass
class RawWord:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    size: float = 0.0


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


def native_blocks(pdf_path: Path) -> Tuple[List[RawBlock], List[Tuple[int, float, float]], List[Tuple[int, Tuple[float, float, float, float]]]]:
    """Returns text blocks (page coords in points), page sizes and image boxes."""
    blocks: List[RawBlock] = []
    sizes = []
    images = []
    with pymupdf.open(pdf_path) as doc:
        for pno, page in enumerate(doc, start=1):
            sizes.append((pno, page.rect.width, page.rect.height))
            raw = page.get_text("rawdict")
            for b in raw["blocks"]:
                if b.get("type") == 1:
                    x0, y0, x1, y1 = b["bbox"]
                    if (x1 - x0) * (y1 - y0) > 0.002 * page.rect.width * page.rect.height:
                        images.append((pno, (x0, y0, x1, y1)))
                    continue
                rb = RawBlock(page=pno)
                for ln in b.get("lines", []):
                    words: List[RawWord] = []
                    cur: Optional[RawWord] = None
                    for span in ln.get("spans", []):
                        size = float(span.get("size", 0))
                        for ch in span.get("chars", []):
                            c = ch["c"]
                            cx0, cy0, cx1, cy1 = ch["bbox"]
                            if c.isspace():
                                if cur:
                                    words.append(cur)
                                cur = None
                                continue
                            if cur is None:
                                cur = RawWord(c, cx0, cy0, cx1, cy1, size)
                            else:
                                cur.text += c
                                cur.x1 = max(cur.x1, cx1)
                                cur.y0 = min(cur.y0, cy0)
                                cur.y1 = max(cur.y1, cy1)
                                cur.size = max(cur.size, size)
                    if cur:
                        words.append(cur)
                    for seg in _split_line_on_gaps(words):
                        rb.lines.append(RawLine(page=pno, words=seg))
                if rb.lines:
                    blocks.append(rb)
            # vector drawings are ignored here (barcode bars are found from raster)
    return blocks, sizes, images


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
            gap = b.y0 - m.y1
            gap_ok = -0.2 * b.size <= gap <= 0.6 * b.size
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
    return merged


# ----------------------------------------------------------------- OCR
@dataclass
class OCRPreprocessConfig:
    fix_orientation: bool = True
    grayscale: bool = True
    autocontrast: bool = True
    contrast_factor: float = 1.25
    denoise: bool = False
    threshold: Optional[int] = None


def _resolve_tesseract_cmd() -> Optional[str]:
    env_cmd = os.getenv("TESSERACT_CMD", "").strip()
    if env_cmd:
        p = Path(env_cmd)
        if p.exists():
            return str(p)
        found = shutil.which(env_cmd)
        if found:
            return found
    cmd = shutil.which("tesseract")
    if cmd:
        return cmd
    if os.name == "nt":
        candidates = (
            r"C:\Program Files\Tesseract-OCR\tesseract.exe",
            r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
        )
    else:
        candidates = (
            "/opt/homebrew/bin/tesseract",
            "/usr/local/bin/tesseract",
            "/usr/bin/tesseract",
        )
    for cand in candidates:
        if Path(cand).exists():
            return cand
    return None


def tesseract_status() -> dict:
    """Detect Tesseract executable and return availability, path, version, and actionable error."""
    try:
        import pytesseract
    except ImportError:
        return {
            "available": False,
            "cmd": None,
            "version": None,
            "error": "Python package 'pytesseract' is not installed. Run: pip install -r backend/requirements.txt",
        }

    env_cmd = os.getenv("TESSERACT_CMD", "").strip()
    cmd = _resolve_tesseract_cmd()
    if not cmd:
        if env_cmd:
            err = f"TESSERACT_CMD='{env_cmd}' was not found. Verify the path or install Tesseract OCR."
        else:
            err = (
                "Tesseract executable not found. Install Tesseract OCR and add it to PATH, "
                "or set TESSERACT_CMD in .env."
            )
        return {"available": False, "cmd": None, "version": None, "error": err}

    try:
        pytesseract.pytesseract.tesseract_cmd = cmd
        ver = pytesseract.get_tesseract_version()
        return {"available": True, "cmd": cmd, "version": str(ver), "error": None}
    except Exception as e:
        return {
            "available": False,
            "cmd": cmd,
            "version": None,
            "error": f"Tesseract found at '{cmd}' but failed to run: {e}",
        }


def tesseract_available() -> bool:
    return bool(tesseract_status()["available"])


def preprocess_for_ocr(img: Image.Image, cfg: Optional[OCRPreprocessConfig] = None) -> Image.Image:
    """Modular, gentle image preprocessing for packaging artwork OCR."""
    cfg = cfg or OCRPreprocessConfig()
    out = img
    if cfg.fix_orientation:
        out = ImageOps.exif_transpose(out)
    if cfg.grayscale:
        out = out.convert("L")
    else:
        out = out.convert("RGB")
    if cfg.autocontrast:
        out = ImageOps.autocontrast(out, cutoff=1)
    if cfg.contrast_factor and cfg.contrast_factor != 1.0:
        out = ImageEnhance.Contrast(out).enhance(cfg.contrast_factor)
    if cfg.denoise:
        out = out.filter(ImageFilter.MedianFilter(size=3))
    if cfg.threshold is not None:
        t = int(cfg.threshold)
        out = out.point(lambda p: 255 if p > t else 0)
    return out


def render_page_for_ocr(original: Path, page_no: int, dpi: int = OCR_DPI) -> Image.Image:
    """Render a PDF page at OCR_DPI (~300 DPI) or load an image file for OCR."""
    if original.suffix.lower() == ".pdf":
        with pymupdf.open(original) as doc:
            page = doc[page_no - 1]
            zoom = dpi / 72.0
            longest = max(page.rect.width, page.rect.height) * zoom
            if longest > MAX_OCR_EDGE:
                zoom *= MAX_OCR_EDGE / longest
            pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
            return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    img = Image.open(original)
    img.load()
    img = ImageOps.exif_transpose(img).convert("RGB")
    if max(img.size) > MAX_OCR_EDGE:
        s = MAX_OCR_EDGE / max(img.size)
        img = img.resize((int(img.width * s), int(img.height * s)), Image.LANCZOS)
    return img


def _parse_ocr_conf(val) -> Optional[float]:
    """Normalize a raw Tesseract confidence value to 0-100, or None if missing/invalid."""
    if val is None or val == "":
        return None
    try:
        c = float(val)
    except (TypeError, ValueError):
        return None
    if c < 0:
        return None
    return round(min(100.0, max(0.0, c)), 1)


def classify_ocr_confidence(conf: Optional[float]) -> Optional[Literal["high", "medium", "low"]]:
    if conf is None:
        return None
    if conf >= OCR_CONF_HIGH:
        return "high"
    if conf >= OCR_CONF_MEDIUM:
        return "medium"
    return "low"


def ocr_blocks(
    source: Union[Path, Image.Image],
    page_no: int,
    preprocess: Optional[OCRPreprocessConfig] = None,
) -> List[RawBlock]:
    import pytesseract

    if isinstance(source, Image.Image):
        img = source
    else:
        img = Image.open(source)
        img.load()
    proc_img = preprocess_for_ocr(img, preprocess)
    data = pytesseract.image_to_data(proc_img, output_type=pytesseract.Output.DICT, config="--psm 11")
    groups: dict = {}
    texts = data.get("text", [])
    confs = data.get("conf", [])
    for i, txt in enumerate(texts):
        txt = (txt or "").strip()
        if not txt:
            continue
        raw_conf = confs[i] if i < len(confs) else None
        conf = _parse_ocr_conf(raw_conf)
        key = (data["block_num"][i], data["par_num"][i])
        lk = data["line_num"][i]
        x, y, w, h = data["left"][i], data["top"][i], data["width"][i], data["height"][i]
        if w <= 0 or h <= 0:
            continue
        groups.setdefault(key, {}).setdefault(lk, []).append((RawWord(txt, x, y, x + w, y + h, h * 72 / OCR_DPI), conf))
    blocks = []
    for key in sorted(groups):
        rb = RawBlock(page=page_no, method="ocr")
        weighted_sum = 0.0
        weight_total = 0
        for lk in sorted(groups[key]):
            ws = [w for w, _ in groups[key][lk]]
            for w_obj, c in groups[key][lk]:
                if c is not None:
                    wlen = max(len(w_obj.text), 1)
                    weighted_sum += c * wlen
                    weight_total += wlen
            for seg in _split_line_on_gaps(ws):
                rb.lines.append(RawLine(page=page_no, words=seg))
        rb.conf = round(weighted_sum / weight_total, 1) if weight_total > 0 else None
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
    is_ocr = b.method == "ocr"
    conf_level = classify_ocr_confidence(b.conf) if is_ocr else None
    return ArtworkElement(
        id=eid,
        text="".join(parts),
        bbox=_bbox_norm(b.page, b.x0, b.y0, b.x1, b.y1, w, h),
        method="ocr" if is_ocr else "native",
        extraction_method="tesseract" if is_ocr else "native_pdf",
        ocr_confidence=b.conf if is_ocr else None,
        confidence_level=conf_level,
        needs_verification=(is_ocr and (conf_level == "low" or b.conf is None)),
        verification_status="verified" if not is_ocr else "unverified",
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
WEIGHT_ONLY = re.compile(r"^\s*(net\s*(weight|wt\.?)?\s*:?)?\s*\d+(?:[.,]\d+)?\s?(?:g|kg|ml|cl|l|oz|lbs?)\b\s*(\u212e|e)?[\s/()\d.,a-z]*$", re.I)
BARCODE_DIGITS = re.compile(r"^\s*\d(?:[\s-]?\d){7,13}\s*$")
CLAIM = re.compile(r"\b(free|no added|no artificial|high in|source of|rich in|vegan|vegetarian|plant[- ]based|gluten|natural|organic|wholegrain|low in|reduced|suitable for)\b", re.I)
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
            if role == "other" and WEIGHT_ONLY.match(t) and len(t) < 40:
                role = "weight"
            if role == "other" and CLAIM.search(t) and len(t) < 120:
                role = "claims"
        el.role = role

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
                 and len(e.text.split()) <= 5 and e.method != "vision"]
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
            if e.role == "illustration" and r.role != "illustration":
                continue
            inter = intersect(vb, e.bbox)
            if inter > 0 and (inter >= 0.5 * area(e.bbox) or inter >= 0.5 * area(vb)):
                hits.append(e)
            elif r.text and len(r.text) >= 6 and fuzz.ratio(r.text.lower(), e.text.lower()) >= 88:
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
            id=next_id(), text=text, bbox=vb, method="vision", extraction_method="gemini_vision",
            ocr_confidence=None, confidence_level=None, needs_verification=(r.role != "illustration"),
            verification_status="unverified", role=r.role, role_source="vision",
            panel=r.panel, words=[Word(text=text, bbox=vb, line=0, start=0, end=len(text))],
        ))
        added += 1
    return snapped, added, labelled


def compute_extraction_summary(elements: List[ArtworkElement], tess_status: Optional[dict] = None) -> ExtractionSummary:
    st = tess_status if tess_status is not None else tesseract_status()
    text_els = [e for e in elements if e.text and not e.text.startswith("[")]
    native_cnt = sum(1 for e in text_els if e.method == "native" or e.extraction_method == "native_pdf")
    ocr_cnt = sum(1 for e in text_els if e.method == "ocr" or e.extraction_method == "tesseract")
    vision_cnt = sum(1 for e in text_els if e.method == "vision" or e.extraction_method == "gemini_vision")
    high_cnt = sum(1 for e in text_els if e.confidence_level == "high")
    med_cnt = sum(1 for e in text_els if e.confidence_level == "medium")
    low_cnt = sum(1 for e in text_els if e.confidence_level == "low")
    unver_low = sum(1 for e in text_els if e.confidence_level == "low" and e.verification_status == "unverified")
    ver_cnt = sum(1 for e in text_els if e.verification_status == "verified")
    corr_cnt = sum(1 for e in text_els if e.verification_status == "corrected")
    return ExtractionSummary(
        total_elements=len(text_els),
        native_pdf_elements=native_cnt,
        ocr_elements=ocr_cnt,
        vision_elements=vision_cnt,
        high_confidence_elements=high_cnt,
        medium_confidence_elements=med_cnt,
        low_confidence_elements=low_cnt,
        unverified_low_confidence_elements=unver_low,
        verified_elements=ver_cnt,
        corrected_elements=corr_cnt,
        tesseract_available=bool(st["available"]),
        tesseract_error=st.get("error"),
        thresholds={"high": OCR_CONF_HIGH, "medium": OCR_CONF_MEDIUM},
    )


def _usable_native_words(blocks: List[RawBlock], page_no: int) -> int:
    return sum(
        1
        for b in blocks if b.page == page_no
        for ln in b.lines
        for w in ln.words
        if any(c.isalnum() for c in w.text)
    )


# ----------------------------------------------------------------- main entry
@dataclass
class ArtworkResult:
    elements: List[ArtworkElement]
    detail: str
    warnings: List[str]
    summary: Optional[ExtractionSummary] = None


def read_artwork(pid: str, original: Path, pages: List[ArtworkPage], use_vision: bool) -> ArtworkResult:
    warnings: List[str] = []
    counter = [0]

    def next_id():
        counter[0] += 1
        return f"A{counter[0]:03d}"

    blocks: List[RawBlock] = []
    native_dims: dict[int, Tuple[float, float]] = {}
    ocr_dims: dict[int, Tuple[float, float]] = {}
    image_boxes = []
    if original.suffix.lower() == ".pdf":
        nb, sizes, image_boxes = native_blocks(original)
        for pno, w, h in sizes:
            native_dims[pno] = (w, h)
        blocks.extend(nb)

    tess_st = tesseract_status()
    have_tess = bool(tess_st["available"])
    native_counts = {p.n: _usable_native_words(blocks, p.n) for p in pages}
    for p in pages:
        p.word_count = native_counts.get(p.n, 0)
        p.text_source = "native" if p.word_count else "none"
        if p.word_count < SPARSE_WORDS:
            if have_tess:
                ocr_img = render_page_for_ocr(original, p.n, dpi=OCR_DPI) if original.exists() else Image.open(store.page_png_path(pid, p.n))
                ob = ocr_blocks(ocr_img, p.n)
                ocr_word_count = sum(len(l.words) for b in ob for l in b.lines)
                if ocr_word_count > 0:
                    # Replace sparse native blocks on this page with OCR blocks to avoid duplicate text
                    blocks = [b for b in blocks if b.page != p.n] + ob
                    ocr_dims[p.n] = (ocr_img.width, ocr_img.height)
                    p.word_count = ocr_word_count
                    p.text_source = "ocr"
                elif p.word_count == 0:
                    p.text_source = "none"
            else:
                err_msg = tess_st.get("error") or "Tesseract is not installed"
                warnings.append(
                    f"Page {p.n}: little or no native text ({p.word_count} words) and {err_msg}"
                    + ("; relying on Gemini vision boxes (approximate)" if use_vision else "")
                )
        if p.n not in native_dims:
            native_dims[p.n] = (p.width_px, p.height_px)

    blocks = _merge_blocks(blocks)
    elements: List[ArtworkElement] = []
    for b in blocks:
        w, h = ocr_dims[b.page] if (b.method == "ocr" and b.page in ocr_dims) else native_dims.get(b.page, (1000.0, 1000.0))
        elements.append(block_to_element(next_id(), b, w, h))
    for pno, (x0, y0, x1, y1) in image_boxes:
        w, h = native_dims[pno]
        bb = _bbox_norm(pno, x0, y0, x1, y1, w, h)
        elements.append(ArtworkElement(
            id=next_id(), text="[illustration]", bbox=bb, method="native",
            extraction_method="native_pdf", verification_status="verified", role="illustration", words=[],
        ))

    classify(elements)

    # barcode bars from raster, anchored on the digits
    for el in list(elements):
        if el.role == "barcode" and el.method in ("native", "ocr"):
            bars = detect_barcode_bars(store.page_png_path(pid, el.bbox.page), el.bbox)
            if bars:
                elements.append(ArtworkElement(
                    id=next_id(), text="[barcode bars]", bbox=bars, method="raster",
                    extraction_method="raster", verification_status="verified", role="barcode",
                    role_source="raster", panel=el.panel, words=[],
                ))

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

    panel_notes = assign_panels(elements)
    elements.sort(key=lambda e: (e.bbox.page, round(e.bbox.y0, 3), e.bbox.x0))
    for i, e in enumerate(elements, start=1):
        e.id = f"A{i:03d}"

    summary = compute_extraction_summary(elements, tess_st)
    srcs = ", ".join(f"p{p.n}: {p.word_count} words ({p.text_source})" for p in pages)
    detail = f"{len(elements)} elements; {srcs}{vision_note}"
    if summary.low_confidence_elements:
        detail += f"; {summary.low_confidence_elements} low-confidence OCR element(s) flagged for review"
    if not have_tess:
        detail += "; Tesseract not available (OCR off)"
    if panel_notes:
        warnings_detail = "; ".join(panel_notes)
        detail += f"; {warnings_detail}"
    if not any(e.text and not e.text.startswith("[") for e in elements):
        warnings.append("No readable text was found on the artwork. Install Tesseract or set GEMINI_API_KEY to read flattened artwork.")
    return ArtworkResult(elements=elements, detail=detail, warnings=warnings, summary=summary)
