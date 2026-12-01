"""Stage 8: follow-up questions for required-but-missing information.

Questions come from checklist templates keyed by the needs raised in stages 5-6.
They are de-duplicated; each has why_needed, related rows and, for choices,
the concrete per-row effect of each choice. Calculated suggestions (oz, servings)
are only offered as choices for the user to pick. Nothing is filled in silently.
"""
from __future__ import annotations

import re
from typing import Dict, List, Optional

from ..models import Question, QuestionChoice, RowEffect
from .context import Ctx, calc_oz, fmt, grams, match_case, serving_size_g


def _calc_vars(ctx: Ctx, vars: Dict) -> Dict:
    v = dict(vars)
    new, match = v.get("new", ""), v.get("match", "")
    if match and re.search(r"\d\s?(?:oz|lbs?)\b", match, re.I):
        oz = calc_oz(new, match)
        if oz:
            v["calc_oz"] = oz
    if match and re.search(r"servings?|portions?|serves|bowls?", match, re.I):
        size = serving_size_g(ctx.elements)
        g = grams(new)
        if size and g:
            n = g / size
            value = re.sub(r"\d+(?:[.,]\d+)?", str(round(n)), match, count=1)
            v["calc_servings_value"] = value
            v["calc_servings_label"] = f"'{value}' (calculated: {new} ÷ {size:g} g serving = {n:.1f})"
    return v


def substitute(text: str, old: str, new: str) -> str:
    def rep(m):
        return match_case(m.group(0), new)
    return re.sub(rf"\b{re.escape(old)}\b", rep, text, flags=re.I)


def effect_for(ctx: Ctx, effect: dict, row_id: str, vars: Dict) -> Optional[RowEffect]:
    row = ctx.row(row_id)
    cur = row.current_value
    t = effect["type"]
    if t == "set":
        value = fmt(effect["value"], **vars)
        if "{" in value:
            return None
        if row.action == "add":
            return RowEffect(row_id=row_id, new_value=value, new_value_status="final", action="add", instruction=f"Add: {value}.")
        return RowEffect(row_id=row_id, new_value=value, new_value_status="final", action="replace",
                         instruction=f"Replace '{cur}' with '{value}'.")
    if t == "remove":
        return RowEffect(row_id=row_id, new_value="(remove)", new_value_status="removed", action="remove",
                         instruction=f"Delete '{cur}'.")
    if t == "keep":
        if row.action == "add":
            return RowEffect(row_id=row_id, new_value="No change: do not add", new_value_status="final", action="review",
                             instruction="No change. Reject this row if nothing should be added.")
        return RowEffect(row_id=row_id, new_value=cur, new_value_status="final", action="review",
                         instruction=f"Leave '{cur}' unchanged.")
    if t == "substitute":
        new_text = substitute(cur, vars.get("old_term", ""), vars.get("new_term", ""))
        return RowEffect(row_id=row_id, new_value=new_text, new_value_status="final", action="replace",
                         instruction=f"Replace '{cur}' with '{new_text}'.")
    if t == "note":
        return RowEffect(row_id=row_id, reason_note=effect["note"])
    return None


def run_questions(ctx: Ctx) -> str:
    templates = ctx.checklist["questions"]
    for need in ctx.needs:
        tq = templates.get(need.kind)
        if not tq:
            continue
        vars = _calc_vars(ctx, need.vars)
        vars.setdefault("why", "The values printed on the artwork no longer apply")
        choices: List[QuestionChoice] = []
        for c in tq.get("choices", []):
            if c.get("requires") and c["requires"] not in vars:
                continue
            label = fmt(c["label"], **vars)
            if "{" in label:
                continue
            effects = [e for e in (effect_for(ctx, c["effect"], rid, vars) for rid in need.row_ids) if e]
            choices.append(QuestionChoice(label=label, effects=effects))
        q = Question(
            id=f"Q{len(ctx.questions) + 1}", kind=need.kind, text=fmt(tq["text"], **vars),
            why_needed=fmt(tq["why_needed"], **vars), input_type=tq["input_type"],
            choices=[c.label for c in choices] or None, choice_effects=choices,
            related_row_ids=list(need.row_ids), needs_human_review=bool(tq.get("review")),
        )
        ctx.questions.append(q)
        for rid in need.row_ids:
            r = ctx.row(rid)
            if r.depends_on_question_id is None:
                r.depends_on_question_id = q.id
            if r.new_value_status == "tbc":
                r.new_value = f"TBC: awaiting answer to {q.id}"
                r.instruction = f"Do not change yet: awaiting answer to {q.id}."
            if q.needs_human_review:
                r.needs_human_review = True
    return f"{len(ctx.questions)} questions" + (": " + ", ".join(sorted({q.kind for q in ctx.questions})) if ctx.questions else "")
