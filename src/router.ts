import { ethers } from "ethers";
import { canonicalize } from "json-canonicalize";
import axios from "axios";
import { ValidationPayload, VerifierResult, Verifier } from "./verifiers/base";
import { MandateIntegrityVerifier } from "./verifiers/mandateIntegrity";
import { SwapReceiptVerifier } from "./verifiers/swapReceipt";
import { submitValidationResponse } from "./chain";

// ── Verifier registry ──────────────────────────────────────────────────────
// Add new verifiers here. The router picks the right ones based on core.kind.
const VERIFIER_REGISTRY: Record<string, Verifier[]> = {
  "swap@1": [new MandateIntegrityVerifier(), new SwapReceiptVerifier()],
  // "bridge@1": [new MandateIntegrityVerifier(), new BridgeReceiptVerifier()],
};

// Fallback: always run integrity verifier even for unknown kinds
const FALLBACK_VERIFIERS: Verifier[] = [new MandateIntegrityVerifier()];

export interface RouterResult {
  requestHash: string;
  agentId: string;
  finalScore: number;
  verifierResults: VerifierResult[];
  txHash: string | null;
  responseURI: string;
  responseHash: string;
}

/**
 * Main router logic:
 * 1. Fetch payload from requestURI and verify requestHash
 * 2. Route to verifiers based on mandate.core.kind
 * 3. Aggregate scores → finalScore = average
 * 4. Submit validationResponse on-chain
 */
export async function processValidationRequest(
  requestURI: string,
  requestHash: string,
  agentId: string,
  getResponseURI: (result: Omit<RouterResult, "txHash" | "responseURI" | "responseHash">) => Promise<string>
): Promise<RouterResult> {
  console.log(`\n[Router] Processing request for agentId=${agentId}`);
  console.log(`[Router] Fetching payload from: ${requestURI}`);

  // 1. Fetch payload
  const response = await axios.get<ValidationPayload>(requestURI);
  const payload = response.data;

  // 2. Verify requestHash matches payload content
  const canonical = canonicalize(payload) as string;
  const computedHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));
  if (computedHash.toLowerCase() !== requestHash.toLowerCase()) {
    throw new Error(
      `requestHash mismatch: expected ${requestHash}, computed ${computedHash}`
    );
  }
  console.log(`[Router] ✓ requestHash verified`);

  // 3. Route to verifiers
  const kind = payload.mandate?.core?.kind ?? "unknown";
  const verifiers = VERIFIER_REGISTRY[kind] ?? FALLBACK_VERIFIERS;
  console.log(`[Router] Routing kind="${kind}" to ${verifiers.map((v) => v.name).join(", ")}`);

  // 4. Run all verifiers
  const verifierResults: VerifierResult[] = [];
  for (const verifier of verifiers) {
    console.log(`[Router] Running ${verifier.name}...`);
    const result = await verifier.verify(payload);
    verifierResults.push(result);
    console.log(`[Router]   → score: ${result.score}/100, passed: ${result.passed}`);
    result.notes.forEach((n) => console.log(`[Router]     ${n}`));
  }

  // 5. Aggregate: simple average
  const finalScore = Math.round(
    verifierResults.reduce((sum, r) => sum + r.score, 0) / verifierResults.length
  );
  console.log(`[Router] Final aggregated score: ${finalScore}/100`);

  // 6. Build response payload and get its URI
  const partialResult = { requestHash, agentId, finalScore, verifierResults };
  const responseURI = await getResponseURI(partialResult);

  // Build responseHash from the score breakdown JSON
  const responsePayload = JSON.stringify({ ...partialResult, responseURI });
  const responseHash = ethers.keccak256(ethers.toUtf8Bytes(responsePayload));

  // 7. Submit on-chain
  let txHash: string | null = null;
  try {
    const receipt = await submitValidationResponse(
      requestHash,
      finalScore,
      responseURI,
      responseHash,
      "mandate-score"
    );
    txHash = receipt.hash;
    console.log(`[Router] ✓ validationResponse submitted: ${txHash}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Router] ✗ on-chain submission failed: ${msg}`);
  }

  return { requestHash, agentId, finalScore, verifierResults, txHash, responseURI, responseHash };
}
