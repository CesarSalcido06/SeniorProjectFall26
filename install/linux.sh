#!/usr/bin/env bash
# Installs the project on Linux.
#
#   install/linux.sh                  backend only, asks about the GPU generator if an NVIDIA card is found
#   install/linux.sh --generator      backend + the local GPU generator (Hunyuan3D-2, UniRig, COLMAP scans)
#   install/linux.sh --no-generator   backend only, no questions
#
# Safe to run again: it reuses environments that already exist and never overwrites backend/.env.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
WANT_GENERATOR=ask
for arg in "$@"; do
  case "$arg" in
    --generator) WANT_GENERATOR=yes ;;
    --no-generator) WANT_GENERATOR=no ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)"; exit 1 ;;
  esac
done

say() { printf '\n==> %s\n' "$1"; }

# --- Python 3.10 or newer for the backend ---
PYTHON=""
for candidate in python3.13 python3.12 python3.11 python3.10 python3; do
  if command -v "$candidate" >/dev/null && "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then
    PYTHON="$candidate"; break
  fi
done
if [ -z "$PYTHON" ]; then
  echo "Python 3.10 or newer is needed."
  echo "  Fedora:        sudo dnf install python3"
  echo "  Ubuntu/Debian: sudo apt install python3 python3-venv python3-pip"
  exit 1
fi
say "Using $($PYTHON --version) at $(command -v "$PYTHON")"

# uv makes environments without needing the python3-venv package (and without sudo).
# It's also what generator/setup.sh uses.
ensure_uv() {
  if ! command -v uv >/dev/null; then
    echo "Installing uv (a Python package tool, goes in ~/.local/bin)"
    curl -LsSf https://astral.sh/uv/install.sh | sh
  fi
  export PATH="$HOME/.local/bin:$PATH"
}

# --- Backend ---
say "Setting up the backend (backend/.venv)"
cd "$REPO/backend"
# A .venv left half made by an earlier failed run has python but no pip; start it over
if [ -d .venv ] && ! .venv/bin/python -c 'import pip' 2>/dev/null && [ ! -f .venv/.made-by-uv ]; then
  rm -rf .venv
fi
if [ ! -x .venv/bin/python ]; then
  if ! "$PYTHON" -m venv .venv >/dev/null 2>&1; then
    # Usually means python3-venv isn't installed (common on a fresh Ubuntu)
    echo "python -m venv isn't available here, using uv instead"
    rm -rf .venv
    ensure_uv
    uv venv --quiet --python "$PYTHON" .venv
    touch .venv/.made-by-uv
  fi
fi
install_failed() {
  # "Failed building wheel" almost always means a package has no ready-made build for this Python version yet
  echo
  echo "Installing the backend's packages failed (see above). You have $(.venv/bin/python --version)."
  echo "If it says 'Failed building wheel', a package doesn't support that Python version yet. Send this"
  echo "output to Cesar, or try an older Python, for example: sudo dnf install python3.13 && rm -rf backend/.venv"
  exit 1
}
if [ -f .venv/.made-by-uv ]; then
  ensure_uv
  uv pip install --quiet --python .venv/bin/python -r requirements.txt || install_failed
else
  .venv/bin/python -m pip install --quiet --upgrade pip
  .venv/bin/python -m pip install --quiet -r requirements.txt || install_failed
fi

# --- Local GPU generator (optional) ---
if [ "$WANT_GENERATOR" = ask ]; then
  WANT_GENERATOR=no
  if command -v nvidia-smi >/dev/null && [ -t 0 ]; then
    echo
    nvidia-smi --query-gpu=name,memory.total --format=csv,noheader | sed 's/^/Found GPU: /'
    echo "The local generator needs 12 GB+ of VRAM, CUDA toolkit 12.4 and about 25 GB of disk for models."
    read -r -p "Install the local GPU generator too? [y/N] " answer
    case "$answer" in y|Y|yes) WANT_GENERATOR=yes ;; esac
  fi
fi

if [ "$WANT_GENERATOR" = yes ]; then
  say "Setting up the local generator (this takes a while)"
  ensure_uv
  bash "$REPO/generator/setup.sh"
fi

# --- backend/.env: only made the first time, so local settings are never lost ---
cd "$REPO/backend"
if [ ! -f .env ]; then
  if [ "$WANT_GENERATOR" = yes ]; then mode=local; else mode=mock; fi
  sed "s/^GENERATOR=local$/GENERATOR=$mode/" .env.example > .env
  say "Wrote backend/.env with GENERATOR=$mode (edit it to change settings)"
else
  say "Kept the existing backend/.env"
fi

say "Checking the backend with its tests"
.venv/bin/python -m pytest -q 2>&1 | tail -1

cat <<EOF

Done. To run it:

  cd "$REPO/backend"
  .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

Then open http://127.0.0.1:8000 on this computer, or http://<this computer's IP>:8000 on a phone on the same Wi-Fi.
EOF
if [ "$WANT_GENERATOR" = yes ]; then
  cat <<EOF

Start the generator first, in a second terminal:

  cd "$REPO/generator"
  .venv/bin/uvicorn server:app --host 127.0.0.1 --port 8100
EOF
fi
