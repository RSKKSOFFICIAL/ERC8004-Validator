import { ethers } from "ethers";
import { Verifier, VerifierResult, ValidationPayload, SwapReceipt } from "./base";

/**
 * Primitive Receipt Verifier for swap@1
 * Validates the action receipt against mandate.core.payload fields.
 *
 * Score breakdown:
 *   - tokenIn matches:          20 pts
 *   - tokenOut matches:         20 pts
 *   - amountIn within tolerance: 20 pts
 *   - amountOut >= minOut:       20 pts
 *   - recipient matches:        10 pts
 *   - txHash is valid hex:      10 pts
 */
export class SwapReceiptVerifier implements Verifier {
  name = "SwapReceiptVerifier";

  // Tolerance for amountIn comparison (0.5%)
  private readonly AMOUNT_TOLERANCE_BPS = 50n;

  async verify(payload: ValidationPayload): Promise<VerifierResult> {
    const { mandate, receipt } = payload;
    const notes: string[] = [];
    let score = 0;

    if (mandate.core.kind !== "swap@1") {
      return {
        verifier: this.name,
        score: 0,
        passed: false,
        notes: [`✗ This verifier only handles swap@1, got: ${mandate.core.kind}`],
      };
    }

    const swapPayload = mandate.core.payload as {
      tokenIn: string;
      tokenOut: string;
      amountIn: string;
      minOut: string;
      recipient: string;
      chainId: number;
      deadline: string;
    };

    const swapReceipt = receipt as SwapReceipt;

    // 1. tokenIn check (20 pts)
    if (this.addressMatch(swapPayload.tokenIn, swapReceipt.tokenIn)) {
      score += 20;
      notes.push(`✓ tokenIn matches: ${swapReceipt.tokenIn}`);
    } else {
      notes.push(`✗ tokenIn mismatch (mandate: ${swapPayload.tokenIn}, receipt: ${swapReceipt.tokenIn})`);
    }

    // 2. tokenOut check (20 pts)
    if (this.addressMatch(swapPayload.tokenOut, swapReceipt.tokenOut)) {
      score += 20;
      notes.push(`✓ tokenOut matches: ${swapReceipt.tokenOut}`);
    } else {
      notes.push(`✗ tokenOut mismatch (mandate: ${swapPayload.tokenOut}, receipt: ${swapReceipt.tokenOut})`);
    }

    // 3. amountIn within tolerance (20 pts)
    try {
      const mandateAmountIn = BigInt(swapPayload.amountIn);
      const receiptAmountIn = BigInt(swapReceipt.amountIn);
      const diff = mandateAmountIn > receiptAmountIn
        ? mandateAmountIn - receiptAmountIn
        : receiptAmountIn - mandateAmountIn;
      const tolerance = (mandateAmountIn * this.AMOUNT_TOLERANCE_BPS) / 10000n;
      if (diff <= tolerance) {
        score += 20;
        notes.push(`✓ amountIn within 0.5% tolerance (mandate: ${swapPayload.amountIn}, receipt: ${swapReceipt.amountIn})`);
      } else {
        notes.push(`✗ amountIn deviation too large (mandate: ${swapPayload.amountIn}, receipt: ${swapReceipt.amountIn})`);
      }
    } catch {
      notes.push("✗ amountIn parse error");
    }

    // 4. amountOut >= minOut (20 pts)
    try {
      const minOut = BigInt(swapPayload.minOut);
      const amountOut = BigInt(swapReceipt.amountOut);
      if (amountOut >= minOut) {
        score += 20;
        notes.push(`✓ amountOut (${swapReceipt.amountOut}) >= minOut (${swapPayload.minOut})`);
      } else {
        notes.push(`✗ amountOut (${swapReceipt.amountOut}) < minOut (${swapPayload.minOut}) — slippage exceeded`);
      }
    } catch {
      notes.push("✗ amountOut/minOut parse error");
    }

    // 5. recipient matches (10 pts)
    if (this.addressMatch(swapPayload.recipient, swapReceipt.recipient)) {
      score += 10;
      notes.push(`✓ recipient matches: ${swapReceipt.recipient}`);
    } else {
      notes.push(`✗ recipient mismatch (mandate: ${swapPayload.recipient}, receipt: ${swapReceipt.recipient})`);
    }

    // 6. txHash validity (10 pts)
    if (this.isValidTxHash(swapReceipt.txHash)) {
      score += 10;
      notes.push(`✓ txHash is valid: ${swapReceipt.txHash}`);
    } else {
      notes.push(`✗ txHash invalid or missing: ${swapReceipt.txHash}`);
    }

    return {
      verifier: this.name,
      score,
      passed: score >= 60,
      notes,
    };
  }

  private addressMatch(a: string, b: string): boolean {
    try {
      return ethers.getAddress(a) === ethers.getAddress(b);
    } catch {
      return a?.toLowerCase() === b?.toLowerCase();
    }
  }

  private isValidTxHash(hash: string): boolean {
    return /^0x[0-9a-fA-F]{64}$/.test(hash);
  }
}
