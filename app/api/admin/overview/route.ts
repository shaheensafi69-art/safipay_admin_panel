import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";
import { computeOverviewAnalytics } from "@/lib/finance-metrics";

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const rawRange = request.nextUrl.searchParams.get("range") || "all";
    const range: "all" | "30d" | "7d" =
      rawRange === "7d" || rawRange === "30d" ? rawRange : "all";

    const supabase = getSupabaseAdmin();

    const [
      authUsersRes,
      profiles,
      usersProfile,
      wallets,
      userWallets,
      walletAssets,
      transactions,
      cardTransactions,
      deposits,
      stripeFunding,
      remittances,
      paymentRequests,
      internalTransfers,
      visaDirectTxs,
      cards,
      virtualCards,
      wallesterCards,
      systemLedgerAccounts,
      kycVerifications,
      addressAppeals,
      supportTickets,
      supportThreads,
      platformSettingsRows,
    ] = await Promise.all([
      supabase.auth.admin.listUsers({ page: 1, perPage: 1000 }).catch(() => ({
        data: { users: [] },
      })),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("wallets"),
      safeSelect("user_wallets"),
      safeSelect("wallet_assets"),
      safeSelect("transactions", { orderBy: "created_at", limit: 1000 }),
      safeSelect("card_transactions", { orderBy: "created_at", limit: 1000 }),
      safeSelect("deposits", { orderBy: "created_at", limit: 1000 }),
      safeSelect("stripe_funding", { orderBy: "created_at", limit: 1000 }),
      safeSelect("remittances", { orderBy: "created_at", limit: 500 }),
      safeSelect("payment_requests", { orderBy: "created_at", limit: 500 }),
      safeSelect("internal_transfers", { orderBy: "created_at", limit: 500 }),
      safeSelect("visa_direct_transactions", {
        orderBy: "created_at",
        limit: 500,
      }),
      safeSelect("cards"),
      safeSelect("virtual_cards"),
      safeSelect("wallester_cards"),
      safeSelect("system_ledger_accounts"),
      safeSelect("kyc_verifications"),
      safeSelect("address_change_appeals"),
      safeSelect("support_tickets"),
      safeSelect("support_chat_threads"),
      safeSelect("platform_settings", { limit: 1 }),
    ]);

    // Merge auth users into profiles list if any auth user lacks a profile row
    const seenIds = new Set(profiles.map((p) => String(p.id)));
    const authOnlyUsers = (authUsersRes.data?.users || [])
      .filter((u) => !seenIds.has(u.id))
      .map((u) => ({
        id: u.id,
        email: u.email ?? "",
        first_name: u.user_metadata?.first_name ?? "",
        last_name: u.user_metadata?.last_name ?? "",
        safi_tag: u.user_metadata?.safi_tag ?? u.user_metadata?.safipay_tag ?? "",
        kyc_status: "UNVERIFIED",
        created_at: u.created_at,
      }));

    const analytics = computeOverviewAnalytics({
      range,
      profiles: [...profiles, ...authOnlyUsers],
      usersProfile,
      wallets,
      userWallets,
      walletAssets,
      transactions,
      cardTransactions,
      deposits,
      stripeFunding,
      remittances,
      paymentRequests,
      internalTransfers,
      visaDirectTxs,
      cards,
      virtualCards,
      wallesterCards,
      systemLedgerAccounts,
      kycVerifications,
      addressAppeals,
      supportTickets,
      supportThreads,
      platformSettings: platformSettingsRows[0] ?? null,
    });

    return NextResponse.json(analytics, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load overview metrics";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
