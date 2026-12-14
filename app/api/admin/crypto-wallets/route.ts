import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";
import { TatumGatewayClient, resolveRuntimeTatumConfig } from "@/lib/tatum/client";
import {
  checkTreasuryGasReserves,
  runStablecoinReconciliation,
  sweepDepositToTreasury,
} from "@/lib/tatum/gas-sweep";
import { parseUnits6, formatUnits6 } from "@/lib/tatum/registry";
import { encryptVaultCredential, redactTatumSecrets } from "@/lib/tatum/security";
import { processTatumInboxEvent } from "@/lib/tatum/webhooks";
import {
  executeReservedWithdrawal,
  rejectAndRefundWithdrawal,
} from "@/lib/tatum/withdrawals";

export async function GET() {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const runtimeCfg = await resolveRuntimeTatumConfig();
    const env = runtimeCfg.env;
    const client = new TatumGatewayClient({
      env,
      apiKey: runtimeCfg.apiKey,
      webhookBaseUrl: runtimeCfg.webhookBaseUrl,
    });

    const [
      assets,
      addresses,
      deposits,
      withdrawals,
      webhooks,
      sweeps,
      gasOps,
      reconRuns,
      riskReviews,
      cardLinks,
    ] = await Promise.all([
      safeSelect("wallet_assets", { limit: 1000 }),
      safeSelect("wallet_deposit_addresses", { orderBy: "created_at", limit: 500 }),
      safeSelect("wallet_deposits", { orderBy: "detected_at", limit: 200 }),
      safeSelect("wallet_withdrawals", { orderBy: "created_at", limit: 200 }),
      safeSelect("wallet_webhook_inbox", { orderBy: "first_received_at", limit: 200 }),
      safeSelect("wallet_sweep_operations", { orderBy: "created_at", limit: 100 }),
      safeSelect("wallet_gas_operations", { orderBy: "created_at", limit: 100 }),
      safeSelect("wallet_reconciliation_runs", { orderBy: "created_at", limit: 20 }),
      safeSelect("wallet_risk_reviews", { orderBy: "created_at", limit: 100 }),
      safeSelect("wallet_card_funding_links", { orderBy: "created_at", limit: 100 }),
    ]);

    let usdtLiabAvail = BigInt(0);
    let usdtLiabPend = BigInt(0);
    let usdcLiabAvail = BigInt(0);
    let usdcLiabPend = BigInt(0);

    for (const a of assets) {
      if (String(a.environment || env) !== env) continue;
      if (a.asset_symbol === "USDT") {
        usdtLiabAvail += parseUnits6(a.available_balance ?? 0);
        usdtLiabPend += parseUnits6(a.pending_balance ?? 0);
      } else if (a.asset_symbol === "USDC") {
        usdcLiabAvail += parseUnits6(a.available_balance ?? 0);
        usdcLiabPend += parseUnits6(a.pending_balance ?? 0);
      }
    }

    return NextResponse.json(
      {
        environment: env,
        tatum: {
          configured: client.isConfigured(),
          keyPrefix: runtimeCfg.apiKey
            ? `${runtimeCfg.apiKey.slice(0, 10)}...`
            : "NOT_SET",
          source: runtimeCfg.source,
          hasTestnetKey: Boolean(runtimeCfg.testnetApiKey),
          hasMainnetKey: Boolean(runtimeCfg.mainnetApiKey),
          hasHmacSecret: Boolean(runtimeCfg.webhookSecret),
          webhookBaseUrl: runtimeCfg.webhookBaseUrl,
        },
        liabilities: {
          usdtAvailable: formatUnits6(usdtLiabAvail),
          usdtPending: formatUnits6(usdtLiabPend),
          usdcAvailable: formatUnits6(usdcLiabAvail),
          usdcPending: formatUnits6(usdcLiabPend),
        },
        counts: {
          permanentAddresses: addresses.length,
          pendingDeposits: deposits.filter(
            (d) => d.status === "DETECTED" || d.status === "PENDING_CONFIRMATIONS"
          ).length,
          confirmedDeposits: deposits.filter((d) => d.status === "CREDITED").length,
          pendingWithdrawals: withdrawals.filter((w) =>
            ["REQUESTED", "UNDER_REVIEW", "APPROVED", "RESERVED", "SIGNING"].includes(
              String(w.status)
            )
          ).length,
          completedWithdrawals: withdrawals.filter((w) => w.status === "COMPLETED").length,
          failedWebhooks: webhooks.filter(
            (w) => w.processing_status === "FAILED" || w.processing_status === "DEAD_LETTER"
          ).length,
        },
        addresses,
        deposits,
        withdrawals,
        webhooks,
        sweeps,
        gasOps,
        reconRuns,
        riskReviews,
        cardLinks,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = redactTatumSecrets(err instanceof Error ? err.message : "Failed loading crypto ops");
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || "");
    const runtimeCfg = await resolveRuntimeTatumConfig();
    const client = new TatumGatewayClient({
      env: runtimeCfg.env,
      apiKey: runtimeCfg.apiKey,
      webhookBaseUrl: runtimeCfg.webhookBaseUrl,
    });
    const supabase = getSupabaseAdmin();

    let result: unknown = null;

    if (action === "save_credentials") {
      const nextEnv =
        String(body.environment || runtimeCfg.env).toLowerCase() === "mainnet"
          ? "mainnet"
          : "testnet";
      const updatePayload: Record<string, unknown> = {
        id: "tatum_default",
        environment: nextEnv,
        updated_by: activeAdmin.email,
        updated_at: new Date().toISOString(),
      };
      if (typeof body.testnetApiKey === "string" && body.testnetApiKey.trim()) {
        updatePayload.encrypted_testnet_api_key = encryptVaultCredential(
          body.testnetApiKey.trim()
        );
      }
      if (typeof body.mainnetApiKey === "string" && body.mainnetApiKey.trim()) {
        updatePayload.encrypted_mainnet_api_key = encryptVaultCredential(
          body.mainnetApiKey.trim()
        );
      }
      if (typeof body.webhookHmacSecret === "string" && body.webhookHmacSecret.trim()) {
        updatePayload.encrypted_webhook_hmac_secret = encryptVaultCredential(
          body.webhookHmacSecret.trim()
        );
      }
      if (typeof body.publicWebhookBaseUrl === "string" && body.publicWebhookBaseUrl.trim()) {
        updatePayload.public_webhook_base_url = body.publicWebhookBaseUrl
          .trim()
          .replace(/\/+$/, "");
      }
      const { error: credErr } = await supabase
        .from("wallet_provider_credentials")
        .upsert(updatePayload, { onConflict: "id" });
      if (credErr) throw new Error(credErr.message);
      result = { saved: true, environment: nextEnv };
    } else if (action === "provision_all") {
      if (!client.isConfigured()) {
        throw new Error(`Tatum ${runtimeCfg.env} API key is not configured.`);
      }
      const { data: userList, error: listErr } = await supabase.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });
      if (listErr) throw new Error(listErr.message);

      let provisioned = 0;
      let alreadyActive = 0;
      const errors: Array<{ userId: string; error: string }> = [];
      for (const u of userList?.users ?? []) {
        try {
          const out = await client.provisionUserPermanentWallets(u.id);
          if (out.provisionedNow) provisioned++;
          else alreadyActive++;
        } catch (e) {
          errors.push({
            userId: u.id,
            error: redactTatumSecrets(e instanceof Error ? e.message : "Failed"),
          });
        }
      }
      result = { environment: runtimeCfg.env, provisioned, alreadyActive, errors };
    } else if (action === "reconcile") {
      result = await runStablecoinReconciliation(client);
    } else if (action === "check_gas") {
      result = await checkTreasuryGasReserves(client);
    } else if (action === "sweep_deposit") {
      const depositId = String(body.depositId || "");
      result = await sweepDepositToTreasury(depositId, client);
    } else if (action === "approve_withdrawal") {
      const withdrawalId = String(body.withdrawalId || "");
      await supabase
        .from("wallet_withdrawals")
        .update({ status: "APPROVED", reviewed_by: activeAdmin.id })
        .eq("id", withdrawalId);
      result = await executeReservedWithdrawal(withdrawalId, client);
    } else if (action === "reject_withdrawal") {
      const withdrawalId = String(body.withdrawalId || "");
      const reason = String(body.reason || "Rejected by Treasury Compliance");
      result = await rejectAndRefundWithdrawal(withdrawalId, activeAdmin.id, reason);
    } else if (action === "replay_webhook") {
      const inboxId = String(body.inboxId || "");
      result = await processTatumInboxEvent(inboxId, client);
    } else {
      return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
    }

    await supabase.from("wallet_audit_logs").insert({
      actor_id: activeAdmin.id,
      actor_role: activeAdmin.role,
      action: `ADMIN_${action.toUpperCase()}`,
      target_table: "wallet_operations",
      details: { body, resultSummary: typeof result === "object" ? "ok" : String(result) },
    });

    return NextResponse.json(
      { ok: true, result },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = redactTatumSecrets(err instanceof Error ? err.message : "Operation failed");
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
