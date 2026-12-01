"""Cross-platform dev launcher.  python backend/serve.py [--demo] [--port 8000]"""
import argparse
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--demo", action="store_true", help="DEMO_MODE=true: no Gemini calls, demo fixture enabled")
    ap.add_argument("--port", type=int, default=int(os.getenv("PORT", "8000")))
    a = ap.parse_args()
    if a.demo:
        os.environ["DEMO_MODE"] = "true"
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=a.port, reload=True, reload_dirs=[str(HERE / "app")], app_dir=str(HERE))
