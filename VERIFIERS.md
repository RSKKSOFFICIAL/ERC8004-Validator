# Verifier Reference

This document describes the verifier interface, the two built-in verifiers, and how to add new ones.

---

## Interface

Every verifier implements this interface (`src/verifiers/base.ts`):

```typescript
interface Verifier {
  name: string;
  verify(payload: ValidationPayload): Promise<VerifierResult>;
}

interface VerifierResult {
  verifier: string;   // verifier name
  score: number;      // 0–100
  passed: boolean;    // true if score meets the verifier's threshold
  notes: string[];    // human-readable check results (✓ / ✗ prefixed)
}

interface ValidationPayload {
  agentId: string;
  mandate: Mandate;
  receipt: SwapReceipt | Record<string, unknown>;
}
```

The Router calls `verify()` on each registered verifier, collects the results, and computes `finalScore = Math.round(average(scores))`.

---

## Built-in verifiers

### MandateIntegrityVerifier

**File:** `src/verifiers/mandateIntegrity.ts`  
**Handles:** all `core.kind` values (runs for every primitive)  
**Threshold:** score >= 70 → `passed = true`

Validates the mandate document structure and cryptographic integrity.

| Check | Points | Detail |
|---|---|---|
| Required fields present | 30 | mandateId, version, client, server, createdAt, deadline, intent, core, signatures |
| Deadline not expired | 20 | `new Date(mandate.deadline) > now` |
| Client EIP-191 signature valid | 25 | Recovers signer from `keccak256(JCS(mandate))`, checks against `mandate.client` CAIP-10 address |
| Server EIP-191 signature valid | 25 | Same check against `mandate.server` |

Mandate hashing uses [JSON Canonicalization Scheme (JCS)](https://www.rfc-editor.org/rfc/rfc8785) to ensure identical hashes regardless of key ordering.

---

### SwapReceiptVerifier

**File:** `src/verifiers/swapReceipt.ts`  
**Handles:** `core.kind = "swap@1"` only  
**Threshold:** score >= 60 → `passed = true`

Validates the agent's execution receipt against `mandate.core.payload`. Every check reads from mandate fields — the receipt proves execution matched the mandate terms.

| Check | Points | Mandate field |
|---|---|---|
| tokenIn matches | 20 | `core.payload.tokenIn` |
| tokenOut matches | 20 | `core.payload.tokenOut` |
| amountIn within 0.5% tolerance | 20 | `core.payload.amountIn` |
| amountOut >= minOut | 20 | `core.payload.minOut` |
| recipient matches | 10 | `core.payload.recipient` |
| txHash is valid 32-byte hex | 10 | receipt evidence |

Token address comparison uses `ethers.getAddress()` for checksum-safe matching.

---

## Adding a new verifier

### Step 1 — Create the verifier file

```typescript
// src/verifiers/bridgeReceipt.ts
import { Verifier, VerifierResult, ValidationPayload } from "./base";

export class BridgeReceiptVerifier implements Verifier {
  name = "BridgeReceiptVerifier";

  async verify(payload: ValidationPayload): Promise<VerifierResult> {
    const { mandate, receipt } = payload;
    const notes: string[] = [];
    let score = 0;

    if (mandate.core.kind !== "bridge@1") {
      return { verifier: this.name, score: 0, passed: false,
        notes: [`✗ Expected bridge@1, got: ${mandate.core.kind}`] };
    }

    const p = mandate.core.payload as {
      sourceChain: number;
      destChain: number;
      token: string;
      amount: string;
      recipient: string;
    };

    const r = receipt as {
      txHash: string;
      sourceChain: number;
      destChain: number;
      token: string;
      amount: string;
      recipient: string;
    };

    if (p.sourceChain === r.sourceChain) { score += 20; notes.push("✓ sourceChain matches"); }
    else notes.push(`✗ sourceChain mismatch`);

    if (p.destChain === r.destChain) { score += 20; notes.push("✓ destChain matches"); }
    else notes.push(`✗ destChain mismatch`);

    // ... more checks

    return { verifier: this.name, score, passed: score >= 60, notes };
  }
}
```

### Step 2 — Register in the router

```typescript
// src/router.ts
import { BridgeReceiptVerifier } from "./verifiers/bridgeReceipt";

const VERIFIER_REGISTRY: Record<string, Verifier[]> = {
  "swap@1":   [new MandateIntegrityVerifier(), new SwapReceiptVerifier()],
  "bridge@1": [new MandateIntegrityVerifier(), new BridgeReceiptVerifier()],
};
```

### Step 3 — Add types (optional but recommended)

Add the receipt shape to `src/verifiers/base.ts`:

```typescript
export interface BridgeReceipt {
  txHash: string;
  sourceChain: number;
  destChain: number;
  token: string;
  amount: string;
  recipient: string;
  executedAt: string;
}
```

### Step 4 — Write tests

Add `tests/bridgeReceipt.test.ts` following the same pattern as `tests/swapReceipt.test.ts`.

---

## Scoring design principles

- **Score against mandate fields, not receipt fields alone.** The receipt is evidence that execution matched the mandate — not an independent source of truth.
- **Partial scores are fine.** A verifier can award partial points (e.g. 60/100 if some checks pass). The Router averages all verifier scores.
- **Notes should be human-readable.** Prefix passing checks with `✓` and failing checks with `✗`. These appear in the `responseURI` breakdown.
- **Return 0 for wrong primitive.** If a verifier receives a `core.kind` it doesn't handle, return `score: 0, passed: false` immediately.
