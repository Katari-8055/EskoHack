"""Tests for flattened PDF OCR fallback, Tesseract config, confidence reporting, and manual correction."""
from __future__ import annotations

import shutil
from pathlib import Path
from unittest.mock import patch

import pymupdf
import pytest
from PIL import Image

from app import store
from app.models import Project
from app.pipeline import artwork, build_brief, ingest
from app.pipeline.run import run_downstream_pipeline, run_pipeline

FIX = Path(__file__).parent / "fixtures"
SAMPLE = (
    "Hi team, we are moving Berry Crunch from 480 g to 600 g from the next production run. We are also simplifying "
    "the recipe: the oil is now sunflower oil only, and we are replacing the honey with date syrup. Please remove the "
    "line \"Start tapping, swishing & shaking your tail fins!\" as marketing is replacing it with new copy \"Berry good "
    "mornings start with a splash of crunch\". The new barcode is coming from the GS1 team next week, so leave that "
    "empty for now."
)


def _make_flattened_pdf(tmp_path: Path) -> Path:
    pdf_path = tmp_path / "flattened.pdf"
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=420)
    page.insert_image(page.rect, filename=str(FIX / "synthetic_pack_flat.png"))
    doc.save(pdf_path)
    doc.close()
    return pdf_path


def _fake_tess_data(words_with_conf: list[tuple[str, int | str, int, int, int, int]]):
    n = len(words_with_conf)
    return {
        "text": [w[0] for w in words_with_conf],
        "conf": [w[1] for w in words_with_conf],
        "left": [w[2] for w in words_with_conf],
        "top": [w[3] for w in words_with_conf],
        "width": [w[4] for w in words_with_conf],
        "height": [w[5] for w in words_with_conf],
        "block_num": [1] * n,
        "par_num": [1] * n,
        "line_num": list(range(1, n + 1)),
    }


def _cleanup_project(pid: str):
    shutil.rmtree(store.UPLOADS_DIR / pid, ignore_errors=True)
    store.project_path(pid).unlink(missing_ok=True)


# ------------------------------------------------------------------ Test 1: Text-based PDF
def test_text_pdf_uses_native_and_skips_ocr(monkeypatch):
    ocr_called = []
    monkeypatch.setattr(artwork, "ocr_blocks", lambda *a, **kw: ocr_called.append(True) or [])
    pid = store.new_id()
    try:
        data = (FIX / "synthetic_pack.pdf").read_bytes()
        ingest.save_original(pid, ".pdf", data)
        pages = ingest.render_pages(pid, store.original_path(pid, ".pdf"))
        res = artwork.read_artwork(pid, store.original_path(pid, ".pdf"), pages, use_vision=False)
        assert ocr_called == []
        assert all(p.text_source == "native" for p in pages)
        assert any(e.extraction_method == "native_pdf" for e in res.elements)
        assert res.summary is not None
        assert res.summary.native_pdf_elements > 0
        assert res.summary.ocr_elements == 0
    finally:
        _cleanup_project(pid)


# ------------------------------------------------------------------ Test 2: Flattened PDF
def test_flattened_pdf_triggers_ocr_fallback(tmp_path, monkeypatch):
    flat_pdf = _make_flattened_pdf(tmp_path)
    monkeypatch.setattr(artwork, "tesseract_status", lambda: {"available": True, "cmd": "tesseract", "version": "5.3.0", "error": None})
    fake_data = _fake_tess_data([
        ("BERRY", 92, 50, 40, 120, 30),
        ("CRUNCH", 90, 180, 40, 140, 30),
        ("480g", 88, 60, 200, 80, 24),
    ])
    with patch("pytesseract.image_to_data", return_value=fake_data):
        pid = store.new_id()
        try:
            ingest.save_original(pid, ".pdf", flat_pdf.read_bytes())
            orig = store.original_path(pid, ".pdf")
            pages = ingest.render_pages(pid, orig)
            res = artwork.read_artwork(pid, orig, pages, use_vision=False)
            assert pages[0].text_source == "ocr"
            ocr_els = [e for e in res.elements if e.extraction_method == "tesseract"]
            assert ocr_els
            assert any("480g" in e.text for e in ocr_els)
            assert all(0.0 <= e.bbox.x0 <= e.bbox.x1 <= 1.0 for e in ocr_els)
            assert res.summary is not None and res.summary.ocr_elements == len(ocr_els)
        finally:
            _cleanup_project(pid)


# ------------------------------------------------------------------ Test 3: Image upload (PNG/JPG)
@pytest.mark.parametrize("ext", [".png", ".jpg"])
def test_image_upload_runs_ocr(tmp_path, monkeypatch, ext):
    monkeypatch.setattr(artwork, "tesseract_status", lambda: {"available": True, "cmd": "tesseract", "version": "5.3.0", "error": None})
    img_path = FIX / "synthetic_pack_flat.png"
    if ext == ".jpg":
        jpg_path = tmp_path / "pack.jpg"
        Image.open(img_path).convert("RGB").save(jpg_path, format="JPEG")
        data = jpg_path.read_bytes()
    else:
        data = img_path.read_bytes()

    fake_data = _fake_tess_data([("480g", 86, 40, 120, 70, 22), ("Honey", 72, 40, 160, 80, 22)])
    with patch("pytesseract.image_to_data", return_value=fake_data):
        pid = store.new_id()
        try:
            ext_clean = ingest.validate(f"pack{ext}", None, data, SAMPLE)
            ingest.save_original(pid, ext_clean, data)
            orig = store.original_path(pid, ext_clean)
            pages = ingest.render_pages(pid, orig)
            res = artwork.read_artwork(pid, orig, pages, use_vision=False)
            assert pages[0].text_source == "ocr"
            assert any("480g" in e.text for e in res.elements)
        finally:
            _cleanup_project(pid)


# ------------------------------------------------------------------ Test 4: OCR confidence
def test_ocr_confidence_parsing_and_classification():
    assert artwork._parse_ocr_conf("91.4") == 91.4
    assert artwork._parse_ocr_conf(105) == 100.0
    assert artwork._parse_ocr_conf("-1") is None
    assert artwork._parse_ocr_conf("") is None
    assert artwork._parse_ocr_conf(None) is None
    assert artwork._parse_ocr_conf("not-a-number") is None

    assert artwork.classify_ocr_confidence(90.0) == "high"
    assert artwork.classify_ocr_confidence(85.0) == "high"
    assert artwork.classify_ocr_confidence(72.0) == "medium"
    assert artwork.classify_ocr_confidence(60.0) == "medium"
    assert artwork.classify_ocr_confidence(45.0) == "low"
    assert artwork.classify_ocr_confidence(None) is None


def test_ocr_blocks_handles_mixed_and_invalid_confidence():
    img = Image.new("RGB", (400, 200), color="white")
    fake_data = {
        "text": ["HighWord", "LowWord", "InvalidConf"],
        "conf": ["95", "42", "-1"],
        "left": [10, 10, 10],
        "top": [10, 50, 100],
        "width": [80, 80, 80],
        "height": [20, 20, 20],
        "block_num": [1, 2, 3],
        "par_num": [1, 1, 1],
        "line_num": [1, 1, 1],
    }
    with patch("pytesseract.image_to_data", return_value=fake_data):
        blocks = artwork.ocr_blocks(img, page_no=1)
    assert len(blocks) == 3
    els = [artwork.block_to_element(f"A{i+1}", b, 400, 200) for i, b in enumerate(blocks)]
    assert els[0].confidence_level == "high" and not els[0].needs_verification
    assert els[1].confidence_level == "low" and els[1].needs_verification
    assert els[2].ocr_confidence is None and els[2].confidence_level is None and els[2].needs_verification


# ------------------------------------------------------------------ Test 5: Tesseract unavailable
def test_tesseract_unavailable_reports_status_and_uses_vision_fallback(tmp_path, monkeypatch):
    monkeypatch.setattr(artwork, "_resolve_tesseract_cmd", lambda: None)
    st = artwork.tesseract_status()
    assert st["available"] is False
    assert st["error"] and "TESSERACT_CMD" in st["error"]

    flat_pdf = _make_flattened_pdf(tmp_path)
    fake_vision = artwork.VisionResult(regions=[
        artwork.VisionRegion(text="Berry Crunch 480g", role="weight", panel="front", box_2d=[100, 100, 200, 400]),
    ])
    monkeypatch.setattr(artwork, "vision_regions", lambda _p: fake_vision)
    pid = store.new_id()
    try:
        ingest.save_original(pid, ".pdf", flat_pdf.read_bytes())
        orig = store.original_path(pid, ".pdf")
        pages = ingest.render_pages(pid, orig)
        res = artwork.read_artwork(pid, orig, pages, use_vision=True)
        assert any("Tesseract" in w for w in res.warnings)
        assert any(e.extraction_method == "gemini_vision" for e in res.elements)
        assert res.summary is not None and res.summary.tesseract_available is False
    finally:
        _cleanup_project(pid)


# ------------------------------------------------------------------ Test 6: Manual correction & pipeline pause/continue
def test_manual_correction_persists_and_feeds_downstream(tmp_path, monkeypatch):
    monkeypatch.setenv("DEMO_MODE", "false")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(artwork, "tesseract_status", lambda: {"available": True, "cmd": "tesseract", "version": "5.3.0", "error": None})

    # Simulate low-confidence OCR misreading "480g" as "48Og" and "Honey" as "H0ney"
    fake_data = {
        "text": ["48Og", "H0ney", "Rapeseed", "Oil,", "Sunflower", "Oil", "Start", "tapping,", "swishing", "and", "shaking", "your", "tail", "fins", "1234567890128"],
        "conf": [45, 50, 92, 92, 92, 92, 90, 90, 90, 90, 90, 90, 90, 90, 95],
        "left": [40, 40, 40, 120, 200, 290, 40, 90, 160, 230, 270, 340, 390, 430, 40],
        "top": [40, 90, 140, 140, 140, 140, 190, 190, 190, 190, 190, 190, 190, 190, 240],
        "width": [60, 60, 70, 30, 80, 30, 45, 65, 65, 35, 65, 40, 35, 40, 120],
        "height": [22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22],
        "block_num": [1, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 5],
        "par_num": [1] * 15,
        "line_num": [1] * 15,
    }

    flat_pdf = _make_flattened_pdf(tmp_path)
    pid = store.new_id()
    try:
        ingest.save_original(pid, ".pdf", flat_pdf.read_bytes())
        store.save(Project(id=pid, file_name="flattened.pdf", file_ext=".pdf", email_text=SAMPLE))
        with patch("pytesseract.image_to_data", return_value=fake_data):
            run_pipeline(pid, pause_on_low_confidence=True)

        p = store.load(pid)
        assert p.state == "VERIFY_ARTWORK"
        assert p.extraction_summary is not None
        assert p.extraction_summary.unverified_low_confidence_elements == 2

        weight_el = next(e for e in p.elements if "48Og" in e.text)
        sweet_el = next(e for e in p.elements if "H0ney" in e.text)
        build_brief.patch_element(p, weight_el.id, text="480g")
        build_brief.patch_element(p, sweet_el.id, text="Honey")
        store.save(p)

        p_after_edit = store.load(pid)
        edited_w = next(e for e in p_after_edit.elements if e.id == weight_el.id)
        assert edited_w.text == "480g"
        assert edited_w.original_text == "48Og"
        assert edited_w.verification_status == "corrected"
        assert not edited_w.needs_verification

        run_downstream_pipeline(pid)
        final_p = store.load(pid)
        assert final_p.state in ("NEEDS_INPUT", "REVIEW")
        weight_row = next(r for r in final_p.rows if r.element == "Net weight")
        assert any(loc.matched_text == "480g" for loc in weight_row.locations)
        sweet_row = next(r for r in final_p.rows if r.element == "Ingredients: sweetener")
        assert sweet_row.current_value == "Honey"
    finally:
        _cleanup_project(pid)
