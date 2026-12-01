"""Record one REAL pipeline run as the offline demo fixture.

  python scripts/build_demo_fixture.py                       # first file in ../samples/, else the synthetic test pack
  python scripts/build_demo_fixture.py --artwork ../samples/berry_crunch.pdf

Uses Gemini if GEMINI_API_KEY is set (and DEMO_MODE is not true), otherwise the rule-based path.
Writes data/demo_fixture.json and data/demo/{original.*, page_N.png}.
"""
from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(HERE.parent.parent / ".env")
load_dotenv(HERE.parent / ".env")
os.environ["DEMO_MODE"] = "false"  # a fixture must come from a real run

from app import store  # noqa: E402
from app.main import SAMPLE_EMAIL  # noqa: E402
from app.models import Project  # noqa: E402
from app.pipeline import ingest  # noqa: E402
from app.pipeline.run import run_pipeline  # noqa: E402


def default_artwork() -> Path:
    samples = HERE.parent.parent / "samples"
    for f in sorted(samples.glob("*")) if samples.exists() else []:
        if f.suffix.lower() in (".pdf", ".png", ".jpg", ".jpeg"):
            return f
    return HERE.parent / "tests" / "fixtures" / "synthetic_pack.pdf"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--artwork", type=Path, default=None)
    ap.add_argument("--email", default=SAMPLE_EMAIL)
    a = ap.parse_args()
    art = a.artwork or default_artwork()
    data = art.read_bytes()
    ext = ingest.validate(art.name, None, data, a.email)
    pid = store.new_id()
    ingest.save_original(pid, ext, data)
    store.save(Project(id=pid, file_name=art.name, file_ext=ext, email_text=a.email))
    print(f"Running pipeline on {art} ...")
    run_pipeline(pid)
    p = store.load(pid)
    if p.state == "FAILED":
        sys.exit(f"Pipeline failed: {p.error}")
    if store.DEMO_DIR.exists():
        for f in store.DEMO_DIR.iterdir():
            os.chmod(f, 0o666)
            f.unlink()
    store.DEMO_DIR.mkdir(parents=True, exist_ok=True)
    for pg in p.artwork_pages:
        shutil.copyfile(store.page_png_path(pid, pg.n), store.DEMO_DIR / f"page_{pg.n}.png")
    shutil.copyfile(store.upload_dir(pid) / f"original{ext}", store.DEMO_DIR / f"original{ext}")
    p.log("fixture", f"Recorded from a real run on {art.name} (Gemini {'on' if p.llm_used else 'off'})")
    (store.DATA_DIR / "demo_fixture.json").write_text(p.model_dump_json(indent=1), encoding="utf-8")
    up = store.upload_dir(pid)
    for f in up.iterdir():
        os.chmod(f, 0o666)
    shutil.rmtree(up, ignore_errors=True)
    store.project_path(pid).unlink(missing_ok=True)
    print(f"Fixture written: {len(p.rows)} rows, {len(p.conflicts)} conflicts, {len(p.questions)} questions, state {p.state}")


if __name__ == "__main__":
    main()
