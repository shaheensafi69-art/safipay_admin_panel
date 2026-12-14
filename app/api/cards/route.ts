import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  issueVirtualCard,
  ktapErrorToNextResponse,
  resolveCardActor,
} from "@/lib/ktap/cards";

export async function GET(request: NextRequest) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = getSupabaseAdmin();
    const targetUserId =
      actor.type === "USER"
        ? actor.userId!
        : request.nextUrl.searchParams.get("userId") || undefined;

    let vcQuery = supabase
      .from("virtual_cards")
      .select("*")
      .order("issued_at", { ascending: false });
    let cardsQuery = supabase
      .from("cards")
      .select("*")
      .order("created_at", { ascending: false });
    let tdsQuery = supabase
      .from("card_3ds_challenges")
      .select("*")
      .eq("decision", "PENDING")
      .order("created_at", { ascending: false });

    if (targetUserId) {
      vcQuery = vcQuery.eq("user_id", targetUserId);
      cardsQuery = cardsQuery.eq("user_id", targetUserId);
      tdsQuery = tdsQuery.eq("user_id", targetUserId);
    }

    const [{ data: vcRows }, { data: cardRows }, { data: pending3ds }] = await Promise.all([
      vcQuery,
      cardsQuery,
      tdsQuery,
    ]);

    return NextResponse.json(
      {
        virtualCards: vcRows ?? [],
        cards: cardRows ?? [],
        pending3dsChallenges: pending3ds ?? [],
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const userId = actor.type === "USER" ? actor.userId! : String(body.userId || "");
    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    const headerKey = request.headers.get("Idempotency-Key") || undefined;
    const result = await issueVirtualCard({
      userId,
      cardHolderName: String(body.card_holder_name || body.cardHolderName || ""),
      phoneCountryCode: Number(body.phone_country_code ?? body.phoneCountryCode ?? 0),
      phone: String(body.phone || ""),
      email: String(body.email || ""),
      accepted60DayPolicy: Boolean(body.accepted60DayPolicy ?? body.accepted_60day_policy),
      initialTopUpUsd:
        body.initialLoadUsd != null ? Number(body.initialLoadUsd) : undefined,
      idempotencyKey:
        headerKey ||
        (body.idempotencyKey ? String(body.idempotencyKey) : undefined),
      topupIdempotencyKey: body.topupIdempotencyKey
        ? String(body.topupIdempotencyKey)
        : undefined,
    });

    return NextResponse.json(result, {
      status: result.replayed ? 200 : 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
