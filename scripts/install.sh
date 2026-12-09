#!/bin/sh
# One-line install of Gen on your own computer:
#   curl -fsSL https://raw.githubusercontent.com/borademircan/gen/main/scripts/install.sh | sh
# Clones the repo (or updates it), installs packages, makes .env, starts Postgres and Redis in Docker,
# sets up the database, then runs the app and the worker. Safe to run again: nothing already set is
# changed. Options (environment variables):
#   GEN_DIR=path    where to put Gen (default: ./gen, or the current folder if it already is Gen)
#   GEN_START=0     set everything up but don't start the app and worker
set -eu

REPO=${GEN_REPO:-https://github.com/borademircan/gen.git}
say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is needed. $2"; }

need git "Install it from https://git-scm.com"
need node "Install Node 22 or newer from https://nodejs.org"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "Node 22 or newer is needed (found $(node -v))."
if ! command -v pnpm >/dev/null 2>&1; then
  say "Turning on pnpm (corepack)"
  corepack enable >/dev/null 2>&1 || die "pnpm is needed: npm install -g pnpm"
fi
need docker "Install Docker Desktop (or OrbStack) and start it."
docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start it and run this again."
need openssl "It makes the random secrets in .env."

# Where Gen lives: this folder if it's already Gen, otherwise $GEN_DIR (default ./gen).
if [ -z "${GEN_DIR:-}" ] && [ -f package.json ] && grep -q '"name": "gen"' package.json && [ -f scripts/setup-env.sh ]; then
  GEN_DIR=.
fi
GEN_DIR=${GEN_DIR:-gen}
if [ -d "$GEN_DIR/.git" ]; then
  say "Updating $GEN_DIR"
  git -C "$GEN_DIR" pull --ff-only || say "Couldn't update (local changes?), carrying on with what's there"
elif [ -e "$GEN_DIR" ]; then
  die "$GEN_DIR already exists and isn't a Gen checkout. Set GEN_DIR to another folder."
else
  say "Downloading Gen into $GEN_DIR"
  git clone --depth 1 "$REPO" "$GEN_DIR"
fi
cd "$GEN_DIR"

say "Installing packages"
pnpm install --frozen-lockfile

say "Making .env"
sh scripts/setup-env.sh </dev/null

say "Starting Postgres and Redis"
docker compose up -d --wait postgres redis

say "Setting up the database"
pnpm db:migrate
pnpm db:seed

if [ "${GEN_START:-1}" = 0 ]; then
  say "Done. Start Gen with: cd $GEN_DIR && pnpm dev   (and pnpm worker in a second terminal)"
  exit 0
fi

say "Starting Gen: open http://localhost:3200 for the setup wizard. Ctrl+C stops it."
pnpm worker &
worker=$!
trap 'kill $worker 2>/dev/null' EXIT INT TERM
pnpm dev
