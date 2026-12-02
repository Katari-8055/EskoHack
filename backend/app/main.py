"""PackPilot AI API."""
from __future__ import annotations

import logging
import os
import shutil
import threading
import time
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent.parent
load_dotenv(ROOT / ".env")
load_dotenv(ROOT / "backend" / ".env")

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse, Response  # noqa: E402

from . import export, llm, store  # noqa: E402
from .models import (AnswerBody, ElementPatch, Project, ProtectedPatch, ResolveBody, RowPatch, default_stages,  # noqa: E402
                     now_iso)
from .pipeline import build_brief, ingest  # noqa: E402
from .pipeline.artwork import (OCR_CONF_HIGH, OCR_CONF_MEDIUM, compute_extraction_summary,  # noqa: E402
                               tesseract_available, tesseract_status)
from .pipeline.build_brief import OpError  # noqa: E402
from .pipeline.run import run_downstream_pipeline, run_pipeline  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("packpilot")

app = FastAPI(title="PackPilot AI", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5180,http://127.0.0.1:5180").split(",")],
    allow_methods=["*"], allow_headers=["*"],
)

DEMO_FIXTURE = store.DATA_DIR / "demo_fixture.json"
SAMPLE_EMAIL = (
    "Hi team, we are moving Berry Crunch from 480 g to 600 g from the next production run. We are also simplifying "
    "the recipe: the oil is now sunflower oil only, and we are replacing the honey with date syrup. Please remove the "
    "line \"Start tapping, swishing & shaking your tail fins!\" as marketing is replacing it with new copy \"Berry good "
    "mornings start with a splash of crunch\". The new barcode is coming from the GS1 team next week, so leave that "
    "empty for now."
)


@app.exception_handler(store.NotFound)
async def _nf(_: Request, __: store.NotFound):
    return JSONResponse(status_code=404, content={"detail": "Project not found"})


@app.exception_handler(OpError)
async def _op(_: Request, e: OpError):
    return JSONResponse(status_code=e.code, content={"detail": str(e)})


def _public(p: Project) -> dict:
    d = p.model_dump(exclude={"elements": {"__all__": {"words"}}})
    d["readiness"] = build_brief.readiness(p).model_dump()
    return d


def _mutate(pid: str, fn):
    with store.lock_for(pid):
        p = store.load(pid)
        result = fn(p)
        store.save(p)
        return p, result


# ------------------------------------------------------------------ meta
@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/config")
def config():
    tess = tesseract_status()
    return {
        "demo_mode": llm.demo_mode(),
        "llm_available": llm.available(),
        "llm_reason": None if llm.available() else llm.unavailable_reason(),
        "model": llm.model_name() if llm.available() else None,
        "tesseract": bool(tess["available"]),
        "tesseract_status": tess,
        "ocr_thresholds": {"high": OCR_CONF_HIGH, "medium": OCR_CONF_MEDIUM},
        "demo_fixture": DEMO_FIXTURE.exists(),
        "sample_email": SAMPLE_EMAIL,
        "limits": {"max_mb": ingest.MAX_BYTES // (1024 * 1024), "max_pdf_pages": ingest.MAX_PDF_PAGES,
                   "types": [".pdf", ".png", ".jpg", ".jpeg"]},
    }


# ------------------------------------------------------------------ projects
@app.post("/api/projects")
async def create_project(file: UploadFile = File(...), email: str = Form(...)):
    data = await file.read(ingest.MAX_BYTES + 1)
    try:
        ext = ingest.validate(file.filename or "", file.content_type, data, email)
    except ingest.IngestError as e:
        raise HTTPException(status_code=422, detail=str(e))
    pid = store.new_id()
    ingest.save_original(pid, ext, data)
    name = Path(file.filename or f"artwork{ext}").name[:120]
    p = Project(id=pid, file_name=name, file_ext=ext, email_text=email.strip(), demo=False)
    p.log("upload", f"Uploaded {name} ({len(data) // 1024} KB) and a {len(email)}-character email")
    store.save(p)
    return {"project_id": pid}


@app.post("/api/projects/{pid}/analyze")
def analyze(pid: str):
    p = store.load(store.valid_id(pid))
    if p.state == "ANALYZING":
        raise HTTPException(409, "Analysis is already running")
    if p.demo:
        raise HTTPException(409, "Demo projects are pre-analysed")
    if p.state not in ("CREATED", "FAILED"):
        raise HTTPException(409, "This project has already been analysed. Upload again to start over.")
    threading.Thread(target=run_pipeline, args=(pid,), kwargs={"pause_on_low_confidence": True}, daemon=True).start()
    return {"started": True}


@app.post("/api/projects/{pid}/continue")
def continue_analysis(pid: str):
    p = store.load(store.valid_id(pid))
    if p.state == "ANALYZING":
        raise HTTPException(409, "Analysis is already running")
    if p.demo:
        raise HTTPException(409, "Demo projects are pre-analysed")
    if not p.elements:
        raise HTTPException(409, "Artwork has not been extracted yet")
    threading.Thread(target=run_downstream_pipeline, args=(pid,), daemon=True).start()
    return {"started": True}


@app.get("/api/projects/{pid}/elements")
def get_elements(pid: str):
    p = store.load(store.valid_id(pid))
    summary = p.extraction_summary or compute_extraction_summary(p.elements)
    return {
        "elements": [e.model_dump(exclude={"words"}) for e in p.elements],
        "extraction_summary": summary.model_dump(),
    }


@app.patch("/api/projects/{pid}/elements/{element_id}")
def patch_element(pid: str, element_id: str, body: ElementPatch):
    p, el = _mutate(
        store.valid_id(pid),
        lambda p: build_brief.patch_element(p, element_id, body.text, body.verification_status),
    )
    return {
        "element": el.model_dump(exclude={"words"}),
        "extraction_summary": p.extraction_summary.model_dump() if p.extraction_summary else None,
        "state": p.state,
    }


@app.get("/api/projects/{pid}")
def get_project(pid: str):
    return _public(store.load(store.valid_id(pid)))


@app.get("/api/projects/{pid}/status")
def status(pid: str):
    p = store.load(store.valid_id(pid))
    return {"state": p.state, "stages": [s.model_dump() for s in p.stages], "error": p.error, "warnings": p.warnings}


@app.get("/api/projects/{pid}/pages/{n}.png")
def page_png(pid: str, n: int):
    p = store.load(store.valid_id(pid))
    if n < 1 or n > max(len(p.artwork_pages), 1):
        raise HTTPException(404, "No such page")
    path = store.page_png_path(pid, n)
    if not path.exists():
        raise HTTPException(404, "Page not rendered yet")
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


@app.patch("/api/projects/{pid}/rows/{row_id}")
def patch_row(pid: str, row_id: str, body: RowPatch):
    p, row = _mutate(store.valid_id(pid), lambda p: build_brief.patch_row(p, row_id, body.status, body.edited_values))
    return {"row": row.model_dump(), "readiness": build_brief.readiness(p).model_dump(), "state": p.state,
            "protected_items": [i.model_dump() for i in p.protected_items]}


@app.post("/api/projects/{pid}/questions/{qid}/answer")
def answer(pid: str, qid: str, body: AnswerBody):
    p, changed = _mutate(store.valid_id(pid), lambda p: build_brief.answer_question(p, qid, body.answer))
    return {"changed_row_ids": changed, "project": _public(p)}


@app.post("/api/projects/{pid}/conflicts/{cid}/resolve")
def resolve(pid: str, cid: str, body: ResolveBody):
    p, changed = _mutate(store.valid_id(pid), lambda p: build_brief.resolve_conflict(p, cid, body.option_id, body.custom_text))
    return {"changed_row_ids": changed, "project": _public(p)}


@app.patch("/api/projects/{pid}/protected/{item_id}")
def patch_protected(pid: str, item_id: str, body: ProtectedPatch):
    def fn(p: Project):
        it = next((i for i in p.protected_items if i.id == item_id), None)
        if it is None:
            raise OpError(f"Protected item {item_id} not found", 404)
        if body.why_protected is not None:
            it.why_protected = body.why_protected.strip() or it.why_protected
        if body.status is not None:
            it.status = body.status
        p.log("protected", f"{item_id} updated")
        if p.state == "FINALIZED":
            build_brief.settle_state(p)
        return it
    p, it = _mutate(store.valid_id(pid), fn)
    return {"item": it.model_dump(), "state": p.state}


@app.get("/api/projects/{pid}/readiness")
def readiness(pid: str):
    return build_brief.readiness(store.load(store.valid_id(pid))).model_dump()


@app.post("/api/projects/{pid}/finalize")
def finalize(pid: str):
    with store.lock_for(store.valid_id(pid)):
        p = store.load(pid)
        r = build_brief.readiness(p)
        if not r.ready:
            return JSONResponse(status_code=409, content={"detail": "Brief is not ready to finalize", "blockers": r.blockers,
                                                          "readiness": r.model_dump()})
        p.state = "FINALIZED"
        p.finalized_at = now_iso()
        p.log("finalize", "Brief finalized")
        store.save(p)
    return _public(p)


def _finalized(pid: str) -> Project:
    p = store.load(store.valid_id(pid))
    if p.state != "FINALIZED":
        r = build_brief.readiness(p)
        raise HTTPException(409, detail={"message": "Finalize the brief before exporting", "blockers": r.blockers})
    return p


def _slug(p: Project) -> str:
    base = "".join(c if c.isalnum() else "-" for c in (p.product_name or "brief").lower()).strip("-")
    return (base or "brief")[:40]


@app.get("/api/projects/{pid}/export/pdf")
def export_pdf(pid: str):
    p = _finalized(pid)
    return Response(export.brief_pdf(p), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{_slug(p)}-revision-brief.pdf"'})


@app.get("/api/projects/{pid}/export/json")
def export_json(pid: str):
    p = _finalized(pid)
    return Response(export.brief_json(p), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{_slug(p)}-revision-brief.json"'})


@app.get("/api/projects/{pid}/export/annotated.png")
def export_png(pid: str):
    p = _finalized(pid)
    return Response(export.annotated_png(p), media_type="image/png",
                    headers={"Content-Disposition": f'attachment; filename="{_slug(p)}-annotated.png"'})


@app.get("/api/projects/{pid}/export/preview.png")
def export_preview(pid: str):
    p = _finalized(pid)
    return Response(export.pdf_preview_png(export.brief_pdf(p)), media_type="image/png")


# ------------------------------------------------------------------ demo
def _replay(pid: str, stages: list, final_state: str) -> None:
    """Replays the recorded stage log so the live-analysis screen still tells the story."""
    for i, s in enumerate(stages):
        with store.lock_for(pid):
            p = store.load(pid)
            p.stages[i].status = "running"
            p.stages[i].detail = "Working…"
            store.save(p)
        time.sleep(0.55)
        with store.lock_for(pid):
            p = store.load(pid)
            p.stages[i].status = s["status"]
            p.stages[i].detail = s["detail"]
            store.save(p)
    with store.lock_for(pid):
        p = store.load(pid)
        p.state = final_state
        p.log("demo", "Demo replay finished")
        store.save(p)


@app.post("/api/demo")
def demo():
    if not DEMO_FIXTURE.exists():
        raise HTTPException(404, "Demo fixture not found. Run: python scripts/build_demo_fixture.py")
    fx = Project.model_validate_json(DEMO_FIXTURE.read_text(encoding="utf-8"))
    pid = store.new_id()
    for pg in fx.artwork_pages:
        shutil.copyfile(store.DEMO_DIR / f"page_{pg.n}.png", store.page_png_path(pid, pg.n))
    orig = store.DEMO_DIR / f"original{fx.file_ext}"
    if orig.exists():
        ingest.save_original(pid, fx.file_ext, orig.read_bytes())
    recorded = [s.model_dump() for s in fx.stages]
    final_state = fx.state
    fx.id = pid
    fx.demo = True
    fx.created_at = now_iso()
    fx.state = "ANALYZING"
    fx.stages = default_stages()
    fx.event_log = []
    fx.log("demo", "Demo project created from the precomputed fixture (no Gemini call, no network)")
    store.save(fx)
    threading.Thread(target=_replay, args=(pid, recorded, final_state), daemon=True).start()
    return {"project_id": pid}
