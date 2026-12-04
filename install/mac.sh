#!/usr/bin/env bash
# Installs the project on a Mac.
#
#   install/mac.sh                                  backend in mock mode (placeholder models, no GPU needed)
#   install/mac.sh --generator-url http://IP:8100   backend that sends work to a Linux or Windows PC running the generator
#
# The generator itself (Hunyuan3D-2, UniRig, COLMAP scans) needs an NVIDIA GPU with CUDA, so it can't run on a Mac.
# Safe to run again: it reuses backend/.venv and never overwrites backend/.env.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
GENERATOR_URL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --generator-url) GENERATOR_URL="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)"; exit 1 ;;
  esac
done

say() { printf '\n==> %s\n' "$1"; }

# --- Python 3.10 or newer (the one that comes with macOS is 3.9, which is too old) ---
PYTHON=""
for candidate in python3.13 python3.12 python3.11 python3.10 python3; do
  if command -v "$candidate" >/dev/null && "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then
    PYTHON="$candidate"; break
  fi
done
if [ -z "$PYTHON" ]; then
  echo "Python 3.10 or newer is needed."
  echo "With Homebrew (https://brew.sh): brew install python@3.12"
  echo "Or get the installer from https://www.python.org/downloads/macos/"
  exit 1
fi
say "Using $($PYTHON --version) at $(command -v "$PYTHON")"

# --- Backend ---
say "Setting up the backend (backend/.venv)"
cd "$REPO/backend"
# A .venv left half made by an earlier failed run has python but no pip; start it over
if [ -d .venv ] && ! .venv/bin/python -c 'import pip' 2>/dev/null; then rm -rf .venv; fi
[ -x .venv/bin/python ] || "$PYTHON" -m venv .venv
.venv/bin/python -m pip install --quiet --upgrade pip
.venv/bin/python -m pip install --quiet -r requirements.txt

# --- backend/.env: only made the first time ---
if [ ! -f .env ]; then
  if [ -n "$GENERATOR_URL" ]; then
    # GENERATOR=local stays as it is; only the address changes
    sed "s|^# GENERATOR_URL=.*|GENERATOR_URL=$GENERATOR_URL|" .env.example > .env
    say "Wrote backend/.env: models are made by the generator at $GENERATOR_URL"
  else
    sed "s/^GENERATOR=local$/GENERATOR=mock/" .env.example > .env
    say "Wrote backend/.env with GENERATOR=mock (placeholder models)"
  fi
else
  say "Kept the existing backend/.env"
fi

say "Checking the backend with its tests"
.venv/bin/python -m pytest -q 2>&1 | tail -1

cat <<EOF

Done. To run it:

  cd "$REPO/backend"
  .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

Then open http://127.0.0.1:8000 in a browser on this Mac, or http://<this Mac's IP>:8000 on a phone on the same Wi-Fi.
EOF
if [ -n "$GENERATOR_URL" ]; then
  cat <<EOF

On the GPU computer, start the generator so other computers can reach it:

  cd generator && .venv/bin/uvicorn server:app --host 0.0.0.0 --port 8100
EOF
fi
