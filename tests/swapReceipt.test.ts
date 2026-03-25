import { SwapReceiptVerifier } from "../src/verifiers/swapReceipt";
import { ValidationPayload, Mandate, SwapReceipt } from "../src/verifiers/base";

// ── Fixtures ───────────────────────────────────────────────────────────────

const TOKEN_IN  = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"; // USDC Sepolia
const TOKEN_OUT = "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14"; // WETH Sepolia
const RECIPIENT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const VALID_TX  = "0x" + "ab".repeat(32);

function makeMandate(payloadOverrides: Record<string, unknown> = {}): Mandate {
  return {
    mandateId: "01K8N3AB6J9FD3RVAQQ4YSQMK3",
    version: "0.1.0",
    client: "eip155:11155111:0xClientAddress",
    server: "eip155:11155111:0xServerAddress",
    createdAt: new Date().toISOString(),
    deadline: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    intent: "Swap 100 USDC for WETH",
    core: {
      kind: "swap@1",
      payload: {
        chainId: 11155111,
        tokenIn: TOKEN_IN,
        tokenOut: TOKEN_OUT,
        amountIn: "100000000",        // 100 USDC
        minOut: "30000000000000000",  // 0.03 WETH
        recipient: RECIPIENT,
        deadline: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        ...payloadOverrides,
      },
    },
    signatures: {
      clientSig: { alg: "eip191", mandateHash: "0x00", signature: "0x00" },
      serverSig: { alg: "eip191", mandateHash: "0x00", signature: "0x00" },
    },
  };
}

function makeReceipt(overrides: Partial<SwapReceipt> = {}): SwapReceipt {
  return {
    txHash: VALID_TX,
    chainId: 11155111,
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    amountIn: "100000000",
    amountOut: "35000000000000000",  // 0.035 WETH — above minOut
    recipient: RECIPIENT,
    executedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makePayload(
  mandateOverrides: Record<string, unknown> = {},
  receiptOverrides: Partial<SwapReceipt> = {}
): ValidationPayload {
  return {
    agentId: "1",
    mandate: makeMandate(mandateOverrides),
    receipt: makeReceipt(receiptOverrides),
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("SwapReceiptVerifier", () => {
  const verifier = new SwapReceiptVerifier();

  // ── Perfect receipt ──────────────────────────────────────────────────────

  it("scores 100 for a receipt that perfectly matches the mandate", async () => {
    const result = await verifier.verify(makePayload());
    expect(result.score).toBe(100);
    expect(result.passed).toBe(true);
    expect(result.notes.filter((n) => n.startsWith("✓"))).toHaveLength(6);
  });

  // ── Wrong primitive kind ─────────────────────────────────────────────────

  it("scores 0 and fails for non-swap@1 kind", async () => {
    const payload = makePayload();
    (payload.mandate.core as { kind: string }).kind = "bridge@1";
    const result = await verifier.verify(payload);
    expect(result.score).toBe(0);
    expect(result.passed).toBe(false);
    expect(result.notes[0]).toContain("bridge@1");
  });

  // ── tokenIn ──────────────────────────────────────────────────────────────

  it("deducts 20 pts for wrong tokenIn", async () => {
    const result = await verifier.verify(
      makePayload({}, { tokenIn: "0x0000000000000000000000000000000000000001" })
    );
    expect(result.score).toBe(80);
    expect(result.notes.some((n) => n.includes("tokenIn mismatch"))).toBe(true);
  });

  it("accepts tokenIn comparison case-insensitively", async () => {
    const result = await verifier.verify(
      makePayload({}, { tokenIn: TOKEN_IN.toLowerCase() })
    );
    expect(result.score).toBe(100);
  });

  // ── tokenOut ─────────────────────────────────────────────────────────────

  it("deducts 20 pts for wrong tokenOut", async () => {
    const result = await verifier.verify(
      makePayload({}, { tokenOut: "0x0000000000000000000000000000000000000002" })
    );
    expect(result.score).toBe(80);
    expect(result.notes.some((n) => n.includes("tokenOut mismatch"))).toBe(true);
  });

  // ── amountIn tolerance ───────────────────────────────────────────────────

  it("accepts amountIn within 0.5% tolerance (exact match)", async () => {
    const result = await verifier.verify(makePayload({}, { amountIn: "100000000" }));
    expect(result.notes.some((n) => n.includes("amountIn within"))).toBe(true);
  });

  it("accepts amountIn within 0.5% tolerance (0.4% deviation)", async () => {
    // 0.4% of 100000000 = 400000 → 100400000
    const result = await verifier.verify(makePayload({}, { amountIn: "100400000" }));
    expect(result.notes.some((n) => n.includes("amountIn within"))).toBe(true);
  });

  it("deducts 20 pts when amountIn deviation exceeds 0.5%", async () => {
    // 1% deviation → 101000000
    const result = await verifier.verify(makePayload({}, { amountIn: "101000000" }));
    expect(result.score).toBe(80);
    expect(result.notes.some((n) => n.includes("amountIn deviation"))).toBe(true);
  });

  // ── amountOut / slippage ─────────────────────────────────────────────────

  it("awards 20 pts when amountOut equals minOut exactly", async () => {
    const result = await verifier.verify(
      makePayload({}, { amountOut: "30000000000000000" }) // exactly minOut
    );
    expect(result.notes.some((n) => n.includes("amountOut") && n.includes(">="))).toBe(true);
  });

  it("awards 20 pts when amountOut exceeds minOut", async () => {
    const result = await verifier.verify(
      makePayload({}, { amountOut: "50000000000000000" }) // well above minOut
    );
    expect(result.notes.some((n) => n.includes("amountOut") && n.includes(">="))).toBe(true);
  });

  it("deducts 20 pts when amountOut is below minOut (slippage exceeded)", async () => {
    const result = await verifier.verify(
      makePayload({}, { amountOut: "10000000000000000" }) // 0.01 WETH < 0.03 minOut
    );
    expect(result.score).toBe(80);
    expect(result.notes.some((n) => n.includes("slippage exceeded"))).toBe(true);
  });

  // ── recipient ────────────────────────────────────────────────────────────

  it("deducts 10 pts for wrong recipient", async () => {
    const result = await verifier.verify(
      makePayload({}, { recipient: "0x0000000000000000000000000000000000000003" })
    );
    expect(result.score).toBe(90);
    expect(result.notes.some((n) => n.includes("recipient mismatch"))).toBe(true);
  });

  it("accepts recipient comparison case-insensitively", async () => {
    const result = await verifier.verify(
      makePayload({}, { recipient: RECIPIENT.toLowerCase() })
    );
    expect(result.score).toBe(100);
  });

  // ── txHash ───────────────────────────────────────────────────────────────

  it("deducts 10 pts for invalid txHash", async () => {
    const result = await verifier.verify(makePayload({}, { txHash: "not-a-hash" }));
    expect(result.score).toBe(90);
    expect(result.notes.some((n) => n.includes("txHash invalid"))).toBe(true);
  });

  it("deducts 10 pts for txHash that is too short", async () => {
    const result = await verifier.verify(makePayload({}, { txHash: "0xabcd" }));
    expect(result.score).toBe(90);
  });

  it("awards 10 pts for a valid 32-byte txHash", async () => {
    const result = await verifier.verify(makePayload({}, { txHash: VALID_TX }));
    expect(result.notes.some((n) => n.includes("txHash is valid"))).toBe(true);
  });

  // ── Multiple failures ────────────────────────────────────────────────────

  it("accumulates deductions for multiple failures", async () => {
    const result = await verifier.verify(
      makePayload(
        {},
        {
          tokenIn: "0x0000000000000000000000000000000000000001",  // -20
          tokenOut: "0x0000000000000000000000000000000000000002", // -20
          amountOut: "1",                                          // -20 (below minOut)
          txHash: "bad",                                           // -10
        }
      )
    );
    expect(result.score).toBe(30); // only recipient (10) + amountIn (20) pass
    expect(result.passed).toBe(false);
  });

  it("passed is false when score < 60", async () => {
    const result = await verifier.verify(
      makePayload(
        {},
        {
          tokenIn: "0x0000000000000000000000000000000000000001",
          tokenOut: "0x0000000000000000000000000000000000000002",
          amountOut: "1",
          recipient: "0x0000000000000000000000000000000000000003",
          txHash: "bad",
        }
      )
    );
    expect(result.score).toBe(20); // only amountIn passes
    expect(result.passed).toBe(false);
  });
});
