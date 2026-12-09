# Local speech-to-text for Gen: NVIDIA Parakeet TDT 0.6B v3 (CC-BY-4.0, 25 European languages),
# int8 ONNX export run on the CPU by sherpa-onnx. Nothing leaves the server.
FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg curl bzip2 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# 2.0.4 has no Linux x86_64 wheel on PyPI; 2.0.3 has x86_64 and aarch64.
RUN pip install --no-cache-dir sherpa-onnx==2.0.3 numpy==2.2.6

# The model (about 490 MB packed) is baked into the image at build time.
ARG MODEL=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
RUN mkdir -p /models \
 && curl -fsSL "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODEL}.tar.bz2" \
    | tar -xj -C /models \
 && rm -rf /models/${MODEL}/test_wavs
ENV MODEL_DIR=/models/${MODEL}

WORKDIR /app
COPY server.py .

RUN useradd --system --uid 10001 stt
USER stt

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD curl -fs http://127.0.0.1:8000/health || exit 1
CMD ["python", "-u", "server.py"]
