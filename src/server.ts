import express, { Request, Response } from "express";
import { ethers } from "ethers";
import { canonicalize } from "json-canonicalize";
import * as dotenv from "dotenv";
import { processValidationRequest, RouterResult } from "./router";
import { ValidationPayload } from "./verifiers/base";
import { getAgentValidations, getValidationStatus, getValidationSummary, routerWallet } from "./chain";

dotenv.config();

const app = express();
app.use(express.json());

const PORT = parseInt(process.env.PORT ?? "3000");
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`;

// In-memory store for request payloads and response breakdowns
const payloadStore = new Map<string, ValidationPayload>();
const responseStore = new Map<string, RouterResult>();

// ── POST /request ──────────────────────────────────────────────────────────
// Agent submits a validation payload here. Returns requestURI + requestHash
// to use when calling validationRequest() on-chain.
app.post("/request", async (req: Request, res: Response) => {
  try {
    const payload = req.body as ValidationPayload;

    if (!payload.agentId || !payload.mandate || !payload.receipt) {
      res.status(400).json({ error: "Missing agentId, mandate, or receipt" });
      return;
    }

    const canonical = canonicalize(payload) as string;
    const requestHash = ethers.keccak256(ethers.toUtf8Bytes(canonical));

    payloadStore.set(requestHash, payload);

    const requestURI = `${BASE_URL}/payload/${requestHash}`;
    console.log(`[Server] Stored payload → requestHash: ${requestHash}`);

    res.json({ requestURI, requestHash });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
});

// ── GET /payload/:hash ─────────────────────────────────────────────────────
// Router fetches the payload from this URI to verify and score it.
app.get("/payload/:hash", (req: Request, res: Response) => {
  const payload = payloadStore.get(req.params.hash);
  if (!payload) {
    res.status(404).json({ error: "Payload not found" });
    return;
  }
  res.json(payload);
});

// ── POST /validate ─────────────────────────────────────────────────────────
// Trigger the router to process a pending validation request.
// In production this would be event-driven (watching ValidationRequest events).
app.post("/validate", async (req: Request, res: Response) => {
  try {
    const { requestURI, requestHash, agentId } = req.body as {
      requestURI: string;
      requestHash: string;
      agentId: string;
    };

    if (!requestURI || !requestHash || !agentId) {
      res.status(400).json({ error: "Missing requestURI, requestHash, or agentId" });
      return;
    }

    const result = await processValidationRequest(
      requestURI,
      requestHash,
      agentId,
      async (partial) => {
        // Store the breakdown and return its URI
        const uri = `${BASE_URL}/response/${partial.requestHash}`;
        responseStore.set(partial.requestHash, partial as RouterResult);
        return uri;
      }
    );

    responseStore.set(requestHash, result);
    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
});

// ── GET /response/:hash ────────────────────────────────────────────────────
// responseURI endpoint — returns the score breakdown for a completed validation.
app.get("/response/:hash", (req: Request, res: Response) => {
  const result = responseStore.get(req.params.hash);
  if (!result) {
    res.status(404).json({ error: "Response not found" });
    return;
  }
  res.json(result);
});

// ── GET /trust/:agentId ────────────────────────────────────────────────────
// Trust snapshot: shows validation history + average score for an agent.
app.get("/trust/:agentId", async (req: Request, res: Response) => {
  try {
    const agentId = BigInt(req.params.agentId);

    // Get all validation hashes for this agent
    const hashes: string[] = await getAgentValidations(agentId);

    // Fetch status for each
    const validations = await Promise.all(
      hashes.map(async (hash: string) => {
        const status = await getValidationStatus(hash);
        const breakdown = responseStore.get(hash) ?? null;
        return {
          requestHash: hash,
          validator: status.validatorAddress,
          score: Number(status.response),
          tag: status.tag,
          lastUpdate: new Date(Number(status.lastUpdate) * 1000).toISOString(),
          breakdown,
        };
      })
    );

    // On-chain summary from this router
    const summary = await getValidationSummary(agentId);

    res.json({
      agentId: req.params.agentId,
      routerAddress: routerWallet.address,
      onChainSummary: {
        count: Number(summary.count),
        avgScore: Number(summary.avgResponse),
      },
      validations,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
});

// ── GET /router ────────────────────────────────────────────────────────────
// Returns the router's address (use this as validatorAddress on-chain).
app.get("/router", (_req: Request, res: Response) => {
  res.json({ routerAddress: routerWallet.address });
});

app.listen(PORT, () => {
  console.log(`\n[Server] ERC-8004 Validator Router running on port ${PORT}`);
  console.log(`[Server] Router address (validatorAddress): ${routerWallet.address}`);
  console.log(`[Server] Endpoints:`);
  console.log(`  POST ${BASE_URL}/request       → upload payload, get requestURI + requestHash`);
  console.log(`  POST ${BASE_URL}/validate      → trigger router scoring`);
  console.log(`  GET  ${BASE_URL}/trust/:agentId → trust snapshot`);
  console.log(`  GET  ${BASE_URL}/response/:hash → score breakdown`);
  console.log(`  GET  ${BASE_URL}/router         → router address\n`);
});

export default app;
