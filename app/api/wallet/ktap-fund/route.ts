import { NextRequest, NextResponse } from "next/server";
import { isKycApproved, ktapErrorToNextResponse, resolveCardActor } from "@/lib/ktap/cards";
import { generateIdempotencyKey } from "@/lib/ktap/security";
import {
  executeStablecoinToKtapFunding,
  quoteStablecoinToKtapFunding,
} from "@/lib/tatum/ktap-bridge";
import type { SafiAssetSymbol } from "@/lib/tatum/registry";

export async function POST(request: NextRequest) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor || !actor.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!(await isKycApproved(actor.userId))) {
      return NextResponse.json(
        { error: "KYC_REQUIRED", message: "KYC approval is required before funding a card from crypto." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const mode = String(body.mode || "quote").toLowerCase();
    const sourceAsset = String(body.sourceAsset || "USDT").toUpperCase() as SafiAssetSymbol;
    if (sourceAsset !== "USDT" && sourceAsset !== "USDC") {
      return NextResponse.json(
        { error: "Only USDT and USDC can fund Virtual Visa cards." },
        { status: 400 }
      );
    }
    const sourceAmountStr = String(body.sourceAmount || "0").trim();

    if (mode === "quote") {
      const quote = await quoteStablecoinToKtapFunding({
        userId: actor.userId,
        sourceAsset,
        sourceAmountStr,
      });
      return NextResponse.json({ quote }, { headers: { "Cache-Control": "no-store" } });
    }

    const cardId = String(body.cardId || "").trim();
    if (!cardId) {
      return NextResponse.json({ error: "cardId is required" }, { status: 400 });
    }
    const walletIdempotencyKey =
      request.headers.get("Idempotency-Key") ||
      (body.idempotencyKey ? String(body.idempotencyKey) : generateIdempotencyKey("kfund"));

    const result = await executeStablecoinToKtapFunding({
      userId: actor.userId,
      cardId,
      sourceAsset,
      sourceAmountStr,
      walletIdempotencyKey,
    });

    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
