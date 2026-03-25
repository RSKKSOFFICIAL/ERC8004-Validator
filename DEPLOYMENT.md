# Deployment Guide

Step-by-step guide to deploy and run the ERC-8004 Verification + Reputation protocol on **Ethereum Sepolia** testnet.

---

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | >= 18 | https://nodejs.org |
| npm | >= 9 | Bundled with Node.js |
| Two Ethereum wallets | — | Router wallet + Agent wallet |
| Sepolia ETH | ~0.05 ETH each | For gas |

---

## Step 1 — Clone and install

```bash
git clone <your-repo-url>
cd erc8004-validator
npm install
```

---

## Step 2 — Create wallets

You need two EOA wallets:

- **Router wallet** — becomes the `validatorAddress` on-chain. Signs `validationResponse()` transactions.
- **Agent wallet** — owns the `agentId` NFT. Signs `validationRequest()` transactions.

Generate fresh wallets:

```bash
node -e "
const {ethers} = require('ethers');
const r = ethers.Wallet.createRandom();
const a = ethers.Wallet.createRandom();
console.log('ROUTER_PRIVATE_KEY=' + r.privateKey.slice(2));
console.log('AGENT_PRIVATE_KEY=' + a.privateKey.slice(2));
console.log('Router address:', r.address);
console.log('Agent address: ', a.address);
"
```

Save both private keys securely. Never commit them.

---

## Step 3 — Get Sepolia ETH

Fund both wallets with Sepolia ETH for gas:

- https://www.alchemy.com/faucet/ethereum-sepolia (recommended, 0.5 ETH/day)
- https://sepoliafaucet.com
- https://faucet.sepolia.dev

Request at least **0.05 ETH** per wallet.

---

## Step 4 — Get an RPC endpoint

You need a Sepolia JSON-RPC URL:

- **Alchemy** (free): https://dashboard.alchemy.com → New App → Ethereum Sepolia
  ```
  https://eth-sepolia.g.alchemy.com/v2/YOUR_API_KEY
  ```
- **Infura** (free): https://app.infura.io → New Project → Sepolia endpoint
  ```
  https://sepolia.infura.io/v3/YOUR_PROJECT_ID
  ```

---

## Step 5 — Configure environment

```bash
cp .env.example .env
```

Fill in `.env`:

```env
# Router wallet private key (64-char hex, with or without 0x)
ROUTER_PRIVATE_KEY=your_router_key_here

# Agent wallet private key
AGENT_PRIVATE_KEY=your_agent_key_here

# Sepolia RPC
RPC_URL=https://eth-sepolia.g.alchemy.com/v2/YOUR_KEY

# ERC-8004 contracts on Sepolia — do not change these
IDENTITY_REGISTRY=0xaF8390aeEEF89a2d60DcF57462C0478044cfe4a5
VALIDATION_REGISTRY=0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7

CHAIN_ID=11155111
PORT=3000
BASE_URL=http://localhost:3000

# Set after Step 6
AGENT_ID=1
```

---

## Step 6 — Register your agent (one-time)

The agent wallet must own an `agentId` NFT in the IdentityRegistry before it can submit validation requests.

```bash
npm run register
```

Output:
```
[Register] Agent wallet: 0x5AF5...
[Register] Balance: 0.049 ETH
[Register] Submitting register() transaction...
[Register] ✓ Confirmed in block 10519502

[Register] ✓ Your agentId is: 4
  → Update your .env:
     AGENT_ID=4
  → Sepolia Etherscan tx: https://sepolia.etherscan.io/tx/0x...
```

Update `.env`:
```env
AGENT_ID=4
```

---

## Step 7 — Run tests

Verify everything works before touching the chain:

```bash
npm test
```

```
PASS  tests/mandateIntegrity.test.ts
PASS  tests/swapReceipt.test.ts
PASS  tests/router.test.ts

Tests: 33 passed, 33 total
```

All 33 tests run fully offline — no RPC calls, no gas.

---

## Step 8 — Start the Router server

```bash
# Terminal 1
npm run dev
```

```
[Server] ERC-8004 Validator Router running on port 3000
[Server] Router address (validatorAddress): 0x74CD9d9007414C9103B9BF02D8D59d53214c6bbc
[Server] Endpoints:
  POST http://localhost:3000/request        → upload payload
  POST http://localhost:3000/validate       → trigger scoring
  GET  http://localhost:3000/trust/:agentId → trust snapshot
  GET  http://localhost:3000/response/:hash → score breakdown
  GET  http://localhost:3000/router         → router address
```

---

## Step 9 — Run the end-to-end demo

```bash
# Terminal 2
npm run submit
```

What this does:
1. Builds a signed `swap@1` Mandate (client + server EIP-191 signatures)
2. Builds a matching swap receipt
3. `POST /request` → gets `requestURI` + `requestHash`
4. Calls `validationRequest()` on-chain (Sepolia tx 1)
5. `POST /validate` → Router scores and calls `validationResponse()` on-chain (Sepolia tx 2)
6. Prints the trust snapshot

Expected output:
```
[Demo] ── Validation Result ──
  Final Score : 100/100
  On-chain tx : 0x...
  Response URI: http://localhost:3000/response/0x...

  Verifier breakdown:
    [MandateIntegrityVerifier] score=100/100 passed=true
      ✓ All required fields present
      ✓ Deadline valid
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

---

## Step 10 — Check trust snapshot

```bash
# CLI
npm run trust -- 4

# HTTP
curl http://localhost:3000/trust/4
```

HTTP response:
```json
{
  "agentId": "4",
  "routerAddress": "0x74CD9d9007414C9103B9BF02D8D59d53214c6bbc",
  "onChainSummary": {
    "count": 1,
    "avgScore": 100
  },
  "validations": [
    {
      "requestHash": "0x...",
      "validator": "0x74CD9d9007414C9103B9BF02D8D59d53214c6bbc",
      "score": 100,
      "tag": "mandate-score",
      "lastUpdate": "2026-03-25T15:15:24.000Z"
    }
  ]
}
```

---

## Step 11 — Verify on Etherscan

Check both transactions on Sepolia Etherscan:

- ValidationRegistry events: https://sepolia.etherscan.io/address/0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7#events
- Look for `ValidationRequest` and `ValidationResponse` events with your `requestHash`

---

## Production deployment

To run this on a public server instead of localhost:

**1. Deploy to a host** (Railway, Render, EC2, etc.)

**2. Set `BASE_URL`** to your public URL:
```env
BASE_URL=https://your-validator.example.com
```

This ensures `requestURI` and `responseURI` posted on-chain are publicly accessible.

**3. Use pm2** to keep the server running:
```bash
npm run build
npm install -g pm2
pm2 start dist/server.js --name erc8004-validator
pm2 save
```

**4. Environment variables** — set them via your host's dashboard or a secrets manager. Never commit `.env`.

---

## Troubleshooting

**`TypeError: invalid BytesLike value` on startup**
→ Private key is still a placeholder. Fill in real keys in `.env`.

**`execution reverted: require(false)` on validationRequest**
→ The agent wallet doesn't own the `agentId` NFT on the correct IdentityRegistry. Run `npm run register` and update `AGENT_ID`.

**`server response 522` or RPC timeout**
→ The public RPC is down. Switch to Alchemy or Infura (see Step 4).

**`requestHash mismatch` error**
→ Payload was modified after upload. Use the exact `requestHash` returned by `POST /request`.

**`insufficient funds`**
→ Wallet is out of Sepolia ETH. Use a faucet (Step 3).

**Tests fail with `Cannot find module`**
→ Run `npm install` first.

---

## Contract addresses (Sepolia)

| Contract | Address | Etherscan |
|---|---|---|
| IdentityRegistry | `0xaF8390aeEEF89a2d60DcF57462C0478044cfe4a5` | [View](https://sepolia.etherscan.io/address/0xaF8390aeEEF89a2d60DcF57462C0478044cfe4a5) |
| ValidationRegistry | `0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7` | [View](https://sepolia.etherscan.io/address/0x19A5B10CE0a9aA4248c726FbA99853D4be1Da6c7) |
