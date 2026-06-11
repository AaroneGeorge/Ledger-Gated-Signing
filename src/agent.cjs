#!/usr/bin/env node
/**
 * Ledger Agent Stack — bare demo agent (Solana devnet).
 *
 * This agent proposes a REAL Solana devnet transfer and asks a LOCAL Ledger
 * device (the Speculos emulator running the Solana app) to sign it. The agent
 * never holds signing authority — the hardware ed25519 key is the final gate.
 * You approve or reject on the device screen at http://localhost:5000.
 *
 * On approval the agent broadcasts the signed transaction to Solana devnet and
 * prints a Solscan link so you can verify it actually landed on-chain.
 *
 * Run the local Ledger first:  bash scripts/run-speculos.sh
 * Then run the agent:          node src/agent.cjs  [recipient] [amountSol]
 *
 * NOTE: uses CommonJS `require` on purpose — the @ledgerhq packages ship an
 * ESM build with directory imports that plain Node's ESM loader rejects.
 */

const web3 = require("@solana/web3.js");
const {
  DeviceManagementKitBuilder,
  DeviceActionStatus,
  ConsoleLogger,
} = require("@ledgerhq/device-management-kit");
const {
  speculosTransportFactory,
  speculosIdentifier,
} = require("@ledgerhq/device-transport-kit-speculos");
const { SignerSolanaBuilder } = require("@ledgerhq/device-signer-kit-solana");
const { ContextModuleBuilder, ContextModuleChainID } = require("@ledgerhq/context-module");
const { firstValueFrom, timeout, take } = require("rxjs");

const SPECULOS_URL = process.env.SPECULOS_URL || "http://127.0.0.1:5000";
const RPC_URL = process.env.SOLANA_RPC_URL || web3.clusterApiUrl("devnet");
// Standard Ledger Live Solana derivation path (no leading "m/").
const DERIVATION_PATH = "44'/501'/0'";
// A throwaway but valid devnet address; override with argv[2].
const RECIPIENT = new web3.PublicKey(
  process.argv[2] || "BECSdqoZD3Xkw71fzYC3FZJFfK25zaczcpzGi1xC1fMc"
);
const AMOUNT_SOL = parseFloat(process.argv[3] || "0.001");
const AIRDROP_SOL = parseFloat(process.env.AIRDROP_SOL || "1");

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cleanup(dmk, sessionId) {
  try { await dmk.disconnect({ sessionId }); } catch (_) {}
  try { await dmk.close(); } catch (_) {}
}

async function firstDiscoveredDevice(dmk) {
  try {
    return await firstValueFrom(
      dmk.startDiscovering({ transport: speculosIdentifier }).pipe(take(1), timeout(8000))
    );
  } catch (e) {
    throw new Error("No local Ledger found. Is Speculos running? (bash scripts/run-speculos.sh)");
  }
}

// Wait for a DMK device-action observable to finish, logging what the device asks for.
function awaitDeviceAction(result) {
  const observable = result.observable || result;
  return new Promise((resolve, reject) => {
    let lastInteraction = null;
    observable.subscribe({
      next: (state) => {
        const interaction = state?.intermediateValue?.requiredUserInteraction;
        if (interaction && interaction !== "none" && interaction !== lastInteraction) {
          lastInteraction = interaction;
          log(`   [LEDGER] Needs your action (${interaction}) — review on the device and confirm or reject.`);
        }
        if (state.status === DeviceActionStatus.Completed) resolve(state.output);
        else if (state.status === DeviceActionStatus.Error) reject(state.error);
        else if (state.status === DeviceActionStatus.Stopped)
          reject(new Error("Device action stopped (rejected on device)."));
      },
      error: reject,
    });
  });
}

// Ensure the sender has enough devnet SOL; airdrop if it is short.
async function ensureFunded(connection, owner, neededLamports) {
  let balance = await connection.getBalance(owner);
  log("   sender balance : " + balance / web3.LAMPORTS_PER_SOL + " SOL");
  if (balance >= neededLamports) return;

  log("[AIRDROP] Requesting devnet airdrop of " + AIRDROP_SOL + " SOL (this can be slow/rate-limited)…");
  try {
    const sig = await connection.requestAirdrop(
      owner,
      Math.floor(AIRDROP_SOL * web3.LAMPORTS_PER_SOL)
    );
    const bh = await connection.getLatestBlockhash();
    await connection.confirmTransaction(
      { signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
      "confirmed"
    );
    balance = await connection.getBalance(owner);
    log("   airdrop landed : new balance " + balance / web3.LAMPORTS_PER_SOL + " SOL");
  } catch (e) {
    log("   [WARNING] Airdrop failed (" + (e?.message || e) + ").");
  }

  if (balance < neededLamports) {
    throw new Error(
      "Sender is underfunded on devnet. Fund it manually at https://faucet.solana.com " +
      "(address printed above), then re-run."
    );
  }
}

async function main() {
  log("[AGENT] Intending to send " + AMOUNT_SOL + " SOL to " + RECIPIENT.toBase58() + " on devnet.");
  log("[AGENT] Cannot sign this myself — requesting hardware approval on your Ledger…\n");

  const dmkBuilder = new DeviceManagementKitBuilder().addTransport(
    speculosTransportFactory(SPECULOS_URL)
  );
  if (process.env.DEBUG) dmkBuilder.addLogger(new ConsoleLogger()); // verbose APDU logs
  const dmk = dmkBuilder.build();

  // 1) Find and connect to the local Ledger.
  log("[CONNECT] Connecting to local Ledger (Speculos @ " + SPECULOS_URL + ")…");
  const device = await firstDiscoveredDevice(dmk);
  const sessionId = await dmk.connect({ device });
  log("[OK] Connected. Session " + sessionId + "\n");

  // The Solana signer's default context module fetches clear-signing metadata from
  // Ledger's online CAL service (and needs a partner origin token). That's cosmetic
  // for a local devnet demo, so strip the HTTP loaders and sign without it.
  const contextModule = new ContextModuleBuilder({ originToken: "ledger-agent-demo" })
    .removeDefaultLoaders()
    .setChain(ContextModuleChainID.Solana)
    .build();
  const signer = new SignerSolanaBuilder({ dmk, sessionId })
    .withContextModule(contextModule)
    .build();

  // 2) Ask the hardware which account it controls (its ed25519 public key).
  log("[KEY] Asking the Ledger for its Solana public key…");
  const pubkeyStr = await awaitDeviceAction(signer.getAddress(DERIVATION_PATH, { checkOnDevice: false }));
  const fromPubkey = new web3.PublicKey(pubkeyStr);
  log("   ledger account : " + fromPubkey.toBase58() + "\n");

  // 3) Connect to devnet and make sure the sender can cover the transfer + fee.
  const connection = new web3.Connection(RPC_URL, "confirmed");
  const lamports = Math.floor(AMOUNT_SOL * web3.LAMPORTS_PER_SOL);
  log("[RPC] Devnet RPC: " + RPC_URL);
  await ensureFunded(connection, fromPubkey, lamports + 5000 /* rough fee headroom */);
  log("");

  // 4) Build the unsigned transfer the agent proposes.
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("finalized");
  const tx = new web3.Transaction({ feePayer: fromPubkey, blockhash, lastValidBlockHeight }).add(
    web3.SystemProgram.transfer({ fromPubkey, toPubkey: RECIPIENT, lamports })
  );
  log("[TX] Proposed transaction (unsigned):");
  log("     from     : " + fromPubkey.toBase58());
  log("     to       : " + RECIPIENT.toBase58());
  log("     amount   : " + AMOUNT_SOL + " SOL");
  log("     cluster  : devnet");
  log("     blockhash: " + blockhash + "\n");

  // 5) Ask the hardware to sign the transaction message. The human approves on the device.
  log("[SIGN] Sent to your Ledger. Open http://localhost:5000 and approve or reject…\n");
  const message = tx.serializeMessage(); // the exact bytes the Ledger will sign

  let signature;
  try {
    signature = await awaitDeviceAction(signer.signTransaction(DERIVATION_PATH, Uint8Array.from(message)));
  } catch (err) {
    log("\n[ERROR] Permission DENIED by hardware. Agent aborted — NO transaction broadcast.");
    const reason = /stopped|rejected|denied|cancel|condition not satisfied/i.test(err?.message || "")
      ? "you rejected the transaction on the device"
      : (err?.message || err);
    log("   (" + reason + ")");
    await cleanup(dmk, sessionId);
    process.exit(2);
  }

  // 6) Approved: attach the hardware signature and broadcast to devnet.
  tx.addSignature(fromPubkey, Buffer.from(signature));
  if (!tx.verifySignatures()) {
    log("\n[ERROR] Signature from device failed local verification — aborting before broadcast.");
    await cleanup(dmk, sessionId);
    process.exit(3);
  }

  log("\n[OK] HARDWARE APPROVED. The Ledger released a valid ed25519 signature.");
  log("[BROADCAST] Broadcasting to devnet…");
  const txid = await connection.sendRawTransaction(tx.serialize());
  await connection.confirmTransaction(
    { signature: txid, blockhash, lastValidBlockHeight },
    "confirmed"
  );

  const solscan = "https://solscan.io/tx/" + txid + "?cluster=devnet";
  log("\n[SUCCESS] CONFIRMED ON DEVNET.");
  log("   tx signature : " + txid);
  log("   solscan link : " + solscan);
  log("\n[AGENT] The transaction the hardware approved is now live on-chain. Verify it above.");

  await cleanup(dmk, sessionId);
  await sleep(100);
  process.exit(0);
}

main().catch((err) => {
  console.error("\n[ERROR] Unexpected error:", err);
  process.exit(1);
});
