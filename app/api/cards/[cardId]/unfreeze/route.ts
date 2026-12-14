import { NextRequest, NextResponse } from "next/server";
import {
  ktapErrorToNextResponse,
  resolveCardActor,
  setCardFrozenState,
} from "@/lib/ktap/cards";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { cardId } = await context.params;
    const result = await setCardFrozenState(cardId, false, actor);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
