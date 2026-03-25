import { ethers } from "ethers";
import * as dotenv from "dotenv";
import ValidationRegistryABI from "../abis/ValidationRegistry.json";

dotenv.config();

const RPC_URL = process.env.RPC_URL!;
const ROUTER_PRIVATE_KEY = process.env.ROUTER_PRIVATE_KEY!;
const VALIDATION_REGISTRY = process.env.VALIDATION_REGISTRY!;

if (!RPC_URL || !ROUTER_PRIVATE_KEY || !VALIDATION_REGISTRY) {
  throw new Error("Missing required env vars: RPC_URL, ROUTER_PRIVATE_KEY, VALIDATION_REGISTRY");
}

// Normalize private key — accept with or without 0x prefix
const normalizeKey = (key: string) => key.startsWith("0x") ? key : `0x${key}`;

export const provider = new ethers.JsonRpcProvider(RPC_URL);
export const routerWallet = new ethers.Wallet(normalizeKey(ROUTER_PRIVATE_KEY), provider);

export const validationRegistry = new ethers.Contract(
  VALIDATION_REGISTRY,
  ValidationRegistryABI,
  routerWallet
);

/** Submit validationResponse on-chain as the Router (validator) */
export async function submitValidationResponse(
  requestHash: string,
  score: number,        // 0-100
  responseURI: string,
  responseHash: string,
  tag: string
): Promise<ethers.TransactionReceipt> {
  const tx = await validationRegistry.validationResponse(
    requestHash,
    score,
    responseURI,
    responseHash,
    tag
  );
  const receipt = await tx.wait();
  return receipt;
}

/** Read all validation hashes for an agent */
export async function getAgentValidations(agentId: bigint): Promise<string[]> {
  return validationRegistry.getAgentValidations(agentId);
}

/** Get status of a single validation request */
export async function getValidationStatus(requestHash: string) {
  return validationRegistry.getValidationStatus(requestHash);
}

/** Get summary (count + avgResponse) for an agent from this router */
export async function getValidationSummary(agentId: bigint) {
  return validationRegistry.getSummary(agentId, [routerWallet.address], "mandate-score");
}
