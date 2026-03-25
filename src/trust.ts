#!/usr/bin/env ts-node
/**
 * CLI: trust snapshot for an agent
 * Usage: ts-node src/trust.ts <agentId>
 */
import * as dotenv from "dotenv";
dotenv.config();

import { getAgentValidations, getValidationStatus, getValidationSummary, routerWallet } from "./chain";

async function main() {
  const agentId = process.argv[2];
  if (!agentId) {
    console.error("Usage: ts-node src/trust.ts <agentId>");
    process.exit(1);
  }

  const id = BigInt(agentId);
  console.log(`\n── Trust Snapshot for agentId=${agentId} ──`);
  console.log(`Router (validator): ${routerWallet.address}\n`);

  const hashes: string[] = await getAgentValidations(id);
  if (hashes.length === 0) {
    console.log("No validations found for this agent.");
    return;
  }

  for (const hash of hashes) {
    const status = await getValidationStatus(hash);
    console.log(`requestHash : ${hash}`);
    console.log(`  validator : ${status.validatorAddress}`);
    console.log(`  score     : ${status.response}/100`);
    console.log(`  tag       : ${status.tag}`);
    console.log(`  updated   : ${new Date(Number(status.lastUpdate) * 1000).toISOString()}`);
    console.log();
  }

  const summary = await getValidationSummary(id);
  console.log(`── On-chain Summary ──`);
  console.log(`  Total validations : ${summary.count}`);
  console.log(`  Average score     : ${summary.avgResponse}/100`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
