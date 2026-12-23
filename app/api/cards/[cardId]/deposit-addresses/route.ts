import { NextRequest, NextResponse } from "next/server";
import {
  getCardDirectDepositAddresses,
  ktapErrorToNextResponse,
  resolveCardActor,
} from "@/lib/ktap/cards";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { cardId } = await context.params;
    const data = await getCardDirectDepositAddresses(cardId, actor);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
