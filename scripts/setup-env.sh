#!/bin/sh
# Makes .env for a new install: copies .env.example if there's no .env, fills in the secrets nobody
# should type by hand, and asks where Gen will live. Never changes a value that's already set.
# Plain sh + openssl, so it also runs on a bare server before Docker: sh scripts/setup-env.sh
set -eu
cd "$(dirname "$0")/.."
command -v openssl >/dev/null 2>&1 || { echo "openssl is needed (it makes the random secrets)." >&2; exit 1; }
if [ ! -f .env ]; then cp .env.example .env; echo "Made .env from .env.example"; fi

get() { sed -n "s/^$1=//p" .env | tail -n 1; }
put() {
  if grep -q "^$1=" .env; then
    tmp=$(mktemp)
    awk -v k="$1" -v v="$2" 'index($0, k "=") == 1 && !done { print k "=" v; done = 1; next } { print }' .env > "$tmp"
    cat "$tmp" > .env && rm -f "$tmp"
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
}
fill() { if [ -z "$(get "$1")" ]; then put "$1" "$2"; echo "Filled in $1"; fi; }

fill SESSION_SECRET "$(openssl rand -base64 48 | tr -d '\n')"
fill KEYS_ENCRYPTION_KEY "$(openssl rand -base64 32 | tr -d '\n')"
fill POSTGRES_PASSWORD "$(openssl rand -hex 24)"
fill DATABASE_URL "postgres://gen:$(get POSTGRES_PASSWORD)@127.0.0.1:$(get POSTGRES_PORT | grep . || echo 5434)/gen"

current=$(get APP_URL)
if [ -t 0 ]; then
  printf 'Address people will open Gen at [%s]: ' "${current:-http://localhost:3200}"
  read -r answer || answer=""
  url=${answer:-${current:-http://localhost:3200}}
  put APP_URL "$url"
  case "$url" in
    https://*) host=${url#https://}; host=${host%%/*}; put DOMAIN "$host"; echo "Set APP_URL=$url and DOMAIN=$host" ;;
    *) echo "Set APP_URL=$url" ;;
  esac
fi
chmod 600 .env

url=$(get APP_URL)
cat <<MSG

.env is ready. Next:
  Docker:  docker compose up -d --build   (add --profile caddy for HTTPS through the bundled Caddy)
  Local:   docker compose up -d postgres redis && pnpm db:migrate && pnpm db:seed && pnpm dev
Then open ${url%/}/setup to create your account and connect Claude and your keys.
On a server the wizard asks for a setup code, printed to the log once you open the page:
  docker compose logs app | grep "Setup code"
MSG
