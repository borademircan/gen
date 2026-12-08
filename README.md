# Gen

A self-hosted, single-person AI image and video studio. See [PLAN.md](PLAN.md) for the roadmap.

**Built so far:** sign-in by email link (one account), spend tracking (no limits), Docker Compose deployment (Phase 0), plus Image, Video (text or start frame → video, with sound where the model supports it), Library (filters, folders, re-run, download) and Spend pages (Phase 1).

Models: images and most video run through fal (`FAL_KEY`). Seedance video runs direct through BytePlus (`BYTEPLUS_API_KEY`) at about half fal's price. BytePlus asks for a balance above $30 before it enables Seedance 2.x.

## Local development

Needs Node 22+, pnpm and Docker.

```bash
pnpm install
pnpm setup:env         # makes .env and fills in the secrets (keeps anything already set)
docker compose up -d postgres redis
pnpm db:migrate && pnpm db:seed
pnpm dev               # http://localhost:3200 opens the setup wizard
pnpm worker            # in a second terminal
```

- The **setup wizard** (`/setup`) creates your account and signs you in, checks Claude, and takes and tests each provider key and your email settings. Every step after the account can be skipped; the Keys page keeps a checklist and can open the wizard again.
- Without email set up, sign-in links are printed in the app's output.
- `ENABLE_MOCK_PROVIDER=1` adds a free "Mock image" model, so you can test without spending. A prompt containing the word "fail" simulates a provider failure.

## API keys (Keys page)

Provider keys, the Claude sign-in token and the SMTP URL can be saved in the setup wizard or on the **Keys** page instead of `.env`:

- Keys are encrypted (AES-256-GCM) with `KEYS_ENCRYPTION_KEY` from `.env`, and only the last 4 characters are ever shown again.
- Changing a key needs a sign-in from the last 15 minutes; the page can email a fresh link.
- Every save and removal is logged (which key, when — never the value).
- A key saved there replaces the same variable in `.env`. The app and worker pick changes up within about 15 seconds.
- Each key is tested with a free call to its provider before it's saved; a key the provider refuses isn't stored. The last result shows in the Keys page's checklist.

## Claude (assistant and script writer)

Claude runs through **Claude Code on your own Claude plan**, not the Anthropic API: no API key and no per-token charges, so Claude isn't in the spend totals. This fits Anthropic's terms only because this is a single-person app used by the plan's owner; don't add other people to it.

- **Locally:** install Claude Code and sign in once (`claude`, then `/login`).
- **On the server:** run `claude setup-token` on your own computer and paste the token in the setup wizard (or on the Keys page). It's tested with a one-line Claude call, then stored encrypted. `CLAUDE_CODE_OAUTH_TOKEN` in `.env` still works.
- Claude Code runs locked down: no file, shell or web tools, none of your own Claude Code settings, plugins or MCP servers; only the app's tools. Paid jobs are quoted first and run only after you approve them in the chat.

## Spend tracking

There are no spending limits. Every paid call is recorded (`src/lib/budget.ts`), and the Spend page shows totals for today, this month and per model.


Jobs still running show at their estimated cost. Finished jobs are recorded in `spend_ledger` at the provider's **list price** (prices in `src/db/seed.ts`, checked 2026-11-28). This is not your provider invoice, so compare it with fal's billing page now and then.

## Deploying to a VPS

1. Point a DNS A record (e.g. `studio.example.com`) at the server. Open ports 80 and 443 only.
2. Install Docker, clone the repo and run `sh scripts/setup-env.sh`. Give it the address (`https://studio.example.com`); it fills in `APP_URL`, `DOMAIN` and the secrets. Keep `ENABLE_MOCK_PROVIDER=0`.
3. `docker compose --profile caddy up -d --build` on a server with nothing else on ports 80/443 (Caddy gets the HTTPS certificate). The `migrate` service applies migrations and seeds before `app` and `worker` start.
   - **Behind an existing reverse proxy** (e.g. the host's nginx, as on gen.brainai.me): `docker compose up -d --build` without the profile. The app listens on `127.0.0.1:${APP_PORT:-3300}`; point the proxy there with `proxy_buffering off` so live updates and assistant replies stream.
   - Open the address. The wizard asks for a one-time setup code so nobody else can claim a fresh server: `docker compose logs app | grep "Setup code"`. It's valid for an hour, and five wrong tries retire it.
4. To update: `git pull && docker compose up -d --build` (add `--profile caddy` if you use it).

## Backups

`infra/backup.sh` runs nightly at 03:45 server time (`infra/gen-backup.cron`, installed as `/etc/cron.d/gen-backup`; log in `/var/log/gen-backup.log`). It keeps 14 days in `/var/backups/gen` (root only):

| Folder | What |
|---|---|
| `db/<stamp>.dump` | The database, pg_dump custom format, checked with `pg_restore --list` |
| `media/current/`, `media/snapshots/<stamp>/` | The `media` volume; snapshots are hard links, so unchanged files cost no extra space |
| `settings/<stamp>.env` | `.env`, which holds `KEYS_ENCRYPTION_KEY` (needed to decrypt the keys saved on the Keys page) |

Install on a new server: `cp /opt/gen/infra/gen-backup.cron /etc/cron.d/gen-backup`. Run one now: `/opt/gen/infra/backup.sh`.

These copies live on the same server, so they're also pulled to your Mac every day: `infra/pull-backups.sh` mirrors `/var/backups/gen` to `~/gen-backups` (mode 700, since it includes `.env`) at 10:00, or on wake if the Mac was asleep. It's run by the launchd agent `~/Library/LaunchAgents/me.brainai.gen-backup-pull.plist` from a copy in `~/Library/Application Support/gen-backup/` (launchd can't run scripts from `~/Documents`); log in `~/Library/Logs/gen-backup-pull.log`. After editing the script, copy it there again. Run it now: `launchctl kickstart gui/$(id -u)/me.brainai.gen-backup-pull`.

**Restore** (from `/opt/gen`, with `STAMP` set to the backup to use):

```bash
docker compose stop app worker
docker compose exec -T postgres sh -c 'dropdb -U gen gen && createdb -U gen gen'
docker compose exec -T postgres pg_restore -U gen -d gen --no-owner < /var/backups/gen/db/$STAMP.dump
rsync -a --delete /var/backups/gen/media/snapshots/$STAMP/ "$(docker volume inspect -f '{{ .Mountpoint }}' gen_media)/"
docker compose start app worker
```

If the server itself was rebuilt, also put `settings/$STAMP.env` back as `/opt/gen/.env` before starting.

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
