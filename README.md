# ERC-8004 Verification + Reputation Protocol

A minimal verification protocol built on top of [ERC-8004](https://github.com/erc-8004/erc-8004-contracts) that produces a **0–100 validation score** for an agent task using a signed [Mandate](https://github.com/quillai-network/mandate-specs) and an action receipt.

**Live on Ethereum Sepolia** — end-to-end flow proven with on-chain transactions. See [Live proof](#live-proof-sepolia).

---

## What this builds

```
Signed Mandate + Action Receipt
        │
        ▼
   Router  (EOA = validatorAddress)
        │
        ├── 1. fetch + verify requestHash
        ├── 2. route by mandate.core.kind
        │
        ├── MandateIntegrityVerifier  ──► score 0–100
        └── SwapReceiptVerifier       ──► score 0–100
                    │
                    ▼
          finalScore = average(scores)
                    │
                    ▼
     validationResponse()  ──► on-chain (Sepolia)
                    │
                    ▼
     GET /trust/:agentId   ──► reputation snapshot
```

---

## Contracts (Ethereum Sepolia)

| Contract | Address | Etherscan |
|---|---|---|
| IdentityRegistry | `0xaF8390aeEEF89a2d60DcF57462C0478044cfe4a5` | [View](https://sepolia.etherscan.io/address/0xaF8390aeEEF89a2d60DcF57462C0478044cfe4a5) |
| ValidationRegistry | `0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7` | [View](https://sepolia.etherscan.io/address/0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7) |

---

## Project structure

```
erc8004-validator/
├── src/
│   ├── chain.ts                  # ethers.js wiring to ERC-8004 contracts
│   ├── router.ts                 # fetch → verify → route → aggregate → respond
│   ├── server.ts                 # Express server (payload host + trust endpoint)
│   ├── trust.ts                  # CLI trust snapshot
│   └── verifiers/
│       ├── base.ts               # Verifier interface + shared types
│       ├── mandateIntegrity.ts   # Verifier 1: fields, deadline, EIP-191 signatures
│       └── swapReceipt.ts        # Verifier 2: swap@1 receipt vs mandate.core.payload
├── examples/
│   ├── register-agent.ts         # One-time agent NFT registration
│   └── submit-request.ts         # Full end-to-end demo
├── tests/
│   ├── mandateIntegrity.test.ts  # 9 unit tests
│   ├── swapReceipt.test.ts       # 16 unit tests
│   └── router.test.ts            # 6 integration tests (chain mocked)
├── abis/
│   └── ValidationRegistry.json  # Contract ABI
├── .env.example
└── DEPLOYMENT.md                 # Step-by-step deployment guide
```

---

## Quick start

### 1. Install

```bash
npm install
```

### 2. Configure `.env`

```bash
cp .env.example .env
```

```env
# Private keys — 64-char hex, with or without 0x prefix
ROUTER_PRIVATE_KEY=your_router_key_here
AGENT_PRIVATE_KEY=your_agent_key_here

# Sepolia RPC — Infura or Alchemy recommended
RPC_URL=https://sepolia.infura.io/v3/YOUR_KEY

# ERC-8004 contracts on Sepolia (do not change)
IDENTITY_REGISTRY=0xaF8390aeEEF89a2d60DcF57462C0478044cfe4a5
VALIDATION_REGISTRY=0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7

CHAIN_ID=11155111
PORT=3000
BASE_URL=http://localhost:3000
AGENT_ID=1   # set after running npm run register
```

Both wallets need Sepolia ETH → https://www.alchemy.com/faucet/ethereum-sepolia

### 3. Run tests (no chain needed)

```bash
npm test
```

```
PASS  tests/mandateIntegrity.test.ts
PASS  tests/swapReceipt.test.ts
PASS  tests/router.test.ts

Tests: 33 passed, 33 total
```

### 4. Register your agent (one-time)

```bash
npm run register
```

Mints an agent NFT and prints your `agentId`. Update `.env`:

```env
AGENT_ID=4
```

### 5. Start the Router server

```bash
# Terminal 1
npm run dev
```

```
[Server] ERC-8004 Validator Router running on port 3000
[Server] Router address (validatorAddress): 0x74CD9d9007414C9103B9BF02D8D59d53214c6bbc
```

### 6. Run the end-to-end demo

```bash
# Terminal 2
npm run submit
```

```
[Demo] ── Validation Result ──
  Final Score : 100/100
  On-chain tx : 0x...
  Response URI: http://localhost:3000/response/0x...

  Verifier breakdown:
    [MandateIntegrityVerifier] score=100/100 passed=true
      ✓ All required fields present
      ✓ Deadline valid (expires ...)
      ✓ client signature valid
      ✓ server signature valid
    [SwapReceiptVerifier] score=100/100 passed=true
      ✓ tokenIn matches
      ✓ tokenOut matches
      ✓ amountIn within 0.5% tolerance
      ✓ amountOut >= minOut
      ✓ recipient matches
      ✓ txHash is valid

[Demo] ── Trust Snapshot ──
  On-chain count    : 1
  On-chain avg score: 100/100
```

### 7. Check trust / reputation

```bash
# CLI
npm run trust -- 4

# HTTP
curl http://localhost:3000/trust/4
```

---

## How it works

### Router — `src/router.ts`

The Router EOA wallet address is registered as `validatorAddress` on-chain. When `POST /validate` is called:

1. Fetches payload from `requestURI` via HTTP
2. Recomputes `keccak256(JCS(payload))` — rejects if it doesn't match `requestHash` (tamper-proof)
3. Reads `mandate.core.kind` → looks up `VERIFIER_REGISTRY[kind]`
4. Runs each verifier, collects `{ score, notes }`
5. `finalScore = Math.round(average(scores))`
6. Calls `validationResponse(requestHash, finalScore, responseURI, responseHash, "mandate-score")` on-chain

In production, step 1 would be triggered by watching `ValidationRequest` events on-chain rather than a manual HTTP call.

### Verifier 1 — MandateIntegrityVerifier

Validates the mandate document structure and cryptographic integrity, independent of the primitive type.

| Check | Points |
|---|---|
| All required fields present | 30 |
| Deadline not expired | 20 |
| Client EIP-191 signature valid | 25 |
| Server EIP-191 signature valid | 25 |

Signature verification: recovers the signer from `keccak256(JCS(mandateWithoutSignatures))` and checks it matches the address in `mandate.client` / `mandate.server` (CAIP-10 format).

### Verifier 2 — SwapReceiptVerifier

Validates the agent's execution receipt against `mandate.core.payload` for the `swap@1` primitive. Every check reads from mandate fields — the receipt proves execution matched the mandate terms.

| Check | Points | Mandate field |
|---|---|---|
| tokenIn matches | 20 | `core.payload.tokenIn` |
| tokenOut matches | 20 | `core.payload.tokenOut` |
| amountIn within 0.5% tolerance | 20 | `core.payload.amountIn` |
| amountOut >= minOut (slippage guard) | 20 | `core.payload.minOut` |
| recipient matches | 10 | `core.payload.recipient` |
| txHash is valid 32-byte hex | 10 | receipt evidence |

### Reputation / Trust

Reads live from the on-chain ValidationRegistry:

- `getAgentValidations(agentId)` → all `requestHash` values for the agent
- `getValidationStatus(requestHash)` → score, tag, timestamp per validation
- `getSummary(agentId, [routerAddress], "mandate-score")` → on-chain count + average

---

## HTTP API

| Method | Path | Description |
|---|---|---|
| `POST` | `/request` | Upload Mandate + receipt → returns `requestURI` + `requestHash` |
| `GET` | `/payload/:hash` | Serve stored payload (fetched by Router internally) |
| `POST` | `/validate` | Trigger Router to score a pending request |
| `GET` | `/response/:hash` | Full score breakdown for a completed validation |
| `GET` | `/trust/:agentId` | On-chain trust snapshot: history + average score |
| `GET` | `/router` | Router EOA address (use as `validatorAddress` on-chain) |

### `POST /request` — payload shape

```json
{
  "agentId": "4",
  "mandate": {
    "mandateId": "01KMJS067XH0SMPEQ19CFNS8EP",
    "version": "0.1.0",
    "client": "eip155:11155111:0x5AF5402896bb50727bFD6087D93E003Ac9436f55",
    "server": "eip155:11155111:0x74CD9d9007414C9103B9BF02D8D59d53214c6bbc",
    "createdAt": "2026-03-25T15:14:53.824Z",
    "deadline": "2026-03-25T15:44:53.824Z",
    "intent": "Swap 100 USDC for WETH on Ethereum Sepolia",
    "core": {
      "kind": "swap@1",
      "payload": {
        "chainId": 11155111,
        "tokenIn": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
        "tokenOut": "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
        "amountIn": "100000000",
        "minOut": "30000000000000000",
        "recipient": "0x5AF5402896bb50727bFD6087D93E003Ac9436f55",
        "deadline": "2026-03-25T15:44:53.824Z"
      }
    },
    "signatures": {
      "clientSig": { "alg": "eip191", "mandateHash": "0x...", "signature": "0x..." },
      "serverSig": { "alg": "eip191", "mandateHash": "0x...", "signature": "0x..." }
    }
  },
  "receipt": {
    "txHash": "0xaaa...aaa",
    "chainId": 11155111,
    "tokenIn": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    "tokenOut": "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
    "amountIn": "100000000",
    "amountOut": "35000000000000000",
    "recipient": "0x5AF5402896bb50727bFD6087D93E003Ac9436f55",
    "executedAt": "2026-03-25T15:14:55.000Z"
  }
}
```

---

## Adding a new verifier

> Full verifier reference, interface docs, and a complete `bridge@1` example → [VERIFIERS.md](./VERIFIERS.md)

1. Create `src/verifiers/myVerifier.ts` implementing the `Verifier` interface:

```typescript
import { Verifier, VerifierResult, ValidationPayload } from "./base";

export class MyVerifier implements Verifier {
  name = "MyVerifier";

  async verify(payload: ValidationPayload): Promise<VerifierResult> {
    const notes: string[] = [];
    let score = 0;

    // score against mandate.core.payload fields
    if (payload.mandate.core.payload.someField === "expected") {
      score += 100;
      notes.push("✓ someField matches");
    } else {
      notes.push("✗ someField mismatch");
    }

    return { verifier: this.name, score, passed: score >= 60, notes };
  }
}
```

2. Register it in `src/router.ts`:

```typescript
import { MyVerifier } from "./verifiers/myVerifier";

const VERIFIER_REGISTRY: Record<string, Verifier[]> = {
  "swap@1":   [new MandateIntegrityVerifier(), new SwapReceiptVerifier()],
  "bridge@1": [new MandateIntegrityVerifier(), new MyVerifier()],
};
```

The router automatically routes by `mandate.core.kind`. No other changes needed.

## Adding a new core.kind (primitive)

1. Define the receipt shape in `src/verifiers/base.ts`
2. Create a receipt verifier (step above)
3. Add it to `VERIFIER_REGISTRY` in `src/router.ts`

---

## Sybil resistance

| Layer | Mechanism |
|---|---|
| NFT ownership gate | `validationRequest()` only callable by owner/operator of the `agentId` NFT |
| Validator exclusivity | `validationResponse()` only callable by the exact `validatorAddress` from the request |
| Self-validation blocked | Contract rejects `validatorAddress == agentOwner` |
| Payload integrity | Router recomputes `keccak256(JCS(payload))` and rejects hash mismatches |
| Signature binding | `MandateIntegrityVerifier` recovers EIP-191 signer and checks against CAIP-10 address — forged mandates score 0 |

---

## Available scripts

| Script | Description |
|---|---|
| `npm run dev` | Start Router server in dev mode |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled server |
| `npm run register` | Register agent NFT (one-time) |
| `npm run submit` | Run end-to-end demo |
| `npm run trust -- <agentId>` | CLI trust snapshot |
| `npm test` | Run all 33 tests |
| `npm run test:coverage` | Tests with coverage report |

---

## Live proof (Sepolia)

End-to-end flow executed on Ethereum Sepolia — agentId `4`, validator `0x74CD9d9007414C9103B9BF02D8D59d53214c6bbc`:

| Step | Transaction |
|---|---|
| Agent registration | [0xf3f5ab26...](https://sepolia.etherscan.io/tx/0xf3f5ab26d3f55cbbb5ff112e7773fae31dbf5641981f29fc3e9c5ee8bc3034fe) |
| `validationRequest()` | [0x2cda5cd1...](https://sepolia.etherscan.io/tx/0x2cda5cd1604fbca0003fdf4eaaa44cacc6511ecddbe3b944bef3e8884a25bf86) |
| `validationResponse()` — score 88/100 | [0x91493782...](https://sepolia.etherscan.io/tx/0x91493782aa1d2b9fd6155b7c66a5ca5967bcc8bc9c5543f3bff92ee4f8c7abed) |

---

## References

- [ERC-8004 Contracts](https://github.com/erc-8004/erc-8004-contracts)
- [ERC-8004 Spec](https://github.com/erc-8004/erc-8004-contracts/blob/main/ERC8004SPEC.md)
- [Mandate Specs](https://github.com/quillai-network/mandate-specs)
- [Mandate Schema](https://github.com/quillai-network/mandate-specs/blob/main/spec/core/mandate.schema.json)
- [ValidationRegistry on Sepolia](https://sepolia.etherscan.io/address/0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7)
- [Full deployment guide](./DEPLOYMENT.md)
- [Verifier interface + extension guide](./VERIFIERS.md)
