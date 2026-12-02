"""Runs stages 1-9 in a background thread, persisting stage status after each step."""
from __future__ import annotations

import logging
import time
import traceback
from typing import Callable

from .. import llm, store
from ..models import Project, default_stages
from . import artwork, build_brief, conflicts, email_split, extract_changes, impacts, ingest, locate, questions
from .context import Ctx

log = logging.getLogger("packpilot.pipeline")


class StageFailed(Exception):
    pass


def _stage(p: Project, key: str, fn: Callable[[], str]) -> None:
    st = p.stage(key)
    st.status, st.detail = "running", "Working…"
    store.save(p)
    try:
        st.detail = fn() or "Done"
        st.status = "done"
    except StageFailed as e:
        st.status, st.detail = "failed", str(e)
        raise
    except Exception as e:  # never crash the server; surface a friendly message
        log.error("stage %s failed: %s", key, traceback.format_exc())
        st.status, st.detail = "failed", f"Unexpected error: {type(e).__name__}: {str(e)[:200]}"
        raise StageFailed(st.detail)
    finally:
        store.save(p)


def _run_downstream(p: Project, pid: str) -> None:
    def s_extract():
        changes, detail, warns = extract_changes.extract_changes(p.email_sentences)
        p.warnings.extend(warns)
        if not changes:
            raise StageFailed("No change requests were found in the email. Please check the wording and try again.")
        p.changes = changes
        return detail + (f" ({warns[0]})" if warns else "")
    _stage(p, "extract", s_extract)

    ctx = Ctx(p)
    _stage(p, "locate", lambda: locate.build_direct_rows(ctx, pid))
    _stage(p, "impacts", lambda: impacts.run_impacts(ctx))
    _stage(p, "conflicts", lambda: conflicts.run_conflicts(ctx))
    _stage(p, "questions", lambda: questions.run_questions(ctx))
    _stage(p, "brief", lambda: build_brief.build(ctx))


def run_pipeline(pid: str, pause_on_low_confidence: bool = False) -> None:
    with store.lock_for(pid):
        p = store.load(pid)
        p.state = "ANALYZING"
        p.stages = default_stages()
        p.warnings, p.error = [], None
        p.llm_used = llm.available()
        p.log("pipeline", "Analysis started" + (" with Gemini" if p.llm_used else f" without Gemini ({llm.unavailable_reason()})"))
        store.save(p)
    t0 = time.time()
    try:
        original = store.original_path(pid, p.file_ext)
        if original is None:
            raise StageFailed("The uploaded artwork is missing.")

        def s_ingest():
            p.artwork_pages = ingest.render_pages(pid, original)
            return f"{p.file_name}: {len(p.artwork_pages)} page(s) rendered at {ingest.RENDER_DPI} DPI; original stored read-only"
        _stage(p, "ingest", s_ingest)

        def s_split():
            p.email_sentences = email_split.split_email(p.email_text)
            if not p.email_sentences:
                raise StageFailed("The email has no sentences.")
            q = sum(len(email_split.quoted_strings(s.text)) for s in p.email_sentences)
            return f"{len(p.email_sentences)} sentences (S1–S{len(p.email_sentences)}), {q} quoted string(s) kept intact"
        _stage(p, "split", s_split)

        def s_artwork():
            res = artwork.read_artwork(pid, original, p.artwork_pages, use_vision=llm.available())
            p.elements = res.elements
            p.extraction_summary = res.summary
            p.warnings.extend(res.warnings)
            if not any(e.text and not e.text.startswith("[") for e in p.elements):
                raise StageFailed(res.warnings[-1] if res.warnings else "No readable text on the artwork.")
            return res.detail
        _stage(p, "artwork", s_artwork)

        if pause_on_low_confidence and p.extraction_summary and p.extraction_summary.unverified_low_confidence_elements > 0:
            with store.lock_for(pid):
                p.state = "VERIFY_ARTWORK"
                p.log(
                    "pipeline",
                    f"Paused for artwork verification ({p.extraction_summary.unverified_low_confidence_elements} low-confidence element(s))",
                )
                store.save(p)
            return

        _run_downstream(p, pid)

        with store.lock_for(pid):
            p.state = "REVIEW"
            build_brief.settle_state(p)
            p.log("pipeline", f"Analysis finished in {time.time() - t0:.1f}s; state {p.state}")
            store.save(p)
    except Exception as e:  # StageFailed or anything unexpected: never leave a project stuck in ANALYZING
        if not isinstance(e, StageFailed):
            log.error("pipeline crashed: %s", traceback.format_exc())
        with store.lock_for(pid):
            p.state = "FAILED"
            p.error = str(e) if isinstance(e, StageFailed) else f"Unexpected error: {type(e).__name__}"
            p.log("pipeline", f"Analysis failed: {p.error}")
            try:
                store.save(p)
            except Exception:
                log.error("could not save failed state for %s", pid)


def run_downstream_pipeline(pid: str) -> None:
    """Continue or re-run stages 4-9 after artwork verification / manual text correction."""
    with store.lock_for(pid):
        p = store.load(pid)
        p.state = "ANALYZING"
        p.error = None
        for st in p.stages:
            if st.key in ("extract", "locate", "impacts", "conflicts", "questions", "brief"):
                st.status = "pending"
                st.detail = ""
        p.log("pipeline", "Continuing analysis with verified artwork elements")
        store.save(p)
    t0 = time.time()
    try:
        _run_downstream(p, pid)
        with store.lock_for(pid):
            p.state = "REVIEW"
            build_brief.settle_state(p)
            p.log("pipeline", f"Downstream analysis finished in {time.time() - t0:.1f}s; state {p.state}")
            store.save(p)
    except Exception as e:
        if not isinstance(e, StageFailed):
            log.error("downstream pipeline crashed: %s", traceback.format_exc())
        with store.lock_for(pid):
            p.state = "FAILED"
            p.error = str(e) if isinstance(e, StageFailed) else f"Unexpected error: {type(e).__name__}"
            p.log("pipeline", f"Downstream analysis failed: {p.error}")
            try:
                store.save(p)
            except Exception:
                log.error("could not save failed state for %s", pid)
