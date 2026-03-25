import { ethers } from "ethers";
import { canonicalize } from "json-canonicalize";
import { Verifier, VerifierResult, ValidationPayload, Mandate } from "./base";

/**
 * Mandate Integrity Verifier
 * Checks: required fields, deadline not expired, valid client/server signatures.
 * Score breakdown:
 *   - Required fields present:  30 pts
 *   - Deadline not expired:     20 pts
 *   - Client signature valid:   25 pts
 *   - Server signature valid:   25 pts
 */
export class MandateIntegrityVerifier implements Verifier {
  name = "MandateIntegrityVerifier";

  async verify(payload: ValidationPayload): Promise<VerifierResult> {
    const { mandate } = payload;
    const notes: string[] = [];
    let score = 0;

    // 1. Required fields check (30 pts)
    const required: (keyof Mandate)[] = [
      "mandateId", "version", "client", "server",
      "createdAt", "deadline", "intent", "core", "signatures",
    ];
    const missing = required.filter((f) => !mandate[f]);
    if (missing.length === 0) {
      score += 30;
      notes.push("✓ All required fields present");
    } else {
      notes.push(`✗ Missing fields: ${missing.join(", ")}`);
    }

    // Also check core.kind and core.payload
    if (!mandate.core?.kind) {
      notes.push("✗ mandate.core.kind is missing");
    }

    // 2. Deadline check (20 pts)
    const deadline = new Date(mandate.deadline);
    const now = new Date();
    if (deadline > now) {
      score += 20;
      notes.push(`✓ Deadline valid (expires ${mandate.deadline})`);
    } else {
      notes.push(`✗ Mandate expired at ${mandate.deadline}`);
    }

    // 3. Signature verification (25 pts each)
    if (!mandate.signatures?.clientSig || !mandate.signatures?.serverSig) {
      notes.push("✗ signatures missing or incomplete");
      return { verifier: this.name, score, passed: score >= 70, notes };
    }

    const mandateWithoutSigs = { ...mandate } as Record<string, unknown>;
    delete mandateWithoutSigs.signatures;
    const canonical = canonicalize(mandateWithoutSigs) as string;
    const computedHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));

    // Verify client signature
    const clientScore = await this.verifySignature(
      mandate.signatures.clientSig.signature,
      mandate.signatures.clientSig.mandateHash,
      computedHash,
      mandate.client,
      "client",
      notes
    );
    score += clientScore;

    // Verify server signature
    const serverScore = await this.verifySignature(
      mandate.signatures.serverSig.signature,
      mandate.signatures.serverSig.mandateHash,
      computedHash,
      mandate.server,
      "server",
      notes
    );
    score += serverScore;

    return {
      verifier: this.name,
      score,
      passed: score >= 70,
      notes,
    };
  }

  private async verifySignature(
    signature: string,
    claimedHash: string,
    computedHash: string,
    caip10: string,
    role: string,
    notes: string[]
  ): Promise<number> {
    try {
      // Extract address from CAIP-10 (eip155:chainId:address)
      const parts = caip10.split(":");
      const expectedAddress = parts[parts.length - 1].toLowerCase();

      // Verify the mandateHash matches what we computed
      if (claimedHash.toLowerCase() !== computedHash.toLowerCase()) {
        notes.push(`✗ ${role} mandateHash mismatch (claimed: ${claimedHash.slice(0, 10)}... computed: ${computedHash.slice(0, 10)}...)`);
        return 0;
      }

      // Recover signer from EIP-191 personal_sign
      const recovered = ethers.verifyMessage(
        ethers.getBytes(computedHash),
        signature
      ).toLowerCase();

      if (recovered === expectedAddress) {
        notes.push(`✓ ${role} signature valid (signer: ${recovered})`);
        return 25;
      } else {
        notes.push(`✗ ${role} signature invalid (expected: ${expectedAddress}, got: ${recovered})`);
        return 0;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      notes.push(`✗ ${role} signature error: ${msg}`);
      return 0;
    }
  }
}
