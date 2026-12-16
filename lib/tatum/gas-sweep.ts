import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { TatumGatewayClient } from "./client";
import { recordStablecoinLedgerEntry } from "./ledger";
import {
  formatUnits6,
  getRouteByNetwork,
  getTatumEnvironment,
  parseUnits6,
  type SafiCryptoEnv,
  type SafiNetworkKey,
  validateNetworkAddress,
} from "./registry";
import { redactTatumSecrets } from "./security";

export interface GasHealthReport {
  environment: SafiCryptoEnv;
  trxReserve: string | null;
  trxThreshold: string;
  trxLow: boolean;
  polReserve: string | null;
  polThreshold: string;
  polLow: boolean;
}

/**
 * Monitors operational TRX & POL gas reserves and logs alerts before shortages stall withdrawals/sweeps.
 */
export async function checkTreasuryGasReserves(
  client?: TatumGatewayClient
): Promise<GasHealthReport> {
  client ??= await TatumGatewayClient.fromRuntimeConfig();
  const supabase = getSupabaseAdmin();
  const env = client.getEnvironment();
  const trxTreasury = (process.env.SAFIPAY_TRON_TREASURY_ADDRESS || "").trim();
  const polTreasury = (process.env.SAFIPAY_POLYGON_TREASURY_ADDRESS || "").trim();

  const [{ data: netRows }] = await Promise.all([
    supabase
      .from("wallet_network_config")
      .select("network_key, min_gas_reserve_alert")
      .eq("environment", env),
  ]);

  const trxThresh =
    netRows?.find((r) => r.network_key === "TRON")?.min_gas_reserve_alert?.toString() ??
    "50.000000";
  const polThresh =
    netRows?.find((r) => r.network_key === "POLYGON")?.min_gas_reserve_alert?.toString() ??
    "5.000000";

  const [trxBal, polBal] = await Promise.all([
    trxTreasury ? client.fetchNativeGasBalance("TRON", trxTreasury) : Promise.resolve(null),
    polTreasury ? client.fetchNativeGasBalance("POLYGON", polTreasury) : Promise.resolve(null),
  ]);

  const trxLow =
    trxBal !== null && parseUnits6(trxBal) < parseUnits6(trxThresh);
  const polLow =
    polBal !== null && parseUnits6(polBal) < parseUnits6(polThresh);

  if (trxBal !== null) {
    await supabase.from("wallet_gas_operations").insert({
      environment: env,
      network_key: "TRON",
      gas_asset: "TRX",
      operation_type: trxLow ? "LOW_GAS_ALERT" : "RESERVE_CHECK",
      wallet_address: trxTreasury,
      reserve_balance_after: trxBal,
      status: trxLow ? "ALERT" : "COMPLETED",
      notes: trxLow ? `TRX reserve ${trxBal} below threshold ${trxThresh}` : "TRX reserve healthy",
    });
  }

  if (polBal !== null) {
    await supabase.from("wallet_gas_operations").insert({
      environment: env,
      network_key: "POLYGON",
      gas_asset: "POL",
      operation_type: polLow ? "LOW_GAS_ALERT" : "RESERVE_CHECK",
      wallet_address: polTreasury,
      reserve_balance_after: polBal,
      status: polLow ? "ALERT" : "COMPLETED",
      notes: polLow ? `POL reserve ${polBal} below threshold ${polThresh}` : "POL reserve healthy",
    });
  }

  return {
    environment: env,
    trxReserve: trxBal,
    trxThreshold: trxThresh,
    trxLow,
    polReserve: polBal,
    polThreshold: polThresh,
    polLow,
  };
}

/**
 * Sweeps a CREDITED deposit from customer permanent address to SafiPay treasury omnibus wallet.
 * Customer ledger liabilities remain untouched; idempotency prevents concurrent duplicate sweeps.
 */
export async function sweepDepositToTreasury(
  depositId: string,
  client?: TatumGatewayClient
) {
  client ??= await TatumGatewayClient.fromRuntimeConfig();
  const supabase = getSupabaseAdmin();
  const env = client.getEnvironment();

  const { data: dep } = await supabase
    .from("wallet_deposits")
    .select("*")
    .eq("id", depositId)
    .single();

  if (!dep) throw new Error("Deposit record not found");
  if (dep.status !== "CREDITED") {
    throw new Error(`Deposit status must be CREDITED before sweeping (current: ${dep.status}).`);
  }
  if (dep.sweep_status === "SWEPT") {
    return { alreadySwept: true, depositId };
  }

  const network = String(dep.network_key) as SafiNetworkKey;
  const cfg = getRouteByNetwork(network, env);
  const treasuryAddr =
    network === "TRON"
      ? (process.env.SAFIPAY_TRON_TREASURY_ADDRESS || "").trim()
      : (process.env.SAFIPAY_POLYGON_TREASURY_ADDRESS || "").trim();

  if (!treasuryAddr || !validateNetworkAddress(network, treasuryAddr)) {
    throw new Error(`Missing or invalid ${network} treasury omnibus address in server environment.`);
  }

  // Verify native gas availability on customer deposit address before sweeping
  const gasBal = await client.fetchNativeGasBalance(network, String(dep.destination_address));
  if (gasBal !== null && parseUnits6(gasBal) <= BigInt(0)) {
    throw new Error(
      `Insufficient ${cfg.nativeGasSymbol} gas on ${dep.destination_address} to sweep ${cfg.assetSymbol}. Fund operational gas first.`
    );
  }

  const sweepKey = `sweep:${env}:${dep.id}`;
  const { error: lockErr } = await supabase.from("wallet_sweep_operations").insert({
    deposit_id: dep.id,
    user_id: dep.user_id,
    environment: env,
    asset_symbol: cfg.assetSymbol,
    network_key: network,
    token_contract: cfg.contractAddress,
    from_address: dep.destination_address,
    treasury_address: treasuryAddr,
    amount: dep.amount,
    idempotency_key: sweepKey,
    status: "PENDING",
  });

  if (lockErr) {
    if (lockErr.code === "23505") {
      return { alreadySwept: true, depositId };
    }
    throw new Error(lockErr.message);
  }

  await supabase.from("wallet_deposits").update({ sweep_status: "QUEUED" }).eq("id", dep.id);

  try {
    const sent = await client.signAndSendStablecoin({
      userId: String(dep.user_id),
      network,
      toAddress: treasuryAddr,
      humanAmount6dp: String(dep.amount),
    });

    await supabase
      .from("wallet_sweep_operations")
      .update({
        tx_hash: sent.txHash,
        status: "COMPLETED",
        completed_at: new Date().toISOString(),
      })
      .eq("idempotency_key", sweepKey);

    await supabase
      .from("wallet_deposits")
      .update({ sweep_status: "SWEPT", updated_at: new Date().toISOString() })
      .eq("id", dep.id);

    await recordStablecoinLedgerEntry({
      userId: String(dep.user_id),
      environment: env,
      asset: cfg.assetSymbol,
      amountUnits6: parseUnits6(dep.amount),
      debitAccount: `${cfg.assetSymbol}_DEPOSIT_ADDRESS`,
      creditAccount: `TREASURY_${cfg.assetSymbol}_OMNIBUS`,
      operationType: "SWEEP_TO_TREASURY",
      relatedTxId: String(dep.id),
      blockchainTxHash: sent.txHash,
      idempotencyKey: `ledger_sweep:${env}:${dep.id}`,
    });

    return { alreadySwept: false, txHash: sent.txHash };
  } catch (err) {
    const msg = redactTatumSecrets(err instanceof Error ? err.message : "Sweep failed");
    await supabase
      .from("wallet_sweep_operations")
      .update({ status: "FAILED", error_message: msg })
      .eq("idempotency_key", sweepKey);
    await supabase.from("wallet_deposits").update({ sweep_status: "FAILED" }).eq("id", dep.id);
    throw new Error(msg);
  }
}

export async function runStablecoinReconciliation(
  client?: TatumGatewayClient
) {
  client ??= await TatumGatewayClient.fromRuntimeConfig();
  const supabase = getSupabaseAdmin();
  const env = client.getEnvironment();

  const [
    { data: pendingDeposits },
    { data: pendingWithdrawals },
    { data: failedWebhooks },
    gasHealth,
  ] = await Promise.all([
    supabase
      .from("wallet_deposits")
      .select("*")
      .eq("environment", env)
      .in("status", ["DETECTED", "PENDING_CONFIRMATIONS"]),
    supabase
      .from("wallet_withdrawals")
      .select("*")
      .eq("environment", env)
      .in("status", ["BROADCAST", "PENDING_CONFIRMATION", "SIGNING"]),
    supabase
      .from("wallet_webhook_inbox")
      .select("id")
      .eq("environment", env)
      .in("processing_status", ["FAILED", "DEAD_LETTER"]),
    checkTreasuryGasReserves(client),
  ]);

  let discrepancies = 0;

  // Verify pending deposits directly against chain
  for (const dep of pendingDeposits ?? []) {
    if (!client.isConfigured()) continue;
    const net = String(dep.network_key) as SafiNetworkKey;
    const tx = await client.verifyTransactionOnChain(net, String(dep.tx_hash)).catch(() => null);
    if (!tx) continue;
    await supabase
      .from("wallet_deposits")
      .update({
        confirmations: tx.confirmations,
        status:
          !tx.succeeded
            ? "FAILED"
            : tx.confirmations >= Number(dep.required_confirmations)
              ? "CONFIRMED"
              : "PENDING_CONFIRMATIONS",
      })
      .eq("id", dep.id);
  }

  // Flag stuck pending withdrawals or low gas
  if (gasHealth.trxLow || gasHealth.polLow) discrepancies++;
  discrepancies += (failedWebhooks ?? []).length;

  for (const w of pendingWithdrawals ?? []) {
    if (!w.tx_hash && w.status === "SIGNING") {
      discrepancies++;
      await supabase.from("wallet_risk_reviews").insert({
        user_id: w.user_id,
        entity_type: "WITHDRAWAL",
        entity_id: w.id,
        risk_level: "HIGH",
        reason: `Withdrawal ${w.id} stuck in SIGNING with no tx_hash; reconcile before retrying.`,
      });
    }
  }

  const { data: run } = await supabase
    .from("wallet_reconciliation_runs")
    .insert({
      environment: env,
      status: "COMPLETED",
      deposits_checked: (pendingDeposits ?? []).length,
      withdrawals_checked: (pendingWithdrawals ?? []).length,
      discrepancies_found: discrepancies,
      trx_reserve_balance: gasHealth.trxReserve,
      pol_reserve_balance: gasHealth.polReserve,
      summary: {
        failedWebhooks: (failedWebhooks ?? []).length,
        trxLow: gasHealth.trxLow,
        polLow: gasHealth.polLow,
      },
    })
    .select("*")
    .single();

  return { run, gasHealth, discrepancies };
}
