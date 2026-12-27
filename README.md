<div align="center">

# Gen

### Your own AI image, video and sound studio, on your own server.

Prompt to image, video, voice and music. Consistent characters, talking avatars, one-click apps,
a node canvas and a Claude assistant that plans the work and quotes it before anything is spent.
Self-hosted, with every result in your own library and every cent on your own ledger.

[![GitHub stars](https://img.shields.io/github/stars/borademircan/gen?style=flat&logo=github&color=f5c542)](https://github.com/borademircan/gen/stargazers)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Docker Compose](https://img.shields.io/badge/deploy-docker%20compose-2496ed?logo=docker&logoColor=white)](docs/self-hosting.md#deploying-to-a-vps)
[![Self-hosted](https://img.shields.io/badge/self--hosted-yes-34c759)](docs/self-hosting.md)

[**Website**](https://gen.brainai.me/landing) ·
[**Watch the video**](https://gen.brainai.me/landing#video) ·
[**Features**](#what-you-can-do) ·
[**Quick start**](#quick-start) ·
[**Self-hosting guide**](docs/self-hosting.md)

<a href="https://gen.brainai.me/landing#video">
  <img src="docs/media/hero.webp" alt="Gen: a prompt becomes images, video and sound; pick a model and see the price; edit an image; frames into video with one character; talking avatars; voice, songs and the studio timeline; motion graphics; a canvas flow saved as an app; ask Claude; your library and spend; the Gen ribbon logo" width="800">
</a>

<sub>▶ <a href="https://gen.brainai.me/landing#video">Full 60-second explainer, with sound</a>. Made inside Gen with its Animation model (Claude writes the page; the voice-over and music are generated too). The closing logo animation was added on top.</sub>

</div>

---

## Why Gen

Hosted AI studios bundle many models behind one subscription. Gen gives you the same kind of studio as a
web app you run yourself:

| | Gen |
|---|---|
| **Your files** | Every image, clip and track is stored on your server, with the prompt and settings that made it |
| **Your keys, list prices** | You bring keys for [fal](https://fal.ai), BytePlus, Replicate, ElevenLabs and Suno, and pay them directly. No credits, no markup |
| **Price before you click** | Every button shows the estimated cost. A ledger records each job, with totals for today, this month and per model |
| **Many models, one place** | FLUX, Nano Banana, Seedream, Seedance, Veo, Kling, Wan, ElevenLabs, Kokoro, Suno, HeyGen and more, all behind one interface |
| **An assistant that asks first** | Claude plans multi-step work and quotes it. Nothing paid runs until you approve |

## What you can do

| | |
|---|---|
| 🖼️ **Image** | Text to image with several models; reference images for consistent subjects |
| ✏️ **Edit image** | Revise with an instruction, paint an area to change, extend the canvas (outpaint), swap a face, upscale, remove the background |
| 🎬 **Video** | Text or start frame to video, an optional end frame, and native sound where the model supports it |
| 🧑 **Characters** | Keep a person consistent across images and videos, from reference photos or a trained LoRA |
| 🗣️ **Talking clips and avatars** | A photo and a script or voice track become a talking clip; avatars keep a face, voice and style together |
| 🎙️ **Voice and music** | Text to speech (ElevenLabs, Kokoro) and songs (Suno) |
| ✨ **Animation** | Claude writes motion-graphics videos: title cards, explainers, the video above |
| 🎞️ **Studio** | Put clips in order, trim them, add voice-over and music with fades, and render the result, or one clip per scene for a video carousel |
| 🎨 **Designs** | Posters, covers and carousels from layers (photos, text, shapes), with pages for carousel slides; each page exports to a PNG, and the Assistant can write a whole carousel |
| 🧩 **Canvas** | A node board: wire prompts, images, models and helpers into a pipeline. Quoted before it runs, and unchanged nodes are never paid for twice |
| ⚡ **One-click apps** | Relight, Angles, Headshot, Outfit swap, Product packshot, Promo video, Poster, 3D figurine. Any board can be saved as a new app |
| 💬 **Assistant** | Ask in plain words. Claude picks models, builds boards, edits images and videos, and answers what's been spent |
| 📚 **Library** | Search, filters, folders, private items, re-run, download, and alerts when a long job finishes |

## Quick start

Needs Node 22+, pnpm and Docker (running). One line:

```bash
curl -fsSL https://raw.githubusercontent.com/borademircan/gen/main/scripts/install.sh | sh
```

It downloads Gen into `./gen`, installs it, makes `.env` with its secrets, starts Postgres and Redis in
Docker, sets up the database, and starts the app and the worker. Open http://localhost:3200 for the
setup wizard; Ctrl+C stops it. Run it again any time to update. To start Gen later: `cd gen && pnpm dev`
and `pnpm worker` in a second terminal.

<details>
<summary>The same steps by hand</summary>

```bash
git clone https://github.com/borademircan/gen.git && cd gen
pnpm install
pnpm setup:env                        # creates .env and fills in its secrets
docker compose up -d postgres redis
pnpm db:migrate && pnpm db:seed
pnpm dev                              # http://localhost:3200 opens the setup wizard
pnpm worker                           # in a second terminal
```

</details>

The **setup wizard** creates your account, checks Claude, and tests and saves each provider key and your
email settings. Every step after the account can be skipped. To try it without spending anything, set
`ENABLE_MOCK_PROVIDER=1` for free mock models.

**On a server:** `docker compose --profile caddy up -d --build` brings up the app, worker, Postgres, Redis
and Caddy with automatic HTTPS. See the [self-hosting guide](docs/self-hosting.md) for DNS, reverse
proxies, keys, spend tracking and backups.

## How it works

```mermaid
flowchart LR
  UI[Next.js app<br/>studio, canvas, assistant] -->|create job| DB[(Postgres)]
  UI -->|enqueue| Q[(Redis / BullMQ)]
  Q --> W[Worker]
  W -->|submit and poll| P[fal · BytePlus · Replicate<br/>ElevenLabs · Suno]
  W -->|files| M[(Media volume)]
  W -->|cost at list price| DB
  UI -.live status (SSE).-> W
  A[Claude Code<br/>on your Claude plan] <-->|app tools only| UI
```

- **App:** Next.js 16 (App Router) and TypeScript, Drizzle ORM on Postgres.
- **Jobs:** a BullMQ worker submits, polls, stores outputs and records cost. Jobs can wait on other jobs, which is what powers the canvas and apps.
- **Keys:** encrypted at rest (AES-256-GCM), tested with a free call before they're saved, and never shown again.
- **Claude:** runs through Claude Code on your own Claude plan, with no API key or per-token billing. It runs locked down, with only the app's tools. Because it uses your personal plan, Gen is meant for one person: [details](docs/self-hosting.md#claude-assistant-and-script-writer).

## Development

```bash
pnpm typecheck && pnpm lint && pnpm test
```

The `Jenkinsfile` runs the same checks in a Node 22 container.

## Contributing

Issues and pull requests are welcome. For anything bigger than a fix, open an issue first so we can agree
on the approach.

If Gen is useful to you, **a star helps other people find it** ⭐

## Star history

<a href="https://star-history.com/#borademircan/gen&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=borademircan/gen&type=Date&theme=dark" />
    <img alt="Star history chart" src="https://api.star-history.com/svg?repos=borademircan/gen&type=Date" width="600" />
  </picture>
</a>

## License

[MIT](LICENSE). Use it, change it, run it for yourself.
