import type Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { KtapPartnerClient } from "@/lib/ktap/client";
import { activeCard } from "@/lib/funding/server";
import { matches, confirmed } from "@/lib/funding/rules";
import {
  ensureUserWalletAssetRow,
  recordStablecoinLedgerEntry,
} from "@/lib/tatum/ledger";
import { resolveRuntimeTatumConfig } from "@/lib/tatum/client";
import { parseUnits6, type SafiAssetSymbol } from "@/lib/tatum/registry";
import { sendPushToUser } from "@/lib/push";

export interface SettleResult {
  state: string;
  credited: boolean;
}

/**
 * Atomically verifies a Stripe PaymentIntent and settles either the user's
 * Tatum Crypto Vault (USDC/USDT) or KTAP Visa card, logging all ledger and
 * transaction records. Safe against concurrent webhook + client confirmation.
 */
export async function settleStripePaymentIntent(params: {
  stripe: Stripe;
  live: boolean;
  intentId: string;
  expectedUserId?: string;
}): Promise<SettleResult> {
  const { stripe, live, intentId, expectedUserId } = params;
  const db = getSupabaseAdmin();
  const e = process.env;

  const { data: o } = await db
    .from("stripe_funding")
    .select("*")
    .match({ intent: intentId, live })
    .maybeSingle()
    .throwOnError();

  if (!o) return { state: "not_found", credited: false };
  if (expectedUserId && o.user_id !== expectedUserId) {
    return { state: "forbidden", credited: false };
  }
  if (o.state !== "pending") {
    return { state: o.state, credited: o.state === "credited" };
  }

  const p = await stripe.paymentIntents.retrieve(intentId, {
    expand: ["latest_charge.balance_transaction"],
  });
  const c = p.latest_charge;
  if (
    p.status !== "succeeded" ||
    !matches(o, p) ||
    !c ||
    typeof c === "string" ||
    !c.paid ||
    !c.captured ||
    c.disputed ||
    c.refunded ||
    c.amount_refunded !== 0 ||
    c.amount_captured !== o.gross
  ) {
    await db
      .from("stripe_funding")
      .update({ state: "review", updated_at: new Date().toISOString() })
      .match({ intent: intentId, state: "pending" })
      .throwOnError();
    return { state: "review", credited: false };
  }

  const b = c.balance_transaction;
  const fee =
    b && typeof b !== "string"
      ? { actual_fee: b.fee, fee_currency: b.currency }
      : {};

  // Only the winner of the conditional update can issue a load.
  const { data: claim } = await db
    .from("stripe_funding")
    .update({
      ...fee,
      charge: c.id,
      state: "loading",
      updated_at: new Date().toISOString(),
    })
    .match({ intent: intentId, state: "pending" })
    .select("id")
    .maybeSingle()
    .throwOnError();

  if (!claim) {
    const { data: latest } = await db
      .from("stripe_funding")
      .select("state")
      .match({ intent: intentId, live })
      .maybeSingle();
    const st = latest?.state || "loading";
    return { state: st, credited: st === "credited" };
  }

  let state = "review";
  try {
    if (o.card_id === "CRYPTO_VAULT") {
      const asset: SafiAssetSymbol =
        String(o.provider_card).toUpperCase() === "USDT" ? "USDT" : "USDC";
      const runtime = await resolveRuntimeTatumConfig();
      const env = live ? "mainnet" : runtime.env;
      const netAmount = Number((o.net / 100).toFixed(6));
      const row = await ensureUserWalletAssetRow(o.user_id, asset, env);
      const currentAvail = Number(row?.available_balance ?? 0);
      const nextAvail = Number((currentAvail + netAmount).toFixed(6));
      await db
        .from("wallet_assets")
        .update({
          available_balance: nextAvail,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
      await recordStablecoinLedgerEntry({
        userId: o.user_id,
        environment: env,
        asset,
        amountUnits6: parseUnits6(netAmount.toFixed(6)),
        debitAccount: `TREASURY_${asset}_OMNIBUS`,
        creditAccount: `USER_${o.user_id}_${asset}_AVAILABLE`,
        operationType: "DEPOSIT_CONFIRMED",
        idempotencyKey: `stripe_treasury_${o.id}`,
        auditMetadata: {
          source: "STRIPE",
          mode: live ? "live" : "test",
          paymentIntentId: intentId,
          grossCents: o.gross,
          netCents: o.net,
          feeCents: o.gross - o.net,
        },
      });
      await db.from("wallet_transactions").insert({
        user_id: o.user_id,
        environment: env,
        asset_symbol: asset,
        tx_type: "DEPOSIT",
        amount: netAmount,
        fee_amount: Number(((o.gross - o.net) / 100).toFixed(6)),
        status: "COMPLETED",
        reference_id: `stripe_${o.id}`,
        notes: `Stripe ${asset} purchase credited to Tatum Vault${live ? "" : " (Test)"}`,
      });
      await db.from("transactions").insert({
        user_id: o.user_id,
        title: `Buy ${asset} (Stripe)`,
        category: "CRYPTO_DEPOSIT",
        amount_usd: netAmount,
        fee_usd: Number(((o.gross - o.net) / 100).toFixed(2)),
        is_credit: true,
        status: "COMPLETED",
        reference_id: `stripe_${o.id}`,
      });
      const notifTitle = `${netAmount.toFixed(2)} ${asset} Added to Tatum Vault`;
      const notifBody = `Your Stripe purchase of ${netAmount.toFixed(2)} ${asset} is now available in your Tatum Vault.`;
      await db.from("notifications").insert({
        user_id: o.user_id,
        title: notifTitle,
        body: notifBody,
        type: "CRYPTO_DEPOSIT",
        is_read: false,
      });
      await sendPushToUser({
        userId: o.user_id,
        title: notifTitle,
        body: notifBody,
        type: "CRYPTO_DEPOSIT",
        route: "/transactions",
      });
      state = live ? "credited" : "test_paid";
    } else if (!live) {
      await db.from("transactions").insert({
        user_id: o.user_id,
        title: "Stripe Card Funding (Test)",
        category: "CARD_TOPUP",
        amount_usd: Number((o.net / 100).toFixed(2)),
        fee_usd: Number(((o.gross - o.net) / 100).toFixed(2)),
        is_credit: true,
        status: "COMPLETED",
        reference_id: `stripe_${o.id}`,
      });
      state = "test_paid";
    } else if (
      e.STRIPE_CARD_FUNDING_ENABLED === "true" &&
      e.STRIPE_KTAP_LIVE_ENABLED === "true" &&
      e.KTAP_ENV === "production" &&
      (await activeCard(o.user_id, o.card_id)) === o.provider_card
    ) {
      const ktap = await KtapPartnerClient.fromRuntimeConfig();
      const result = await ktap.topupCard(
        o.provider_card,
        o.net / 100,
        "stripe_" + o.id,
      );
      if (confirmed(o.provider_card, o.net, result)) {
        state = "credited";
        await db.from("transactions").insert({
          user_id: o.user_id,
          title: "Stripe Card Funding",
          category: "CARD_TOPUP",
          amount_usd: Number((o.net / 100).toFixed(2)),
          fee_usd: Number(((o.gross - o.net) / 100).toFixed(2)),
          is_credit: true,
          status: "COMPLETED",
          reference_id: `stripe_${o.id}`,
        });
        const cardTitle = `$${(o.net / 100).toFixed(2)} Added to SafiPay Visa`;
        const cardBody = "Your SafiPay Visa card funding has been credited.";
        await db.from("notifications").insert({
          user_id: o.user_id,
          title: cardTitle,
          body: cardBody,
          type: "CARD_TOPUP",
          is_read: false,
        });
        await sendPushToUser({
          userId: o.user_id,
          title: cardTitle,
          body: cardBody,
          type: "CARD_TOPUP",
          route: "/cards",
        });
      }
    }
  } catch (err) {
    console.error(
      "settleStripePaymentIntent error:",
      err instanceof Error ? err.message : String(err),
    );
    state = "review";
  }

  await db
    .from("stripe_funding")
    .update({ state, updated_at: new Date().toISOString() })
    .match({ intent: intentId, state: "loading" })
    .throwOnError();

  return {
    state,
    credited: state === "credited" || state === "test_paid",
  };
}

/**
 * Logs a failed or cancelled Stripe payment into `transactions` once, without
 * crediting any wallet or card balance.
 */
export async function recordFailedStripePaymentIntent(params: {
  live: boolean;
  intentId: string;
  cancelled: boolean;
  reason: string;
  expectedUserId?: string;
}): Promise<void> {
  const { live, intentId, cancelled, reason, expectedUserId } = params;
  const db = getSupabaseAdmin();
  const { data: failedOrder } = await db
    .from("stripe_funding")
    .select("*")
    .match({ intent: intentId, live })
    .maybeSingle();

  if (!failedOrder || failedOrder.state !== "pending") return;
  if (expectedUserId && failedOrder.user_id !== expectedUserId) return;

  const { data: claim } = await db
    .from("stripe_funding")
    .update({ state: "cancelled", updated_at: new Date().toISOString() })
    .match({ intent: intentId, state: "pending" })
    .select("id")
    .maybeSingle();

  if (!claim) return;

  const isCrypto = failedOrder.card_id === "CRYPTO_VAULT";
  await db.from("transactions").insert({
    user_id: failedOrder.user_id,
    title: isCrypto
      ? `Stripe ${failedOrder.provider_card} Purchase`
      : "Stripe Card Funding",
    category: isCrypto ? "CRYPTO_DEPOSIT" : "CARD_TOPUP",
    amount_usd: Number((failedOrder.gross / 100).toFixed(2)),
    fee_usd: Number(((failedOrder.gross - failedOrder.net) / 100).toFixed(2)),
    is_credit: false,
    status: cancelled ? "CANCELLED" : "DECLINED",
    decline_reason: reason.slice(0, 300),
    reference_id: `stripe_${failedOrder.id}`,
  });
}
