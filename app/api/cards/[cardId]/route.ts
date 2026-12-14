import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ktapErrorToNextResponse,
  resolveCardActor,
  resolveOwnedCard,
  syncCardFromProvider,
} from "@/lib/ktap/cards";
import { KtapPartnerClient } from "@/lib/ktap/client";
import { normalizeKtapUtcTimestamp } from "@/lib/ktap/transactions";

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
    const sync = request.nextUrl.searchParams.get("sync") === "true";
    const includeLimits = request.nextUrl.searchParams.get("limits") === "true";
    const includeTransactions = request.nextUrl.searchParams.get("transactions") === "true";

    const client = await KtapPartnerClient.fromRuntimeConfig();
    const owned = await resolveOwnedCard(cardId, actor);
    if (!owned) {
      return NextResponse.json({ error: "Card not found" }, { status: 404 });
    }

    const synced = sync && client.isConfigured()
      ? await syncCardFromProvider(cardId, actor, client)
      : {
          card: owned.row,
          balanceUsd: owned.row.card_balance_usd ?? null,
          balanceUnknown: owned.row.card_balance_usd == null,
        };

    let limits = null;
    if (includeLimits && client.isConfigured()) {
      limits = await client.getCardLimits(owned.ktapCardId).catch(() => null);
    }

    let providerTransactions: Array<Record<string, unknown>> | null = null;
    if (includeTransactions && client.isConfigured()) {
      const txPage = await client
        .getCardTransactions(owned.ktapCardId, { limit: 25, page: 1 })
        .catch(() => null);
      if (txPage) {
        providerTransactions = txPage.transactions.map((t) => ({
          ...t,
          occurred_at_utc: normalizeKtapUtcTimestamp(t.datetime),
        }));
      }
    }

    const supabase = getSupabaseAdmin();
    const [{ data: localTxs }, { data: challenges }] = await Promise.all([
      supabase
        .from("card_transactions")
        .select("*")
        .or(`card_id.eq.${owned.row.id},ktap_card_id.eq.${owned.ktapCardId}`)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("card_3ds_challenges")
        .select("*")
        .eq("ktap_card_id", owned.ktapCardId)
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

    return NextResponse.json(
      {
        ...synced,
        limits,
        providerTransactions,
        transactions: localTxs ?? [],
        challenges: challenges ?? [],
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
