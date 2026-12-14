import { NextRequest, NextResponse } from "next/server";
import {
  closeCardPermanently,
  ktapErrorToNextResponse,
  resolveCardActor,
} from "@/lib/ktap/cards";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { cardId } = await context.params;
    const result = await closeCardPermanently(cardId, actor);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
