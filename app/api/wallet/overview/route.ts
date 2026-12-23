import { NextRequest, NextResponse } from "next/server";
import { isKycApproved, resolveCardActor } from "@/lib/ktap/cards";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { TatumGatewayClient, resolveRuntimeTatumConfig } from "@/lib/tatum/client";
import { ensureUserWalletAssetRow } from "@/lib/tatum/ledger";
import { STABLECOIN_REGISTRY } from "@/lib/tatum/registry";
import { redactTatumSecrets } from "@/lib/tatum/security";

export async function GET(request: NextRequest) {
  try {
    const actor = await resolveCardActor(request);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId =
      actor.type === "USER"
        ? actor.userId!
        : request.nextUrl.searchParams.get("userId") || "";
    if (!userId) {
      return NextResponse.json({ error: "Missing userId" }, { status: 400 });
    }
    if (actor.type === "USER" && !(await isKycApproved(actor.userId!))) {
      return NextResponse.json(
        { error: "KYC_REQUIRED", message: "KYC approval is required before accessing a crypto wallet." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    const runtimeCfg = await resolveRuntimeTatumConfig();
    const env = runtimeCfg.env;
    const supabase = getSupabaseAdmin();
    const client = new TatumGatewayClient({
      env,
      apiKey: runtimeCfg.apiKey,
      webhookBaseUrl: runtimeCfg.webhookBaseUrl,
    });

    let provisioningStatus: "ACTIVE" | "PENDING" = "PENDING";
    let provisioningNote: string | null = null;

    // Fetch existing permanent addresses first; provision ONLY if missing
    const { data: existingAddrs } = await supabase
      .from("wallet_deposit_addresses")
      .select("asset_symbol, network_key, contract_address, address, created_at")
      .eq("user_id", userId)
      .eq("environment", env);

    let addresses = existingAddrs ?? [];

    if (addresses.length < 2 && client.isConfigured()) {
      try {
        await client.provisionUserPermanentWallets(userId);
        const { data: refreshed } = await supabase
          .from("wallet_deposit_addresses")
          .select("asset_symbol, network_key, contract_address, address, created_at")
          .eq("user_id", userId)
          .eq("environment", env);
        addresses = refreshed ?? [];
      } catch (e) {
        provisioningNote = redactTatumSecrets(
          e instanceof Error ? e.message : "Address provisioning pending"
        );
      }
    }

    if (addresses.length >= 2) {
      provisioningStatus = "ACTIVE";
    } else if (!client.isConfigured() && !provisioningNote) {
      provisioningNote = `Tatum ${env} API key not configured on backend server.`;
    }

    const [usdtAsset, usdcAsset, { data: deposits }, { data: withdrawals }, { data: transactions }] =
      await Promise.all([
        ensureUserWalletAssetRow(userId, "USDT", env),
        ensureUserWalletAssetRow(userId, "USDC", env),
        supabase
          .from("wallet_deposits")
          .select("*")
          .eq("user_id", userId)
          .eq("environment", env)
          .order("detected_at", { ascending: false })
          .limit(30),
        supabase
          .from("wallet_withdrawals")
          .select("*")
          .eq("user_id", userId)
          .eq("environment", env)
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("wallet_transactions")
          .select("*")
          .eq("user_id", userId)
          .eq("environment", env)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);

    const reg = STABLECOIN_REGISTRY[env];
    const usdtAddr = addresses.find((a) => a.asset_symbol === "USDT")?.address ?? null;
    const usdcAddr = addresses.find((a) => a.asset_symbol === "USDC")?.address ?? null;

    return NextResponse.json(
      {
        environment: env,
        provisioningStatus,
        provisioningNote,
        assets: {
          USDT: {
            symbol: "USDT",
            networkKey: "TRON",
            networkDisplayName: reg.USDT.networkDisplayName,
            standard: reg.USDT.standard,
            contractAddress: reg.USDT.contractAddress,
            decimals: reg.USDT.decimals,
            requiredConfirmations: reg.USDT.requiredConfirmations,
            minDeposit: "5.000000",
            minWithdrawal: "10.000000",
            depositAddress: usdtAddr,
            availableBalance: Number(usdtAsset?.available_balance ?? 0).toFixed(6),
            pendingBalance: Number(usdtAsset?.pending_balance ?? 0).toFixed(6),
            reservedBalance: Number(usdtAsset?.reserved_balance ?? 0).toFixed(6),
            explorerAddressUrl: usdtAddr ? `${reg.USDT.explorerAddressBaseUrl}${usdtAddr}` : null,
          },
          USDC: {
            symbol: "USDC",
            networkKey: "POLYGON",
            networkDisplayName: reg.USDC.networkDisplayName,
            standard: reg.USDC.standard,
            contractAddress: reg.USDC.contractAddress,
            decimals: reg.USDC.decimals,
            requiredConfirmations: reg.USDC.requiredConfirmations,
            minDeposit: "5.000000",
            minWithdrawal: "10.000000",
            depositAddress: usdcAddr,
            availableBalance: Number(usdcAsset?.available_balance ?? 0).toFixed(6),
            pendingBalance: Number(usdcAsset?.pending_balance ?? 0).toFixed(6),
            reservedBalance: Number(usdcAsset?.reserved_balance ?? 0).toFixed(6),
            explorerAddressUrl: usdcAddr ? `${reg.USDC.explorerAddressBaseUrl}${usdcAddr}` : null,
          },
        },
        deposits: deposits ?? [],
        withdrawals: withdrawals ?? [],
        transactions: transactions ?? [],
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = redactTatumSecrets(err instanceof Error ? err.message : "Failed loading wallet");
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
