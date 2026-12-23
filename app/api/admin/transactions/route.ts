import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { safeSelect } from "@/lib/supabase-admin";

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
    const categoryFilter = (
      request.nextUrl.searchParams.get("category") || "ALL"
    ).toUpperCase();
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

    const [
      transactions,
      cardTransactions,
      deposits,
      internalTransfers,
      visaDirectTxs,
      ledgerEntries,
      stripeFunding,
      profiles,
      usersProfile,
      auditLogs,
    ] = await Promise.all([
      safeSelect("transactions", { orderBy: "created_at", limit: 1500 }),
      safeSelect("card_transactions", { orderBy: "created_at", limit: 1500 }),
      safeSelect("deposits", { orderBy: "created_at", limit: 1000 }),
      safeSelect("internal_transfers", { orderBy: "created_at", limit: 1000 }),
      safeSelect("visa_direct_transactions", { orderBy: "created_at", limit: 1000 }),
      safeSelect("ledger_entries", { orderBy: "created_at", limit: 500 }),
      safeSelect("stripe_funding", { orderBy: "created_at", limit: 1000 }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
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

    const netMap = new Map<string, { ip: string; device: string; countryCode: string }>();
    for (const l of auditLogs) {
      const uid = str(l.user_id);
      if (!uid || netMap.has(uid)) continue;
      const meta = typeof l.metadata === "object" && l.metadata ? (l.metadata as AnyRow) : {};
      netMap.set(uid, {
        ip: str(l.ip_address),
        device: str(l.device_name || meta.device_model),
        countryCode: str(meta.country_code),
      });
    }

    const ownerOf = (userId: string) => {
      const p = profileMap.get(userId) ?? {};
      const net = netMap.get(userId);
      const fullName =
        str(p.full_name) ||
        `${str(p.first_name)} ${str(p.last_name)}`.trim() ||
        str(p.email).split("@")[0] ||
        (userId ? userId.slice(0, 8) : "System");
      return {
        userId,
        fullName,
        safiTag: str(p.safi_tag || p.safipay_tag),
        email: str(p.email),
        countryCode: str(p.country_residence || p.country_code || net?.countryCode || "").toUpperCase(),
        latestIp: net?.ip ?? "",
        latestDevice: net?.device ?? "",
      };
    };

    const items = [
      ...transactions.map((tx) => {
        const type = str(tx.transaction_type, "TRANSFER").toUpperCase();
        const cat = type.includes("CARD")
          ? "CARD"
          : type.includes("DEPOSIT")
          ? "DEPOSIT"
          : type.includes("VISA_DIRECT")
          ? "VISA_DIRECT"
          : type.includes("WITHDRAW") || type.includes("REMIT")
          ? "WITHDRAWAL"
          : type.includes("FEE")
          ? "FEE"
          : "P2P";
        return {
          id: `tx_${str(tx.id)}`,
          sourceTable: "transactions",
          referenceId: str(tx.idempotency_key || tx.id),
          category: cat,
          rawType: type,
          title: str(tx.title || type.replace(/_/g, " ")),
          amountUsd: num(tx.source_amount || tx.destination_amount),
          feeUsd: num(tx.fee_amount),
          currency: str(tx.source_currency, "USD"),
          status: str(tx.status, "COMPLETED").toUpperCase(),
          createdAt: str(tx.created_at),
          metadata: tx.metadata ?? {},
          owner: ownerOf(str(tx.user_id)),
        };
      }),
      ...cardTransactions.map((ctx) => ({
        id: `ctx_${str(ctx.id)}`,
        sourceTable: "card_transactions",
        referenceId: str(ctx.ktap_tx_id || ctx.id),
        category:
          str(ctx.tx_type).toUpperCase() === "VISA_DIRECT_DEPOSIT"
            ? "VISA_DIRECT"
            : "CARD",
        rawType: str(ctx.tx_type),
        title: str(ctx.merchant_name || ctx.tx_type),
        amountUsd: num(ctx.billing_amount_usd),
        feeUsd: num(ctx.safipay_fee_usd),
        currency: str(ctx.original_currency, "USD"),
        status: str(ctx.status, "COMPLETED").toUpperCase(),
        createdAt: str(ctx.created_at),
        metadata: {
          mcc: ctx.mcc,
          declineReason: ctx.decline_reason,
          originalAmount: ctx.original_amount,
        },
        owner: ownerOf(str(ctx.user_id)),
      })),
      ...deposits.map((d) => ({
        id: `dep_${str(d.id)}`,
        sourceTable: "deposits",
        referenceId: str(d.tx_hash || d.id),
        category: "DEPOSIT",
        rawType: `${str(d.asset_code)}_${str(d.network)}`,
        title: `Crypto Deposit • ${str(d.asset_code)} (${str(d.network)})`,
        amountUsd: num(d.gross_amount),
        feeUsd: num(d.safipay_fee),
        currency: str(d.asset_code, "USDT"),
        status: str(d.status, "PENDING").toUpperCase(),
        createdAt: str(d.created_at),
        metadata: { depositAddress: d.deposit_address, netCredited: d.net_credited_usd },
        owner: ownerOf(str(d.user_id)),
      })),
      ...internalTransfers.map((tr) => ({
        id: `p2p_${str(tr.id)}`,
        sourceTable: "internal_transfers",
        referenceId: str(tr.reference_code || tr.id),
        category: "P2P",
        rawType: "P2P_INTERNAL",
        title: `P2P Internal Transfer (${str(tr.reference_code)})`,
        amountUsd: num(tr.amount_usd),
        feeUsd: num(tr.fee_usd),
        currency: "USD",
        status: str(tr.status, "COMPLETED").toUpperCase(),
        createdAt: str(tr.created_at),
        metadata: { note: tr.note, recipientId: tr.recipient_id },
        owner: ownerOf(str(tr.sender_id)),
      })),
      ...visaDirectTxs.map((vd) => ({
        id: `vd_${str(vd.id)}`,
        sourceTable: "visa_direct_transactions",
        referenceId: str(vd.provider_ref || vd.id),
        category: "VISA_DIRECT",
        rawType: `VISA_DIRECT_${str(vd.direction)}`,
        title: `Visa Direct ${str(vd.direction)} •••• ${str(vd.destination_card_last4)}`,
        amountUsd: num(vd.gross_amount_usd),
        feeUsd: num(vd.fee_usd),
        currency: str(vd.currency, "USD"),
        status: str(vd.status, "PROCESSING").toUpperCase(),
        createdAt: str(vd.created_at),
        metadata: { netAmount: vd.net_amount_usd, recipient: vd.recipient_name },
        owner: ownerOf(str(vd.user_id)),
      })),
      ...stripeFunding.map((sf) => {
        const isVault = str(sf.card_id) === "CRYPTO_VAULT";
        const grossUsd = num(sf.gross) / 100;
        const stripeFeeUsd = num(sf.processing) / 100;
        const commissionUsd = num(sf.commission) / 100;
        const netUsd = num(sf.net) / 100;
        return {
          id: `sf_${str(sf.id)}`,
          sourceTable: "stripe_funding",
          referenceId: str(sf.intent || sf.id),
          category: "STRIPE",
          rawType: isVault ? "STRIPE_TATUM_VAULT" : "STRIPE_KTAP_CARD",
          title: isVault
            ? `Stripe Deposit • Tatum ${str(sf.provider_card, "USDC")} Vault`
            : `Stripe Top-Up • KTAP Card`,
          amountUsd: grossUsd,
          feeUsd: stripeFeeUsd + commissionUsd,
          currency: "USD",
          status: str(sf.state, "PENDING").toUpperCase(),
          createdAt: str(sf.created_at),
          metadata: {
            intent: sf.intent,
            charge: sf.charge,
            netUsd,
            stripeFeeUsd,
            safipayCommissionUsd: commissionUsd,
            destination: sf.card_id,
            asset: sf.provider_card,
            live: sf.live,
          },
          owner: ownerOf(str(sf.user_id)),
        };
      }),
    ];

    let filtered = items;
    if (statusFilter !== "ALL") {
      filtered = filtered.filter((i) => i.status === statusFilter);
    }
    if (categoryFilter !== "ALL") {
      filtered = filtered.filter((i) => i.category === categoryFilter);
    }
    if (q) {
      filtered = filtered.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.referenceId.toLowerCase().includes(q) ||
          i.owner.fullName.toLowerCase().includes(q) ||
          i.owner.safiTag.toLowerCase().includes(q) ||
          i.owner.email.toLowerCase().includes(q) ||
          i.owner.latestIp.toLowerCase().includes(q)
      );
    }

    filtered.sort(
      (a, b) => Date.parse(b.createdAt || "0") - Date.parse(a.createdAt || "0")
    );

    return NextResponse.json(
      {
        items: filtered,
        doubleEntryCount: ledgerEntries.length,
        summary: {
          totalCount: items.length,
          totalVolumeUsd: items.reduce((s, i) => s + i.amountUsd, 0),
          totalFeesUsd: items.reduce((s, i) => s + i.feeUsd, 0),
          completedCount: items.filter((i) =>
            ["COMPLETED", "CREDITED", "TEST_PAID"].includes(i.status)
          ).length,
          declinedOrFailedCount: items.filter((i) =>
            ["DECLINED", "FAILED"].includes(i.status)
          ).length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load transactions";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
