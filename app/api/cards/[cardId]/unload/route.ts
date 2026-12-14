import { NextRequest, NextResponse } from "next/server";
import {
  ktapErrorToNextResponse,
  resolveCardActor,
  unloadCardSafely,
} from "@/lib/ktap/cards";
import { generateIdempotencyKey } from "@/lib/ktap/security";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { cardId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const amountUsd = body.amount_usd ?? body.amountUsd;
    const idempotencyKey =
      request.headers.get("Idempotency-Key") ||
      (body.idempotencyKey ? String(body.idempotencyKey) : generateIdempotencyKey("unload"));

    const result = await unloadCardSafely(
      {
        cardIdOrKtapId: cardId,
        userId: actor.userId || String(body.userId || ""),
        amountUsd,
        idempotencyKey,
      },
      actor
    );

    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
