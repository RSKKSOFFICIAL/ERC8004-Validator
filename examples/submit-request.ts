/**
 * End-to-end demo script
 *
 * This script simulates the full flow:
 *   1. Build a signed Mandate (swap@1)
 *   2. Build a swap receipt
 *   3. POST to /request → get requestURI + requestHash
 *   4. Call validationRequest() on-chain (as the agent)
 *   5. POST to /validate → router scores and posts validationResponse on-chain
 *   6. GET /trust/:agentId → print trust snapshot
 *
 * Prerequisites:
 *   - Copy .env.example to .env and fill in your keys
 *   - The agent wallet must own an agentId in the IdentityRegistry
 *   - Both wallets need Sepolia ETH (https://sepoliafaucet.com)
 *   - Server must be running: npm run dev
 */
import * as dotenv from "dotenv";
dotenv.config();

import { ethers } from "ethers";
import { canonicalize } from "json-canonicalize";
import axios from "axios";
import { ulid } from "ulid";
import ValidationRegistryABI from "../abis/ValidationRegistry.json";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const RPC_URL = process.env.RPC_URL!;
const AGENT_PRIVATE_KEY = process.env.AGENT_PRIVATE_KEY!;
const VALIDATION_REGISTRY = process.env.VALIDATION_REGISTRY!;
const CHAIN_ID = parseInt(process.env.CHAIN_ID ?? "11155111");

// The agentId the agent owns in the IdentityRegistry (set this after registering)
const AGENT_ID = process.env.AGENT_ID ?? "1";

// Normalize private key — accept with or without 0x prefix
const normalizeKey = (key: string) => key.startsWith("0x") ? key : `0x${key}`;

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const agentWallet = new ethers.Wallet(normalizeKey(AGENT_PRIVATE_KEY), provider);
  const validationRegistry = new ethers.Contract(
    VALIDATION_REGISTRY,
    ValidationRegistryABI,
    agentWallet
  );

  // Get router address
  const { routerAddress } = (await axios.get(`${BASE_URL}/router`)).data;
  console.log(`\n[Demo] Router address: ${routerAddress}`);
  console.log(`[Demo] Agent address:  ${agentWallet.address}`);

  // ── Step 1: Build Mandate ────────────────────────────────────────────────
  const mandateWithoutSigs = {
    mandateId: ulid(),
    version: "0.1.0",
    client: `eip155:${CHAIN_ID}:${agentWallet.address}`,
    server: `eip155:${CHAIN_ID}:${routerAddress}`,
    createdAt: new Date().toISOString(),
    deadline: new Date(Date.now() + 30 * 60 * 1000).toISOString(), // +30 min
    intent: "Swap 100 USDC for WETH on Ethereum Sepolia",
    core: {
      kind: "swap@1",
      payload: {
        chainId: CHAIN_ID,
        // USDC on Sepolia (example address)
        tokenIn: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
        // WETH on Sepolia (example address)
        tokenOut: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
        amountIn: "100000000",   // 100 USDC (6 decimals)
        minOut:   "30000000000000000", // 0.03 WETH minimum
        recipient: agentWallet.address,
        deadline: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      },
    },
  };

  // Compute mandateHash = keccak256(JCS(mandateWithoutSigs))
  const canonical = canonicalize(mandateWithoutSigs) as string;
  const mandateHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));

  // Sign with EIP-191 personal_sign (client = agent wallet)
  const clientSigBytes = await agentWallet.signMessage(ethers.getBytes(mandateHash));

  // Router (server) also signs the mandate — in production the server signs independently.
  // Here we use the router wallet directly since we control both sides in the demo.
  const routerWalletSigner = new ethers.Wallet(
    (process.env.ROUTER_PRIVATE_KEY!.startsWith("0x")
      ? process.env.ROUTER_PRIVATE_KEY!
      : `0x${process.env.ROUTER_PRIVATE_KEY!}`),
    provider
  );
  const serverSigBytes = await routerWalletSigner.signMessage(ethers.getBytes(mandateHash));

  const mandate = {
    ...mandateWithoutSigs,
    signatures: {
      clientSig: { alg: "eip191", mandateHash, signature: clientSigBytes },
      serverSig: { alg: "eip191", mandateHash, signature: serverSigBytes },
    },
  };

  console.log(`\n[Demo] Mandate ID: ${mandate.mandateId}`);
  console.log(`[Demo] Mandate hash: ${mandateHash}`);

  // ── Step 2: Build swap receipt ───────────────────────────────────────────
  // In production this would be the real tx hash from the DEX execution.
  // For demo we use a plausible mock receipt that matches the mandate.
  const receipt = {
    txHash: "0x" + "a".repeat(64), // replace with real tx hash
    chainId: CHAIN_ID,
    tokenIn: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    tokenOut: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
    amountIn: "100000000",
    amountOut: "35000000000000000", // 0.035 WETH (above minOut)
    recipient: agentWallet.address,
    executedAt: new Date().toISOString(),
  };

  // ── Step 3: POST payload to server ──────────────────────────────────────
  const payload = { agentId: AGENT_ID, mandate, receipt };
  const { requestURI, requestHash } = (
    await axios.post(`${BASE_URL}/request`, payload)
  ).data;
  console.log(`\n[Demo] requestURI:  ${requestURI}`);
  console.log(`[Demo] requestHash: ${requestHash}`);

  // ── Step 4: Submit validationRequest on-chain ────────────────────────────
  console.log(`\n[Demo] Submitting validationRequest on-chain...`);
  const tx = await validationRegistry.validationRequest(
    routerAddress,
    AGENT_ID,
    requestURI,
    requestHash
  );
  const txReceipt = await tx.wait();
  console.log(`[Demo] ✓ validationRequest tx: ${txReceipt.hash}`);

  // ── Step 5: Trigger router to score ─────────────────────────────────────
  console.log(`\n[Demo] Triggering router validation...`);
  const result = (
    await axios.post(`${BASE_URL}/validate`, { requestURI, requestHash, agentId: AGENT_ID })
  ).data;

  console.log(`\n[Demo] ── Validation Result ──`);
  console.log(`  Final Score : ${result.finalScore}/100`);
  console.log(`  On-chain tx : ${result.txHash ?? "failed"}`);
  console.log(`  Response URI: ${result.responseURI}`);
  console.log(`\n  Verifier breakdown:`);
  for (const v of result.verifierResults) {
    console.log(`    [${v.verifier}] score=${v.score}/100 passed=${v.passed}`);
    v.notes.forEach((n: string) => console.log(`      ${n}`));
  }

  // ── Step 6: Trust snapshot ───────────────────────────────────────────────
  console.log(`\n[Demo] Fetching trust snapshot for agentId=${AGENT_ID}...`);
  const trust = (await axios.get(`${BASE_URL}/trust/${AGENT_ID}`)).data;
  console.log(`\n[Demo] ── Trust Snapshot ──`);
  console.log(`  On-chain count    : ${trust.onChainSummary.count}`);
  console.log(`  On-chain avg score: ${trust.onChainSummary.avgScore}/100`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
