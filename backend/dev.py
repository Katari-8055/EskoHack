"""Start the backend and the frontend together, with no extra packages.

    python backend/dev.py           # normal
    python backend/dev.py --demo    # DEMO_MODE: no Gemini calls

Ctrl+C stops both, including their child processes.
"""
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def stop(p: subprocess.Popen) -> None:
    if p.poll() is not None:
        return
    if os.name == "nt":  # kill the whole tree (npm -> node/vite, uvicorn -> reload worker)
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
    else:
        p.terminate()


def main() -> int:
    demo = ["--demo"] if "--demo" in sys.argv else []
    npm = "npm.cmd" if os.name == "nt" else "npm"
    api = subprocess.Popen([sys.executable, str(ROOT / "backend" / "serve.py"), *demo], cwd=ROOT)
    web = subprocess.Popen([npm, "--prefix", str(ROOT / "frontend"), "run", "dev"], cwd=ROOT)
    print(f"\nPackPilot{' (demo mode)' if demo else ''}: open http://localhost:5180   (Ctrl+C to stop)\n", flush=True)
    try:
        while api.poll() is None and web.poll() is None:
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        for p in (web, api):
            stop(p)
    return 0


if __name__ == "__main__":
    sys.exit(main())
