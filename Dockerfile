# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm build

# Web app: the Next.js standalone server.
FROM node:22-alpine AS app
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# ffmpeg: the /media route grabs a still frame from each video as its poster.
# Chromium + Mesa: 3D pages are run here headless for their fix rounds and to compare versions
# (lib/animation/render's inspectThreePage), with WebGL drawn in software like the worker's.
RUN apk add --no-cache ffmpeg chromium font-noto mesa-gl mesa-egl mesa-dri-gallium && fc-cache -f && mkdir -p /data/media && chown node:node /data/media
ENV CHROME_PATH=/usr/bin/chromium-browser
USER node
EXPOSE 3000
CMD ["node", "server.js"]

# Worker and migrations: full dependencies, TypeScript run with tsx.
FROM deps AS worker
ENV NODE_ENV=production
# Animation jobs: a headless Chromium records the page and ffmpeg encodes it. Fonts so text renders.
# The font cache is built here so the first render after a restart doesn't spend ~40 s on it.
# Mesa: WebGL for three.js videos, drawn in software (llvmpipe) since the server has no graphics card.
RUN apk add --no-cache chromium ffmpeg font-noto font-noto-emoji font-noto-cjk mesa-gl mesa-egl mesa-dri-gallium && fc-cache -f
ENV CHROME_PATH=/usr/bin/chromium-browser
# Only the code belongs to node. The packages stay root's (they're only read): changing their owner
# stores all of them a second time, which took minutes on every deploy.
RUN mkdir -p /data/media && chown node:node /app /data/media
COPY --chown=node:node . .
USER node
CMD ["node_modules/.bin/tsx", "src/worker/index.ts"]
