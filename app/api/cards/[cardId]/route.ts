import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ktapErrorToNextResponse,
  resolveCardActor,
  resolveOwnedCard,
  syncCardFromProvider,
} from "@/lib/ktap/cards";
import { KtapPartnerClient } from "@/lib/ktap/client";
import {
  normalizeKtapUtcTimestamp,
  normalizeWebhookCardTransaction,
} from "@/lib/ktap/transactions";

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

    const supabase = getSupabaseAdmin();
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

        // Persist missing provider card transactions (including direct deposits) into `card_transactions`
        if (owned.table === "virtual_cards" && owned.row.user_id) {
          for (const rawTx of txPage.transactions) {
            const txId = String(rawTx.transaction_id || rawTx.id || "").trim();
            if (!txId) continue;
            const norm = normalizeWebhookCardTransaction(
              String(rawTx.event || rawTx.type || "card.transaction"),
              { ...rawTx, card_id: owned.ktapCardId, partner_ref: owned.row.user_id }
            );
            const rawKind = String(rawTx.type || rawTx.event || "").toLowerCase();
            const isDirectDeposit =
              rawKind.includes("deposit") || rawKind.includes("topup") || rawKind === "credit";
            await supabase.from("card_transactions").upsert(
              {
                card_id: owned.row.id,
                ktap_card_id: owned.ktapCardId,
                user_id: owned.row.user_id,
                partner_ref: owned.row.user_id,
                ktap_tx_id: norm.ktapTxId || txId,
                tx_type: isDirectDeposit ? "DEPOSIT" : norm.txType,
                merchant_name: isDirectDeposit && (!rawTx.merchant && !rawTx.merchant_name)
                  ? `Direct Crypto Deposit (${String(rawTx.token || rawTx.original_currency || "USD").toUpperCase()})`
                  : norm.merchantName,
                mcc: norm.mcc,
                mcc_category: norm.mccCategory,
                merchant_country: norm.merchantCountry,
                billing_amount_usd: norm.billingAmountUsd,
                original_amount: norm.originalAmount,
                original_currency: norm.originalCurrency,
                provider_fee_usd: norm.providerFeeUsd,
                client_fee_usd: norm.clientFeeUsd,
                safipay_fee_usd: norm.providerFeeUsd,
                fee_breakdown: norm.feeBreakdown,
                status: isDirectDeposit ? "SETTLED" : norm.status,
                is_pending: isDirectDeposit ? false : norm.isPending,
                occurred_at: normalizeKtapUtcTimestamp(rawTx.occurred_at || rawTx.datetime),
              },
              { onConflict: "ktap_tx_id", ignoreDuplicates: true }
            );
          }
        }
      }
    }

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
