/** Shared types for all verifiers */

export interface Mandate {
  mandateId: string;
  version: string;
  client: string;   // CAIP-10: eip155:chainId:address
  server: string;   // CAIP-10: eip155:chainId:address
  createdAt: string;
  deadline: string;
  intent: string;
  core: {
    kind: string;   // e.g. "swap@1"
    payload: Record<string, unknown>;
  };
  signatures: {
    clientSig: Signature;
    serverSig: Signature;
  };
}

export interface Signature {
  alg: "eip712" | "eip191";
  mandateHash: string;
  signature: string;
}

/** Receipt for swap@1: the agent's execution evidence */
export interface SwapReceipt {
  txHash: string;
  chainId: number;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  amountOut: string;
  recipient: string;
  executedAt: string;
}

export interface ValidationPayload {
  agentId: string;
  mandate: Mandate;
  receipt: SwapReceipt | Record<string, unknown>;
}

export interface VerifierResult {
  verifier: string;
  score: number;       // 0-100
  passed: boolean;
  notes: string[];
}

/** Every verifier implements this interface */
export interface Verifier {
  name: string;
  verify(payload: ValidationPayload): Promise<VerifierResult>;
}
