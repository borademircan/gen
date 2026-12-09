"""Speech-to-text HTTP service for Gen.

POST /transcribe  raw audio body (any format ffmpeg reads; Content-Type is not needed)
                  -> 200 {"text": str, "seconds": float}
                  400 no or unreadable audio, 413 body over 25 MB or audio over 10 minutes
GET  /health      -> 200 {"ok": true}

Audio and text are never logged.
"""

import json
import os
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import sherpa_onnx

MODEL_DIR = os.environ.get("MODEL_DIR", "/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8")
NUM_THREADS = int(os.environ.get("NUM_THREADS", "4"))
PORT = int(os.environ.get("PORT", "8000"))
MAX_BYTES = 25 * 1024 * 1024
MAX_SECONDS = 10 * 60
SAMPLE_RATE = 16000

recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
    encoder=f"{MODEL_DIR}/encoder.int8.onnx",
    decoder=f"{MODEL_DIR}/decoder.int8.onnx",
    joiner=f"{MODEL_DIR}/joiner.int8.onnx",
    tokens=f"{MODEL_DIR}/tokens.txt",
    num_threads=NUM_THREADS,
    decoding_method="greedy_search",
    model_type="nemo_transducer",
)
# One decode at a time: each already uses NUM_THREADS cores, and the rest of the server needs some.
decode_lock = threading.Lock()


class AudioError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def to_samples(data: bytes) -> np.ndarray:
    """Any audio container (webm/opus, mp4/aac, wav, ...) -> 16 kHz mono float32."""
    # A temp file rather than stdin: Safari's mp4 may keep its index at the end, which needs seeking.
    with tempfile.NamedTemporaryFile() as f:
        f.write(data)
        f.flush()
        try:
            proc = subprocess.run(
                ["ffmpeg", "-nostdin", "-v", "error", "-i", f.name, "-t", str(MAX_SECONDS + 1),
                 "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "f32le", "-"],
                capture_output=True,
                timeout=120,
            )
        except subprocess.TimeoutExpired:
            raise AudioError(400, "Could not read the audio")
    if proc.returncode != 0:
        raise AudioError(400, "Could not read the audio")
    samples = np.frombuffer(proc.stdout, dtype=np.float32)
    if len(samples) > MAX_SECONDS * SAMPLE_RATE:
        raise AudioError(413, "Audio is longer than 10 minutes")
    return samples


def transcribe(samples: np.ndarray) -> str:
    if len(samples) == 0:
        return ""
    with decode_lock:
        stream = recognizer.create_stream()
        stream.accept_waveform(SAMPLE_RATE, samples)
        recognizer.decode_stream(stream)
        return stream.result.text.strip()


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status: int, body: dict) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self) -> None:
        if self.path == "/health":
            self.send_json(200, {"ok": True})
        else:
            self.send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if self.path != "/transcribe":
            self.send_json(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            self.send_json(400, {"error": "No audio"})
            return
        if length > MAX_BYTES:
            self.close_connection = True
            self.send_json(413, {"error": "Audio is larger than 25 MB"})
            return
        try:
            samples = to_samples(self.rfile.read(length))
            text = transcribe(samples)
        except AudioError as e:
            self.send_json(e.status, {"error": str(e)})
            return
        self.send_json(200, {"text": text, "seconds": round(len(samples) / SAMPLE_RATE, 2)})

    def log_message(self, format: str, *args) -> None:
        # Method, path and status only; never the body.
        status = args[1] if len(args) > 1 else ""
        print(f"{self.command} {self.path} {status}", flush=True)


if __name__ == "__main__":
    print(f"stt listening on :{PORT} ({NUM_THREADS} threads)", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
