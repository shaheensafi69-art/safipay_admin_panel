import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";
import { sendDecisionEmail } from "@/lib/mailer";

type AnyRow = Record<string, unknown>;

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v != null ? String(v) : fallback;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export async function GET(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const statusFilter = (
      request.nextUrl.searchParams.get("status") || "ALL"
    ).toUpperCase();

    const supabase = getSupabaseAdmin();
    const [
      authRes,
      profiles,
      usersProfile,
      wallets,
      userWallets,
      walletBalances,
      systemLedgerAccounts,
      ledgerAccounts,
      ledgerEntries,
      transactions,
      deposits,
      cards,
      virtualCards,
      auditLogs,
    ] = await Promise.all([
      supabase.auth.admin
        .listUsers({ page: 1, perPage: 1000 })
        .catch(() => ({ data: { users: [] } })),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("wallets", { orderBy: "updated_at" }),
      safeSelect("user_wallets", { orderBy: "updated_at" }),
      safeSelect("wallet_balances"),
      safeSelect("system_ledger_accounts"),
      safeSelect("ledger_accounts"),
      safeSelect("ledger_entries", { orderBy: "created_at", limit: 300 }),
      safeSelect("transactions", { orderBy: "created_at", limit: 1500 }),
      safeSelect("deposits", { orderBy: "created_at", limit: 1000 }),
      safeSelect("cards"),
      safeSelect("virtual_cards"),
      safeSelect("security_audit_logs", { orderBy: "created_at", limit: 1500 }),
    ]);

    const profileMap = new Map<string, AnyRow>();
    for (const p of usersProfile) if (p.id) profileMap.set(String(p.id), { ...p });
    for (const p of profiles) {
      if (p.id) {
        profileMap.set(String(p.id), {
          ...(profileMap.get(String(p.id)) ?? {}),
          ...p,
        });
      }
    }
    for (const u of authRes.data?.users || []) {
      const cur = profileMap.get(u.id) ?? {};
      profileMap.set(u.id, {
        ...cur,
        email: cur.email || u.email || "",
        phone_number: cur.phone_number || cur.phone || u.phone || "",
      });
    }

    const cardsByUser = new Map<string, number>();
    for (const c of [...cards, ...virtualCards]) {
      const uid = str(c.user_id);
      if (uid) cardsByUser.set(uid, (cardsByUser.get(uid) ?? 0) + 1);
    }

    const txByUser = new Map<string, { count: number; volumeUsd: number; items: AnyRow[] }>();
    for (const tx of transactions) {
      const uid = str(tx.user_id);
      if (!uid) continue;
      const cur = txByUser.get(uid) ?? { count: 0, volumeUsd: 0, items: [] };
      cur.count += 1;
      cur.volumeUsd += num(tx.source_amount || tx.destination_amount);
      if (cur.items.length < 25) cur.items.push(tx);
      txByUser.set(uid, cur);
    }

    const depositsByUser = new Map<string, { count: number; volumeUsd: number }>();
    let totalDepositsUsd = 0;
    for (const d of deposits) {
      const uid = str(d.user_id);
      const amt = num(d.net_credited_usd || d.gross_amount);
      totalDepositsUsd += amt;
      if (!uid) continue;
      const cur = depositsByUser.get(uid) ?? { count: 0, volumeUsd: 0 };
      cur.count += 1;
      cur.volumeUsd += amt;
      depositsByUser.set(uid, cur);
    }

    const netByUser = new Map<string, { ip: string; device: string; countryCode: string; city: string }>();
    for (const l of auditLogs) {
      const uid = str(l.user_id);
      if (!uid || netByUser.has(uid)) continue;
      const meta = typeof l.metadata === "object" && l.metadata ? (l.metadata as AnyRow) : {};
      netByUser.set(uid, {
        ip: str(l.ip_address),
        device: str(l.device_name || meta.device_model),
        countryCode: str(meta.country_code),
        city: str(meta.city),
      });
    }

    const multiAssetByUser = new Map<string, { usd: number; usdt: number; usdc: number }>();
    for (const wb of walletBalances) {
      const uid = str(wb.user_id);
      if (!uid) continue;
      const cur = multiAssetByUser.get(uid) ?? { usd: 0, usdt: 0, usdc: 0 };
      const code = str(wb.asset_code).toUpperCase();
      if (code === "USD") cur.usd += num(wb.available_balance);
      if (code === "USDT") cur.usdt += num(wb.available_balance);
      if (code === "USDC") cur.usdc += num(wb.available_balance);
      multiAssetByUser.set(uid, cur);
    }

    const normalizeWallet = (w: AnyRow, sourceTable: "wallets" | "user_wallets") => {
      const id = str(w.id);
      const userId = str(w.user_id);
      const prof = profileMap.get(userId) ?? {};
      const net = netByUser.get(userId);
      const txStats = txByUser.get(userId);
      const depStats = depositsByUser.get(userId);
      const assets = multiAssetByUser.get(userId);
      const currency = str(w.currency_code || w.currency, "USD").toUpperCase();
      const avail = num(w.available_balance);
      const pending = num(w.withhold_balance);
      const fullName =
        str(prof.full_name) ||
        `${str(prof.first_name)} ${str(prof.last_name)}`.trim() ||
        str(prof.email).split("@")[0] ||
        "User";

      return {
        id,
        sourceTable,
        userId,
        currency,
        availableBalance: avail,
        withholdBalance: pending,
        usdtBalance: currency === "USDT" ? avail : assets?.usdt ?? 0,
        usdcBalance: currency === "USDC" ? avail : assets?.usdc ?? 0,
        accountNumber: str(w.account_number),
        iban: str(w.iban),
        bicSwift: str(w.bic_swift),
        bankName: str(w.bank_name, "SafiPay Treasury"),
        status: str(w.status, "ACTIVE").toUpperCase(),
        isPrimary: Boolean(w.is_primary ?? true),
        updatedAt: str(w.updated_at || w.created_at),
        owner: {
          fullName,
          safiTag: str(prof.safi_tag || prof.safipay_tag),
          email: str(prof.email),
          phone: str(prof.phone_number || prof.phone),
          countryCode: str(
            prof.country_residence || prof.country_code || net?.countryCode || "AF"
          ).toUpperCase(),
          kycStatus: str(prof.kyc_status, "UNVERIFIED").toUpperCase(),
          isAccountFrozen: Boolean(prof.is_blacklisted || prof.is_account_frozen),
          cardsCount: cardsByUser.get(userId) ?? 0,
          txCount: txStats?.count ?? 0,
          txVolumeUsd: txStats?.volumeUsd ?? 0,
          depositsVolumeUsd: depStats?.volumeUsd ?? 0,
          latestIp: net?.ip ?? "",
          latestDevice: net?.device ?? "",
          latestCity: net?.city ?? "",
          recentTransactions: txStats?.items ?? [],
        },
      };
    };

    const allWallets = [
      ...wallets.map((w) => normalizeWallet(w, "wallets")),
      ...userWallets.map((w) => normalizeWallet(w, "user_wallets")),
    ];

    let totalUsdCustody = 0;
    let totalUsdtCustody = 0;
    let totalUsdcCustody = 0;
    let totalPendingWithheldUsd = 0;

    for (const w of allWallets) {
      if (w.currency === "USD") totalUsdCustody += w.availableBalance;
      else if (w.currency === "USDT") totalUsdtCustody += w.availableBalance;
      else if (w.currency === "USDC") totalUsdcCustody += w.availableBalance;
      else totalUsdCustody += w.availableBalance;
      totalPendingWithheldUsd += w.withholdBalance;
    }

    let filtered = allWallets;
    if (statusFilter !== "ALL") {
      filtered = allWallets.filter((w) => w.status === statusFilter);
    }

    if (q) {
      filtered = filtered.filter(
        (w) =>
          w.owner.fullName.toLowerCase().includes(q) ||
          w.owner.safiTag.toLowerCase().includes(q) ||
          w.owner.email.toLowerCase().includes(q) ||
          w.currency.toLowerCase().includes(q) ||
          w.accountNumber.toLowerCase().includes(q) ||
          w.iban.toLowerCase().includes(q) ||
          w.owner.latestIp.toLowerCase().includes(q)
      );
    }

    const combinedSystemAccounts = [
      ...systemLedgerAccounts.map((s) => ({
        code: str(s.account_code),
        description: str(s.description),
        balance: num(s.balance),
        currency: str(s.currency, "USD"),
      })),
      ...ledgerAccounts
        .filter((l) => Boolean(l.is_system))
        .map((l) => ({
          code: str(l.code),
          description: str(l.description || l.name),
          balance: 0,
          currency: str(l.currency_code, "USD"),
        })),
    ];

    const masterFloatAcc = combinedSystemAccounts.find((a) =>
      a.code.includes("FLOAT")
    );

    return NextResponse.json(
      {
        wallets: filtered,
        systemAccounts: combinedSystemAccounts,
        recentLedgerEntries: ledgerEntries.slice(0, 30),
        summary: {
          totalUsdCustody,
          totalUsdtCustody,
          totalUsdcCustody,
          totalCombinedCustodyUsd:
            totalUsdCustody + totalUsdtCustody + totalUsdcCustody,
          totalPendingWithheldUsd,
          totalWalletsCount: allWallets.length,
          frozenWalletsCount: allWallets.filter(
            (w) => w.status === "FROZEN" || w.owner.isAccountFrozen
          ).length,
          masterFloatUsd: masterFloatAcc?.balance ?? 0,
          totalDepositsUsd,
          totalTransactionsCount: transactions.length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load wallets";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as {
      walletId: string;
      userId: string;
      sourceTable: "wallets" | "user_wallets";
      action: "FREEZE_WALLET" | "UNFREEZE_WALLET" | "ADJUST_BALANCE";
      direction?: "CREDIT" | "DEBIT";
      amountUsd?: number;
      reason?: string;
      notifyEmail?: boolean;
    };

    const { walletId, userId, sourceTable, action } = body;
    if (!walletId || !userId) {
      return NextResponse.json({ error: "Missing walletId or userId" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();

    if (action === "FREEZE_WALLET" || action === "UNFREEZE_WALLET") {
      const nextStatus = action === "FREEZE_WALLET" ? "FROZEN" : "ACTIVE";
      if (sourceTable === "wallets") {
        await supabase
          .from("wallets")
          .update({ status: nextStatus, updated_at: now })
          .eq("id", walletId);
      }

      await supabase.from("audit_logs").insert({
        user_id: userId,
        actor_role: "SUPER_ADMIN",
        action,
        resource_type: sourceTable,
        resource_id: walletId,
        details: { nextStatus, reason: body.reason },
      });

      return NextResponse.json({ ok: true, status: nextStatus });
    }

    if (action === "ADJUST_BALANCE") {
      const amt = Number(body.amountUsd || 0);
      const direction = body.direction === "DEBIT" ? "DEBIT" : "CREDIT";
      const reason = body.reason?.trim() || "Admin Treasury Balance Adjustment";
      if (!Number.isFinite(amt) || amt <= 0) {
        return NextResponse.json({ error: "Amount must be greater than 0" }, { status: 400 });
      }

      const table = sourceTable === "user_wallets" ? "user_wallets" : "wallets";
      const { data: walletRow, error: fetchErr } = await supabase
        .from(table)
        .select("*")
        .eq("id", walletId)
        .single();

      if (fetchErr || !walletRow) {
        return NextResponse.json({ error: "Wallet row not found" }, { status: 404 });
      }

      const currentBal = num(walletRow.available_balance);
      const nextBal = direction === "CREDIT" ? currentBal + amt : currentBal - amt;
      if (nextBal < 0) {
        return NextResponse.json(
          { error: `Insufficient balance ($${currentBal.toFixed(2)}) for debit.` },
          { status: 400 }
        );
      }

      const { error: updErr } = await supabase
        .from(table)
        .update({ available_balance: nextBal, updated_at: now })
        .eq("id", walletId);
      if (updErr) throw new Error(updErr.message);

      await supabase.from("transactions").insert({
        idempotency_key: `admin_adj_${walletId}_${Date.now()}`,
        user_id: userId,
        transaction_type: direction === "CREDIT" ? "DEPOSIT" : "FEE_CHARGE",
        status: "COMPLETED",
        source_wallet_id: walletId,
        source_amount: amt,
        source_currency: str(walletRow.currency_code || walletRow.currency, "USD"),
        destination_amount: amt,
        destination_currency: str(walletRow.currency_code || walletRow.currency, "USD"),
        fee_amount: 0,
        title:
          direction === "CREDIT"
            ? `Admin Credit: ${reason}`
            : `Admin Adjustment: ${reason}`,
        metadata: { actor: "SUPER_ADMIN", reason, previousBal: currentBal, nextBal },
        completed_at: now,
      });

      const noticeKey = `wallet-adjustment:${walletId}:${now}`;
      await supabase.rpc("enqueue_customer_push_notice", {
        p_key: noticeKey,
        p_user: userId,
        p_type: "WALLET_ADJUSTMENT",
        p_payload: {
          status: direction === "CREDIT" ? "CREDITED" : "DEBITED",
          amount: amt.toFixed(2), asset: "USD", reason,
        },
      });

      await supabase.from("audit_logs").insert({
        user_id: userId,
        actor_role: "SUPER_ADMIN",
        action: `WALLET_${direction}`,
        resource_type: table,
        resource_id: walletId,
        details: { amountUsd: amt, previousBal: currentBal, nextBal, reason },
      });

      const { data: prof } = await supabase
        .from("profiles")
        .select("email,first_name,last_name")
        .eq("id", userId)
        .maybeSingle();

      const emailRes = await sendDecisionEmail({
        to: (prof?.email as string | undefined) || "",
        fullName: `${prof?.first_name ?? ""} ${prof?.last_name ?? ""}`.trim() || "Customer",
        category: "WALLET_ADJUSTMENT",
        status: direction === "CREDIT" ? "CREDITED" : "DEBITED",
        reason,
        details: [
          `Amount: ${direction === "CREDIT" ? "+" : "-"}$${amt.toFixed(2)} USD`,
          `Updated Available Balance: $${nextBal.toFixed(2)} USD`,
        ],
      });
      let emailQueued = false;
      if (!emailRes.sent) {
        const queued = await supabase.rpc("enqueue_customer_email", {
          p_key: noticeKey,
          p_user: userId,
          p_type: "WALLET_ADJUSTMENT",
          p_payload: {
            status: direction === "CREDIT" ? "CREDITED" : "DEBITED",
            amount: amt.toFixed(2), asset: "USD", reason,
          },
        });
        emailQueued = !queued.error;
      }

      return NextResponse.json({ ok: true, availableBalance: nextBal, emailSent: emailRes.sent, emailQueued });
    }

    return NextResponse.json({ error: "Unsupported wallet action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update wallet";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
