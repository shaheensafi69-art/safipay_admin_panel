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
    const rail = (request.nextUrl.searchParams.get("rail") || "ALL").toUpperCase();
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

    const [
      internalTransfers,
      visaDirectTxs,
      remittances,
      paymentRequests,
      cryptoWithdrawals,
      transactions,
      profiles,
      usersProfile,
      auditLogs,
    ] = await Promise.all([
      safeSelect("internal_transfers", { orderBy: "created_at", limit: 1000 }),
      safeSelect("visa_direct_transactions", { orderBy: "created_at", limit: 1000 }),
      safeSelect("remittances", { orderBy: "created_at", limit: 1000 }),
      safeSelect("payment_requests", { orderBy: "created_at", limit: 1000 }),
      safeSelect("crypto_withdrawals", { orderBy: "created_at", limit: 1000 }),
      safeSelect("transactions", { orderBy: "created_at", limit: 1000 }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("security_audit_logs", { orderBy: "created_at", limit: 1000 }),
    ]);

    const cwIds = new Set(cryptoWithdrawals.map((c) => str(c.id)));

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

    const makeParty = (userId: string, fallbackTag?: string) => {
      const p = profileMap.get(userId) ?? {};
      const net = netMap.get(userId);
      const name =
        str(p.full_name) ||
        `${str(p.first_name)} ${str(p.last_name)}`.trim() ||
        str(p.email).split("@")[0] ||
        fallbackTag ||
        (userId ? userId.slice(0, 8) : "External");
      return {
        userId,
        fullName: name,
        safiTag: str(p.safi_tag || p.safipay_tag || fallbackTag),
        email: str(p.email),
        phone: str(p.phone_number || p.phone),
        countryCode: str(p.country_residence || p.country_code || net?.countryCode || "").toUpperCase(),
        latestIp: net?.ip ?? "",
        latestDevice: net?.device ?? "",
      };
    };

    const items = [
      ...internalTransfers.map((tr) => ({
        id: `p2p_${str(tr.id)}`,
        rail: "P2P" as const,
        reference: str(tr.reference_code || tr.id),
        direction: "SEND_RECEIVE",
        amountUsd: num(tr.amount_usd),
        feeUsd: num(tr.fee_usd),
        currency: "USD",
        status: str(tr.status, "COMPLETED").toUpperCase(),
        note: str(tr.note),
        createdAt: str(tr.created_at),
        sender: makeParty(str(tr.sender_id)),
        recipient: makeParty(str(tr.recipient_id)),
        extra: { sourceTable: "internal_transfers" },
      })),
      ...visaDirectTxs.map((vd) => ({
        id: `vd_${str(vd.id)}`,
        rail: "VISA_DIRECT" as const,
        reference: str(vd.provider_ref || vd.id),
        direction: str(vd.direction, "INBOUND").toUpperCase(),
        amountUsd: num(vd.gross_amount_usd),
        feeUsd: num(vd.fee_usd),
        currency: str(vd.currency, "USD"),
        status: str(vd.status, "PROCESSING").toUpperCase(),
        note: `Card •••• ${str(vd.destination_card_last4, "0000")}`,
        createdAt: str(vd.created_at),
        sender: makeParty(str(vd.user_id)),
        recipient: {
          userId: "",
          fullName: str(vd.recipient_name, "Visa Direct Cardholder"),
          safiTag: "",
          email: "",
          phone: "",
          countryCode: "",
          latestIp: "",
          latestDevice: "",
        },
        extra: { sourceTable: "visa_direct_transactions" },
      })),
      ...remittances.map((r) => ({
        id: `rem_${str(r.id)}`,
        rail: "REMITTANCES" as const,
        reference: str(r.secret_pickup_code || r.id),
        direction: "OUTBOUND",
        amountUsd: num(r.payout_amount),
        feeUsd: 0,
        currency: str(r.payout_currency, "USD"),
        status: str(r.payout_status, "COMPLETED").toUpperCase(),
        note: `${str(r.delivery_method)} • ${str(r.payout_city)}, ${str(r.recipient_country)}`,
        createdAt: str(r.created_at),
        sender: makeParty(str(r.sender_user_id)),
        recipient: {
          userId: "",
          fullName: str(r.recipient_full_name, "Beneficiary"),
          safiTag: "",
          email: "",
          phone: str(r.recipient_phone),
          countryCode: str(r.recipient_country),
          latestIp: "",
          latestDevice: str(r.payout_agent_name),
        },
        extra: { sourceTable: "remittances", payoutCity: str(r.payout_city) },
      })),
      ...paymentRequests.map((pr) => ({
        id: `req_${str(pr.id)}`,
        rail: "PAYMENT_REQUESTS" as const,
        reference: `REQ-${str(pr.id).slice(0, 8).toUpperCase()}`,
        direction: "REQUEST",
        amountUsd: num(pr.amount),
        feeUsd: 0,
        currency: str(pr.currency, "USD"),
        status: str(pr.status, "PENDING").toUpperCase(),
        note: str(pr.note),
        createdAt: str(pr.created_at),
        sender: makeParty(str(pr.payer_id), str(pr.payer_safi_tag)),
        recipient: makeParty(str(pr.requester_id)),
        extra: { sourceTable: "payment_requests", payerEmail: str(pr.payer_email) },
      })),
      ...cryptoWithdrawals.map((cw) => ({
        id: `cw_${str(cw.id)}`,
        rail: "CRYPTO_WITHDRAWAL" as const,
        reference: str(cw.reference_code || cw.id),
        direction: `${str(cw.asset_code, "USDT")} • ${str(cw.network, "TRC20")}`,
        amountUsd: num(cw.gross_amount_usd),
        feeUsd: num(cw.network_fee_usd) + num(cw.safipay_fee_usd),
        currency: str(cw.asset_code, "USDT"),
        status: str(cw.status, "PENDING").toUpperCase(),
        note: `${num(cw.net_crypto_sent).toFixed(2)} ${str(cw.asset_code)} -> ${str(cw.destination_address)}`,
        createdAt: str(cw.created_at),
        sender: makeParty(str(cw.user_id)),
        recipient: {
          userId: "",
          fullName: `${str(cw.network, "TRC20")} External Wallet`,
          safiTag: "",
          email: str(cw.destination_address),
          phone: "",
          countryCode: "",
          latestIp: "",
          latestDevice: str(cw.tx_hash),
        },
        extra: {
          sourceTable: "crypto_withdrawals",
          withdrawalId: str(cw.id),
          assetCode: str(cw.asset_code, "USDT"),
          network: str(cw.network, "TRC20"),
          destinationAddress: str(cw.destination_address),
          netCryptoSent: num(cw.net_crypto_sent),
          txHash: str(cw.tx_hash),
        },
      })),
      ...transactions
        .filter((tx) => {
          const t = str(tx.transaction_type).toUpperCase();
          const meta = typeof tx.metadata === "object" && tx.metadata ? (tx.metadata as AnyRow) : {};
          if (t === "WITHDRAWAL" && cwIds.has(str(meta.withdrawal_id))) {
            return false;
          }
          return (
            t === "P2P_TRANSFER" ||
            t === "P2P_SEND" ||
            t === "P2P_RECEIVE" ||
            t === "WITHDRAWAL" ||
            t === "REMITTANCE_SEND" ||
            t.includes("VISA_DIRECT")
          );
        })
        .map((tx) => {
          const t = str(tx.transaction_type).toUpperCase();
          const railVal = t.includes("VISA_DIRECT")
            ? ("VISA_DIRECT" as const)
            : ("P2P" as const);
          return {
            id: `tx_${str(tx.id)}`,
            rail: railVal,
            reference: str(tx.idempotency_key || tx.id),
            direction: t,
            amountUsd: num(tx.source_amount || tx.destination_amount),
            feeUsd: num(tx.fee_amount),
            currency: str(tx.source_currency, "USD"),
            status: str(tx.status, "COMPLETED").toUpperCase(),
            note: str(tx.title || tx.description),
            createdAt: str(tx.created_at),
            sender: makeParty(str(tx.user_id)),
            recipient: makeParty(str(tx.counterparty_user_id), str(tx.counterparty_tag)),
            extra: { sourceTable: "transactions" },
          };
        }),
    ];

    let filtered = items;
    if (rail !== "ALL") {
      filtered = filtered.filter((i) => i.rail === rail);
    }
    if (q) {
      filtered = filtered.filter(
        (i) =>
          i.sender.fullName.toLowerCase().includes(q) ||
          i.sender.safiTag.toLowerCase().includes(q) ||
          i.sender.email.toLowerCase().includes(q) ||
          i.recipient.fullName.toLowerCase().includes(q) ||
          i.recipient.safiTag.toLowerCase().includes(q) ||
          i.reference.toLowerCase().includes(q) ||
          i.note.toLowerCase().includes(q)
      );
    }

    filtered.sort(
      (a, b) => Date.parse(b.createdAt || "0") - Date.parse(a.createdAt || "0")
    );

    const summary = {
      totalCount: items.length,
      totalVolumeUsd: items.reduce((s, i) => s + i.amountUsd, 0),
      totalFeesUsd: items.reduce((s, i) => s + i.feeUsd, 0),
      p2pVolumeUsd: items
        .filter((i) => i.rail === "P2P")
        .reduce((s, i) => s + i.amountUsd, 0),
      visaDirectVolumeUsd: items
        .filter((i) => i.rail === "VISA_DIRECT")
        .reduce((s, i) => s + i.amountUsd, 0),
      remittanceVolumeUsd: items
        .filter((i) => i.rail === "REMITTANCES")
        .reduce((s, i) => s + i.amountUsd, 0),
      cryptoWithdrawalVolumeUsd: items
        .filter((i) => i.rail === "CRYPTO_WITHDRAWAL")
        .reduce((s, i) => s + i.amountUsd, 0),
    };

    return NextResponse.json(
      { items: filtered, summary },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load transfers";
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
      withdrawalId: string;
      decision: "COMPLETED" | "FAILED" | "CANCELLED" | "PROCESSING";
      txHash?: string;
      adminNotes?: string;
    };

    if (!body.withdrawalId || !body.decision) {
      return NextResponse.json(
        { error: "Missing withdrawalId or decision" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("admin_resolve_crypto_withdrawal", {
      p_withdrawal_id: body.withdrawalId,
      p_decision: body.decision,
      p_tx_hash: body.txHash?.trim() || null,
      p_admin_notes: body.adminNotes?.trim() || null,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    await supabase.from("audit_logs").insert({
      actor_role: activeAdmin.role,
      action: `CRYPTO_WITHDRAWAL_${body.decision}`,
      resource_type: "crypto_withdrawals",
      resource_id: body.withdrawalId,
      details: {
        adminEmail: activeAdmin.email,
        txHash: body.txHash?.trim() || null,
        notes: body.adminNotes?.trim() || null,
      },
    });

    return NextResponse.json({ ok: true, result: data });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to resolve crypto withdrawal";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
