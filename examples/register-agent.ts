/**
 * One-time script: register your agent wallet in the ERC-8004 IdentityRegistry
 * and print the agentId to put in your .env
 *
 * Usage: ts-node examples/register-agent.ts
 */
import * as dotenv from "dotenv";
dotenv.config();

import { ethers } from "ethers";

const RPC_URL = process.env.RPC_URL!;
const AGENT_PRIVATE_KEY = process.env.AGENT_PRIVATE_KEY!;
const IDENTITY_REGISTRY = process.env.IDENTITY_REGISTRY!;

const normalizeKey = (key: string) => key.startsWith("0x") ? key : `0x${key}`;

const ABI = [
  "function register(string agentURI) returns (uint256)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"
];

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const wallet = new ethers.Wallet(normalizeKey(AGENT_PRIVATE_KEY), provider);
  const registry = new ethers.Contract(IDENTITY_REGISTRY, ABI, wallet);

  console.log(`\n[Register] Agent wallet: ${wallet.address}`);
  console.log(`[Register] IdentityRegistry: ${IDENTITY_REGISTRY}`);

  // Check balance
  const balance = await provider.getBalance(wallet.address);
  console.log(`[Register] Balance: ${ethers.formatEther(balance)} ETH`);

  if (balance === 0n) {
    console.error("\n[Register] ✗ Wallet has no Sepolia ETH.");
    console.error("  Fund it at: https://www.alchemy.com/faucet/ethereum-sepolia");
    console.error(`  Address: ${wallet.address}`);
    process.exit(1);
  }

  console.log(`\n[Register] Submitting register() transaction...`);

  const tx = await registry.register("https://example.com/agent-registration.json");
  console.log(`[Register] Tx submitted: ${tx.hash}`);
  console.log(`[Register] Waiting for confirmation...`);

  const receipt = await tx.wait();
  console.log(`[Register] ✓ Confirmed in block ${receipt.blockNumber}`);

  // Parse Transfer event to get tokenId
  const iface = new ethers.Interface(ABI);
  let agentId: string | null = null;

  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog(log);
      if (parsed && parsed.name === "Transfer") {
        agentId = parsed.args.tokenId.toString();
        break;
      }
    } catch {
      // skip unparseable logs
    }
  }

  if (agentId) {
    console.log(`\n[Register] ✓ Your agentId is: ${agentId}`);
    console.log(`\n  → Update your .env:`);
    console.log(`     AGENT_ID=${agentId}`);
    console.log(`\n  → Sepolia Etherscan tx: https://sepolia.etherscan.io/tx/${tx.hash}`);
  } else {
    console.log(`[Register] Tx confirmed but could not parse agentId from logs.`);
    console.log(`  Check: https://sepolia.etherscan.io/tx/${tx.hash}`);
  }
}

main().catch((err) => {
  console.error("\n[Register] Error:", err.shortMessage ?? err.message);
  process.exit(1);
});
