# Headless Blender for Gen: runs a Blender Python script Claude wrote, then renders a still with
# Cycles on the CPU and exports the model as GLB. Internal network only, no internet (docker-compose).
FROM debian:trixie-slim

# Libraries Blender's Linux build loads even in background mode (no display is used).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils python3 \
    libx11-6 libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libice6 \
    libgl1 libegl1 libglu1-mesa libwayland-client0 libwayland-cursor0 libwayland-egl1 libdbus-1-3 \
 && rm -rf /var/lib/apt/lists/*

ARG BLENDER_SERIES=5.2
ARG BLENDER_VERSION=5.2.6
RUN curl -fsSL -A "Mozilla/5.0" "https://download.blender.org/release/Blender${BLENDER_SERIES}/blender-${BLENDER_VERSION}-linux-x64.tar.xz" \
    | tar -xJ -C /opt \
 && mv /opt/blender-${BLENDER_VERSION}-linux-x64 /opt/blender
ENV BLENDER=/opt/blender/blender

WORKDIR /app
COPY server.py wrapper.py ./

RUN useradd --system --uid 10002 --create-home blender
USER blender

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD curl -fs http://127.0.0.1:8000/health || exit 1
CMD ["python3", "-u", "server.py"]
