"""Stage 2: deterministic sentence splitter.

* Never splits inside straight ("...") or curly (“...”) double quotes.
* Ignores sentence punctuation after common abbreviations and inside decimals.
* Blank lines / line breaks after a greeting or sign-off end a sentence.
"""
from __future__ import annotations

import re
from typing import List

from ..models import EmailSentence

ABBREVIATIONS = {
    "e.g", "i.e", "etc", "approx", "incl", "vs", "no", "mr", "mrs", "ms", "dr", "st", "co",
    "ltd", "inc", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct",
    "nov", "dec", "fig", "ref", "min", "max", "est", "dept", "pp",
}
OPEN_QUOTES = {'"': '"', "“": "”"}
TERMINATORS = ".!?"


def _prev_token(text: str, i: int) -> str:
    j = i
    while j > 0 and (text[j - 1].isalnum() or text[j - 1] == "."):
        j -= 1
    return text[j:i].lower().rstrip(".")


def split_email(text: str) -> List[EmailSentence]:
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    sentences: List[str] = []
    buf: List[str] = []
    quote_close: str | None = None
    i, n = 0, len(text)

    def flush():
        s = re.sub(r"\s+", " ", "".join(buf)).strip()
        if s:
            sentences.append(s)
        buf.clear()

    while i < n:
        ch = text[i]
        buf.append(ch)
        if quote_close is not None:
            if ch == quote_close:
                quote_close = None
            i += 1
            continue
        if ch in OPEN_QUOTES:
            # a straight quote only opens if a matching close exists later
            closer = OPEN_QUOTES[ch]
            if text.find(closer, i + 1) != -1:
                quote_close = closer
            i += 1
            continue
        if ch == "\n":
            # paragraph break, or a short line like a greeting / sign-off
            nxt = text[i + 1] if i + 1 < n else ""
            current = "".join(buf).strip()
            if nxt == "\n" or (current and current[-1] in ",:" and len(current) < 40) or not current:
                flush()
            i += 1
            continue
        if ch in TERMINATORS:
            # absorb runs like "?!" or "..." and a trailing closing quote/bracket
            j = i + 1
            while j < n and text[j] in TERMINATORS + "”\")'":
                buf.append(text[j])
                j += 1
            nxt = text[j] if j < n else ""
            if ch == "." and i > 0 and text[i - 1].isdigit() and nxt.isdigit():
                i = j
                continue
            if ch == "." and _prev_token(text, i) in ABBREVIATIONS:
                i = j
                continue
            if nxt == "" or nxt.isspace():
                k = j
                while k < n and text[k].isspace():
                    k += 1
                after = text[k] if k < n else ""
                if after == "" or after.isupper() or after.isdigit() or after in OPEN_QUOTES:
                    flush()
            i = j
            continue
        i += 1
    flush()
    return [EmailSentence(id=f"S{k}", text=s) for k, s in enumerate(sentences, start=1)]


QUOTE_RE = re.compile(r"\"([^\"]+)\"|“([^”]+)”")


def quoted_strings(sentence: str) -> List[str]:
    return [a or b for a, b in QUOTE_RE.findall(sentence)]
