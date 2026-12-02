"""Shared state for stages 5-9 plus small text helpers."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..models import (ArtworkElement, BriefRow, Conflict, ExtractedChange, ImpactCheck, Location,
                      Project, Question)
from ..store import DATA_DIR

CHECKLIST_PATH = DATA_DIR / "impact_checklist.json"


def load_checklist(path: Path = CHECKLIST_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


@dataclass
class QuestionNeed:
    kind: str
    key: str
    vars: Dict[str, Any]
    row_ids: List[str]
    change_id: Optional[str] = None


@dataclass
class Finding:
    kind: str
    change_id: str
    row_id: str
    data: Dict[str, Any] = field(default_factory=dict)


class SafeDict(dict):
    def __missing__(self, key):
        return "{" + key + "}"


def fmt(template: str, **vars) -> str:
    return template.format_map(SafeDict({k: v for k, v in vars.items() if v is not None}))


class Ctx:
    def __init__(self, project: Project, checklist: Optional[dict] = None):
        self.project = project
        self.elements: List[ArtworkElement] = project.elements
        self.checklist = checklist or load_checklist()
        self.multipage = len(project.artwork_pages) > 1
        self.rows: List[BriefRow] = []
        self.conflicts: List[Conflict] = []
        self.questions: List[Question] = []
        self.checks: List[ImpactCheck] = []
        self.needs: List[QuestionNeed] = []
        self.findings: List[Finding] = []
        self.direct_row_for: Dict[str, str] = {}   # change id -> row id
        self.sentences = {s.id: s.text for s in project.email_sentences}

    # ---- rows
    def add_row(self, **kw) -> BriefRow:
        row = BriefRow(id=f"R{len(self.rows) + 1}", **kw)
        self.rows.append(row)
        return row

    def row(self, rid: str) -> BriefRow:
        return next(r for r in self.rows if r.id == rid)

    def change(self, cid: str) -> ExtractedChange:
        return next(c for c in self.project.changes if c.id == cid)

    def source_for(self, ch: ExtractedChange) -> str:
        return "Email " + ", ".join(ch.source_sentence_ids)

    def source_detail_for(self, ch: ExtractedChange) -> str:
        return " ".join(f"{sid}: {self.sentences.get(sid, '')}" for sid in ch.source_sentence_ids)

    def covered(self, element_id: str, start: int, end: int) -> bool:
        """True if a span is already covered by a row location (avoid duplicate rows)."""
        for r in self.rows:
            for loc in r.locations:
                if element_id in loc.element_ids:
                    return True
                if loc.element_id != element_id:
                    continue
                if not loc.matched_text:
                    return True  # the row covers the whole element (e.g. the nutrition table)
                el = next((e for e in self.elements if e.id == element_id), None)
                if el is None:
                    continue
                pos = el.text.find(loc.matched_text)
                while pos != -1:
                    if pos < end and start < pos + len(loc.matched_text):
                        return True
                    pos = el.text.find(loc.matched_text, pos + 1)
        return False

    def need(self, kind: str, key: str, row_ids: List[str], change_id: Optional[str] = None, **vars) -> None:
        for n in self.needs:
            if n.kind == kind and n.key == key:
                n.row_ids.extend(r for r in row_ids if r not in n.row_ids)
                for k, v in vars.items():
                    n.vars.setdefault(k, v)
                return
        self.needs.append(QuestionNeed(kind=kind, key=key, vars=dict(vars), row_ids=list(row_ids), change_id=change_id))

    def find(self, kind: str, change_id: str, row_id: str, **data) -> None:
        self.findings.append(Finding(kind=kind, change_id=change_id, row_id=row_id, data=data))


# ---------------------------------------------------------------- text helpers
def match_case(template: str, value: str) -> str:
    """Style `value` like `template` (UPPER, lower, Title Case)."""
    letters = [c for c in template if c.isalpha()]
    if not letters:
        return value
    if all(c.isupper() for c in letters):
        return value.upper()
    if all(c.islower() for c in letters):
        return value.lower()
    words = template.split()
    if all(w[:1].isupper() for w in words if w[:1].isalpha()):
        return " ".join(w[:1].upper() + w[1:] for w in value.split())
    if template[:1].isupper():
        return value[:1].upper() + value[1:]
    return value


QTY_RE = re.compile(r"(\d+(?:[.,]\d+)?)(\s?)([a-zA-Z]+)")
GRAMS = {"g": 1, "gram": 1, "grams": 1, "kg": 1000, "kilogram": 1000, "kilograms": 1000}


def parse_qty(s: str):
    m = QTY_RE.search(s or "")
    if not m:
        return None
    return float(m.group(1).replace(",", ".")), m.group(3).lower()


def grams(s: str) -> Optional[float]:
    q = parse_qty(s)
    if not q or q[1] not in GRAMS:
        return None
    return q[0] * GRAMS[q[1]]


def format_like(artwork_text: str, old_value: str, new_value: str) -> str:
    """Write `new_value` in the artwork's own style: '480g' + 600 g -> '600g'."""
    a, o, n = QTY_RE.search(artwork_text), parse_qty(old_value), QTY_RE.search(new_value)
    if not a or not o or not n:
        return new_value
    if a.group(3).lower() != n.group(3).lower() and grams(a.group(0)) is None:
        return new_value
    unit = a.group(3) if a.group(3).lower() == n.group(3).lower() else n.group(3)
    return artwork_text[: a.start()] + n.group(1) + a.group(2) + unit + artwork_text[a.end():]


def calc_oz(new_value: str, like: str) -> Optional[str]:
    g = grams(new_value)
    if g is None:
        return None
    oz = g / 28.349523125
    m = re.search(r"(\d+)(?:[.,](\d+))?(\s?)(oz)", like, re.I)
    decimals = len(m.group(2)) if m and m.group(2) else 1
    space = m.group(3) if m else ""
    unit = m.group(4) if m else "oz"
    return f"{oz:.{decimals}f}{space}{unit}"


SERVING_RE = re.compile(r"per\s+(\d+(?:[.,]\d+)?)\s?g\s+(?:serving|portion|bowl)|serving\s+size\s*:?\s*(\d+(?:[.,]\d+)?)\s?g|(\d+(?:[.,]\d+)?)\s?g\s+(?:serving|portion)", re.I)


def serving_size_g(elements: List[ArtworkElement]) -> Optional[float]:
    for e in elements:
        m = SERVING_RE.search(e.text)
        if m:
            v = next(g for g in m.groups() if g)
            return float(v.replace(",", "."))
    return None


def snippet(text: str, start: int, end: int, pad: int = 40) -> str:
    s = max(0, start - pad)
    t = min(len(text), end + pad)
    return ("…" if s > 0 else "") + text[s:t] + ("…" if t < len(text) else "")


def word_diff(a: str, b: str) -> str:
    """Human summary of how artwork text `b` differs from email text `a`."""
    import difflib

    ta, tb = re.findall(r"\w+|[^\w\s]", a), re.findall(r"\w+|[^\w\s]", b)
    out = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(a=ta, b=tb, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        ea, eb = " ".join(ta[i1:i2]), " ".join(tb[j1:j2])
        if op == "replace":
            out.append(f"email has '{ea}', artwork has '{eb}'")
        elif op == "delete":
            out.append(f"email has '{ea}', missing on artwork")
        elif op == "insert":
            out.append(f"artwork adds '{eb}'")
    if not out and a != b:
        out.append("letter case differs")
    return "; ".join(out)


def loc_labels(locs: List[Location]) -> str:
    return "; ".join(l.label for l in locs)
