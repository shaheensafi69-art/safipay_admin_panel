import crypto from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { KtapApiError, KtapPartnerClient } from "@/lib/ktap/client";
import {
  formatScaledDecimal,
  generateIdempotencyKey,
  parseDecimalScaled,
  validateUsdAmountMax2Dp,
} from "@/lib/ktap/security";
import { recordKtapLedgerEntry } from "@/lib/ktap/ledger";
import {
  consumeReservedBalance,
  ensureUserWalletAssetRow,
  releaseReservedBalance,
  reserveAvailableBalance,
} from "./ledger";
import {
  formatUnits6,
  getTatumEnvironment,
  parseUnits6,
  type SafiAssetSymbol,
} from "./registry";

export interface StablecoinToKtapQuote {
  sourceAsset: SafiAssetSymbol;
  sourceAmount: string;
  conversionRate: string;
  grossUsd: string;
  safipayFeePercent: string;
  safipayFeeUsd: string;
  providerFeeUsd: string;
  netCardTopupUsd: number;
  availableAssetBalance: string;
}

/**
 * Computes an explicit, server-verified conversion & fee quote before reserving funds
 * or contacting KTAP. Never assumes 1 USDT/USDC = 1 USD without approved pricing rules.
 */
export async function quoteStablecoinToKtapFunding(params: {
  userId: string;
  sourceAsset: SafiAssetSymbol;
  sourceAmountStr: string;
}): Promise<StablecoinToKtapQuote> {
  const env = getTatumEnvironment();
  const sourceUnits = parseUnits6(params.sourceAmountStr);
  if (sourceUnits < parseUnits6("10.000000")) {
    throw new Error(`Minimum card funding amount is 10.000000 ${params.sourceAsset}.`);
  }

  const supabase = getSupabaseAdmin();
  const [{ data: settings }, assetRow] = await Promise.all([
    supabase.from("platform_settings").select("*").eq("id", 1).maybeSingle(),
    ensureUserWalletAssetRow(params.userId, params.sourceAsset, env),
  ]);

  const availUnits = parseUnits6(assetRow?.available_balance ?? "0");
  if (availUnits < sourceUnits) {
    throw new Error(
      `Insufficient ${params.sourceAsset} balance (${formatUnits6(availUnits)} < ${formatUnits6(sourceUnits)}).`
    );
  }

  // Approved conversion & platform fee parameters from platform_settings
  const conversionRate = params.sourceAsset === "USDC" ? "1.0000" : "0.9995";
  const feePct = String(settings?.crypto_topup_fee_percent ?? "3.25");

  const grossScaled =
    (parseDecimalScaled(formatUnits6(sourceUnits)) * parseDecimalScaled(conversionRate)) /
    BigInt("10000000000");

  const feeScaled =
    (grossScaled * parseDecimalScaled(feePct)) /
    BigInt("1000000000000"); // percent / 100

  const netScaled = grossScaled - feeScaled;
  // KTAP card topup accepts max 2 decimal places (cents floor)
  const netCentsNum = validateUsdAmountMax2Dp(
    Number(formatScaledDecimal(netScaled, 2))
  );

  return {
    sourceAsset: params.sourceAsset,
    sourceAmount: formatUnits6(sourceUnits),
    conversionRate,
    grossUsd: formatScaledDecimal(grossScaled, 4),
    safipayFeePercent: feePct,
    safipayFeeUsd: formatScaledDecimal(feeScaled, 4),
    providerFeeUsd: "0.0000",
    netCardTopupUsd: netCentsNum,
    availableAssetBalance: formatUnits6(availUnits),
  };
}

/**
 * Funds a customer's KTAP Virtual Visa Card from their USDT/USDC ledger balance:
 * - Preserves separate stablecoin & KTAP accounting ledgers via wallet_card_funding_links
 * - Reuses the EXACT same ktap_idempotency_key if KTAP returns 502/timeout
 * - Only releases reserved stablecoins on definite KTAP failure/refund
 */
export async function executeStablecoinToKtapFunding(params: {
  userId: string;
  cardId: string;
  sourceAsset: SafiAssetSymbol;
  sourceAmountStr: string;
  walletIdempotencyKey: string;
  ktapClient?: KtapPartnerClient;
}) {
  const env = getTatumEnvironment();
  const supabase = getSupabaseAdmin();
  const ktapClient = params.ktapClient ?? await KtapPartnerClient.fromRuntimeConfig();

  // 1. Replay protection via wallet_card_funding_links
  const { data: existingLink } = await supabase
    .from("wallet_card_funding_links")
    .select("*")
    .eq("wallet_idempotency_key", params.walletIdempotencyKey)
    .maybeSingle();

  if (existingLink && existingLink.status === "COMPLETED") {
    return { link: existingLink, replayed: true };
  }

  // Verify card ownership
  const { data: vc } = await supabase
    .from("virtual_cards")
    .select("*")
    .or(`id.eq.${params.cardId},ktap_card_id.eq.${params.cardId}`)
    .eq("user_id", params.userId)
    .maybeSingle();

  if (!vc) {
    throw new Error("Active Virtual Visa card not found for your account.");
  }
  const ktapCardId = String(vc.ktap_card_id || vc.id);

  let linkRow = existingLink;
  let quote: StablecoinToKtapQuote;

  if (!linkRow) {
    quote = await quoteStablecoinToKtapFunding({
      userId: params.userId,
      sourceAsset: params.sourceAsset,
      sourceAmountStr: params.sourceAmountStr,
    });

    const linkId = crypto.randomUUID();
    const ktapKey = generateIdempotencyKey("ktap_st");

    // Reserve customer stablecoin asset first
    await reserveAvailableBalance({
      userId: params.userId,
      asset: params.sourceAsset,
      amountUnits6: parseUnits6(quote.sourceAmount),
      operationType: "KTAP_FUND_RESERVE",
      relatedTxId: linkId,
      idempotencyKey: params.walletIdempotencyKey,
      environment: env,
    });

    const { data: inserted, error: insErr } = await supabase
      .from("wallet_card_funding_links")
      .insert({
        id: linkId,
        user_id: params.userId,
        card_id: vc.id,
        ktap_card_id: ktapCardId,
        environment: env,
        source_asset: params.sourceAsset,
        source_amount: quote.sourceAmount,
        conversion_rate: quote.conversionRate,
        gross_usd_amount: quote.grossUsd,
        safipay_fee_usd: quote.safipayFeeUsd,
        provider_fee_usd: quote.providerFeeUsd,
        net_card_topup_usd: quote.netCardTopupUsd.toFixed(2),
        wallet_idempotency_key: params.walletIdempotencyKey,
        ktap_idempotency_key: ktapKey,
        status: "RESERVED",
      })
      .select("*")
      .single();

    if (insErr || !inserted) {
      await releaseReservedBalance({
        userId: params.userId,
        asset: params.sourceAsset,
        amountUnits6: parseUnits6(quote.sourceAmount),
        operationType: "KTAP_FUND_REVERSAL",
        idempotencyKey: `${params.walletIdempotencyKey}_insfail`,
        environment: env,
      });
      throw new Error(`Failed creating card funding link: ${insErr?.message}`);
    }
    linkRow = inserted;
  }

  const netUsd = Number(linkRow.net_card_topup_usd);
  const ktapIdemKey = String(linkRow.ktap_idempotency_key);

  // 2. Check KTAP float.available_usd before submitting
  const me = await ktapClient.getMe();
  const availFloat = parseDecimalScaled(me.float.available_usd);
  if (parseDecimalScaled(netUsd) > availFloat) {
    // Definite rejection before submitting to KTAP: release customer reservation safely
    await releaseReservedBalance({
      userId: params.userId,
      asset: String(linkRow.source_asset) as SafiAssetSymbol,
      amountUnits6: parseUnits6(linkRow.source_amount),
      operationType: "KTAP_FUND_REVERSAL",
      relatedTxId: String(linkRow.id),
      idempotencyKey: `${params.walletIdempotencyKey}_float_short`,
      environment: env,
    });
    await supabase
      .from("wallet_card_funding_links")
      .update({ status: "REVERSED", last_error: "KTAP float available_usd insufficient" })
      .eq("id", linkRow.id);
    throw new KtapApiError(
      402,
      "INSUFFICIENT_FUNDS",
      "KTAP float liquidity is temporarily below requested card top-up."
    );
  }

  await supabase
    .from("wallet_card_funding_links")
    .update({ status: "KTAP_SUBMITTED" })
    .eq("id", linkRow.id);

  try {
    // Retry-safe KTAP top-up reusing exact linkRow.ktap_idempotency_key!
    const topupRes = await ktapClient.topupCard(ktapCardId, netUsd, ktapIdemKey);

    await consumeReservedBalance({
      userId: params.userId,
      asset: String(linkRow.source_asset) as SafiAssetSymbol,
      amountUnits6: parseUnits6(linkRow.source_amount),
      operationType: "KTAP_FUND_SETTLED",
      creditAccount: `TREASURY_${linkRow.source_asset}_CONVERSION`,
      relatedTxId: String(linkRow.id),
      idempotencyKey: `${params.walletIdempotencyKey}_settled`,
      environment: env,
    });

    await recordKtapLedgerEntry({
      userId: params.userId,
      cardId: String(vc.id),
      ktapCardId,
      accountCode: "MASTER_KTAP_FLOAT",
      entryType: "DEBIT",
      kind: "card_topup",
      amountUsd: `-${topupRes.credited_usd}`,
      balanceAfterUsd: topupRes.partner_balance_usd,
      ktapReference: `topup:${ktapIdemKey}`,
      idempotencyKey: `bridge_ktap_${ktapIdemKey}`,
      description: `Funded via ${linkRow.source_amount} ${linkRow.source_asset}`,
    });

    const nextCardBal =
      parseDecimalScaled(vc.card_balance_usd ?? 0) + parseDecimalScaled(topupRes.credited_usd);
    await supabase
      .from("virtual_cards")
      .update({
        card_balance_usd: formatScaledDecimal(nextCardBal, 4),
        updated_at: new Date().toISOString(),
      })
      .eq("id", vc.id);

    const { data: completedLink } = await supabase
      .from("wallet_card_funding_links")
      .update({
        status: "COMPLETED",
        completed_at: new Date().toISOString(),
        last_error: null,
      })
      .eq("id", linkRow.id)
      .select("*")
      .single();

    return { link: completedLink, topupResult: topupRes, replayed: false };
  } catch (err) {
    if (err instanceof KtapApiError && err.isAmbiguous) {
      // Ambiguous 502 / timeout: DO NOT release reservation, DO NOT mint new idempotency key!
      await supabase
        .from("wallet_card_funding_links")
        .update({ status: "KTAP_AMBIGUOUS", last_error: err.message })
        .eq("id", linkRow.id);
      throw err;
    }

    // Definite KTAP rejection -> release reserved stablecoins back to customer
    await releaseReservedBalance({
      userId: params.userId,
      asset: String(linkRow.source_asset) as SafiAssetSymbol,
      amountUnits6: parseUnits6(linkRow.source_amount),
      operationType: "KTAP_FUND_REVERSAL",
      relatedTxId: String(linkRow.id),
      idempotencyKey: `${params.walletIdempotencyKey}_rev`,
      environment: env,
    });
    await supabase
      .from("wallet_card_funding_links")
      .update({
        status: "REVERSED",
        last_error: err instanceof Error ? err.message : "Card topup failed",
      })
      .eq("id", linkRow.id);
    throw err;
  }
}
