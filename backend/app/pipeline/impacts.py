"""Stage 6: follow-on impacts, driven by data/impact_checklist.json.

Each check states found / not_found / not_checked with evidence. Follow-on rows are
created only for things actually found on the artwork, and located via Stage 5.
Optionally Gemini reviews the artwork text for extra impacts (AI second); its
suggestions only become rows when the text is verified on the artwork.
"""
from __future__ import annotations

import re
from typing import List, Optional

from pydantic import BaseModel

from .. import llm
from ..models import BriefRow, ExtractedChange, ImpactCheck, Location
from .artwork import union
from .context import Ctx, fmt, snippet
from .locate import (Match, category_for, confidence_for, describe, element_location, find_all, match_to_location,
                     unconfirmed_location)


def _vars(ctx: Ctx, ch: ExtractedChange) -> dict:
    old_term = ch.old_value or ""
    v = dict(old=ch.old_value or "", new=ch.new_value or "", old_term=old_term, new_term=ch.new_value or "",
             old_term_re=re.escape(old_term) if old_term else "(?!x)x")
    q = re.search(r"\d+(?:[.,]\d+)?", ch.old_value or "")
    v["old_number"] = re.escape(q.group(0)) if q else "(?!x)x"
    return v


def _scope(ctx: Ctx, check: dict):
    roles = set(check["scope_roles"]) if check.get("scope_roles") else None
    excl = set(check["exclude_roles"]) if check.get("exclude_roles") else None
    return [e for e in ctx.elements if e.text and not e.text.startswith("[")
            and (roles is None or e.role in roles) and (excl is None or e.role not in excl)]


def _regex_matches(ctx: Ctx, pattern: str, elements) -> List[Match]:
    pat = re.compile(pattern, re.I)
    out = []
    for e in elements:
        for m in pat.finditer(e.text):
            s, t = (m.span(1) if m.lastindex else m.span())
            if t > s:
                out.append(Match(e, s, t, "exact", 100.0))
    return out


def _follow_row(ctx: Ctx, ch: ExtractedChange, tmpl: dict, m: Optional[Match], vars: dict, current: str,
                loc=None) -> BriefRow:
    locs = [loc] if loc else ([match_to_location(m, ctx.elements, ctx.multipage)] if m else [])
    v = dict(vars, match=current)
    return ctx.add_row(
        element=fmt(tmpl["element"], **v), action=tmpl.get("action", "update"), instruction="",
        current_value=current, new_value="TBC", new_value_status="tbc", locations=locs,
        reason=fmt(tmpl["reason"], **v), source=ctx.source_for(ch), source_detail=ctx.source_detail_for(ch),
        evidence=snippet(m.element.text, m.start, m.end) if m else None, type="follow_on",
        triggered_by_change_id=ch.id, confidence=confidence_for(locs), needs_human_review=bool(tmpl.get("review")),
    )


def _rows_from_matches(ctx, ch, check, matches, vars) -> List[str]:
    tmpl = check["row"]
    rows = []
    fresh = [m for m in matches if not ctx.covered(m.element.id, m.start, m.end)]
    if tmpl.get("per_element"):
        seen = set()
        for m in fresh:
            if m.element.id in seen:
                continue
            seen.add(m.element.id)
            r = _follow_row(ctx, ch, tmpl, m, vars, m.element.text)
            # the whole copy element is the subject; highlight the element
            r.locations = [element_location(m.element, ctx.elements, ctx.multipage)]
            r.locations[0].matched_text = m.element.text
            r.confidence = confidence_for(r.locations)
            r.evidence = snippet(m.element.text, m.start, m.end)
            ctx.need(tmpl["question"], m.element.id, [r.id], ch.id, match=m.text, match_element=m.element.text, **vars)
            rows.append(r.id)
    elif fresh:
        # one row for every instance of the same text (several labelled locations)
        groups: dict = {}
        for m in fresh:
            groups.setdefault(m.text.lower(), []).append(m)
        for _, ms in groups.items():
            r = _follow_row(ctx, ch, tmpl, ms[0], vars, ms[0].text)
            r.locations = [match_to_location(m, ctx.elements, ctx.multipage) for m in ms]
            r.confidence = confidence_for(r.locations)
            r.evidence = " | ".join(dict.fromkeys(snippet(m.element.text, m.start, m.end) for m in ms))
            ctx.need(tmpl["question"], tmpl["question"] + ":" + ms[0].text.lower(), [r.id], ch.id, match=ms[0].text, **vars)
            rows.append(r.id)
    return rows


def _nutrition_row(ctx: Ctx, ch: ExtractedChange, why: str) -> Optional[str]:
    nut = [e for e in ctx.elements if e.role == "nutrition"]
    if not nut:
        return None
    existing = next((r for r in ctx.rows if r.element == "Nutrition table values"), None)
    if existing:
        if why not in existing.reason:
            existing.reason += " " + why
        ctx.need("nutrition", "nutrition", [existing.id], ch.id)
        n = next(n for n in ctx.needs if n.kind == "nutrition")
        n.vars["why"] = n.vars["why"] + "; " + why.rstrip(".").lower()
        return existing.id
    # one location per panel (e.g. the Nutrition Facts box and the reference-intake badges), all boxes kept
    groups: dict = {}
    for e in nut:
        groups.setdefault((e.bbox.page, e.panel), []).append(e)
    locs = []
    for (_, panel), els in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        u = union([e.bbox for e in els])
        kind = "nutrition table" if any(len(e.text) > 40 for e in els) else "nutrition badges"
        head = describe(u, ctx.elements, els[0], None, ctx.multipage)
        locs.append(Location(bboxes=[e.bbox for e in els], label=f"{head} ({kind}, {len(els)} blocks)",
                             status="approximate" if any(e.method == "vision" for e in els) else "exact",
                             matched_text=None, match_method="role", element_id=els[0].id,
                             element_ids=[e.id for e in els]))
    from .artwork import NUTRITION_TERMS
    # the most "table-like" block (most nutrient terms), not a footnote
    body = max(nut, key=lambda e: (len({m.group(0).lower() for m in NUTRITION_TERMS.finditer(e.text)}), len(e.text)))
    r = ctx.add_row(
        element="Nutrition table values", action="update", instruction="",
        current_value=snippet(body.text, 0, min(len(body.text), 90), 0), new_value="TBC", new_value_status="tbc",
        locations=locs, reason=why, source=ctx.source_for(ch), source_detail=ctx.source_detail_for(ch),
        evidence=snippet(body.text, 0, min(len(body.text), 140), 0), type="follow_on", triggered_by_change_id=ch.id,
        confidence=confidence_for(locs), needs_human_review=True,
    )
    ctx.need("nutrition", "nutrition", [r.id], ch.id, why=why.rstrip("."))
    return r.id


def run_check(ctx: Ctx, ch: ExtractedChange, cat: dict, check: dict) -> ImpactCheck:
    kind = check["kind"]
    vars = _vars(ctx, ch)
    res = ImpactCheck(category=cat["id"], check_id=check["id"], label=check["label"], triggered_by_change_id=ch.id,
                      result="not_found")
    direct = ctx.direct_row_for.get(ch.id)
    drow = ctx.row(direct) if direct else None

    if kind == "direct_occurrences":
        found = [l for l in (drow.locations if drow else []) if l.status != "unconfirmed"]
        if found:
            res.result = "found"
            res.evidence = "; ".join(f"'{l.matched_text or '?'}' ({l.label})" for l in found)
            res.detail = (f"Printed {len(found)} times; all locations are in row {drow.id}." if len(found) > 1
                          else "Printed once.")
            res.row_ids = [drow.id]
        else:
            res.detail = "The old value was not found on the artwork (see conflicts)."

    elif kind == "regex":
        pattern = fmt(check["pattern"], **vars)
        ms = _regex_matches(ctx, pattern, _scope(ctx, check))
        if ms:
            res.result = "found"
            res.evidence = "; ".join(dict.fromkeys(f"'{m.text}'" for m in ms))
            res.row_ids = _rows_from_matches(ctx, ch, check, ms, vars) if check.get("row") else []
            if not res.row_ids:
                res.detail = "Already covered by a direct row."

    elif kind in ("old_term", "old_term_in_roles"):
        if not ch.old_value:
            res.result = "not_checked"
            res.detail = "The email does not name the old value."
        else:
            ms = find_all(_scope(ctx, check), ch.old_value, fuzzy=False)
            if ms:
                res.result = "found"
                res.evidence = "; ".join(dict.fromkeys(snippet(m.element.text, m.start, m.end) for m in ms))
                if check.get("row"):
                    res.row_ids = _rows_from_matches(ctx, ch, check, ms, vars)
                else:
                    # e.g. allergen statement mentions the old ingredient -> follow-on needing review
                    for m in ms:
                        if ctx.covered(m.element.id, m.start, m.end):
                            continue
                        r = _follow_row(ctx, ch, {"element": f"{check['label']}", "reason":
                                                  "Mentions '{old_term}', which is being replaced by {new_term}.",
                                                  "action": "update", "review": True}, m, vars, m.element.text)
                        ctx.need("old_term_copy", m.element.id, [r.id], ch.id, match=m.text, match_element=m.element.text, **vars)
                        res.row_ids.append(r.id)
            else:
                res.detail = f"'{ch.old_value}' does not appear here."

    elif kind == "imagery":
        ills = [e for e in ctx.elements if e.role == "illustration"]
        described = [e for e in ills if e.text not in ("[illustration]", "")]
        if not ills:
            res.detail = "No illustrations detected."
        elif not described:
            res.result = "not_checked"
            res.detail = (f"{len(ills)} illustration(s) found, but what they depict needs Gemini vision, which was not used. "
                          "Check them manually.")
        else:
            kw_map = ctx.checklist.get("imagery_keywords", {})
            kws = kw_map.get((ch.old_value or "").lower(), []) + [fmt(k, **vars) for k in kw_map.get("*", [])]
            hits = [e for e in described if any(re.search(rf"\b{re.escape(k.lower())}\b", e.text.lower()) for k in kws if k)]
            if hits:
                res.result = "found"
                res.evidence = "; ".join(e.text for e in hits)
                for e in hits:
                    loc = element_location(e, ctx.elements, ctx.multipage)
                    desc = e.text.strip("[]").replace("illustration: ", "")
                    r = _follow_row(ctx, ch, check["row"], None, dict(vars, desc=desc), desc, loc=loc)
                    ctx.need("imagery", e.id, [r.id], ch.id, desc=desc, **vars)
                    res.row_ids.append(r.id)
            else:
                res.detail = f"{len(described)} illustration(s) described by vision; none relate to '{ch.old_value}'."

    elif kind == "diet_claim":
        animal = set(ctx.checklist.get("animal_derived_terms", []))
        old_animal = (ch.old_value or "").lower() in animal
        new_animal = (ch.new_value or "").lower() in animal
        ms = _regex_matches(ctx, check["pattern"], _scope(ctx, check))
        if ms:
            res.result = "found"
            res.evidence = "; ".join(dict.fromkeys(f"'{m.element.text}'" for m in ms))
            if old_animal and not new_animal:
                vegan_claims = [m for m in ms if re.search(r"\bvegans?\b", m.element.text, re.I)]
                if vegan_claims and drow:
                    # the pack already claims vegan while listing an animal-derived ingredient
                    note = (f" Note: the artwork already claims '{vegan_claims[0].element.text.strip()}' while listing "
                            f"{ch.old_value}. Replacing {ch.old_value} with {ch.new_value} removes that inconsistency; "
                            "regulatory must confirm the vegan claim and logo.")
                    if note not in drow.reason:
                        drow.reason += note
                    drow.needs_human_review = True
                    res.detail = ("Existing vegan claim conflicts with the old recipe (contains "
                                  f"{ch.old_value}); the change makes it accurate. Flagged for regulatory review on {drow.id}.")
                    res.row_ids.append(drow.id)
                for m in ms:
                    if re.search(r"\bvegans?\b", m.element.text, re.I):
                        continue  # vegan claim stays true (and is now accurate)
                    r = _follow_row(ctx, ch, {"element": "Diet claim", "action": "update", "review": True,
                                              "reason": "'{match}' was written for a recipe containing {old_term}; with {new_term} the claim may change."},
                                    m, vars, m.element.text)
                    ctx.need("diet_claim_existing", m.element.id, [r.id], ch.id, match=m.element.text, **vars)
                    res.row_ids.append(r.id)
        elif old_animal and not new_animal:
            res.detail = "No vegan/vegetarian claim on the artwork; asking whether to add one."
            r = ctx.add_row(
                element="Vegan claim (optional)", action="add", instruction="", current_value="(no vegan claim on artwork)",
                new_value="TBC", new_value_status="tbc",
                locations=[unconfirmed_location("new claim; placement to be agreed with the designer")], reason=fmt(
                    "{old_term} is animal-derived and is replaced by {new_term}; a vegan claim may now be possible.", **vars),
                source=ctx.source_for(ch), source_detail=ctx.source_detail_for(ch), type="follow_on",
                triggered_by_change_id=ch.id, confidence="unconfirmed", needs_human_review=True)
            ctx.need("vegan_add", "vegan_add", [r.id], ch.id, **vars)
            res.row_ids.append(r.id)
        if not old_animal:
            res.detail = (res.detail or "") + f" '{ch.old_value}' is not in the animal-derived list, so diet claims are unaffected."

    elif kind == "nutrition_panel":
        why = fmt("The recipe changes ({desc}), so the nutrition values will change.", desc=ch.description.rstrip("."))
        rid = _nutrition_row(ctx, ch, why)
        if rid:
            res.result = "found"
            res.row_ids = [rid]
            res.evidence = "Nutrition table found"
        else:
            res.detail = "No nutrition table detected on the artwork."

    elif kind == "nutrition_columns":
        nut = [e for e in ctx.elements if e.role == "nutrition"]
        cols = _regex_matches(ctx, check["columns_pattern"], nut)
        per_pack = _regex_matches(ctx, fmt(check["per_pack_pattern"], **vars), nut)
        if cols or per_pack:
            res.result = "found"
            res.evidence = "; ".join(dict.fromkeys(f"'{m.text}'" for m in cols + per_pack))
            if per_pack:
                rid = _nutrition_row(ctx, ch, f"The nutrition table has a per-pack column ('{per_pack[0].text}') that depends on the {ch.old_value} pack size.")
                res.row_ids = [rid] if rid else []
            else:
                res.detail = "Per-100 g and per-serving values don't depend on pack size, so no row for the weight change alone."
        elif nut:
            res.detail = "Nutrition table found, but no column headings were recognised."
        else:
            res.detail = "No nutrition table detected."

    elif kind == "items":
        if drow and drow.evidence:
            res.result = "found"
            res.evidence = drow.current_value
            res.row_ids = [drow.id]
            f = next((f for f in ctx.findings if f.kind == "exclusive_extra" and f.change_id == ch.id), None)
            if f:
                res.evidence = ", ".join(f"'{t}'" for t in f.data["items"])
                res.detail = (f"The email says '{ch.new_value} only', but the artwork also lists "
                              + ", ".join(f"'{t}'" for t in f.data["others"]) + ". A conflict was raised.")
        else:
            res.detail = "No items of this kind found."

    elif kind == "quote_exact":
        if drow and drow.locations and drow.locations[0].status != "unconfirmed":
            mism = [l for l in drow.locations if l.matched_text and l.matched_text != ch.old_value]
            res.result = "found"
            if mism:
                res.evidence = f"Email: '{ch.old_value}' | Artwork: '{mism[0].matched_text}'"
                res.detail = "The wording differs, so a conflict was raised."
            else:
                res.evidence = f"Exact match: '{ch.old_value}'"
                res.detail = "The email quote matches the artwork exactly."
            res.row_ids = [drow.id]
        else:
            res.detail = "The quoted line was not found on the artwork."

    elif kind == "fit":
        if drow and ch.new_value and drow.locations and drow.locations[0].status != "unconfirmed":
            old_txt = drow.locations[0].matched_text or ch.old_value or ""
            ratio = len(ch.new_value) / max(len(old_txt), 1)
            el = next((e for e in ctx.elements if e.id == drow.locations[0].element_id), None)
            size = f" at {el.font_size:.1f} pt" if el and el.font_size else ""
            if ratio <= 1.05:
                fit = f"New copy is {len(ch.new_value)} characters vs {len(old_txt)}; it should fit the same space{size}."
            elif ratio <= 1.25:
                fit = f"New copy is {round((ratio - 1) * 100)}% longer ({len(ch.new_value)} vs {len(old_txt)} characters); it may need slightly smaller type or tighter tracking."
            else:
                fit = f"New copy is {round((ratio - 1) * 100)}% longer ({len(ch.new_value)} vs {len(old_txt)} characters); it will likely need two lines or a smaller size."
            res.result = "found"
            res.evidence = fit
            drow.reason += " " + fit
            drow.note = fit
            ctx.need("tagline_style", drow.id, [drow.id], ch.id, new=ch.new_value, fit=fit)
            res.row_ids = [drow.id]
        else:
            res.result = "not_checked"
            res.detail = "Cannot check fit until the old line is located."

    elif kind == "barcode_digits":
        digits = [e for e in ctx.elements if e.role == "barcode" and not e.text.startswith("[")]
        bars = [e for e in ctx.elements if e.role == "barcode" and e.text.startswith("[")]
        if digits or bars:
            res.result = "found"
            res.evidence = "; ".join([f"digits '{e.text}'" for e in digits] + [f"bars ({e.method})" for e in bars])
            res.row_ids = [drow.id] if drow else []
            res.detail = "Bars and digits are both in the leave-empty row."
        else:
            res.detail = "No barcode digits found."

    elif kind == "barcode_quiet_zone":
        if any(e.role == "barcode" for e in ctx.elements):
            res.result = "found"
            res.detail = "The leave-empty instruction includes keeping the quiet zone clear; nothing may be placed in it."
            res.row_ids = [drow.id] if drow else []
        else:
            res.result = "not_checked"
            res.detail = "Barcode not located."
    else:
        res.result = "not_checked"
        res.detail = f"Unknown check kind '{kind}'."
    return res


# ----------------------------------------------------------------- AI second
class _AIImpact(BaseModel):
    artwork_text: str
    why: str
    triggered_by_change_id: str


class _AIImpacts(BaseModel):
    impacts: List[_AIImpact]


def ai_impacts(ctx: Ctx) -> int:
    """Gemini proposes extra follow-ons; only verbatim-verified artwork text becomes a row."""
    if not llm.available() or not ctx.project.changes:
        return 0
    covered_text = "\n".join(r.current_value for r in ctx.rows)
    lines = "\n".join(f"- [{e.role}] {e.text}" for e in ctx.elements if e.text and not e.text.startswith("[barcode"))[:12000]
    changes = "\n".join(f"{c.id}: {c.description} (old={c.old_value!r}, new={c.new_value!r})" for c in ctx.project.changes)
    prompt = ("Packaging artwork text (one block per line, role in brackets):\n" + lines +
              "\n\nRequested changes:\n" + changes +
              "\n\nAlready in the brief:\n" + covered_text[:3000] +
              "\n\nList OTHER artwork text that becomes wrong because of these changes and is not already in the brief. "
              "artwork_text must be copied verbatim from the artwork text above. Return an empty list if none.")
    try:
        res = llm.generate(prompt, _AIImpacts, purpose="impact review", optional=True)
    except llm.LLMError as e:
        ctx.project.warnings.append(f"{e}. Rule-based impacts only.")
        return 0
    added = 0
    for imp in res.impacts[:6]:
        ch = next((c for c in ctx.project.changes if c.id == imp.triggered_by_change_id), ctx.project.changes[0])
        ms = find_all(ctx.elements, imp.artwork_text, fuzzy=False)
        ms = [m for m in ms if not ctx.covered(m.element.id, m.start, m.end)]
        if not ms:
            continue
        r = _follow_row(ctx, ch, {"element": "Copy affected (AI-suggested)", "reason": imp.why[:300], "action": "update",
                                  "review": True}, ms[0], {}, ms[0].text)
        r.locations = [match_to_location(m, ctx.elements, ctx.multipage) for m in ms]
        ctx.need("old_term_copy", ms[0].element.id, [r.id], ch.id, match=ms[0].text, match_element=ms[0].element.text,
                 **_vars(ctx, ch))
        ctx.checks.append(ImpactCheck(category="ai", check_id=f"ai_{added + 1}", label="AI review: other affected copy",
                                      triggered_by_change_id=ch.id, result="found", evidence=ms[0].text,
                                      detail=imp.why[:200], row_ids=[r.id]))
        added += 1
    return added


def run_impacts(ctx: Ctx) -> str:
    for ch in ctx.project.changes:
        cat = category_for(ctx, ch.element_key)
        if not cat:
            continue
        for check in cat["checks"]:
            ctx.checks.append(run_check(ctx, ch, cat, check))
    extra = ai_impacts(ctx)
    found = sum(1 for c in ctx.checks if c.result == "found")
    unchecked = sum(1 for c in ctx.checks if c.result == "not_checked")
    follow = sum(1 for r in ctx.rows if r.type == "follow_on")
    s = f"{len(ctx.checks)} checks: {found} found, {len(ctx.checks) - found - unchecked} not found, {unchecked} not checked; {follow} follow-on rows"
    if extra:
        s += f" ({extra} from AI review, verified on artwork)"
    return s
