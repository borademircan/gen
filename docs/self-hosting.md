# Self-hosting Gen

Everything needed to run, configure, deploy and back up Gen. Back to the [README](../README.md).

## Local development

Needs Node 22+, pnpm and Docker (running). The one-line install does every step below and then starts the app and worker:

```bash
curl -fsSL https://raw.githubusercontent.com/borademircan/gen/main/scripts/install.sh | sh
```

Options: `GEN_DIR=path` installs somewhere other than `./gen` (run inside an existing checkout, it uses that), and `GEN_START=0` sets everything up without starting. It's safe to run again: it updates the code and never changes a value already in `.env`.

By hand, from a clone:

```bash
pnpm install
pnpm setup:env         # makes .env and fills in the secrets (keeps anything already set)
docker compose up -d postgres redis
pnpm db:migrate && pnpm db:seed
pnpm dev               # http://localhost:3200 opens the setup wizard
pnpm worker            # in a second terminal
```

- The **setup wizard** (`/setup`) creates your account and signs you in, checks Claude, and takes and tests each provider key and your email settings. Every step after the account can be skipped; Settings shows what's on and can open the wizard again (*General*).
- Without email set up, sign-in links are printed in the app's output.
- `ENABLE_MOCK_PROVIDER=1` adds a free "Mock image" model, so you can test without spending. A prompt containing the word "fail" simulates a provider failure.

## API keys (Settings)

**Settings** in the menu opens `/keys`. Its tabs are *API keys*, *Accounts* (posting accounts, each with its app), *Connector* (ChatGPT and Claude) and *General* (desktop alerts, the setup wizard). A red dot on a tab means something there stopped working.

Provider keys, the Claude sign-in token and the SMTP URL can be saved in the setup wizard or in **Settings** instead of `.env`:

- Keys are encrypted (AES-256-GCM) with `KEYS_ENCRYPTION_KEY` from `.env`, and only the last 4 characters are ever shown again.
- Changing a key needs a sign-in from the last 15 minutes; the page can email a fresh link.
- Every save and removal is logged (which key, when — never the value).
- A key saved there replaces the same variable in `.env`. The app and worker pick changes up within about 15 seconds.
- Each key is tested with a free call to its provider before it's saved; a key the provider refuses isn't stored. The last result shows when you open the key in Settings.

## Posting to Instagram, Facebook, LinkedIn, YouTube and TikTok

An episode's **Posts** tab posts it to your own Instagram account, Facebook Page, LinkedIn profile, YouTube channel and TikTok account, now or at a set time. Instagram and Facebook need your own Meta app, made once. The steps below follow Meta's docs of December 2026; its menus change often.

What you need: Gen on a public `https` address (Meta downloads each file from it, through a signed link that ends after two hours), an Instagram **professional** account (business or creator, public), and a Facebook **Page** (Meta has no way to post to a personal profile).

1. **Make the app.** On [developers.facebook.com/apps](https://developers.facebook.com/apps/), press Create app and pick the use cases *Manage messaging & content on Instagram* and *Manage everything on your Page*. The app has to belong to a business portfolio. If Meta won't put both in one app, make two: Gen keeps them apart.
2. **Instagram.** Open the Instagram use case, then *API setup with Unified login*. Press *Create new configuration*, and save the redirect address shown in Gen's Settings (`https://<your address>/api/social/instagram/callback`) under *Redirect URL*. Copy the configuration's ID, and the app ID and secret from *App settings → Basic*. (An older app may have *API setup with Instagram login* instead: add the same redirect address there and copy the **Instagram** app ID and secret from that page. It has no configuration.)
3. **Facebook.** In the Facebook Login settings, add `https://<your address>/api/social/facebook/callback` as a valid OAuth redirect address. Copy the app ID and secret from *App settings → Basic*. If the app has *Facebook Login for Business*, also make a configuration there (user access token, with `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` and `pages_manage_engagement`) and copy its ID.
4. **In Gen**, in the *Accounts* tab of Settings, save *Instagram app* and *Facebook app* as `id:secret:configuration` (or `id:secret` for an app without a configuration). Then press **Connect** for each, and leave every permission on.

- While the app is in Development mode, Meta shows its test posts only to people with a role on the app. Switch it to Live for everyone to see them.
- Meta's access-levels page says an app used only by people with a role on it needs no App Review; its Instagram guide is less clear, so it may still ask.
- A sign-in through Unified login lasts as long as its configuration says (Meta's default is without end). One through Instagram login lasts 60 days and the worker renews it. When one ends anyway, Settings says so: connect again.
- Posts go out only while the worker runs. One that is more than two hours late isn't sent. If Facebook doesn't answer, Gen asks you to look before anything is sent again.

**LinkedIn** needs your own LinkedIn app instead (steps from LinkedIn's docs, December 2026). It posts to your personal profile, not to a company page:

1. On [linkedin.com/developers/apps](https://www.linkedin.com/developers/apps), create an app. The form asks for a LinkedIn Page to publish the app under, and can make a new one; the app can't move to another Page later.
2. Under *Products*, add *Share on LinkedIn* and *Sign In with LinkedIn using OpenID Connect*. LinkedIn gives both without a review.
3. Under *Auth*, add the redirect address `https://<your address>/api/social/linkedin/callback`, and copy the Client ID and Client Secret.
4. In Gen, in the *Accounts* tab of Settings, save *LinkedIn app* as `id:secret`, then press **Connect** next to LinkedIn.

- LinkedIn ends the sign-in after 60 days and gives apps like this no way to renew it. Settings shows the date; connect again before it. A post can't be scheduled past it.
- A video goes out with the episode's thumbnail when both are tall or both are wide. If LinkedIn doesn't take it, the video goes out without it.
- LinkedIn drops each version of its API after about a year. Gen uses 202611, which ends on 16 November 2027 (`VERSION` in `src/lib/social/linkedin.ts`).

**YouTube** needs your own Google Cloud project (Google's docs, December 2026):

1. On [console.cloud.google.com](https://console.cloud.google.com/), make a project. Under *APIs & Services → Library*, enable **YouTube Data API v3** and **YouTube Analytics API**.
2. Open *Google Auth Platform* and fill in the app's name and your email, with *External* as the audience. Under *Branding*, set the home page to `https://<your-domain>/landing` and the privacy policy to `https://<your-domain>/landing/privacy` (read it first: it's published in your name). Then, under *Audience*, press **Publish app**: while the app is in *Testing*, Google ends each sign-in after 7 days. You don't need Google's verification for your own use; you'll see a warning that the app isn't verified, and can go on past it.
3. Under *Clients*, make one of type *Web application* with the redirect address `https://<your address>/api/social/youtube/callback`. Copy the client ID and the client secret.
4. In Gen, in the *Accounts* tab of Settings, save *YouTube app* as `id:secret`, press **Connect** next to YouTube, pick your channel, and tick every permission.

- Each video is uploaded as private and made public once YouTube has processed it, so it goes out some minutes after its time. A post cancelled during that wait stays on the channel as a private video: delete it in YouTube Studio.
- The episode's thumbnail is used when its shape fits (wide for a video, tall for a Short). YouTube makes a video a Short by itself when it's square or tall and up to 3 minutes.
- Whether a video is made for kids isn't set by Gen. Set it once for the whole channel in YouTube Studio (*Settings → Channel → Advanced settings*).
- A channel has to be verified by phone for videos over 15 minutes. Gen sends files up to 1 GB.
- Google allows a project 100 uploads a day by default, more than one person needs.

**TikTok** needs your own app on TikTok's API for Business, not on TikTok for Developers: the rules there refuse tools that only post to your own accounts. TikTok's docs can't be read without a browser, so these steps come from other open-source projects (December 2026) and may differ in places:

1. On [business-api.tiktok.com](https://business-api.tiktok.com/portal), register as a developer (with a company email and website), and send the *Accounts API Access Application Form* that its Accounts API docs link to.
2. Create an app with the redirect address `https://<your address>/api/social/tiktok/callback/`, **with the slash at the end**. Under *Scope of permission → TikTok accounts*, tick *Account user*, *Get account media* and *Account post content*. Add a logo (up to 512 × 512): without one, connecting shows an error. TikTok reviews the app in a few days.
3. In Gen, in the *Accounts* tab of Settings, save *TikTok app* as `id:secret`, then press **Connect** next to TikTok and leave every permission on.

- TikTok downloads the video from Gen, and only from an address it knows is yours. Gen has it checked when you connect. If that doesn't work, verify your domain for the app on TikTok's site. With files on S3, verify the bucket's public address there yourself.
- Gen posts videos (3 seconds to 10 minutes, up to 1 GB, 23 to 60 frames a second), with captions up to 2,200 characters, from a public account. TikTok takes up to 15 such posts a day. A tall thumbnail becomes the cover.
- The first comment isn't posted: Gen says so, and you add it in the TikTok app.
- A sign-in lasts a year. Settings shows the date; connect again before it.

### Analytics

The Analytics page shows how your posts do, and each episode shows the numbers of its own posts.

- **Instagram** is fetched once a day by the worker and kept, so the history outlives Instagram's own 90 days. It needs one more permission: add `instagram_manage_insights` to the Meta app's configuration (for an older app with Instagram login, `instagram_business_manage_insights`), then press **Connect again** in Settings.
- **YouTube** is fetched once a day too, with nothing more to set up. YouTube splits its numbers by day a few days late; until then the newest views come from the videos' own counters.
- **TikTok** is fetched once a day too, with nothing more to set up. Its days come one or two days late.
- **LinkedIn** gives analytics by API only to registered companies, so a personal profile's numbers come from its export file: on LinkedIn's [Content analytics](https://www.linkedin.com/analytics/creator/content/) press *Export*, then *Import* on Gen's Analytics page. LinkedIn has to be in English (US).
- An agent with a browser and a shell can do the LinkedIn part: connected to Gen (Settings → Connector), it exports the file and sends it to the link the `linkedin_analytics_upload` tool gives, which works for 15 minutes. LinkedIn's user agreement restricts automated access to its site, so whether an agent may press Export for you is your call.
- Gen's assistant, and any agent connected to Gen, can read the same numbers with the `get_analytics` tool. They then go to the AI service behind that agent.

## Claude (assistant and script writer)

Claude runs through **Claude Code on your own Claude plan**, not the Anthropic API: no API key and no per-token charges, so Claude isn't in the spend totals. This fits Anthropic's terms only because this is a single-person app used by the plan's owner; don't add other people to it.

- **Locally:** install Claude Code and sign in once (`claude`, then `/login`).
- **On the server:** run `claude setup-token` on your own computer and paste the token in the setup wizard (or in Settings). It's tested with a one-line Claude call, then stored encrypted. `CLAUDE_CODE_OAUTH_TOKEN` in `.env` still works.
- Claude Code runs locked down: no file, shell or web tools, none of your own Claude Code settings, plugins or MCP servers; only the app's tools. Paid jobs are quoted first and run only after you approve them in the chat.

## Spend tracking

There are no spending limits. Every paid call is recorded (`src/lib/budget.ts`), and the Spend page shows totals for today, this month and per model.


Jobs still running show at their estimated cost. Finished jobs are recorded in `spend_ledger` at the provider's **list price** (prices in `src/db/seed.ts`, checked 2026-11-28). This is not your provider invoice, so compare it with fal's billing page now and then.

## Deploying to a VPS

1. Point a DNS A record (e.g. `studio.example.com`) at the server. Open ports 80 and 443 only.
2. Install Docker, clone the repo and run `sh scripts/setup-env.sh`. Give it the address (`https://studio.example.com`); it fills in `APP_URL`, `DOMAIN` and the secrets. Keep `ENABLE_MOCK_PROVIDER=0`.
3. `docker compose --profile caddy up -d --build` on a server with nothing else on ports 80/443 (Caddy gets the HTTPS certificate). The `migrate` service applies migrations and seeds before `app` and `worker` start.
   - **Behind an existing reverse proxy** (e.g. nginx already running on the host): `docker compose up -d --build` without the profile. The app listens on `127.0.0.1:${APP_PORT:-3300}`; point the proxy there with `proxy_buffering off` so live updates and assistant replies stream.
   - Open the address. The wizard asks for a one-time setup code so nobody else can claim a fresh server: `docker compose logs app | grep "Setup code"`. It's valid for an hour, and five wrong tries retire it.
   - Dictation (the chat mic) runs on the server in the `stt` service (NVIDIA Parakeet TDT 0.6B v3, CPU only; the first build downloads a ~490 MB model). The app finds it through `STT_URL`, which compose sets. Without it, `/api/stt` answers 503.
4. To update: `git pull && docker compose up -d --build` (add `--profile caddy` if you use it).

## Backups

`infra/backup.sh` runs nightly at 03:45 server time (`infra/gen-backup.cron`, installed as `/etc/cron.d/gen-backup`; log in `/var/log/gen-backup.log`). It keeps 14 days in `/var/backups/gen` (root only):

| Folder | What |
|---|---|
| `db/<stamp>.dump` | The database, pg_dump custom format, checked with `pg_restore --list` |
| `media/current/`, `media/snapshots/<stamp>/` | The `media` volume; snapshots are hard links, so unchanged files cost no extra space |
| `settings/<stamp>.env` | `.env`, which holds `KEYS_ENCRYPTION_KEY` (needed to decrypt the keys saved in Settings) |

Install on a new server: `cp /opt/gen/infra/gen-backup.cron /etc/cron.d/gen-backup`. Run one now: `/opt/gen/infra/backup.sh`.

These copies live on the same server, so pull them to another machine too. `infra/pull-backups.sh` mirrors `/var/backups/gen` over SSH to `~/gen-backups` (mode 700, since it includes `.env`; change it with `GEN_BACKUP_LOCAL_DIR`):

```bash
GEN_BACKUP_HOST=user@studio.example.com infra/pull-backups.sh
```

Run it daily from cron, or from a launchd agent on a Mac. launchd can't run scripts from `~/Documents`, so give the agent a copy kept elsewhere, such as `~/Library/Application Support/gen-backup/`, and set `GEN_BACKUP_HOST` in its `EnvironmentVariables`.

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
