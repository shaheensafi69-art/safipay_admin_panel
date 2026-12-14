import crypto from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  formatUnits6,
  getRouteConfig,
  getTatumEnvironment,
  parseUnits6,
  type SafiAssetSymbol,
  type SafiCryptoEnv,
} from "./registry";

export async function ensureUserWalletAssetRow(
  userId: string,
  asset: SafiAssetSymbol,
  env: SafiCryptoEnv = getTatumEnvironment()
) {
  const supabase = getSupabaseAdmin();
  const cfg = getRouteConfig(asset, env);
  const { data } = await supabase
    .from("wallet_assets")
    .upsert(
      {
        user_id: userId,
        environment: env,
        asset_symbol: asset,
        network_key: cfg.networkKey,
      },
      { onConflict: "user_id,environment,asset_symbol", ignoreDuplicates: true }
    )
    .select("*")
    .maybeSingle();

  if (data) return data;
  const { data: fetched } = await supabase
    .from("wallet_assets")
    .select("*")
    .eq("user_id", userId)
    .eq("environment", env)
    .eq("asset_symbol", asset)
    .single();
  return fetched;
}

export async function recordStablecoinLedgerEntry(params: {
  operationId?: string;
  userId?: string | null;
  environment?: SafiCryptoEnv;
  asset: SafiAssetSymbol | "USD" | "TRX" | "POL";
  amountUnits6: bigint;
  debitAccount: string;
  creditAccount: string;
  operationType:
    | "DEPOSIT_DETECTED"
    | "DEPOSIT_CONFIRMED"
    | "DEPOSIT_REORG_REVERSAL"
    | "WITHDRAWAL_RESERVE"
    | "WITHDRAWAL_RELEASE"
    | "WITHDRAWAL_SETTLED"
    | "WITHDRAWAL_FEE"
    | "INTERNAL_TRANSFER"
    | "SWEEP_TO_TREASURY"
    | "GAS_FUNDING"
    | "KTAP_FUND_RESERVE"
    | "KTAP_FUND_SETTLED"
    | "KTAP_FUND_REVERSAL"
    | "ADMIN_ADJUSTMENT";
  relatedTxId?: string | null;
  blockchainTxHash?: string | null;
  idempotencyKey: string;
  auditMetadata?: Record<string, unknown>;
}): Promise<{ inserted: boolean }> {
  if (params.amountUnits6 <= BigInt(0)) {
    throw new Error("Ledger amount must be strictly positive.");
  }
  const supabase = getSupabaseAdmin();
  const env = params.environment ?? getTatumEnvironment();
  const { error } = await supabase.from("wallet_ledger_entries").insert({
    operation_id: params.operationId ?? crypto.randomUUID(),
    user_id: params.userId ?? null,
    environment: env,
    asset_symbol: params.asset,
    amount: formatUnits6(params.amountUnits6),
    debit_account: params.debitAccount,
    credit_account: params.creditAccount,
    operation_type: params.operationType,
    related_tx_id: params.relatedTxId ?? null,
    blockchain_tx_hash: params.blockchainTxHash ?? null,
    idempotency_key: params.idempotencyKey,
    status: "POSTED",
    audit_metadata: params.auditMetadata ?? {},
  });

  if (error) {
    if (error.code === "23505" || error.message.toLowerCase().includes("duplicate")) {
      return { inserted: false };
    }
    throw new Error(`Stablecoin ledger insert error: ${error.message}`);
  }
  return { inserted: true };
}

/**
 * Transitions deposit from Pending -> Available balance atomically via idempotent ledger entry.
 */
export async function applyPendingDepositToLedger(params: {
  userId: string;
  asset: SafiAssetSymbol;
  amountUnits6: bigint;
  depositId: string;
  txHash: string;
  environment?: SafiCryptoEnv;
}) {
  const env = params.environment ?? getTatumEnvironment();
  const res = await recordStablecoinLedgerEntry({
    userId: params.userId,
    environment: env,
    asset: params.asset,
    amountUnits6: params.amountUnits6,
    debitAccount: `${params.asset}_BLOCKCHAIN_INFLOW`,
    creditAccount: `CUSTOMER_${params.asset}_PENDING`,
    operationType: "DEPOSIT_DETECTED",
    relatedTxId: params.depositId,
    blockchainTxHash: params.txHash,
    idempotencyKey: `dep_pending:${env}:${params.txHash}:${params.depositId}`,
  });
  if (!res.inserted) return { applied: false };

  const row = await ensureUserWalletAssetRow(params.userId, params.asset, env);
  const curPend = parseUnits6(row?.pending_balance ?? "0");
  const supabase = getSupabaseAdmin();
  await supabase
    .from("wallet_assets")
    .update({
      pending_balance: formatUnits6(curPend + params.amountUnits6),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", params.userId)
    .eq("environment", env)
    .eq("asset_symbol", params.asset);

  return { applied: true };
}

export async function promoteDepositToAvailable(params: {
  userId: string;
  asset: SafiAssetSymbol;
  amountUnits6: bigint;
  depositId: string;
  txHash: string;
  wasPending: boolean;
  environment?: SafiCryptoEnv;
}) {
  const env = params.environment ?? getTatumEnvironment();
  const supabase = getSupabaseAdmin();

  // Compute exact 6-decimal deposit commission from live platform_settings
  const { data: settings } = await supabase
    .from("platform_settings")
    .select("crypto_topup_fee_percent, deposit_fee_fixed_usd")
    .eq("id", 1)
    .maybeSingle();

  const pct = Number(settings?.crypto_topup_fee_percent ?? 0);
  const fixedUsd = Number(settings?.deposit_fee_fixed_usd ?? 0);
  const feeBps = pct > 0 ? BigInt(Math.round(pct * 100)) : BigInt(0);
  const pctFeeUnits = (params.amountUnits6 * feeBps) / BigInt(10_000);
  const fixedUnits = fixedUsd > 0 ? parseUnits6(fixedUsd.toFixed(6)) : BigInt(0);
  let feeUnits6 = pctFeeUnits + fixedUnits;
  if (feeUnits6 >= params.amountUnits6) {
    feeUnits6 = BigInt(0);
  }
  const netCreditedUnits6 = params.amountUnits6 - feeUnits6;
  const sourceAccount = params.wasPending
    ? `CUSTOMER_${params.asset}_PENDING`
    : `${params.asset}_BLOCKCHAIN_INFLOW`;

  const res = await recordStablecoinLedgerEntry({
    userId: params.userId,
    environment: env,
    asset: params.asset,
    amountUnits6: netCreditedUnits6,
    debitAccount: sourceAccount,
    creditAccount: `CUSTOMER_${params.asset}_AVAILABLE`,
    operationType: "DEPOSIT_CONFIRMED",
    relatedTxId: params.depositId,
    blockchainTxHash: params.txHash,
    idempotencyKey: `dep_confirm:${env}:${params.txHash}:${params.depositId}`,
    auditMetadata: { grossAmount: formatUnits6(params.amountUnits6), feeAmount: formatUnits6(feeUnits6) },
  });
  if (!res.inserted) {
    return { credited: false, netCreditedUnits6, feeUnits6 };
  }

  if (feeUnits6 > BigInt(0)) {
    const netKey = params.asset === "USDT" ? "TRON" : "POLYGON";
    await Promise.all([
      recordStablecoinLedgerEntry({
        userId: params.userId,
        environment: env,
        asset: params.asset,
        amountUnits6: feeUnits6,
        debitAccount: sourceAccount,
        creditAccount: `SYSTEM_REVENUE_${params.asset}_DEPOSIT`,
        operationType: "DEPOSIT_CONFIRMED",
        relatedTxId: params.depositId,
        blockchainTxHash: params.txHash,
        idempotencyKey: `dep_fee:${env}:${params.txHash}:${params.depositId}`,
        auditMetadata: { entryKind: "DEPOSIT_FEE" },
      }),
      supabase.from("wallet_fee_records").insert({
        user_id: params.userId,
        operation_type: "DEPOSIT_FEE",
        asset_symbol: params.asset,
        network_key: netKey,
        customer_fee: formatUnits6(feeUnits6),
        network_gas_fee: "0.000000",
        related_tx_id: params.depositId,
      }),
    ]);
  }

  const row = await ensureUserWalletAssetRow(params.userId, params.asset, env);
  const curAvail = parseUnits6(row?.available_balance ?? "0");
  const curPend = parseUnits6(row?.pending_balance ?? "0");
  const nextPend = params.wasPending
    ? curPend >= params.amountUnits6
      ? curPend - params.amountUnits6
      : BigInt(0)
    : curPend;
  const nextAvail = curAvail + netCreditedUnits6;

  await supabase
    .from("wallet_assets")
    .update({
      available_balance: formatUnits6(nextAvail),
      pending_balance: formatUnits6(nextPend),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", params.userId)
    .eq("environment", env)
    .eq("asset_symbol", params.asset);

  // Sync summary columns on user_wallets without deleting USD balances
  await supabase
    .from("user_wallets")
    .update(
      params.asset === "USDT"
        ? { usdt_available: formatUnits6(nextAvail) }
        : { usdc_available: formatUnits6(nextAvail) }
    )
    .eq("user_id", params.userId);

  return { credited: true, netCreditedUnits6, feeUnits6 };
}

export async function reverseReorgDeposit(params: {
  userId: string;
  asset: SafiAssetSymbol;
  amountUnits6: bigint;
  depositId: string;
  txHash: string;
  fromBucket: "PENDING" | "AVAILABLE";
  environment?: SafiCryptoEnv;
}) {
  const env = params.environment ?? getTatumEnvironment();
  const res = await recordStablecoinLedgerEntry({
    userId: params.userId,
    environment: env,
    asset: params.asset,
    amountUnits6: params.amountUnits6,
    debitAccount:
      params.fromBucket === "PENDING"
        ? `CUSTOMER_${params.asset}_PENDING`
        : `CUSTOMER_${params.asset}_AVAILABLE`,
    creditAccount: `${params.asset}_REORG_REVERSAL`,
    operationType: "DEPOSIT_REORG_REVERSAL",
    relatedTxId: params.depositId,
    blockchainTxHash: params.txHash,
    idempotencyKey: `dep_reorg:${env}:${params.txHash}:${params.depositId}`,
  });
  if (!res.inserted) return { reversed: false };

  const row = await ensureUserWalletAssetRow(params.userId, params.asset, env);
  const curAvail = parseUnits6(row?.available_balance ?? "0");
  const curPend = parseUnits6(row?.pending_balance ?? "0");
  const supabase = getSupabaseAdmin();
  await supabase
    .from("wallet_assets")
    .update({
      available_balance:
        params.fromBucket === "AVAILABLE"
          ? formatUnits6(curAvail >= params.amountUnits6 ? curAvail - params.amountUnits6 : BigInt(0))
          : formatUnits6(curAvail),
      pending_balance:
        params.fromBucket === "PENDING"
          ? formatUnits6(curPend >= params.amountUnits6 ? curPend - params.amountUnits6 : BigInt(0))
          : formatUnits6(curPend),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", params.userId)
    .eq("environment", env)
    .eq("asset_symbol", params.asset);

  return { reversed: true };
}

export async function reserveAvailableBalance(params: {
  userId: string;
  asset: SafiAssetSymbol;
  amountUnits6: bigint;
  operationType: "WITHDRAWAL_RESERVE" | "KTAP_FUND_RESERVE";
  relatedTxId?: string;
  idempotencyKey: string;
  environment?: SafiCryptoEnv;
}) {
  const env = params.environment ?? getTatumEnvironment();
  const row = await ensureUserWalletAssetRow(params.userId, params.asset, env);
  const curAvail = parseUnits6(row?.available_balance ?? "0");
  const curRes = parseUnits6(row?.reserved_balance ?? "0");

  if (curAvail < params.amountUnits6) {
    throw new Error(
      `Insufficient ${params.asset} available balance (${formatUnits6(curAvail)} < ${formatUnits6(params.amountUnits6)}).`
    );
  }

  const res = await recordStablecoinLedgerEntry({
    userId: params.userId,
    environment: env,
    asset: params.asset,
    amountUnits6: params.amountUnits6,
    debitAccount: `CUSTOMER_${params.asset}_AVAILABLE`,
    creditAccount: `CUSTOMER_${params.asset}_RESERVED`,
    operationType: params.operationType,
    relatedTxId: params.relatedTxId ?? null,
    idempotencyKey: `reserve:${params.idempotencyKey}`,
  });
  if (!res.inserted) return { reserved: false };

  const nextAvail = curAvail - params.amountUnits6;
  const nextRes = curRes + params.amountUnits6;
  const supabase = getSupabaseAdmin();
  await supabase
    .from("wallet_assets")
    .update({
      available_balance: formatUnits6(nextAvail),
      reserved_balance: formatUnits6(nextRes),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", params.userId)
    .eq("environment", env)
    .eq("asset_symbol", params.asset);

  return { reserved: true };
}

export async function releaseReservedBalance(params: {
  userId: string;
  asset: SafiAssetSymbol;
  amountUnits6: bigint;
  operationType: "WITHDRAWAL_RELEASE" | "KTAP_FUND_REVERSAL";
  relatedTxId?: string;
  idempotencyKey: string;
  environment?: SafiCryptoEnv;
}) {
  const env = params.environment ?? getTatumEnvironment();
  const res = await recordStablecoinLedgerEntry({
    userId: params.userId,
    environment: env,
    asset: params.asset,
    amountUnits6: params.amountUnits6,
    debitAccount: `CUSTOMER_${params.asset}_RESERVED`,
    creditAccount: `CUSTOMER_${params.asset}_AVAILABLE`,
    operationType: params.operationType,
    relatedTxId: params.relatedTxId ?? null,
    idempotencyKey: `release:${params.idempotencyKey}`,
  });
  if (!res.inserted) return { released: false };

  const row = await ensureUserWalletAssetRow(params.userId, params.asset, env);
  const curAvail = parseUnits6(row?.available_balance ?? "0");
  const curRes = parseUnits6(row?.reserved_balance ?? "0");
  const supabase = getSupabaseAdmin();
  await supabase
    .from("wallet_assets")
    .update({
      available_balance: formatUnits6(curAvail + params.amountUnits6),
      reserved_balance: formatUnits6(
        curRes >= params.amountUnits6 ? curRes - params.amountUnits6 : BigInt(0)
      ),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", params.userId)
    .eq("environment", env)
    .eq("asset_symbol", params.asset);

  return { released: true };
}

export async function consumeReservedBalance(params: {
  userId: string;
  asset: SafiAssetSymbol;
  amountUnits6: bigint;
  operationType: "WITHDRAWAL_SETTLED" | "KTAP_FUND_SETTLED";
  creditAccount: string;
  relatedTxId?: string;
  txHash?: string;
  idempotencyKey: string;
  environment?: SafiCryptoEnv;
}) {
  const env = params.environment ?? getTatumEnvironment();
  const res = await recordStablecoinLedgerEntry({
    userId: params.userId,
    environment: env,
    asset: params.asset,
    amountUnits6: params.amountUnits6,
    debitAccount: `CUSTOMER_${params.asset}_RESERVED`,
    creditAccount: params.creditAccount,
    operationType: params.operationType,
    relatedTxId: params.relatedTxId ?? null,
    blockchainTxHash: params.txHash ?? null,
    idempotencyKey: `settle:${params.idempotencyKey}`,
  });
  if (!res.inserted) return { settled: false };

  const row = await ensureUserWalletAssetRow(params.userId, params.asset, env);
  const curRes = parseUnits6(row?.reserved_balance ?? "0");
  const supabase = getSupabaseAdmin();
  await supabase
    .from("wallet_assets")
    .update({
      reserved_balance: formatUnits6(
        curRes >= params.amountUnits6 ? curRes - params.amountUnits6 : BigInt(0)
      ),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", params.userId)
    .eq("environment", env)
    .eq("asset_symbol", params.asset);

  return { settled: true };
}
