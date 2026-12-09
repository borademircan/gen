# Security policy

Gen stores encrypted provider keys, signs you in by email link and spends money on your provider
accounts, so security reports are very welcome.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately on GitHub instead:
[Security → Report a vulnerability](https://github.com/borademircan/gen/security/advisories/new).

Include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply
within a week. Once it's fixed, you'll be credited in the advisory unless you'd rather not be.

## Supported versions

Only the latest commit on `main` is supported. Self-hosters should update with
`git pull && docker compose up -d --build`.

## How Gen is meant to be deployed

Reports are most useful when they hold under the intended setup:

- One owner account per install. Sign-in is by single-use email link; there are no passwords.
- A fresh server can only be claimed with a one-time setup code printed in the server's log.
- Provider keys saved on the Keys page are encrypted with AES-256-GCM using `KEYS_ENCRYPTION_KEY`.
- Postgres, Redis and the app listen on `127.0.0.1` only, behind a reverse proxy with HTTPS.
- The assistant (Claude Code) has no built-in file, shell or web tools, only Gen's own. Paid jobs and
  deletes only run after the owner presses the button on the quote card.
