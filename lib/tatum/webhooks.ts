import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendPushToUser } from "@/lib/push";
import {
  TatumGatewayClient,
  getTatumWebhookSecret,
  resolveRuntimeTatumConfig,
} from "./client";
import {
  applyPendingDepositToLedger,
  promoteDepositToAvailable,
  reverseReorgDeposit,
} from "./ledger";
import {
  formatUnits6,
  getRouteByNetwork,
  getTatumEnvironment,
  isOfficialTokenContract,
  parseUnits6,
  type SafiCryptoEnv,
  type SafiNetworkKey,
} from "./registry";
import { redactTatumSecrets, verifyTatumWebhookSignature } from "./security";

export interface TatumWebhookPayload {
  address?: string;
  counterAddress?: string;
  txId?: string;
  transactionHash?: string;
  blockNumber?: number;
  chain?: string;
  contractAddress?: string;
  asset?: string;
  amount?: string | number;
  type?: string;
  subscriptionType?: string;
  logIndex?: number;
  id?: string;
}

export async function ingestTatumWebhook(params: {
  routeNetwork: SafiNetworkKey;
  rawBody: string;
  payloadHashHeader: string | null;
  hmacSecret?: string;
  environment?: SafiCryptoEnv;
  client?: TatumGatewayClient;
}) {
  const needsRuntimeCfg =
    params.environment === undefined || params.hmacSecret === undefined;
  const runtimeCfg = needsRuntimeCfg ? await resolveRuntimeTatumConfig() : null;
  const env = params.environment ?? runtimeCfg?.env ?? getTatumEnvironment();
  const secret =
    params.hmacSecret ?? runtimeCfg?.webhookSecret ?? getTatumWebhookSecret();
  const sigCheck = verifyTatumWebhookSignature({
    rawBody: params.rawBody,
    payloadHashHeader: params.payloadHashHeader,
    hmacSecret: secret,
  });

  if (!sigCheck.valid) {
    return {
      accepted: false,
      status: sigCheck.reason === "MISSING_HMAC_SECRET" ? 500 : 401,
      error: `Tatum webhook HMAC verification failed: ${sigCheck.reason}`,
    };
  }

  let body: TatumWebhookPayload;
  try {
    body = JSON.parse(params.rawBody) as TatumWebhookPayload;
  } catch {
    return { accepted: false, status: 400, error: "Invalid JSON webhook payload" };
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { accepted: false, status: 400, error: "Invalid webhook payload" };
  }
  const txHash = String(body.txId || body.transactionHash || "").trim();
  const contract = String(body.contractAddress || body.asset || "").trim();
  const logIndex = Number.isInteger(body.logIndex) ? Number(body.logIndex) : 0;
  const dedupId = `${env}:${params.routeNetwork}:${txHash || body.id || "nohash"}:${contract || "native"}:${logIndex}`;

  const supabase = getSupabaseAdmin();
  const { data: inboxRow, error: inboxErr } = await supabase
    .from("wallet_webhook_inbox")
    .insert({
      provider: "TATUM",
      environment: env,
      route_network: params.routeNetwork,
      provider_event_id: body.id ? String(body.id) : null,
      dedup_identity: dedupId,
      tx_hash: txHash || null,
      block_number: body.blockNumber ?? null,
      chain: body.chain ? String(body.chain) : null,
      token_contract: contract || null,
      receiving_address: body.address ? String(body.address) : null,
      sender_address: body.counterAddress ? String(body.counterAddress) : null,
      amount_raw: body.amount != null ? String(body.amount) : null,
      event_type: String(body.subscriptionType || body.type || "ADDRESS_EVENT"),
      raw_payload: body,
      signature_header: "[VERIFIED_HMAC_SHA512]",
      signature_verified: true,
      processing_status: "PENDING",
    })
    .select("id")
    .single();

  if (inboxErr) {
    if (inboxErr.code === "23505" || inboxErr.message.toLowerCase().includes("duplicate")) {
      return { accepted: true, duplicate: true, status: 200, dedupId };
    }
    return { accepted: false, status: 500, error: inboxErr.message };
  }

  // Process asynchronously after durable receipt (non-blocking fast HTTP 200)
  const gateway = params.client ?? new TatumGatewayClient({ env, apiKey: runtimeCfg?.apiKey, webhookBaseUrl: runtimeCfg?.webhookBaseUrl });
  try {
    await processTatumInboxEvent(String(inboxRow.id), gateway);
  } catch (err) {
    // Error is logged inside wallet_webhook_attempts & wallet_webhook_inbox
    console.warn(
      "Async webhook processing deferred for retry:",
      redactTatumSecrets(err instanceof Error ? err.message : "unknown")
    );
  }

  return { accepted: true, duplicate: false, status: 200, inboxId: String(inboxRow.id), dedupId };
}

/**
 * Authoritatively verifies a persisted Tatum webhook against chain rules,
 * official token contracts (rejecting USDC.e, supporting USDT_TRON),
 * user ownership, confirmations, and deduplicated double-entry crediting.
 */
export async function processTatumInboxEvent(
  inboxId: string,
  client?: TatumGatewayClient
) {
  const supabase = getSupabaseAdmin();
  const { data: inbox } = await supabase
    .from("wallet_webhook_inbox")
    .select("*")
    .eq("id", inboxId)
    .single();

  if (!inbox) return { outcome: "NOT_FOUND" };
  if (inbox.processing_status === "PROCESSED" || inbox.processing_status === "IGNORED") {
    return { outcome: "ALREADY_PROCESSED" };
  }

  const network = String(inbox.route_network) as SafiNetworkKey;
  const env = String(inbox.environment) as SafiCryptoEnv;
  const routeCfg = getRouteByNetwork(network, env);
  const body = (inbox.raw_payload || {}) as TatumWebhookPayload;
  const attemptNo = Number(inbox.retry_count || 0) + 1;
  if (!client) {
    const cfg = await resolveRuntimeTatumConfig();
    if (cfg.env !== env) throw new Error("Webhook environment does not match active configuration.");
    client = await TatumGatewayClient.fromRuntimeConfig();
  }

  try {
    // 1. Validate chain matches route
    const rawChain = String(body.chain || "").toLowerCase();
    if (
      rawChain &&
      rawChain !== routeCfg.tatumChain &&
      !rawChain.includes(network.toLowerCase())
    ) {
      await markInbox(inboxId, "IGNORED", attemptNo, `Mismatched chain ${rawChain} for route ${network}`);
      return { outcome: "IGNORED_WRONG_CHAIN" };
    }

    // 2. Validate destination address belongs to an active SafiPay customer
    const destAddr = String(body.address || "").trim();
    const { data: addrRow } = await supabase
      .from("wallet_deposit_addresses")
      .select("*")
      .eq("environment", env)
      .eq("network_key", network)
      .ilike("address", destAddr)
      .maybeSingle();

    if (!addrRow) {
      await markInbox(inboxId, "IGNORED", attemptNo, "Address not assigned to any SafiPay customer");
      return { outcome: "IGNORED_UNKNOWN_ADDRESS" };
    }

    // 3. Validate token contract strictly (explicitly rejects Polygon bridged USDC.e!)
    const contractCheck = isOfficialTokenContract(network, body.contractAddress || body.asset, env);
    if (!contractCheck.valid) {
      await markInbox(inboxId, "IGNORED", attemptNo, contractCheck.reason || "Unsupported token contract");
      return { outcome: "IGNORED_UNSUPPORTED_CONTRACT" };
    }

    // 4. Parse exact 6-decimal amount & verify >= minDeposit
    const txHash = String(body.txId || body.transactionHash || "").trim();
    if (!txHash) {
      await markInbox(inboxId, "FAILED", attemptNo, "Missing transaction hash");
      return { outcome: "FAILED_NO_HASH" };
    }

    const amountUnits = parseUnits6(body.amount ?? 0);
    if (amountUnits < routeCfg.minDepositUnits) {
      await markInbox(
        inboxId,
        "IGNORED",
        attemptNo,
        `Deposit ${formatUnits6(amountUnits)} below minimum ${formatUnits6(routeCfg.minDepositUnits)}`
      );
      return { outcome: "IGNORED_BELOW_MIN" };
    }

    // 5. Authoritative blockchain lookup from Tatum before crediting!
    let confirmations = 0;
    let txSucceeded = true;
    let verifiedOnChain = false;
    let blockNumber = body.blockNumber ?? null;

    if (client.isConfigured()) {
      const chainTx = await client.verifyTransactionOnChain(network, txHash);
      if (!chainTx.found) {
        // Possible reorg or unindexed tx: keep PENDING and retry later
        await markInbox(inboxId, "PENDING", attemptNo, "Transaction not yet returned by Tatum chain query");
        return { outcome: "DEFERRED_NOT_ON_CHAIN" };
      }
      verifiedOnChain = true;
      txSucceeded = chainTx.succeeded;
      confirmations = chainTx.confirmations;
      blockNumber = chainTx.blockNumber ?? blockNumber;

      // On TRON, verify actual TRC-20 contract if present (even if webhook reported USDT_TRON alias)
      if (chainTx.contractAddress) {
        const realCheck = isOfficialTokenContract(network, chainTx.contractAddress, env);
        if (!realCheck.valid) {
          await markInbox(inboxId, "IGNORED", attemptNo, `On-chain contract rejected: ${realCheck.reason}`);
          return { outcome: "IGNORED_FAKE_CONTRACT" };
        }
      }
    }

    const logIndex = Number.isInteger(body.logIndex) ? Number(body.logIndex) : 0;

    // If chain reports tx reverted/failed -> mark FAILED or reverse reorged pending credit
    if (!txSucceeded) {
      const { data: existingDep } = await supabase
        .from("wallet_deposits")
        .select("*")
        .eq("environment", env)
        .eq("network_key", network)
        .eq("tx_hash", txHash)
        .eq("log_index", logIndex)
        .maybeSingle();

      if (existingDep && (existingDep.status === "PENDING_CONFIRMATIONS" || existingDep.status === "CREDITED")) {
        await reverseReorgDeposit({
          userId: String(existingDep.user_id),
          asset: routeCfg.assetSymbol,
          amountUnits6: parseUnits6(existingDep.amount),
          depositId: String(existingDep.id),
          txHash,
          fromBucket: existingDep.status === "CREDITED" ? "AVAILABLE" : "PENDING",
          environment: env,
        });
        await supabase
          .from("wallet_deposits")
          .update({ status: "REORGED", review_reason: "Transaction reverted or orphaned on chain" })
          .eq("id", existingDep.id);
      }
      await markInbox(inboxId, "PROCESSED", attemptNo, "On-chain tx reverted; marked FAILED/REORGED");
      return { outcome: "REORGED_OR_FAILED" };
    }

    // 6. Upsert durable deposit record
    const { data: depRow } = await supabase
      .from("wallet_deposits")
      .upsert(
        {
          user_id: addrRow.user_id,
          environment: env,
          asset_symbol: routeCfg.assetSymbol,
          network_key: network,
          token_contract: routeCfg.contractAddress,
          destination_address: addrRow.address,
          sender_address: body.counterAddress ? String(body.counterAddress) : null,
          tx_hash: txHash,
          log_index: logIndex,
          block_number: blockNumber,
          amount: formatUnits6(amountUnits),
          confirmations,
          required_confirmations: routeCfg.requiredConfirmations,
          status:
            verifiedOnChain && confirmations >= routeCfg.requiredConfirmations
              ? "CONFIRMED"
              : "PENDING_CONFIRMATIONS",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "environment,network_key,tx_hash,token_contract,log_index" }
      )
      .select("*")
      .single();

    if (!depRow) throw new Error("Failed creating wallet_deposits record");

    if (depRow.status === "CREDITED") {
      await markInbox(inboxId, "PROCESSED", attemptNo);
      return { outcome: "ALREADY_CREDITED" };
    }

    if (verifiedOnChain && confirmations >= routeCfg.requiredConfirmations) {
      const wasPending = depRow.status === "PENDING_CONFIRMATIONS";
      const creditResult = await promoteDepositToAvailable({
        userId: String(addrRow.user_id),
        asset: routeCfg.assetSymbol,
        amountUnits6: amountUnits,
        depositId: String(depRow.id),
        txHash,
        wasPending,
        environment: env,
      });

      const feeStr = formatUnits6(creditResult.feeUnits6);
      const netStr = formatUnits6(creditResult.netCreditedUnits6);

      await supabase
        .from("wallet_deposits")
        .update({
          status: "CREDITED",
          fee_amount: feeStr,
          net_credited_amount: netStr,
          credited_at: new Date().toISOString(),
        })
        .eq("id", depRow.id);

      await supabase.from("wallet_transactions").upsert(
        {
          user_id: addrRow.user_id,
          environment: env,
          tx_category: "DEPOSIT",
          asset_symbol: routeCfg.assetSymbol,
          network_key: network,
          amount: netStr,
          fee_amount: feeStr,
          tx_hash: txHash,
          sender_address: body.counterAddress ? String(body.counterAddress) : null,
          recipient_address: addrRow.address,
          confirmations,
          status: "CREDITED",
          explorer_url: `${routeCfg.explorerTxBaseUrl}${txHash}`,
          related_record_id: depRow.id,
          idempotency_key: `tx_dep:${env}:${txHash}:${logIndex}`,
        },
        { onConflict: "idempotency_key" }
      );

      await supabase.from("notifications").insert({
        user_id: addrRow.user_id,
        title: `${routeCfg.assetSymbol} Deposit Credited`,
        body: `${netStr} ${routeCfg.assetSymbol} credited (fee: ${feeStr} ${routeCfg.assetSymbol}) on ${routeCfg.networkDisplayName}.`,
        type: "DEPOSIT",
        is_read: false,
      });
      await sendPushToUser({
        userId: String(addrRow.user_id),
        title: `${routeCfg.assetSymbol} Deposit Credited`,
        body: `${netStr} ${routeCfg.assetSymbol} credited (fee: ${feeStr} ${routeCfg.assetSymbol}) on ${routeCfg.networkDisplayName}.`,
        type: "DEPOSIT",
        route: "/transactions",
      });
    } else {
      await applyPendingDepositToLedger({
        userId: String(addrRow.user_id),
        asset: routeCfg.assetSymbol,
        amountUnits6: amountUnits,
        depositId: String(depRow.id),
        txHash,
        environment: env,
      });
    }

    await markInbox(inboxId, "PROCESSED", attemptNo);
    return {
      outcome:
        verifiedOnChain && confirmations >= routeCfg.requiredConfirmations
          ? "CREDITED"
          : "PENDING_CONFIRMATIONS",
    };
  } catch (err) {
    const msg = redactTatumSecrets(err instanceof Error ? err.message : "Processing failure");
    await markInbox(inboxId, attemptNo >= 8 ? "DEAD_LETTER" : "FAILED", attemptNo, msg);
    throw new Error(msg);
  }
}

async function markInbox(
  inboxId: string,
  status: "PENDING" | "PROCESSED" | "FAILED" | "DEAD_LETTER" | "IGNORED",
  attemptNo: number,
  errorMsg?: string
) {
  const supabase = getSupabaseAdmin();
  const nextRetry =
    status === "FAILED" || status === "PENDING"
      ? new Date(Date.now() + Math.min(attemptNo * 60_000, 3600_000)).toISOString()
      : null;

  await supabase
    .from("wallet_webhook_inbox")
    .update({
      processing_status: status,
      retry_count: attemptNo,
      last_error: errorMsg ?? null,
      next_retry_at: nextRetry,
      last_processed_at: new Date().toISOString(),
    })
    .eq("id", inboxId);

  await supabase.from("wallet_webhook_attempts").insert({
    inbox_id: inboxId,
    attempt_no: attemptNo,
    outcome: status === "PROCESSED" || status === "IGNORED" ? "SUCCEEDED" : "FAILED",
    error_message: errorMsg ?? null,
  });
}
