import crypto from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { TatumGatewayClient } from "./client";
import {
  consumeReservedBalance,
  ensureUserWalletAssetRow,
  recordStablecoinLedgerEntry,
  releaseReservedBalance,
  reserveAvailableBalance,
} from "./ledger";
import {
  formatUnits6,
  getRouteConfig,
  getTatumEnvironment,
  parseUnits6,
  type SafiAssetSymbol,
  type SafiCryptoEnv,
  validateNetworkAddress,
} from "./registry";
import { redactTatumSecrets } from "./security";

export interface WithdrawalQuote {
  environment: SafiCryptoEnv;
  asset: SafiAssetSymbol;
  networkKey: "TRON" | "POLYGON";
  networkDisplayName: string;
  tokenContract: string;
  requestedAmount: string;
  customerFee: string;
  estimatedNetworkGas: string;
  totalDebit: string;
  netReceived: string;
  requiresManualReview: boolean;
  availableBalance: string;
}

export async function quoteStablecoinWithdrawal(params: {
  userId: string;
  asset: SafiAssetSymbol;
  destinationAddress: string;
  amountStr: string;
  env?: SafiCryptoEnv;
}): Promise<WithdrawalQuote> {
  const env = params.env ?? getTatumEnvironment();
  const cfg = getRouteConfig(params.asset, env);

  if (!validateNetworkAddress(cfg.networkKey, params.destinationAddress)) {
    throw new Error(
      `Invalid ${cfg.networkDisplayName} recipient address format.`
    );
  }

  const reqUnits = parseUnits6(params.amountStr);
  if (reqUnits < cfg.minWithdrawalUnits) {
    throw new Error(
      `Minimum ${params.asset} withdrawal on ${cfg.networkDisplayName} is ${formatUnits6(cfg.minWithdrawalUnits)} ${params.asset}.`
    );
  }
  if (reqUnits > cfg.maxSingleWithdrawalUnits) {
    throw new Error(
      `Single withdrawal limit is ${formatUnits6(cfg.maxSingleWithdrawalUnits)} ${params.asset}.`
    );
  }

  const supabase = getSupabaseAdmin();
  const [{ data: netCfg }, { data: tokCfg }, assetRow, { data: whitelist }] =
    await Promise.all([
      supabase
        .from("wallet_network_config")
        .select("*")
        .eq("environment", env)
        .eq("network_key", cfg.networkKey)
        .maybeSingle(),
      supabase
        .from("wallet_token_registry")
        .select("*")
        .eq("environment", env)
        .eq("asset_symbol", params.asset)
        .eq("network_key", cfg.networkKey)
        .maybeSingle(),
      ensureUserWalletAssetRow(params.userId, params.asset, env),
      supabase
        .from("wallet_address_whitelist")
        .select("*")
        .eq("user_id", params.userId)
        .eq("network_key", cfg.networkKey)
        .ilike("address", params.destinationAddress.trim())
        .maybeSingle(),
    ]);

  if (netCfg && netCfg.withdrawals_enabled === false) {
    throw new Error(`Withdrawals are paused for ${cfg.networkDisplayName}.`);
  }
  if (tokCfg && tokCfg.withdrawal_enabled === false) {
    throw new Error(`${params.asset} withdrawals are currently disabled.`);
  }

  const feeUnits = tokCfg?.fixed_withdrawal_fee
    ? parseUnits6(tokCfg.fixed_withdrawal_fee)
    : cfg.fixedWithdrawalFeeUnits;

  const totalDebitUnits = reqUnits + feeUnits;
  const availUnits = parseUnits6(assetRow?.available_balance ?? "0");
  if (availUnits < totalDebitUnits) {
    throw new Error(
      `Insufficient available ${params.asset}. Need ${formatUnits6(totalDebitUnits)} ${params.asset} (amount + fee), available: ${formatUnits6(availUnits)}.`
    );
  }

  // Flag high-value or new un-cooled destinations for manual review
  const highValueThreshold = parseUnits6("1000.000000");
  const coolingUnexpired =
    whitelist &&
    whitelist.cooling_off_until &&
    new Date(String(whitelist.cooling_off_until)).getTime() > Date.now();
  const requiresManualReview = reqUnits >= highValueThreshold || Boolean(coolingUnexpired);

  return {
    environment: env,
    asset: params.asset,
    networkKey: cfg.networkKey,
    networkDisplayName: cfg.networkDisplayName,
    tokenContract: cfg.contractAddress,
    requestedAmount: formatUnits6(reqUnits),
    customerFee: formatUnits6(feeUnits),
    estimatedNetworkGas: cfg.networkKey === "TRON" ? "15.000000 TRX" : "0.020000 POL",
    totalDebit: formatUnits6(totalDebitUnits),
    netReceived: formatUnits6(reqUnits),
    requiresManualReview,
    availableBalance: formatUnits6(availUnits),
  };
}

/**
 * Initiates a withdrawal safely:
 * 1) Checks idempotency_key (never creates duplicate withdrawal on retry)
 * 2) Validates limits, velocity, and destination format
 * 3) Reserves totalDebit from Available -> Reserved atomically
 * 4) Places in UNDER_REVIEW or RESERVED/SIGNING & broadcasts via Tatum MPC (when not mainnet-locked)
 */
export async function requestStablecoinWithdrawal(params: {
  userId: string;
  asset: SafiAssetSymbol;
  destinationAddress: string;
  amountStr: string;
  idempotencyKey: string;
  autoBroadcast?: boolean;
  client?: TatumGatewayClient;
}) {
  const env = params.client?.getEnvironment() ?? getTatumEnvironment();
  const supabase = getSupabaseAdmin();

  const { data: existing } = await supabase
    .from("wallet_withdrawals")
    .select("*")
    .eq("idempotency_key", params.idempotencyKey)
    .maybeSingle();

  if (existing) {
    return { withdrawal: existing, replayed: true };
  }

  const quote = await quoteStablecoinWithdrawal({
    userId: params.userId,
    asset: params.asset,
    destinationAddress: params.destinationAddress,
    amountStr: params.amountStr,
    env,
  });

  // Daily velocity limit check
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recent } = await supabase
    .from("wallet_withdrawals")
    .select("requested_amount")
    .eq("user_id", params.userId)
    .eq("asset_symbol", params.asset)
    .eq("environment", env)
    .gte("created_at", since24h)
    .not("status", "in", '("FAILED","REJECTED","CANCELLED","REFUNDED")');

  const cfg = getRouteConfig(params.asset, env);
  let dailySum = parseUnits6(quote.requestedAmount);
  for (const r of recent ?? []) {
    dailySum += parseUnits6(r.requested_amount);
  }
  if (dailySum > cfg.dailyWithdrawalLimitUnits) {
    throw new Error(
      `24-hour ${params.asset} withdrawal limit (${formatUnits6(cfg.dailyWithdrawalLimitUnits)}) exceeded.`
    );
  }

  const { data: srcAddr } = await supabase
    .from("wallet_deposit_addresses")
    .select("address")
    .eq("user_id", params.userId)
    .eq("environment", env)
    .eq("network_key", cfg.networkKey)
    .maybeSingle();

  const totalDebitUnits = parseUnits6(quote.totalDebit);
  const withdrawalId = crypto.randomUUID();

  // Reserve funds BEFORE recording withdrawal execution
  await reserveAvailableBalance({
    userId: params.userId,
    asset: params.asset,
    amountUnits6: totalDebitUnits,
    operationType: "WITHDRAWAL_RESERVE",
    relatedTxId: withdrawalId,
    idempotencyKey: params.idempotencyKey,
    environment: env,
  });

  const initialStatus = quote.requiresManualReview ? "UNDER_REVIEW" : "RESERVED";

  const { data: created, error: insErr } = await supabase
    .from("wallet_withdrawals")
    .insert({
      id: withdrawalId,
      user_id: params.userId,
      environment: env,
      asset_symbol: params.asset,
      network_key: cfg.networkKey,
      token_contract: cfg.contractAddress,
      source_address: srcAddr?.address ?? null,
      destination_address: params.destinationAddress.trim(),
      requested_amount: quote.requestedAmount,
      customer_fee: quote.customerFee,
      total_debit: quote.totalDebit,
      net_sent: quote.netReceived,
      idempotency_key: params.idempotencyKey,
      requires_manual_review: quote.requiresManualReview,
      status: initialStatus,
    })
    .select("*")
    .single();

  if (insErr || !created) {
    await releaseReservedBalance({
      userId: params.userId,
      asset: params.asset,
      amountUnits6: totalDebitUnits,
      operationType: "WITHDRAWAL_RELEASE",
      relatedTxId: withdrawalId,
      idempotencyKey: `${params.idempotencyKey}_rollback`,
      environment: env,
    });
    throw new Error(`Failed storing withdrawal request: ${insErr?.message}`);
  }

  await supabase.from("wallet_transactions").insert({
    user_id: params.userId,
    environment: env,
    tx_category: "WITHDRAWAL",
    asset_symbol: params.asset,
    network_key: cfg.networkKey,
    amount: quote.requestedAmount,
    fee_amount: quote.customerFee,
    recipient_address: params.destinationAddress.trim(),
    sender_address: srcAddr?.address ?? null,
    status: initialStatus,
    related_record_id: withdrawalId,
    idempotency_key: `tx_wd:${params.idempotencyKey}`,
  });

  if (quote.requiresManualReview) {
    await supabase.from("wallet_risk_reviews").insert({
      user_id: params.userId,
      entity_type: "WITHDRAWAL",
      entity_id: withdrawalId,
      risk_level: "MEDIUM",
      reason: `Withdrawal of ${quote.requestedAmount} ${params.asset} requires admin review.`,
    });
    return { withdrawal: created, replayed: false };
  }

  if (params.autoBroadcast) {
    return executeReservedWithdrawal(withdrawalId, params.client);
  }

  return { withdrawal: created, replayed: false };
}

/**
 * Signs & broadcasts an APPROVED or RESERVED withdrawal via Tatum MPC.
 * Never releases reserved funds if an API timeout occurs (leaves status in SIGNING for reconciliation).
 */
export async function executeReservedWithdrawal(
  withdrawalId: string,
  client?: TatumGatewayClient
) {
  client ??= await TatumGatewayClient.fromRuntimeConfig();
  const supabase = getSupabaseAdmin();
  const { data: wd } = await supabase
    .from("wallet_withdrawals")
    .select("*")
    .eq("id", withdrawalId)
    .single();

  if (!wd) throw new Error("Withdrawal not found");
  if (!["APPROVED", "RESERVED"].includes(String(wd.status))) {
    throw new Error(`Withdrawal in status ${wd.status} cannot be broadcast.`);
  }

  const env = String(wd.environment) as SafiCryptoEnv;
  const network = String(wd.network_key) as "TRON" | "POLYGON";
  const cfg = getRouteConfig(String(wd.asset_symbol) as SafiAssetSymbol, env);

  await supabase
    .from("wallet_withdrawals")
    .update({ status: "SIGNING", updated_at: new Date().toISOString() })
    .eq("id", withdrawalId);

  try {
    const sent = await client.signAndSendStablecoin({
      userId: String(wd.user_id),
      network,
      toAddress: String(wd.destination_address),
      humanAmount6dp: String(wd.net_sent),
    });

    await supabase
      .from("wallet_withdrawals")
      .update({
        status: "BROADCAST",
        tx_hash: sent.txHash,
        broadcast_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", withdrawalId);

    const netUnits = parseUnits6(wd.net_sent);
    const feeUnits = parseUnits6(wd.customer_fee);

    await consumeReservedBalance({
      userId: String(wd.user_id),
      asset: String(wd.asset_symbol) as SafiAssetSymbol,
      amountUnits6: netUnits,
      operationType: "WITHDRAWAL_SETTLED",
      creditAccount: `TREASURY_${wd.asset_symbol}_OMNIBUS`,
      relatedTxId: withdrawalId,
      txHash: sent.txHash,
      idempotencyKey: `${wd.idempotency_key}:net`,
      environment: env,
    });

    if (feeUnits > BigInt(0)) {
      await consumeReservedBalance({
        userId: String(wd.user_id),
        asset: String(wd.asset_symbol) as SafiAssetSymbol,
        amountUnits6: feeUnits,
        operationType: "WITHDRAWAL_SETTLED",
        creditAccount: `REVENUE_WITHDRAWAL_FEES_${wd.asset_symbol}`,
        relatedTxId: withdrawalId,
        txHash: sent.txHash,
        idempotencyKey: `${wd.idempotency_key}:fee`,
        environment: env,
      });
    }

    await recordStablecoinLedgerEntry({
      userId: String(wd.user_id),
      environment: env,
      asset: String(wd.asset_symbol) as SafiAssetSymbol,
      amountUnits6: parseUnits6(wd.total_debit),
      debitAccount: `TREASURY_${wd.asset_symbol}_OUTFLOW`,
      creditAccount: "BLOCKCHAIN_EXTERNAL_RECIPIENT",
      operationType: "WITHDRAWAL_SETTLED",
      relatedTxId: withdrawalId,
      blockchainTxHash: sent.txHash,
      idempotencyKey: `wd_out:${wd.idempotency_key}`,
    });

    await supabase
      .from("wallet_withdrawals")
      .update({
        status: "COMPLETED",
        completed_at: new Date().toISOString(),
      })
      .eq("id", withdrawalId);

    await supabase
      .from("wallet_transactions")
      .update({
        tx_hash: sent.txHash,
        status: "COMPLETED",
        explorer_url: `${cfg.explorerTxBaseUrl}${sent.txHash}`,
      })
      .eq("related_record_id", withdrawalId);

    return { withdrawalId, status: "COMPLETED", txHash: sent.txHash };
  } catch (err) {
    const msg = redactTatumSecrets(err instanceof Error ? err.message : "Broadcast error");
    const isAmbiguousTimeout =
      msg.toLowerCase().includes("timeout") || msg.toLowerCase().includes("econn");

    // CRITICAL: Do NOT release reserved funds if timeout outcome is unknown!
    await supabase
      .from("wallet_withdrawals")
      .update({
        status: isAmbiguousTimeout ? "SIGNING" : "FAILED",
        last_error: msg,
        updated_at: new Date().toISOString(),
      })
      .eq("id", withdrawalId);

    if (!isAmbiguousTimeout) {
      await releaseReservedBalance({
        userId: String(wd.user_id),
        asset: String(wd.asset_symbol) as SafiAssetSymbol,
        amountUnits6: parseUnits6(wd.total_debit),
        operationType: "WITHDRAWAL_RELEASE",
        relatedTxId: withdrawalId,
        idempotencyKey: `${wd.idempotency_key}:fail_release`,
        environment: env,
      });
    }
    throw new Error(msg);
  }
}

export async function rejectAndRefundWithdrawal(
  withdrawalId: string,
  adminId: string,
  reason: string
) {
  const supabase = getSupabaseAdmin();
  const { data: wd } = await supabase
    .from("wallet_withdrawals")
    .select("*")
    .eq("id", withdrawalId)
    .single();
  if (!wd) throw new Error("Withdrawal not found");
  if (!["REQUESTED", "UNDER_REVIEW", "APPROVED", "RESERVED"].includes(String(wd.status))) {
    throw new Error(`Cannot reject withdrawal in status ${wd.status}.`);
  }

  await releaseReservedBalance({
    userId: String(wd.user_id),
    asset: String(wd.asset_symbol) as SafiAssetSymbol,
    amountUnits6: parseUnits6(wd.total_debit),
    operationType: "WITHDRAWAL_RELEASE",
    relatedTxId: withdrawalId,
    idempotencyKey: `${wd.idempotency_key}:admin_reject`,
    environment: String(wd.environment) as SafiCryptoEnv,
  });

  await supabase
    .from("wallet_withdrawals")
    .update({
      status: "REJECTED",
      reviewed_by: adminId,
      review_notes: reason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", withdrawalId);

  return { ok: true, status: "REJECTED" };
}
