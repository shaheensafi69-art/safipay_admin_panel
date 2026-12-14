import { NextRequest, NextResponse } from "next/server";
import {
  ktapErrorToNextResponse,
  resolveCardActor,
  respondToThreeDsChallenge,
} from "@/lib/ktap/cards";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { cardId } = await context.params;
    const body = (await request.json()) as Record<string, unknown>;
    const code = String(body.code || body.challengeCode || "").trim();
    if (!code) {
      return NextResponse.json({ error: "Challenge code is required" }, { status: 400 });
    }
    if (typeof body.approve !== "boolean") {
      return NextResponse.json({ error: "approve must be a boolean" }, { status: 400 });
    }

    const result = await respondToThreeDsChallenge(
      {
        cardIdOrKtapId: cardId,
        challengeCode: code,
        approve: body.approve,
      },
      actor
    );

    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
