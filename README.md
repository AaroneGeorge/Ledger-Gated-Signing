# Ledger Agent Stack — hardware-gated signing demo (Solana devnet)

> **Agents propose. Humans sign. Ledger enforces.**

A small agent builds a **real Solana devnet transfer** and asks a **local Ledger device** for permission to
sign it. The agent never holds signing authority — the hardware ed25519 key is the final gate.
You approve or reject on the device screen, and **only an approval releases a signature**. On
approval the agent broadcasts the transaction to devnet and prints it.

The "local Ledger" is **[Speculos](https://github.com/LedgerHQ/speculos)**, Ledger's
open-source device emulator, running the **Solana app**. The agent talks to it through Ledger's
official open-source **[Device Management Kit (DMK)](https://github.com/LedgerHQ/device-sdk-ts)**
and the **Solana signer kit**.

```mermaid
sequenceDiagram
    participant Agent as src/agent.cjs
    participant Ledger as Speculos (Ledger Nano S+)
    participant User

    Agent->>Ledger: Request public key

    Note over Agent: Airdrop Devnet SOL
    Note over Agent: Build SystemProgram.transfer

    Agent->>Ledger: Send transaction for signing

    Ledger->>User: Display amount, recipient, fees
    User->>Ledger: Review & approve

    alt Approved
        Ledger-->>Agent: Ed25519 signature (64 bytes)
        Agent->>Agent: Broadcast to Devnet
        Agent->>Agent: Print Solscan URL
    else Rejected
        Ledger-->>Agent: DENIED
    end
```

## Demo

[![Watch the demo](https://img.shields.io/badge/▶-Watch%20Demo-blue?style=for-the-badge)](https://drive.google.com/file/d/1vzO20-H9shDvaXYstri0npQusAo5xiZl/view?usp=sharing)

## Stack
- `@ledgerhq/device-management-kit` — device sessions & transport
- `@ledgerhq/device-transport-kit-speculos` — connects DMK to the local emulator
- `@ledgerhq/device-signer-kit-solana` — Solana transaction signing
- `ghcr.io/ledgerhq/speculos` — the emulated Ledger Nano S+ (open source)
- `@solana/web3.js` — builds the transfer, airdrops, broadcasts to devnet

## Requirements
- Docker (runs Speculos **and** compiles the Solana app)
- Node.js 18+ (tested on Node 24)

## Setup (one time)
```bash
bash scripts/setup.sh
```
This installs dependencies and **compiles the Ledger Solana app** ELF for the Nano S+
(`apps/app-solana-nanos2.elf`). Unlike the Ethereum app, `LedgerHQ/app-solana` ships no
prebuilt ELF releases, so the script builds one from source (tag `v1.0.2`) inside Ledger's
official `ledger-app-builder` container. The first build takes a few minutes.

## Run the demo (two terminals)

**Terminal A — start the local Ledger:**
```bash
bash scripts/run-speculos.sh
```
Then open **http://localhost:5000** in a browser — you'll see the Ledger Nano S+ screen with
three controls underneath: **`< left`**, **`both`**, **`right >`** (the device's physical
buttons). You operate the device entirely with these.

**Terminal B — run the agent:**
```bash
node src/agent.cjs
# or with a custom recipient / amount (SOL):
node src/agent.cjs <RecipientBase58Address> 0.005
```

The agent asks the Ledger for its public key, airdrops devnet SOL to it (override with
`AIRDROP_SOL`), builds the transfer, and sends it to the device. On the device screen you step
through the review with the **`right >`** button to **`Approve`**, then click **`both`**.

- **To approve:** click **`right >`** until the screen shows **`Approve`**, then click **`both`**.
- **To reject:** scroll to **`Reject`**, then click **`both`**.

On approval the agent verifies the signature, broadcasts to devnet, confirms, and prints:

```
[SUCCESS] CONFIRMED ON DEVNET.
   tx signature : <sig>
   Solscan Link : https://solscan.io/tx/<sig>?cluster=devnet
```

On rejection it prints the DENIED message and exits **without broadcasting anything**.

> Tip: keyboard shortcuts in the web page — **→** = right, **←** = left, **↓** = both.

## Notes
- Set `DEBUG=1` to see the full DMK / APDU logs (`DEBUG=1 node src/agent.cjs`).
- The signer is the Speculos default-seed Solana account at `44'/501'/0'`; the agent airdrops
  devnet SOL to it so the transfer can actually go through.
