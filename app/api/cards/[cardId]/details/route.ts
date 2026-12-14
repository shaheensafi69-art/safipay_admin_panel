import { NextRequest, NextResponse } from "next/server";
import {
  ktapErrorToNextResponse,
  mintCardDetailsAccess,
  resolveCardActor,
} from "@/lib/ktap/cards";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { cardId } = await context.params;
    const modeParam = (request.nextUrl.searchParams.get("mode") || "token").toLowerCase();
    const mode = modeParam === "iframe" ? "iframe" : "token";
    const result = await mintCardDetailsAccess(cardId, mode, actor);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ cardId: string }> }
) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { cardId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { mode?: string };
    const mode = body.mode === "iframe" ? "iframe" : "token";
    const result = await mintCardDetailsAccess(cardId, mode, actor);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
