# Gen — build plan

A Higgsfield-style AI image and video studio, built only around the features you picked. It copies how Higgsfield works (it routes requests to third-party models and wraps them in tools), not Higgsfield's branding or UI assets.

## Decisions (your answers)

> **Changed 2026-12-01 (your call):** Gen is now a **single-person app**: no team, invites or roles (only `OWNER_EMAIL` can sign in), and spend shows today / this month / per model. **Claude runs through Claude Code on your own Claude plan** instead of the Anthropic API, which Anthropic's terms allow only because you are the plan's owner and the only user. Older notes below that mention the team, owners or an Anthropic key are history.
>
> **Added 2026-12-01:** Seedance character videos. Seedance refuses uploaded photos of real people, so a character can hold BytePlus real-human asset ids (verified and authorized in the ModelArk console, pasted on the character page, up to 9). Seedance then gets them as `asset://` reference images instead of a keyframe; other models keep the keyframe route. Checked against a local capture server only; no real Seedance run with an asset yet.

| Question | Your answer | What it changes in the plan |
|---|---|---|
| Who uses it | You + a small team | Magic-link sign-in and a spending cap per person. No billing or credits |
| Hosting | Your own server / VPS | Docker Compose: app + worker + Postgres + Redis + Caddy. BullMQ instead of Inngest |
| Characters | Both, reference images first | Phase 2a ships reference-image characters. Phase 2b adds LoRA training |
| API budget | Under $50 a month | Cheapest working models by default. Premium models only when someone opts in. A hard monthly cap for the whole team |

## Features in v1 (your picks)

| # | Feature | What it means here |
|---|---------|--------------------|
| 1 | Text → image | Prompt to image through several models (FLUX, Nano Banana, GPT Image, Seedream class) |
| 2 | Text / image → video | Prompt or start frame to a clip (Kling, Veo, Seedance, WAN class) |
| 3 | Native audio in video | A sound on/off toggle, shown only for models that generate audio |
| 4 | Consistent character | Reuse a person or character across images and videos (reference images first, LoRA later) |
| 5 | Lipsync / talking avatar | Image + script (TTS) or audio becomes a talking clip |
| 6 | AI avatars | A persona: a character, a voice, a style and a bio, used to make repeatable content |
| 7 | One-click apps | Saved recipes (inputs + prompt template + model + steps) you run with one click |
| 8 | Relight / angles | The first two apps: change lighting or camera viewpoint on an image |
| 9 | Asset library / history | Every generation saved with its settings, so you can re-run, remix, put it in a folder or download it |
| 10 | AI assistant agent | A chat agent that writes prompts, picks models and runs multi-step jobs using features 1–9 |

**Not in v1** (you left these out): credits and Stripe, community feed, camera-motion preset library, storyboard, face swap, inpaint and upscale. Sign-in is back, in its minimal team form, because of your "small team" answer.

## Stack

| Layer | Choice | Why |
|-------|--------|-----|
| App | Next.js (App Router, `output: standalone`) + TypeScript + Tailwind + shadcn/ui | One codebase for the UI and the API routes. Standalone output runs well in Docker |
| Auth | Auth.js (or Better Auth) with email magic links via Resend or SMTP | No passwords to manage. Only invited emails can sign in |
| Database | Postgres 16 (in Docker) + Drizzle ORM | Generations, characters, avatars, apps and chat history are all relational |
| File storage | Cloudflare R2 | Videos are big, and R2 has no egress fees, which keeps the VPS disk and bandwidth small. MinIO on the VPS is the fallback |
| Jobs | BullMQ + Redis, run by a separate `worker` container | A video can take 1–5 minutes. Jobs need retries, polling and webhooks. Runs on your own server |
| Reverse proxy | Caddy | Automatic HTTPS. Gives a public URL for provider webhooks |
| Model gateway | fal.ai first, Replicate as fallback, behind our own `ModelProvider` interface | Many image, video, lipsync and LoRA-training models through one API |
| Direct providers | BytePlus for Seedance video (added 2026-11-28) | fal charged about 2× BytePlus for Seedance 2.0. Other models cost the same on fal or only slightly more. BytePlus asks for a >$30 balance before enabling Seedance 2.x |
| TTS | Whatever TTS the gateway offers, or ElevenLabs if it fits the budget | Voices for avatars and lipsync |
| Agent | Claude API with tool use (`claude-haiku-5-5` for routine turns, `claude-sonnet-5-5` for multi-step planning) | Cheaper models by default, to fit the budget. The agent calls our own API as tools |
| Realtime | Server-sent events (SSE) for job status | Progress shows in the UI without polling from the client |

Model IDs, prices and which models output audio change often. Phase 0 checks the current gateway catalog and prices before anything is hard-coded.

## Deployment (VPS)

```
VPS (Docker Compose)
├── caddy     :443 → app:3000   (TLS; /api/webhooks/* reachable by fal/replicate)
├── app       Next.js standalone
├── worker    BullMQ consumers (submit, poll, copy outputs to R2, update status)
├── postgres  volume-backed, nightly pg_dump → R2
└── redis     job queue
```

- Deploy with `git pull && docker compose up -d --build`, or a GitHub Action over SSH. Pick one in Phase 0
- Backups: a nightly `pg_dump` uploaded to R2. Media files already live in R2
- A small VPS (2 vCPU / 4 GB) should be enough, because all generation runs at the providers. This is an estimate; check it under real load

## Architecture

```
UI (Next.js) ──► API routes ──► Generation service ──► BullMQ (Redis) ──► worker ──► ModelProvider adapters (fal / replicate / TTS)
     ▲                │              │                                     │                    │
     │                ▼              ▼                                     ▼                    ▼
     └── SSE ◄── Postgres  ◄── Budget guard (per-user daily + team monthly cap)  ◄── webhook/poll ──► R2
                      ▲
Agent chat ──► Claude tool-use loop ──► same Generation service (one API, two callers)
```

Three rules matter most here:
1. **Everything is a `Generation`.** Images, videos, lipsync clips, app runs and agent steps all go through one table and one pipeline. Asset history, re-run and the agent's tools all build on this.
2. **Models are data, not code.** A `models` registry (id, provider, kind, input schema, supports_audio, cost estimate, tier) drives the UI forms. Adding a model means adding a row.
3. **Every paid call passes the budget guard.** That includes Claude agent turns. The guard checks the estimated cost against the user's daily cap and the team's monthly cap before submitting, and records the actual cost afterwards.

## Data model (core tables)

- `users`: email, name, role (owner | member), daily_cap_usd, invited_by
- `models`: registry entry (provider, endpoint, kind: image | video | lipsync | tts | train | llm, params JSON schema, capabilities, tier: budget | premium, est_cost)
- `generations`: id, user_id, kind, model_id, inputs JSON, status, provider_job_id, est_cost_usd, cost_usd, error, parent_id (for remix/re-run), app_run_id, agent_message_id, created_at
- `assets`: id, generation_id, type, r2_key, width/height/duration, thumbnail
- `folders`, `folder_assets` (owned by a user)
- `characters`: user_id, name, mode (reference | lora), reference images, trigger word, LoRA weights URL, status
- `avatars`: character_id, voice_id, persona (bio, tone, style prompt), default settings
- `apps`: slug, name, input schema, recipe steps JSON, preview asset
- `app_runs`: user_id, app_id, inputs, generation ids
- `agent_sessions`, `agent_messages` (with tool calls, results and token cost)
- `spend_ledger`: user_id, generation_id or agent_message_id, amount_usd, at. The source of truth for the caps

The library is **shared by default** across the team, with a "Mine" filter. This is my assumption; making it private per user is a small change.

## Budget plan (under $50 a month)

> **Changed 2026-12-01 (your call):** both spending caps were removed: the per-person daily cap and the team monthly cap. Nothing blocks spending now; spend is still tracked per person, per model and for the team (sidebar, Spend page, ledger). The table below is the original plan.

| Control | Default | Notes |
|---|---|---|
| Team monthly hard cap | $45 | Leaves ~$5 slack below $50. When it's hit, paid jobs are refused until the 1st |
| Per-user daily cap | $1.50 | The owner can change it per person |
| Default models | The cheapest working model of each kind | Picked in Phase 0 from the live price list |
| Premium models | Opt-in, with a "this costs ~$X" confirmation | Veo/Kling class with audio will usually be premium |
| Video defaults | Shortest duration, lowest resolution | The user can raise them, and sees the estimate update |
| Agent | Haiku by default, Sonnet only for planning | Shows the plan and a cost estimate before spending money |
| LoRA training | The owner approves each run | Training is the single largest per-action cost |

At this budget, video volume is the real limit. The library's re-run and "use as start frame" features help the team iterate on cheap images before paying for video.

## Phases

### Phase 0: Foundation and deployment (about 4–5 days) ✅ built 2026-11-28

Changes from the plan below, made while building:
- **Auth:** a small custom email-link sign-in (iron-session cookie and one-time hashed tokens) instead of Auth.js. That's fewer moving parts for an invite-only team. The link opens a "Continue" page that confirms with a POST, so email scanners can't use up the token.
- **Storage:** a `local` driver (files on the server's Docker volume) is the default. R2 (`STORAGE_DRIVER=s3`) is supported but not yet tested against a real bucket.
- **Webhooks:** fal webhooks only trigger a status re-check; their payload isn't trusted. Signature verification is still to do.
- **Mock provider:** a free fake image model for development and tests.
- **Not done:** live fal calls (no API key yet), real email sending, deploying to the actual VPS, scheduled backups.
- Scaffold Next.js, Drizzle, Postgres, Redis, BullMQ worker, R2. Write a Docker Compose file with Caddy
- Magic-link sign-in with an invite-only email list. Roles: owner and member
- `ModelProvider` interface with a fal adapter: submit, webhook or poll, fetch outputs, copy them to R2
- Seed the `models` registry from the gateway's current catalog and prices, and mark the budget defaults
- Budget guard and `spend_ledger`
- Generation pipeline end to end with one image model, deployed to the VPS
- Done when a signed-in team member enters a prompt on the live server and gets an image that is stored, recorded, costed and shown, and the cap blocks the job once it's exceeded

### Phase 1: Image, video, audio and library (features 1, 2, 3, 9) (about 1 week) ✅ built 2026-12-01

Built: Image (FLUX schnell, Nano Banana, FLUX dev), Video (Veo 3.1 Lite/Fast, Kling 3.0, Wan 2.6 on fal; Seedance 2.0 Mini/Fast/2.0 and 2.5/2.5 Flash direct), image-to-video for all of them, uploads, Library (filters, detail, re-run, folders, download), Spend page. Tested with mock models and a fake BytePlus server only. No real fal or BytePlus call has been made yet. Start frames are limited to PNG, JPEG and WebP, because the providers don't accept SVG.
- Create Image screen: model picker (budget models first), form built from the model's schema, aspect ratio, batch count, live cost estimate
- Create Video screen: text to video and image to video (start frame from upload or library), duration, an audio toggle shown only when the model `supports_audio`, and a premium confirmation
- Live job status over SSE; failure messages; actual cost recorded
- Library: shared grid with a "Mine" filter, plus filters for type, model, date and user. Detail view with full settings, re-run, "use as start frame", folders and download
- A spend view: your spend today, the team's spend this month, and the remaining cap
- Seedance (direct BytePlus) extras, from BytePlus docs checked 2026-12-01:
  - **1080p** for Seedance 2.0 at its separate rate ($7.7/M tokens vs $7.0/M at 480/720p). Fast and Mini don't support 1080p
  - **Seedance 2.5** ($10.70/M at 480/720p, $11.7/M at 1080p, 4–30 s) and **2.5 Flash** ($7.0/M, 480/720p only). The 2.5 series uses different 480p pixel sizes
  - **Image-to-video (first frame)** for Seedance, sent as a base64 `data:` URI. On 2.5 the aspect ratio is forced to the image's ratio. Seedance 2.x rejects start images that contain real human faces
  - 4K is left out: its token counts are very large for this budget
- Done when the team can make images and videos across 3+ models each, all browsable, and spending is visible

### Phase 2a: Consistent character with reference images (feature 4) (about 4–5 days) ✅ built 2026-12-01

Built: a Characters page (3–10 photos, checked for format, size ≥ 512 px and duplicates; consent confirmation stored; delete removes the photos), "use character" in Create Image (Nano Banana edit, $0.0398/image, sends up to 4 photos), and character videos (a keyframe from Nano Banana, then image-to-video on Kling, Veo or Wan; Seedance is excluded because BytePlus rejects faces). Tested with mock models and request-body checks only. **Not done:** automatic face detection, and the "recognisable across 10 prompts" test, which needs a real fal key and real photos.
- Character wizard: upload 3–10 reference photos, quality checks (face present, variety)
- "Use character" in Create Image sends the references to models that accept identity references
- For video: generate a keyframe with the character, then run image to video
- Done when one character appears recognisably across 10 different prompts on budget models

### Phase 2b: LoRA training (feature 4, stronger identity) (about 3 days) ✅ built 2026-12-01

Built: characters take up to 20 photos (add more later); owners start training from the character page (fal `flux-lora-fast-training`, $2 at 1000 steps / $1 at 500, charged to the team's monthly cap, not the personal daily cap); weights are stored (our copy plus fal's link, re-uploaded if fal's link dies) and used automatically: Image picks "FLUX + character LoRA" ($0.035/MP), and character videos draw their keyframe with it. Retraining keeps the trigger word and replaces the weights; deleting the character deletes them. Tested with a mock trainer and request-body checks only. **Not done:** a real training run, and the "LoRA beats references on the same 10 prompts" comparison, which needs real photos and about $2.40 (one training run plus 10 images).
- Upload 10–20 photos, the owner approves the training cost, the job trains, the weights are stored
- The same "use character" control picks the LoRA when one exists
- Done when the LoRA version clearly beats the reference version on the same 10 prompts

### Phase 3: Lipsync, talking avatars and AI avatars (features 5, 6) (about 1 week) ✅ built 2026-12-01

Built: Talk page (face + script → voice → talking clip, or an uploaded MP3/WAV), voice previews (made once per voice, shared), Avatars (portrait + voice + bio/tone/style; "New post": a one-line idea → Claude Opus 5.5 writes the script → clip). Models: Kokoro US/UK ($0.02/1k chars) and ElevenLabs Turbo ($0.05/1k) for voices; HeyGen Avatar 6 Turbo ($0.05/s) and Kling AI Avatar ($0.0562/s) for clips, billed by the voice track's measured length. A 20 s clip ≈ $1.02, inside the $1.50 daily cap; a 30 s clip ≈ $1.52 goes just over it. Tested with mock models and request-body checks only. **Not done:** a real clip or script (needs an Anthropic key on the Keys page), editing an existing avatar, and video-to-video lipsync (LatentSync / Kling lipsync), which is left for later.
- Lipsync: image or video + (script → TTS) or uploaded audio → lipsync model → clip
- Voice picker with previews
- Avatar Studio: create a persona from a character + voice + bio/tone/style. Its page shows all of that avatar's content
- "New post" for an avatar: a script (written by hand or by the agent) becomes a talking clip in the avatar's look and voice
- Done when an avatar can make a 15–30 second talking clip from a one-line idea, within the daily cap

### Phase 4: One-click apps engine, Relight and Angles (features 7, 8) (about 1 week) ✅ built 2026-12-01

Built: recipe engine (apps/*.json, validated on seed: inputs image/choice/text; image steps that edit or combine inputs; video steps from an input or an earlier step; models listed by preference), Apps gallery with cost per run, run screen, results in the library. 8 apps: Relight, Angles (3 views), Product packshot, Outfit swap, Poster, Headshot, Product promo video (packshot → Veo 3.1 Lite), 3D figurine — each ≈ $0.04 except Angles ≈ $0.12 and promo ≈ $0.16. Tested with a mock recipe and request-body checks; the 8 real recipes were planned, not run. Adding an app = new JSON file + `pnpm db:seed`.
- App recipe format: an input schema (image, text, choice) and ordered steps (model call, prompt template with `{{inputs}}`, chaining outputs). Each app shows its total estimated cost
- App gallery and run screen. Runs go to the library
- First apps: **Relight**, **Angles**, then about 6 more, such as product packshot, outfit swap, poster, headshot, image → short promo video and avatar intro
- Done when a new app is added as a JSON recipe with no code change

### Phase 5: AI assistant agent (feature 10) (about 1–1.5 weeks)
- Chat panel available on every screen; sessions are saved per user
- Claude tool use over the same internal API: `list_models`, `estimate_cost`, `generate_image`, `generate_video`, `run_app`, `create_lipsync`, `list_characters`, `list_avatars`, `search_library`, `get_generation_status`
- Multi-step plans with a cost estimate shown before any money is spent. The agent's own token cost goes to the ledger
- Generations the agent makes link back to the chat message that made them
- Done when one chat request yields a finished multi-asset result, visible in both the chat and the library, with its total cost shown

Built: an Assistant button on every screen opens a chat drawer (chats are saved). Claude Opus 5.5 runs through Claude Code on your Claude plan (Agent SDK; no built-in tools, none of your Claude Code settings, plugins or MCP servers) with this app's tools: list_models, list_characters, list_avatars, list_apps, search_library, get_generation, quote_image, quote_video, quote_talking_clip, quote_app, run_quote. Paid work is only *quoted*: a quote is a dry run of the real create function (same checks, nothing created), shown as a card with an Approve button. run_quote works only for a quote from the same chat, under an hour old, not yet used, and only if you sent a message after it (tool results don't count). Each chat continues its own Claude Code session. Claude's usage is on your plan, so it isn't in the spend ledger. Tested without Claude calls: tools, quotes and the approval rules against mock models. **Not done:** a real chat through Claude Code; replies arrive whole, not streamed.

### Phase 6: Node canvas (planned 2026-12-04)
A drag-and-drop canvas like Figma Weave, Flora, Krea Nodes or Higgsfield's own AI Canvas: boxes for prompts, images and models, wired together into a reusable pipeline. Research, 2026-12-04: the hosted leaders are Figma Weave (formerly Weavy), Flora, Krea Nodes, Freepik Spaces and Higgsfield AI Canvas; the open-source ones are ComfyUI, InvokeAI, NodeTool, SwarmUI and Vibe Workflow (MIT, but tied to MuAPI rather than fal, so we borrow ideas, not code).

**What you get**
- A Canvas page: an infinite board where you drop nodes, connect their ports, and see each node's result as a thumbnail on the node itself
- Nodes built from what Gen already has, so every model and feature appears on the canvas with no new providers:

  | Group | Nodes | Ports (in → out) |
  |---|---|---|
  | Inputs | Text prompt, Image (upload or from the library), Character, Avatar, Voice choice | → text / image / character / voice |
  | Generate | Image (any image model; edit when images come in), Video (text- or image-to-video, Seedance assets for characters), Voice (TTS), Talking clip (lipsync) | text, image ×4, character, audio → image / video / audio |
  | Helpers | Prompt writer (Claude, on your plan: turns notes into a model prompt), Combine text, Pick one (choose one image of several) | text, image → text / image |
  | Output | Results go to the Library automatically; an Output node only marks what an app shows | — |

- **Run** one node, a node and everything after it, or the whole board. Before anything paid starts, a quote shows each job's model and estimated cost and the total, and nothing runs until you confirm. These are the same dry-run estimates the assistant uses.
- **No paying twice:** a node whose settings and inputs haven't changed keeps its earlier result. Only changed nodes and what comes after them run again.
- **Save as app:** mark some input nodes as "asked when run" and the board becomes a one-click app with a simple form. The 8 existing apps become canvases too, so there's one system, not two.
- Boards are saved automatically. You can duplicate them, and they start from templates: the 8 apps, character video, avatar post.

**How it works (technical)**
- **Editor:** React Flow (`@xyflow/react`, MIT, v13.0.3, checked 2026-12-04) in a client component. Each node type is a React component with typed ports; connections only snap between matching port types (image→image and so on), and a cycle is refused.
- **Storage:** a new `canvases` table (id, name, graph jsonb `{nodes, edges, viewport}`, updated_at), plus `canvas_runs` (canvas, started_at, total estimate). Generations get `inputs.canvasId` / `canvasNodeId` / `canvasRunId`, like apps' `appRunId` today. A node remembers a hash of its settings and inputs, and the generation id of its last result: that's the "no paying twice" check.
- **Engine change (the core work):** today a job can wait for only one earlier job, through one of two fixed keys (`keyframeGenerationId` → `startAssetId`, `audioGenerationId` → `audioAssetId` in the worker's `DEPENDENCIES`). The canvas needs any job to wait for several, filling any input. New table `generation_waits` (generationId, sourceGenerationId, slot such as `startAssetId` or `inputImageAssetIds[2]`). When a job finishes, the worker fills that slot in each waiting job, and submits a job once all its slots are filled. If a source fails, everything after it fails with a clear reason and is never charged. The two existing chains (character keyframe, talking-clip voice) move onto this, so there's one mechanism.
- **Running a board:** sort the graph, reuse unchanged nodes, then create every job with the existing `create*Generation` functions in one go (waiting jobs stay queued, as app steps do now). The quote is the same calls inside `quoteDryRun`. Live status reuses the generation status stream (`/api/generations/[id]/events`).
- **Apps:** recipes gain a graph format; `runApp` runs the graph; the 8 JSON recipes are converted and checked against their current behaviour.
- **Assistant:** new tools `list_canvases`, `quote_canvas`, run via the existing quote-then-approve. Later, the assistant can build or edit a board for you (like Flora's FAUNA).

**Milestones** (rough sizes for planning, not measurements)
1. **Engine** (~3–4 days): `generation_waits`, multi-input release in the worker, existing chains moved onto it; graph runner and quote from JSON; tests with the mock models (fan-out, fan-in, a failure halfway, unchanged nodes reused).
2. **Editor** (~4–5 days): Canvas page, the node types above, typed connections, autosave, run and quote dialog, live thumbnails and status on nodes.
3. **Apps on canvases** (~2 days): graph recipes, the 8 apps converted, "save board as app", templates.
4. **Assistant** (~1–2 days): canvas tools; then optionally the assistant building boards.

Built, milestone 1 (2026-12-04): `generation_waits` (one row per input slot; a job waits on any number of jobs), the worker fills slots, cascades failures and recovers after restarts; the character keyframe, the talking clip's voice and app chains all use it. `src/lib/graph.ts` validates a board (typed ports, input limits, no loops), orders it, reuses unchanged nodes by hash, and quotes or runs it; nothing starts until every node is created. Mock images are now real PNGs. `pnpm check:graph` (with a mock worker) passes all 23 checks: validation, fan-out, fan-in, chains, text into prompts, reuse, a failure cascading without charges, character video, talking clip, cancellation, app chains, side-effect-free quotes. No canvas UI yet (milestone 2).

Built, milestone 2 (2026-12-04): a Canvas page (list of boards, New board) and an editor on React Flow 13: a palette to drag or click nodes in (Text, Image from the library or an upload, Character, Image model, Video model, Talking clip), typed colour-coded ports where only valid connections snap (matching type, input limits, no loops), node settings that follow each model's options, autosave, rename, Run board / Run / Run from here with a quote dialog (jobs, estimates, reused nodes, total) before anything starts, and live results on each node. Checked in the browser with the mock models: drag-in, click-in, moving, a refused wrong-type connection, a valid one, typing, quote → run → both nodes Done, reload keeps the board and results, an unchanged re-run is quoted at $0.00. Not done: templates and "save as app" (milestone 3); a run on real models.

Built, milestone 3 (2026-12-04): apps are boards now. The 8 recipes in apps/*.json were converted to graphs (image inputs are "asked" Image nodes; text and choice inputs fill {{placeholders}}; each node keeps its preferred-models list) and run through the graph engine (always fresh results; boards reuse, apps don't). The old step runner is gone. On a board, Text and Image nodes can be marked "Ask when run"; "Save as app" turns the board into a one-click app with those as its fields (saving again updates the same app). "New board" offers Blank, two presets (Character video, Talking clip from a photo) and every app; app pages have "Open as board". `pnpm check:graph`: 34 checks pass (11 new: apps load, dry-run quote of a real app, templates, save board as app, run it twice → fresh results, refusals). Not done: choice fields when saving a board as an app (text and image fields only); a real-model app run since the change.

Built, milestone 4 (2026-12-04): the assistant works with boards. New tools: list_boards, get_board (nodes, settings, wiring, latest results), create_board (a new board from nodes and connections, laid out automatically, checked like the editor plus models that are set up; free, nothing runs) and quote_board (all / one node / from a node; unchanged nodes reused free), run through the same quote-then-approve as everything else. It can't edit an existing board (an open editor's autosave would overwrite it), so it makes a new one. `pnpm check:graph`: 43 checks pass (9 new for the board tools). A real chat through Claude Code built a board from a description, quoted it, and after "Yes, run quote …" ran it (mock models, both jobs succeeded).

**Done when** a board that chains character image → two edits → a video with audio runs from one Run button: quoted first, and each node shows its result as it finishes. Changing only the video's prompt and running again re-runs (and charges) only the video. The 8 apps still work, now as canvases.

**Not in this phase:** real-time drawing (Krea-style), 3D, sharing boards with other people, custom code nodes.

**Total: about 6–8 weeks** of focused work for one developer. This is an estimate for planning, not a measurement. Sign-in and VPS deployment added about a week to the earlier 5–7.

## Cross-cutting

- **Safety:** the gateway's content filters stay on. Characters and avatars should only use people who have consented (team members, or people who agreed)
- **Secrets:** API keys live in a server-side `.env` on the VPS only and are never sent to the browser or committed to git
- **Server hygiene:** a firewall that only allows 80, 443 and SSH; SSH key login only; automatic security updates
- **Tests:** unit tests for the budget guard, recipe and prompt templating and the adapters (against recorded responses); one end-to-end smoke test per phase

## Open questions

None. (The earlier two, a shared team library and spending caps, no longer apply: Gen is single-person with no caps.)
