import { ethers } from "ethers";
import { canonicalize } from "json-canonicalize";
import { processValidationRequest } from "../src/router";
import { ValidationPayload } from "../src/verifiers/base";

// ── Mock chain.ts so no real RPC calls are made ───────────────────────────
jest.mock("../src/chain", () => ({
  submitValidationResponse: jest.fn().mockResolvedValue({ hash: "0xMOCK_TX_HASH" }),
  routerWallet: { address: "0xROUTER_ADDRESS" },
}));

// ── Mock axios so no real HTTP calls are made ─────────────────────────────
jest.mock("axios");
import axios from "axios";
const mockedAxios = axios as jest.Mocked<typeof axios>;

// ── Helpers ────────────────────────────────────────────────────────────────

const TOKEN_IN  = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
const TOKEN_OUT = "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14";
const RECIPIENT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

async function buildPayload(deadlineOffset = 30 * 60 * 1000): Promise<{
  payload: ValidationPayload;
  requestHash: string;
}> {
  const clientWallet = ethers.Wallet.createRandom();
  const serverWallet = ethers.Wallet.createRandom();

  const base = {
    mandateId: "01K8N3AB6J9FD3RVAQQ4YSQMK3",
    version: "0.1.0",
    client: `eip155:11155111:${clientWallet.address}`,
    server: `eip155:11155111:${serverWallet.address}`,
    createdAt: new Date().toISOString(),
    deadline: new Date(Date.now() + deadlineOffset).toISOString(),
    intent: "Swap 100 USDC for WETH",
    core: {
      kind: "swap@1",
      payload: {
        chainId: 11155111,
        tokenIn: TOKEN_IN,
        tokenOut: TOKEN_OUT,
        amountIn: "100000000",
        minOut: "30000000000000000",
        recipient: RECIPIENT,
        deadline: new Date(Date.now() + deadlineOffset).toISOString(),
      },
    },
  };

  const canonical = canonicalize(base) as string;
  const mandateHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));
  const clientSig = await clientWallet.signMessage(ethers.getBytes(mandateHash));
  const serverSig = await serverWallet.signMessage(ethers.getBytes(mandateHash));

  const mandate = {
    ...base,
    signatures: {
      clientSig: { alg: "eip191" as const, mandateHash, signature: clientSig },
      serverSig: { alg: "eip191" as const, mandateHash, signature: serverSig },
    },
  };

  const receipt = {
    txHash: "0x" + "ab".repeat(32),
    chainId: 11155111,
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    amountIn: "100000000",
    amountOut: "35000000000000000",
    recipient: RECIPIENT,
    executedAt: new Date().toISOString(),
  };

  const payload: ValidationPayload = { agentId: "1", mandate, receipt };
  const payloadCanonical = canonicalize(payload) as string;
  const requestHash = ethers.keccak256(ethers.toUtf8Bytes(payloadCanonical));

  return { payload, requestHash };
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("Router", () => {
  const getResponseURI = jest.fn().mockResolvedValue("http://localhost:3000/response/0xHASH");

  beforeEach(() => {
    jest.clearAllMocks();
    getResponseURI.mockResolvedValue("http://localhost:3000/response/0xHASH");
  });

  it("processes a valid swap@1 request and returns a score", async () => {
    const { payload, requestHash } = await buildPayload();
    mockedAxios.get = jest.fn().mockResolvedValue({ data: payload });

    const result = await processValidationRequest(
      "http://localhost:3000/payload/0xHASH",
      requestHash,
      "1",
      getResponseURI
    );

    expect(result.finalScore).toBeGreaterThan(0);
    expect(result.finalScore).toBeLessThanOrEqual(100);
    expect(result.verifierResults).toHaveLength(2);
    expect(result.txHash).toBe("0xMOCK_TX_HASH");
  });

  it("routes swap@1 to both MandateIntegrityVerifier and SwapReceiptVerifier", async () => {
    const { payload, requestHash } = await buildPayload();
    mockedAxios.get = jest.fn().mockResolvedValue({ data: payload });

    const result = await processValidationRequest(
      "http://localhost:3000/payload/0xHASH",
      requestHash,
      "1",
      getResponseURI
    );

    const names = result.verifierResults.map((v) => v.verifier);
    expect(names).toContain("MandateIntegrityVerifier");
    expect(names).toContain("SwapReceiptVerifier");
  });

  it("final score is the average of verifier scores", async () => {
    const { payload, requestHash } = await buildPayload();
    mockedAxios.get = jest.fn().mockResolvedValue({ data: payload });

    const result = await processValidationRequest(
      "http://localhost:3000/payload/0xHASH",
      requestHash,
      "1",
      getResponseURI
    );

    const expectedAvg = Math.round(
      result.verifierResults.reduce((s, v) => s + v.score, 0) /
        result.verifierResults.length
    );
    expect(result.finalScore).toBe(expectedAvg);
  });

  it("throws when requestHash does not match payload content", async () => {
    const { payload } = await buildPayload();
    mockedAxios.get = jest.fn().mockResolvedValue({ data: payload });

    await expect(
      processValidationRequest(
        "http://localhost:3000/payload/0xHASH",
        "0x" + "ff".repeat(32), // wrong hash
        "1",
        getResponseURI
      )
    ).rejects.toThrow("requestHash mismatch");
  });

  it("still returns a result even if on-chain submission fails", async () => {
    const { submitValidationResponse } = await import("../src/chain");
    (submitValidationResponse as jest.Mock).mockRejectedValueOnce(
      new Error("RPC error")
    );

    const { payload, requestHash } = await buildPayload();
    mockedAxios.get = jest.fn().mockResolvedValue({ data: payload });

    const result = await processValidationRequest(
      "http://localhost:3000/payload/0xHASH",
      requestHash,
      "1",
      getResponseURI
    );

    expect(result.txHash).toBeNull();
    expect(result.finalScore).toBeGreaterThan(0);
  });

  it("falls back to MandateIntegrityVerifier only for unknown kind", async () => {
    const { payload, requestHash } = await buildPayload();
    // Override kind to something unknown
    (payload.mandate.core as { kind: string }).kind = "unknown@1";

    // Recompute hash for the modified payload
    const canonical = canonicalize(payload) as string;
    const newHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));
    mockedAxios.get = jest.fn().mockResolvedValue({ data: payload });

    const result = await processValidationRequest(
      "http://localhost:3000/payload/0xHASH",
      newHash,
      "1",
      getResponseURI
    );

    expect(result.verifierResults).toHaveLength(1);
    expect(result.verifierResults[0].verifier).toBe("MandateIntegrityVerifier");
  });
});
