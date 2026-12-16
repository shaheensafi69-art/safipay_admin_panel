import { NextRequest, NextResponse } from "next/server";
import { isKycApproved, resolveCardActor } from "@/lib/ktap/cards";
import { generateIdempotencyKey } from "@/lib/ktap/security";
import { TatumGatewayClient, resolveRuntimeTatumConfig } from "@/lib/tatum/client";
import type { SafiAssetSymbol } from "@/lib/tatum/registry";
import { redactTatumSecrets } from "@/lib/tatum/security";
import {
  quoteStablecoinWithdrawal,
  requestStablecoinWithdrawal,
} from "@/lib/tatum/withdrawals";

export async function POST(request: NextRequest) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor || !actor.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!(await isKycApproved(actor.userId))) {
      return NextResponse.json(
        { error: "KYC_REQUIRED", message: "KYC approval is required before requesting a crypto withdrawal." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const mode = String(body.mode || "quote").toLowerCase();
    const asset = String(body.asset || "USDT").toUpperCase() as SafiAssetSymbol;
    if (asset !== "USDT" && asset !== "USDC") {
      return NextResponse.json(
        { error: "Only USDT (TRON TRC-20) and USDC (Polygon PoS) are supported." },
        { status: 400 }
      );
    }

    const runtimeCfg = await resolveRuntimeTatumConfig();
    const destinationAddress = String(body.destinationAddress || "").trim();
    const amountStr = String(body.amount || "0").trim();

    if (mode === "quote") {
      const quote = await quoteStablecoinWithdrawal({
        userId: actor.userId,
        asset,
        destinationAddress,
        amountStr,
        env: runtimeCfg.env,
      });
      return NextResponse.json({ quote }, { headers: { "Cache-Control": "no-store" } });
    }

    const idempotencyKey =
      request.headers.get("Idempotency-Key") ||
      (body.idempotencyKey ? String(body.idempotencyKey) : generateIdempotencyKey("wd"));

    const result = await requestStablecoinWithdrawal({
      userId: actor.userId,
      asset,
      destinationAddress,
      amountStr,
      idempotencyKey,
      client: new TatumGatewayClient({
        env: runtimeCfg.env,
        apiKey: runtimeCfg.apiKey,
        webhookBaseUrl: runtimeCfg.webhookBaseUrl,
      }),
      autoBroadcast: false, // Controlled release; autoBroadcast triggered when operator/policy authorizes
    });

    const isReplayed = "replayed" in result && Boolean(result.replayed);
    return NextResponse.json(result, {
      status: isReplayed ? 200 : 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const msg = redactTatumSecrets(err instanceof Error ? err.message : "Withdrawal failed");
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
