# Gen

A self-hosted, single-person AI image and video studio. See [PLAN.md](PLAN.md) for the roadmap.

**Built so far:** sign-in by email link (one account), spend tracking (no limits), Docker Compose deployment (Phase 0), plus Image, Video (text or start frame → video, with sound where the model supports it), Library (filters, folders, re-run, download) and Spend pages (Phase 1).

Models: images and most video run through fal (`FAL_KEY`). Seedance video runs direct through BytePlus (`BYTEPLUS_API_KEY`) at about half fal's price. BytePlus asks for a balance above $30 before it enables Seedance 2.x.

## Local development

Needs Node 22+, pnpm and Docker.

```bash
cp .env.example .env   # then fill in SESSION_SECRET, POSTGRES_PASSWORD (also inside DATABASE_URL), OWNER_EMAIL
pnpm install
docker compose up -d postgres redis
pnpm db:migrate && pnpm db:seed
pnpm dev               # http://localhost:3200
pnpm worker            # in a second terminal
```

- Without `SMTP_URL`, sign-in links are printed in the `pnpm dev` output.
- `ENABLE_MOCK_PROVIDER=1` adds a free "Mock image" model, so you can test without spending. A prompt containing the word "fail" simulates a provider failure.
- Add real models by setting `FAL_KEY`. FLUX schnell (budget) and FLUX dev (premium) are seeded.

## API keys (Keys page)

You can save the fal, BytePlus and SMTP keys on the **Keys** page instead of editing `.env`:

- Keys are encrypted (AES-256-GCM) with `KEYS_ENCRYPTION_KEY` from `.env`, and only the last 4 characters are ever shown again.
- Changing a key needs a sign-in from the last 15 minutes; the page can email a fresh link.
- Every save and removal is logged (which key, when — never the value).
- A key saved there replaces the same variable in `.env`. The app and worker pick changes up within about 15 seconds.

## Claude (assistant and script writer)

Claude runs through **Claude Code on your own Claude plan**, not the Anthropic API: no API key and no per-token charges, so Claude isn't in the spend totals. This fits Anthropic's terms only because this is a single-person app used by the plan's owner; don't add other people to it.

- **Locally:** install Claude Code and sign in once (`claude`, then `/login`).
- **On the server:** run `claude setup-token` on your own computer and put the token in `.env` as `CLAUDE_CODE_OAUTH_TOKEN`.
- Claude Code runs locked down: no file, shell or web tools, none of your own Claude Code settings, plugins or MCP servers; only the app's tools. Paid jobs are quoted first and run only after you approve them in the chat.

## Spend tracking

There are no spending limits. Every paid call is recorded (`src/lib/budget.ts`), and the Spend page shows totals for today, this month and per model.


Jobs still running show at their estimated cost. Finished jobs are recorded in `spend_ledger` at the provider's **list price** (prices in `src/db/seed.ts`, checked 2026-11-28). This is not your provider invoice, so compare it with fal's billing page now and then.

## Deploying to a VPS

1. Point a DNS A record (e.g. `studio.example.com`) at the server. Open ports 80 and 443 only.
2. Install Docker, clone the repo, `cp .env.example .env`, and set:
   - `APP_URL=https://studio.example.com` and `DOMAIN=studio.example.com`
   - `SESSION_SECRET`, `POSTGRES_PASSWORD`, `OWNER_EMAIL`, `FAL_KEY`, `SMTP_URL`, `MAIL_FROM`, `CLAUDE_CODE_OAUTH_TOKEN`
   - `ENABLE_MOCK_PROVIDER=0`
3. `docker compose --profile caddy up -d --build` on a server with nothing else on ports 80/443 (Caddy gets the HTTPS certificate). The `migrate` service applies migrations and seeds before `app` and `worker` start.
   - **Behind an existing reverse proxy** (e.g. the host's nginx, as on gen.brainai.me): `docker compose up -d --build` without the profile. The app listens on `127.0.0.1:${APP_PORT:-3300}`; point the proxy there with `proxy_buffering off` so live updates and assistant replies stream.
4. To update: `git pull && docker compose up -d --build` (add `--profile caddy` if you use it).

Backups: generated media is in the `media` volume (or R2 with `STORAGE_DRIVER=s3`). Database: `docker compose exec postgres pg_dump -U gen gen > backup.sql`. Scheduled backups are not set up yet.

## Layout

| Path | What it is |
|---|---|
| `src/lib/budget.ts` | Budget guard and spend summary |
| `src/lib/providers/` | `ModelProvider` interface, fal adapter, mock provider |
| `src/lib/generations.ts` | Create and list generations (used by the API, later by the agent) |
| `src/worker/index.ts` | BullMQ worker: submit → poll → store outputs → record cost |
| `src/app/api/generations/` | Create/list API and live status stream (SSE) |
| `src/lib/auth.ts`, `src/app/login`, `src/app/auth` | Email-link sign-in (your account only) |
| `src/db/schema.ts` | Database tables (money in integer micro-dollars) |
