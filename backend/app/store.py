"""JSON-file persistence. One file per project; uploads in a per-project folder."""
from __future__ import annotations

import json
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Optional

from .models import Project, now_iso

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"
PROJECTS_DIR = DATA_DIR / "projects"
UPLOADS_DIR = DATA_DIR / "uploads"
DEMO_DIR = DATA_DIR / "demo"

for d in (PROJECTS_DIR, UPLOADS_DIR):
    d.mkdir(parents=True, exist_ok=True)

_locks: dict[str, threading.Lock] = {}
_global_lock = threading.Lock()


class NotFound(Exception):
    pass


def lock_for(pid: str) -> threading.Lock:
    with _global_lock:
        return _locks.setdefault(pid, threading.Lock())


def valid_id(pid: str) -> str:
    """Only canonical UUIDs are accepted, which rules out path traversal."""
    try:
        u = uuid.UUID(pid)
    except (ValueError, AttributeError, TypeError):
        raise NotFound(pid)
    if str(u) != pid:
        raise NotFound(pid)
    return pid


def new_id() -> str:
    return str(uuid.uuid4())


def project_path(pid: str) -> Path:
    return PROJECTS_DIR / f"{valid_id(pid)}.json"


def upload_dir(pid: str) -> Path:
    d = UPLOADS_DIR / valid_id(pid)
    d.mkdir(parents=True, exist_ok=True)
    return d


def page_png_path(pid: str, n: int) -> Path:
    return upload_dir(pid) / f"page_{int(n)}.png"


_io_locks: dict[str, threading.Lock] = {}


def _io_lock(pid: str) -> threading.Lock:
    """Serialises file reads/writes per project (Windows can't replace a file that is open)."""
    with _global_lock:
        return _io_locks.setdefault(pid, threading.Lock())


def save(project: Project) -> None:
    project.updated_at = now_iso()
    path = project_path(project.id)
    payload = project.model_dump_json(indent=1)
    with _io_lock(project.id):
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(payload, encoding="utf-8")
        for attempt in range(10):
            try:
                os.replace(tmp, path)
                return
            except PermissionError:  # another process (e.g. antivirus/indexer) holds the file briefly
                if attempt == 9:
                    raise
                time.sleep(0.05)


def load(pid: str) -> Project:
    path = project_path(pid)
    with _io_lock(pid):
        if not path.exists():
            raise NotFound(pid)
        raw = path.read_text(encoding="utf-8")
    return Project.model_validate_json(raw)


def exists(pid: str) -> bool:
    try:
        return project_path(pid).exists()
    except NotFound:
        return False


def original_path(pid: str, ext: str) -> Optional[Path]:
    p = upload_dir(pid) / f"original{ext}"
    return p if p.exists() else None


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))
