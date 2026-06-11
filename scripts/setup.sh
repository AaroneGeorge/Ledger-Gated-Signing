#!/usr/bin/env bash
# One-time setup: install deps and COMPILE the Ledger Solana app ELF for Speculos.
#
# Unlike the Ethereum app, LedgerHQ/app-solana ships no prebuilt ELF releases,
# Build a Nano S+ (nanos2) binary from source inside Ledger's official build container.
set -euo pipefail
cd "$(dirname "$0")/.."

SOLANA_TAG="${SOLANA_TAG:-v1.0.2}"            # app-solana source tag to build
ELF_NAME="app-solana-nanos2.elf"             # output we hand to run-speculos.sh
BUILDER_IMAGE="ghcr.io/ledgerhq/ledger-app-builder/ledger-app-builder:latest"
SRC_DIR="/tmp/app-solana"

echo "==> Installing npm dependencies..."
npm install

mkdir -p apps
if [ -f "apps/${ELF_NAME}" ]; then
  echo "==> apps/${ELF_NAME} already present, skipping build."
else
  echo "==> Cloning LedgerHQ/app-solana @ ${SOLANA_TAG}..."
  rm -rf "${SRC_DIR}"
  git clone --depth 1 --branch "${SOLANA_TAG}" https://github.com/LedgerHQ/app-solana.git "${SRC_DIR}"

  echo "==> Pulling Ledger build container (if not cached)..."
  docker pull "${BUILDER_IMAGE}"

  echo "==> Compiling Solana app for Nano S+ (nanos2)..."
  docker run --rm -v "${SRC_DIR}:/app" "${BUILDER_IMAGE}" \
    bash -c 'make clean && make BOLOS_SDK=$NANOSP_SDK -j'

  echo "==> Copying built ELF -> apps/${ELF_NAME}"
  cp "${SRC_DIR}/bin/app.elf" "apps/${ELF_NAME}"
fi

echo "==> Pulling Speculos image (if not cached)..."
docker pull ghcr.io/ledgerhq/speculos:latest

echo "==> Setup complete. Next:"
echo "    1) bash scripts/run-speculos.sh   # terminal A, then open http://localhost:5000"
echo "    2) node src/agent.cjs             # terminal B"
