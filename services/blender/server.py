"""Blender HTTP service for Gen.

POST /run   JSON {"script": str, "width"?: int, "height"?: int, "samples"?: int, "render"?: bool}
            -> 200 {"ok": bool, "error": str|null, "log": str, "seconds": float, "triangles": int,
                    "objects": int, "render": base64 PNG|null, "glb": base64|null}
            400 bad input, 413 script too long. One script at a time; others wait their turn.
GET  /health -> 200 {"ok": true}

The script is Python Claude wrote for Blender. It runs as an unprivileged user in a container with
no internet, a time limit, and nothing kept afterwards.
"""

import base64
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BLENDER = os.environ.get("BLENDER", "/opt/blender/blender")
THREADS = int(os.environ.get("THREADS", "12"))
TIMEOUT = int(os.environ.get("TIMEOUT_S", "600"))
PORT = int(os.environ.get("PORT", "8000"))
WRAPPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "wrapper.py")
MAX_SCRIPT = 400_000

run_lock = threading.Lock()


def clamp(v, lo, hi, default):
    try:
        return max(lo, min(hi, int(v)))
    except (TypeError, ValueError):
        return default


def run(job: dict) -> dict:
    tmp = tempfile.mkdtemp(prefix="job-")
    try:
        with open(os.path.join(tmp, "scene.py"), "w") as f:
            f.write(job["script"])
        env = {
            **os.environ,
            "JOB_DIR": tmp,
            "WIDTH": str(clamp(job.get("width"), 64, 3840, 960)),
            "HEIGHT": str(clamp(job.get("height"), 64, 2160, 540)),
            "SAMPLES": str(clamp(job.get("samples"), 1, 1024, 32)),
            "RENDER": "1" if job.get("render", True) else "0",
        }
        started = time.time()
        try:
            proc = subprocess.run(
                [BLENDER, "-b", "--factory-startup", "-noaudio", "-t", str(THREADS), "--python", WRAPPER],
                env=env, capture_output=True, text=True, timeout=TIMEOUT, cwd=tmp,
            )
            log = (proc.stdout + proc.stderr)[-4000:]
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": f"Blender took longer than {TIMEOUT} s and was stopped", "log": "", "seconds": TIMEOUT}
        seconds = round(time.time() - started, 1)
        try:
            with open(os.path.join(tmp, "result.json")) as f:
                result = json.load(f)
        except (OSError, ValueError):
            return {"ok": False, "error": "Blender stopped before the script finished", "log": log, "seconds": seconds}

        def b64(name):
            path = os.path.join(tmp, name)
            if not os.path.exists(path):
                return None
            with open(path, "rb") as f:
                return base64.b64encode(f.read()).decode()

        result.update({"log": log, "seconds": seconds, "render": b64("render.png"), "glb": b64("model.glb")})
        return result
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            self.reply(200, {"ok": True})
        else:
            self.reply(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/run":
            return self.reply(404, {"error": "Not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_SCRIPT * 2:
            return self.reply(413, {"error": "Script too long"})
        try:
            job = json.loads(self.rfile.read(length))
        except ValueError:
            return self.reply(400, {"error": "Send JSON"})
        if not isinstance(job, dict) or not isinstance(job.get("script"), str) or not job["script"].strip():
            return self.reply(400, {"error": "No script"})
        if len(job["script"]) > MAX_SCRIPT:
            return self.reply(413, {"error": "Script too long"})
        with run_lock:
            self.reply(200, run(job))

    def log_message(self, fmt, *args):
        pass  # scripts and results are never logged


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
