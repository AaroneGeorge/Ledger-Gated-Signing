#!/usr/bin/env bash
# Launch the local Ledger (Speculos emulator) running the Solana app on a Nano S+.
# Serves both the APDU/REST API and the web device view on http://localhost:5000
set -euo pipefail
cd "$(dirname "$0")/.."

ELF_NAME="app-solana-nanos2.elf"   # Nano S+ build of the Solana app

if [ ! -f "apps/${ELF_NAME}" ]; then
  echo "ERROR: apps/${ELF_NAME} not found. Run: bash scripts/setup.sh" >&2
  exit 1
fi

echo "==> Starting Speculos (Ledger Nano S+ + Solana app)."
echo "==> Open the device screen at: http://localhost:5000"
echo "==> Operate it with the on-page  < left | both | right >  buttons."
echo "==> Press Ctrl+C to stop."

exec docker run --rm -p 5000:5000 \
  -v "$PWD/apps:/speculos/apps" \
  ghcr.io/ledgerhq/speculos:latest \
  --model nanosp \
  --display headless \
  --api-port 5000 \
  "/speculos/apps/${ELF_NAME}"
