import { ethers } from "ethers";
import { canonicalize } from "json-canonicalize";
import { MandateIntegrityVerifier } from "../src/verifiers/mandateIntegrity";
import { ValidationPayload, Mandate } from "../src/verifiers/base";

// ── Helpers ────────────────────────────────────────────────────────────────

const CHAIN_ID = 11155111;

type AnyWallet = { address: string; signMessage: (msg: Uint8Array) => Promise<string> };

/** Build a wallet and sign a mandate, returning the full mandate object */
async function buildSignedMandate(
  clientWallet: AnyWallet,
  serverWallet: AnyWallet,
  overrides: Partial<Mandate> = {}
): Promise<Mandate> {
  const base: Omit<Mandate, "signatures"> = {
    mandateId: "01K8N3AB6J9FD3RVAQQ4YSQMK3",
    version: "0.1.0",
    client: `eip155:${CHAIN_ID}:${clientWallet.address}`,
    server: `eip155:${CHAIN_ID}:${serverWallet.address}`,
    createdAt: new Date().toISOString(),
    deadline: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    intent: "Swap 100 USDC for WETH",
    core: { kind: "swap@1", payload: { tokenIn: "0xA", tokenOut: "0xB" } },
    ...overrides,
  };

  const canonical = canonicalize(base) as string;
  const mandateHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));

  const clientSig = await clientWallet.signMessage(ethers.getBytes(mandateHash));
  const serverSig = await serverWallet.signMessage(ethers.getBytes(mandateHash));

  return {
    ...base,
    signatures: {
      clientSig: { alg: "eip191", mandateHash, signature: clientSig },
      serverSig: { alg: "eip191", mandateHash, signature: serverSig },
    },
  } as Mandate;
}

function makePayload(mandate: Mandate): ValidationPayload {
  return { agentId: "1", mandate, receipt: {} };
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("MandateIntegrityVerifier", () => {
  const verifier = new MandateIntegrityVerifier();
  let clientWallet: AnyWallet;
  let serverWallet: AnyWallet;

  beforeAll(() => {
    clientWallet = ethers.Wallet.createRandom();
    serverWallet = ethers.Wallet.createRandom();
  });

  // ── Perfect mandate ──────────────────────────────────────────────────────

  it("scores 100 for a fully valid mandate with correct signatures", async () => {
    const mandate = await buildSignedMandate(clientWallet, serverWallet);
    const result = await verifier.verify(makePayload(mandate));

    expect(result.score).toBe(100);
    expect(result.passed).toBe(true);
    expect(result.notes.filter((n) => n.startsWith("✓"))).toHaveLength(4);
  });

  // ── Required fields ──────────────────────────────────────────────────────

  it("deducts 30 pts when required fields are missing", async () => {
    const mandate = await buildSignedMandate(clientWallet, serverWallet);
    // Remove mandateId to simulate missing field
    const broken = { ...mandate } as Record<string, unknown>;
    delete broken.mandateId;

    const result = await verifier.verify(makePayload(broken as unknown as Mandate));
    expect(result.score).toBeLessThanOrEqual(70);
    expect(result.notes.some((n) => n.includes("Missing fields"))).toBe(true);
  });

  // ── Deadline ─────────────────────────────────────────────────────────────

  it("deducts 20 pts for an expired deadline", async () => {
    const mandate = await buildSignedMandate(clientWallet, serverWallet, {
      deadline: new Date(Date.now() - 1000).toISOString(), // 1 second ago
    });
    const result = await verifier.verify(makePayload(mandate));

    expect(result.score).toBeLessThanOrEqual(80);
    expect(result.notes.some((n) => n.includes("expired"))).toBe(true);
  });

  it("awards 20 pts for a future deadline", async () => {
    const mandate = await buildSignedMandate(clientWallet, serverWallet);
    const result = await verifier.verify(makePayload(mandate));

    expect(result.notes.some((n) => n.includes("Deadline valid"))).toBe(true);
  });

  // ── Signature verification ───────────────────────────────────────────────

  it("deducts 25 pts when client signature is from a different wallet", async () => {
    const imposter = ethers.Wallet.createRandom();
    const mandate = await buildSignedMandate(clientWallet, serverWallet);

    // Replace clientSig with imposter's signature
    const tamperedMandate: Mandate = {
      ...mandate,
      signatures: {
        ...mandate.signatures,
        clientSig: {
          alg: "eip191",
          mandateHash: mandate.signatures.clientSig.mandateHash,
          signature: await imposter.signMessage(
            ethers.getBytes(mandate.signatures.clientSig.mandateHash)
          ),
        },
      },
    };

    const result = await verifier.verify(makePayload(tamperedMandate));
    expect(result.score).toBeLessThanOrEqual(75);
    expect(result.notes.some((n) => n.includes("client") && n.includes("invalid"))).toBe(true);
  });

  it("deducts 25 pts when server signature is from a different wallet", async () => {
    const imposter = ethers.Wallet.createRandom();
    const mandate = await buildSignedMandate(clientWallet, serverWallet);

    const tamperedMandate: Mandate = {
      ...mandate,
      signatures: {
        ...mandate.signatures,
        serverSig: {
          alg: "eip191",
          mandateHash: mandate.signatures.serverSig.mandateHash,
          signature: await imposter.signMessage(
            ethers.getBytes(mandate.signatures.serverSig.mandateHash)
          ),
        },
      },
    };

    const result = await verifier.verify(makePayload(tamperedMandate));
    expect(result.score).toBeLessThanOrEqual(75);
    expect(result.notes.some((n) => n.includes("server") && n.includes("invalid"))).toBe(true);
  });

  it("deducts 25 pts when mandateHash in signature does not match computed hash", async () => {
    const mandate = await buildSignedMandate(clientWallet, serverWallet);

    const tamperedMandate: Mandate = {
      ...mandate,
      signatures: {
        ...mandate.signatures,
        clientSig: {
          ...mandate.signatures.clientSig,
          mandateHash: "0x" + "ff".repeat(32), // wrong hash
        },
      },
    };

    const result = await verifier.verify(makePayload(tamperedMandate));
    expect(result.score).toBeLessThanOrEqual(75);
    expect(result.notes.some((n) => n.includes("mandateHash mismatch"))).toBe(true);
  });

  // ── Edge cases ───────────────────────────────────────────────────────────

  it("scores 0 for a completely empty mandate", async () => {
    const result = await verifier.verify(makePayload({} as unknown as Mandate));
    expect(result.score).toBe(0);
    expect(result.passed).toBe(false);
  });

  it("passed is false when score < 70", async () => {
    const mandate = await buildSignedMandate(clientWallet, serverWallet, {
      deadline: new Date(Date.now() - 1000).toISOString(),
    });
    // Tamper both sigs to get score = 30 (fields only)
    const imposter = ethers.Wallet.createRandom();
    const fakeHash = mandate.signatures.clientSig.mandateHash;
    const fakeSig = await imposter.signMessage(ethers.getBytes(fakeHash));

    const broken: Mandate = {
      ...mandate,
      signatures: {
        clientSig: { alg: "eip191", mandateHash: fakeHash, signature: fakeSig },
        serverSig: { alg: "eip191", mandateHash: fakeHash, signature: fakeSig },
      },
    };

    const result = await verifier.verify(makePayload(broken));
    expect(result.passed).toBe(false);
  });
});
