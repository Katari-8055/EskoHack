"""Stage 1: validate the upload, store the original read-only, render pages to PNG."""
from __future__ import annotations

import io
import os
import stat
from pathlib import Path
from typing import List, Tuple

import pymupdf
from PIL import Image

from .. import store
from ..models import ArtworkPage

MAX_BYTES = 20 * 1024 * 1024
MAX_PDF_PAGES = 10
RENDER_DPI = 200
MAX_RENDER_EDGE = 5000
ALLOWED = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}
MAX_EMAIL_CHARS = 10_000


class IngestError(ValueError):
    pass


def sniff(data: bytes) -> str:
    if data[:5] == b"%PDF-":
        return ".pdf"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    return ""


def validate(filename: str, content_type: str | None, data: bytes, email: str) -> str:
    """Returns the canonical extension. Raises IngestError with a friendly message."""
    if not email or not email.strip():
        raise IngestError("Please paste the product-team email.")
    if len(email) > MAX_EMAIL_CHARS:
        raise IngestError(f"The email is too long (max {MAX_EMAIL_CHARS} characters).")
    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED:
        raise IngestError("Artwork must be a PDF, PNG or JPG file.")
    if not data:
        raise IngestError("The artwork file is empty.")
    if len(data) > MAX_BYTES:
        raise IngestError("Artwork must be under 20 MB.")
    real = sniff(data)
    canonical = ".jpg" if ext == ".jpeg" else ext
    if real != canonical:
        raise IngestError("The file contents do not match its extension (expected a real PDF, PNG or JPG).")
    if content_type and content_type not in ("application/octet-stream", ALLOWED[ext], "image/jpg"):
        raise IngestError(f"Unexpected file type '{content_type}'.")
    if canonical == ".pdf":
        try:
            with pymupdf.open(stream=data, filetype="pdf") as doc:
                if doc.needs_pass:
                    raise IngestError("Password-protected PDFs are not supported.")
                if doc.page_count == 0:
                    raise IngestError("The PDF has no pages.")
                if doc.page_count > MAX_PDF_PAGES:
                    raise IngestError(f"PDF must have at most {MAX_PDF_PAGES} pages.")
        except IngestError:
            raise
        except Exception:
            raise IngestError("The PDF could not be opened. Is it damaged?")
    else:
        try:
            Image.open(io.BytesIO(data)).verify()
        except Exception:
            raise IngestError("The image could not be opened. Is it damaged?")
    return canonical


def save_original(pid: str, ext: str, data: bytes) -> Path:
    path = store.upload_dir(pid) / f"original{ext}"
    path.write_bytes(data)
    os.chmod(path, stat.S_IREAD)  # originals are read-only
    return path


def _hide_dieline_annotations(doc) -> None:
    """For the on-screen preview only: show the printed artwork without the non-printing dieline layers
    (labels such as 'Back panel / Orientation', dimensions, glue codes printed over the copy). In files like
    Esko cartons those labels are tied to the whole structural group, so the group is hidden as a unit,
    exactly as the text reader does. The original file is never modified; this is an in-memory view."""
    from .artwork import _layers_to_hide

    for c in _layers_to_hide(doc):
        try:
            doc.set_layer_ui_config(c["number"], action=2)
        except Exception:
            pass


def render_pages(pid: str, original: Path) -> List[ArtworkPage]:
    pages: List[ArtworkPage] = []
    if original.suffix == ".pdf":
        with pymupdf.open(original) as doc:
            _hide_dieline_annotations(doc)
            for i, page in enumerate(doc, start=1):
                zoom = RENDER_DPI / 72
                longest = max(page.rect.width, page.rect.height) * zoom
                if longest > MAX_RENDER_EDGE:
                    zoom *= MAX_RENDER_EDGE / longest
                pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
                pix.save(store.page_png_path(pid, i))
                pages.append(ArtworkPage(n=i, width_px=pix.width, height_px=pix.height))
    else:
        img = Image.open(original)
        img.load()
        img = img.convert("RGB")
        if max(img.size) > MAX_RENDER_EDGE:
            s = MAX_RENDER_EDGE / max(img.size)
            img = img.resize((int(img.width * s), int(img.height * s)), Image.LANCZOS)
        img.save(store.page_png_path(pid, 1), format="PNG")
        pages.append(ArtworkPage(n=1, width_px=img.width, height_px=img.height))
    return pages


def page_sizes(pages: List[ArtworkPage]) -> List[Tuple[int, int]]:
    return [(p.width_px, p.height_px) for p in pages]
