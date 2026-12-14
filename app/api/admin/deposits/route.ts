import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";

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
    const statusFilter = (
      request.nextUrl.searchParams.get("status") || "ALL"
    ).toUpperCase();
    const networkFilter = (
      request.nextUrl.searchParams.get("network") || "ALL"
    ).toUpperCase();
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

    const [deposits, transactions, profiles, usersProfile, wallets, auditLogs] =
      await Promise.all([
        safeSelect("deposits", { orderBy: "created_at", limit: 1000 }),
        safeSelect("transactions", { orderBy: "created_at", limit: 1000 }),
        safeSelect("profiles"),
        safeSelect("users_profile"),
        safeSelect("wallets"),
        safeSelect("security_audit_logs", { orderBy: "created_at", limit: 1000 }),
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

    const walletMap = new Map<string, number>();
    for (const w of wallets) {
      const uid = str(w.user_id);
      if (uid) walletMap.set(uid, (walletMap.get(uid) ?? 0) + num(w.available_balance));
    }

    const netMap = new Map<string, { ip: string; device: string; countryCode: string; city: string }>();
    for (const l of auditLogs) {
      const uid = str(l.user_id);
      if (!uid || netMap.has(uid)) continue;
      const meta = typeof l.metadata === "object" && l.metadata ? (l.metadata as AnyRow) : {};
      netMap.set(uid, {
        ip: str(l.ip_address),
        device: str(l.device_name || meta.device_model),
        countryCode: str(meta.country_code),
        city: str(meta.city),
      });
    }

    const makeOwner = (userId: string) => {
      const prof = profileMap.get(userId) ?? {};
      const net = netMap.get(userId);
      const fullName =
        str(prof.full_name) ||
        `${str(prof.first_name)} ${str(prof.last_name)}`.trim() ||
        str(prof.email).split("@")[0] ||
        "User";
      return {
        fullName,
        safiTag: str(prof.safi_tag || prof.safipay_tag),
        email: str(prof.email),
        phone: str(prof.phone_number || prof.phone),
        countryCode: str(prof.country_residence || prof.country_code || net?.countryCode || "AF").toUpperCase(),
        kycStatus: str(prof.kyc_status, "UNVERIFIED").toUpperCase(),
        walletBalanceUsd: walletMap.get(userId) ?? 0,
        latestIp: net?.ip ?? "",
        latestDevice: net?.device ?? "",
        latestCity: net?.city ?? "",
      };
    };

    const items = [
      ...deposits.map((d) => {
        const uid = str(d.user_id);
        return {
          id: str(d.id),
          sourceTable: "deposits" as const,
          userId: uid,
          assetCode: str(d.asset_code, "USDT").toUpperCase(),
          network: str(d.network, "TRC20").toUpperCase(),
          txHash: str(d.tx_hash),
          depositAddress: str(d.deposit_address),
          grossAmount: num(d.gross_amount),
          networkFee: num(d.network_fee),
          safipayFee: num(d.safipay_fee),
          netCreditedUsd: num(d.net_credited_usd),
          confirmations: num(d.confirmations),
          requiredConfirmations: Math.max(1, num(d.required_confirmations)),
          status: str(d.status, "PENDING").toUpperCase(),
          createdAt: str(d.created_at),
          completedAt: str(d.completed_at),
          owner: makeOwner(uid),
        };
      }),
      ...transactions
        .filter((tx) => {
          const t = str(tx.transaction_type).toUpperCase();
          return t === "DEPOSIT" || t === "CRYPTO_DEPOSIT";
        })
        .map((tx) => {
          const uid = str(tx.user_id);
          const meta = typeof tx.metadata === "object" && tx.metadata ? (tx.metadata as AnyRow) : {};
          const gross = num(tx.source_amount || tx.destination_amount);
          const fee = num(tx.fee_amount);
          return {
            id: str(tx.id),
            sourceTable: "transactions" as const,
            userId: uid,
            assetCode: str(meta.asset_code || tx.source_currency || "USD").toUpperCase(),
            network: str(meta.network || "WALLET").toUpperCase(),
            txHash: str(meta.tx_hash || tx.idempotency_key),
            depositAddress: str(meta.deposit_address),
            grossAmount: gross,
            networkFee: 0,
            safipayFee: fee,
            netCreditedUsd: Math.max(0, gross - fee),
            confirmations: 1,
            requiredConfirmations: 1,
            status: str(tx.status, "COMPLETED").toUpperCase(),
            createdAt: str(tx.created_at),
            completedAt: str(tx.completed_at),
            owner: makeOwner(uid),
          };
        }),
    ];

    let filtered = items;
    if (statusFilter !== "ALL") {
      filtered = filtered.filter((i) => i.status === statusFilter);
    }
    if (networkFilter !== "ALL") {
      filtered = filtered.filter((i) => i.network === networkFilter);
    }
    if (q) {
      filtered = filtered.filter(
        (i) =>
          i.owner.fullName.toLowerCase().includes(q) ||
          i.owner.safiTag.toLowerCase().includes(q) ||
          i.owner.email.toLowerCase().includes(q) ||
          i.txHash.toLowerCase().includes(q) ||
          i.depositAddress.toLowerCase().includes(q) ||
          i.assetCode.toLowerCase().includes(q)
      );
    }

    filtered.sort(
      (a, b) => Date.parse(b.createdAt || "0") - Date.parse(a.createdAt || "0")
    );

    const summary = {
      totalCount: items.length,
      totalGrossUsd: items.reduce((s, i) => s + i.grossAmount, 0),
      totalNetCreditedUsd: items.reduce((s, i) => s + i.netCreditedUsd, 0),
      totalSafipayFeesUsd: items.reduce((s, i) => s + i.safipayFee, 0),
      pendingCount: items.filter((i) =>
        ["PENDING", "CONFIRMING", "PROCESSING"].includes(i.status)
      ).length,
      completedCount: items.filter((i) => i.status === "COMPLETED").length,
    };

    return NextResponse.json(
      { items: filtered, summary },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load deposits";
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
      depositId: string;
      userId: string;
      action: "COMPLETE" | "FAIL";
      note?: string;
    };

    const { depositId, userId, action } = body;
    if (!depositId || !userId) {
      return NextResponse.json({ error: "Invalid deposit update" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const nextStatus = action === "COMPLETE" ? "COMPLETED" : "FAILED";

    const { data: dep } = await supabase
      .from("deposits")
      .select("*")
      .eq("id", depositId)
      .maybeSingle();

    await supabase
      .from("deposits")
      .update({
        status: nextStatus,
        completed_at: action === "COMPLETE" ? now : null,
      })
      .eq("id", depositId);

    if (action === "COMPLETE" && dep && String(dep.status).toUpperCase() !== "COMPLETED") {
      const creditUsd = num(dep.net_credited_usd || dep.gross_amount);
      const { data: wallet } = await supabase
        .from("wallets")
        .select("id, available_balance")
        .eq("user_id", userId)
        .limit(1)
        .maybeSingle();

      if (wallet && creditUsd > 0) {
        const nextBal = num(wallet.available_balance) + creditUsd;
        await supabase
          .from("wallets")
          .update({ available_balance: nextBal, updated_at: now })
          .eq("id", wallet.id);
      }
    }

    await supabase.from("audit_logs").insert({
      user_id: userId,
      actor_role: "SUPER_ADMIN",
      action: `DEPOSIT_${nextStatus}`,
      resource_type: "deposits",
      resource_id: depositId,
      details: { nextStatus, note: body.note },
    });

    return NextResponse.json({ ok: true, status: nextStatus });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update deposit";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
