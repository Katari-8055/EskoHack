"""Stage 7: conflicts between the email and the artwork. Rules first, AI second.

Rules:
  quote_mismatch      quoted old text differs from what is printed
  exclusive_extra     email says "X only" but the artwork lists other items
  inconsistent_format the same fact is printed differently in several places
  old_not_found       the email's old value is not on the artwork
Every conflict offers 2-4 options plus "Something else (let me type it)".
Nothing is resolved silently: affected rows stay 'unconfirmed' until the user picks.
"""
from __future__ import annotations

import re
from typing import List

from pydantic import BaseModel

from .. import llm
from ..models import Conflict, ConflictOption, RowEffect
from .context import Ctx, format_like, word_diff
from .locate import find_all, match_to_location

CUSTOM = "Something else (let me type it)"
QTY_PATTERN = r"\b\d+(?:[.,]\d+)?\s?(?:g|kg|ml|cl|l|oz|lbs?)\b"


def _custom() -> ConflictOption:
    return ConflictOption(id="custom", label=CUSTOM, resolves_to="Your own instruction is added to the affected rows")


def _add(ctx: Ctx, kind: str, title: str, email_claim: str, artwork_finding: str, options: List[ConflictOption],
         row_ids: List[str], sentence_ids: List[str]) -> Conflict:
    c = Conflict(id=f"C{len(ctx.conflicts) + 1}", kind=kind, title=title, email_claim=email_claim,
                 artwork_finding=artwork_finding, options=options + [_custom()], related_row_ids=row_ids,
                 source_sentence_ids=sentence_ids)
    ctx.conflicts.append(c)
    for rid in row_ids:
        r = ctx.row(rid)
        r.depends_on_conflict_id = c.id
        r.confidence = "unconfirmed"
    return c


def run_conflicts(ctx: Ctx) -> str:
    for f in ctx.findings:
        ch = ctx.change(f.change_id)
        row = ctx.row(f.row_id)
        sids = ch.source_sentence_ids
        d = f.data
        if f.kind == "quote_mismatch":
            diff = word_diff(d["email"], d["artwork"])
            _add(ctx, f.kind, f"{row.element} wording differs from the email",
                 f"Remove \"{d['email']}\"", f"Artwork reads \"{d['artwork']}\" ({d['label']}). Difference: {diff}.",
                 [
                     ConflictOption(id="o1", label=f"Same line: replace the artwork wording \"{d['artwork']}\"",
                                    resolves_to="The row replaces the exact text printed on the artwork",
                                    effects=[RowEffect(row_id=row.id, current_value=d["artwork"],
                                                       reason_note=f"User confirmed the printed line \"{d['artwork']}\" is the one the email meant.")]),
                     ConflictOption(id="o2", label="Different line: leave the printed line unchanged",
                                    resolves_to="No change to the printed line; reject this row",
                                    effects=[RowEffect(row_id=row.id, new_value=d["artwork"], new_value_status="final", action="review",
                                                       instruction=f"Leave \"{d['artwork']}\" unchanged; the quoted line is not on this artwork.",
                                                       reason_note="User said the quoted line is not the printed one. Reject this row unless marketing confirms.")]),
                 ], [row.id], sids)

        elif f.kind == "exclusive_extra":
            others = ", ".join(f"'{o}'" for o in d["others"]) or "the other items"
            claim = f"{ch.new_value} only" if d["exclusive"] else f"{ch.new_value}"
            comps = d.get("components") or d["items"]
            blend = len(d["items"]) == 1 and len(comps) > 1
            listed = (f"a blend: '{d['items'][0]}'" if blend else ", ".join(f"'{i}'" for i in d["items"]))
            _add(ctx, f.kind, f"Email says '{claim}', but the artwork lists {('a blend of ' + ' + '.join(comps)) if blend else ', '.join(comps)}",
                 f"\"{claim}\" ({', '.join(sids)})",
                 f"Printed: {listed} ({row.locations[0].label}). Not '{ch.new_value}' alone: also {others}.",
                 [
                     ConflictOption(id="o1", label=f"Use '{d['new']}' only: remove {others}",
                                    resolves_to=f"Replace '{d['current']}' with '{d['new']}'",
                                    effects=[RowEffect(row_id=row.id, new_value=d["new"], new_value_status="final", action="replace",
                                                       instruction=f"Replace '{d['current']}' with '{d['new']}'.")]),
                     ConflictOption(id="o2", label=f"Keep {others}: the email is wrong about 'only'",
                                    resolves_to="Oils stay as printed; reject this row",
                                    effects=[RowEffect(row_id=row.id, new_value=d["current"], new_value_status="final", action="review",
                                                       instruction=f"Leave '{d['current']}' unchanged.",
                                                       reason_note="User kept the other items listed.")]),
                 ], [row.id], sids)

        elif f.kind == "inconsistent_format":
            variants = d["variants"]
            styled = [(format_like(t, d["old"], d["new"]), lbl.split(",")[0]) for t, lbl in variants]
            keep_label = " / ".join(f"'{s}' ({p})" for s, p in dict.fromkeys(styled))
            _add(ctx, f.kind, f"{row.element} is printed inconsistently",
                 f"Change {d['old']} to {d['new']}",
                 "Printed as " + "; ".join(f"'{t}' ({lbl.split(',')[0]})" for t, lbl in variants),
                 [
                     ConflictOption(id="o1", label=f"Standardise every instance to '{d['new']}'",
                                    resolves_to=f"All locations read '{d['new']}'",
                                    effects=[RowEffect(row_id=row.id, new_value=d["new"], new_value_status="final",
                                                       instruction=f"Replace every instance of the old weight with '{d['new']}' (same style everywhere).")]),
                     ConflictOption(id="o2", label=f"Keep each location's style: {keep_label}",
                                    resolves_to="Each location keeps its own spacing/style",
                                    effects=[RowEffect(row_id=row.id, new_value=keep_label, new_value_status="final",
                                                       instruction="Replace the weight at each location, keeping that location's style: " + keep_label + ".")]),
                 ], [row.id], sids)

        elif f.kind == "old_not_found":
            options: List[ConflictOption] = []
            cands: List[str] = []
            if ch.element_key == "weight":
                for e in ctx.elements:
                    if e.role in ("nutrition", "ingredients"):
                        continue
                    for m in re.finditer(QTY_PATTERN, e.text, re.I):
                        cands.append(m.group(0))
                cands = list(dict.fromkeys(cands))[:2]
                for k, cand in enumerate(cands, start=1):
                    ms = [m for m in find_all(ctx.elements, cand, fuzzy=False, exclude_roles={"nutrition", "ingredients"})]
                    locs = [match_to_location(m, ctx.elements, ctx.multipage) for m in ms]
                    options.append(ConflictOption(
                        id=f"o{k}", label=f"Replace '{cand}' with '{ch.new_value}' instead",
                        resolves_to=f"Row targets '{cand}' ({len(locs)} location(s))",
                        effects=[RowEffect(row_id=row.id, current_value=cand, locations=locs,
                                           new_value=format_like(cand, cand, ch.new_value or cand), new_value_status="final",
                                           instruction=f"Replace '{cand}' with '{format_like(cand, cand, ch.new_value or cand)}'.")]))
            n = len(options)
            options.append(ConflictOption(id=f"o{n + 1}", label="It's not on this artwork: no change",
                                          resolves_to="Reject this row",
                                          effects=[RowEffect(row_id=row.id, action="review", new_value_status="final",
                                                             new_value="No change", instruction="No change: not on this artwork.",
                                                             reason_note="User confirmed it is not on this artwork. Reject this row.")]))
            options.append(ConflictOption(id=f"o{n + 2}", label="Keep the change: the designer will find it",
                                          resolves_to="Row kept with an unconfirmed location",
                                          effects=[RowEffect(row_id=row.id, reason_note="User asked the designer to locate it manually.")]))
            finding = "Not found on the artwork (exact, normalised and fuzzy search)."
            if cands:
                finding += " Other weights printed: " + ", ".join(f"'{c}'" for c in cands) + "."
            _add(ctx, f.kind, f"'{d['old']}' was not found on the artwork", f"The pack shows '{d['old']}'", finding,
                 options, [row.id], sids)

    ai = _ai_conflicts(ctx)
    s = f"{len(ctx.conflicts)} conflicts"
    if ctx.conflicts:
        s += ": " + "; ".join(c.title for c in ctx.conflicts)
    if ai:
        s += f" (incl. {ai} from AI review)"
    return s


class _AIConflict(BaseModel):
    title: str
    email_claim: str
    artwork_text: str
    options: List[str]


class _AIConflicts(BaseModel):
    conflicts: List[_AIConflict]


def _ai_conflicts(ctx: Ctx) -> int:
    """Gemini looks for further contradictions; kept only if the artwork text is verified."""
    if not llm.available():
        return 0
    known = "\n".join(f"- {c.title}" for c in ctx.conflicts) or "- none"
    sents = "\n".join(f"{s.id}: {s.text}" for s in ctx.project.email_sentences)
    art = "\n".join(f"- [{e.role}] {e.text}" for e in ctx.elements if e.text and not e.text.startswith("["))[:10000]
    prompt = ("The artwork below is the CURRENT pack, BEFORE the requested changes. Old values printed on it "
              "(e.g. the old weight, the ingredient being replaced, the existing barcode) are EXPECTED and are NOT conflicts.\n\n"
              "Email:\n" + sents + "\n\nCurrent artwork text:\n" + art + "\n\nAlready-detected conflicts:\n" + known +
              "\n\nA conflict is ONLY when the email's description of what is CURRENTLY on the pack contradicts the artwork "
              "(e.g. the email quotes a line or value that is printed differently, or says something is on the pack that isn't). "
              "List any such OTHER contradictions. artwork_text must be copied verbatim. Give 2-3 short resolution options each. "
              "Return an empty list if there are none. Do not repeat known conflicts.")
    try:
        res = llm.generate(prompt, _AIConflicts, purpose="conflict review", optional=True)
    except llm.LLMError as e:
        ctx.project.warnings.append(f"{e}. Rule-based conflicts only.")
        return 0
    added = 0
    for c in res.conflicts[:3]:
        ms = find_all(ctx.elements, c.artwork_text, fuzzy=False)
        if not ms:
            continue  # not verifiable on the artwork
        if any(ctx.covered(m.element.id, m.start, m.end) for m in ms):
            continue  # text a row already changes: the "conflict" is just the requested change itself
        opts = [ConflictOption(id=f"o{i}", label=o[:160], resolves_to="Noted on the brief") for i, o in enumerate(c.options[:3], 1)]
        if len(opts) < 2:
            continue
        _add(ctx, "ai", f"{c.title[:120]} (AI-flagged)", c.email_claim[:300], f"Artwork shows \"{c.artwork_text[:300]}\"", opts, [], [])
        added += 1
    return added
