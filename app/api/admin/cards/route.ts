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
    const statusFilter = (
      request.nextUrl.searchParams.get("status") || "ALL"
    ).toUpperCase();
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

    const [
      virtualCards,
      cards,
      wallesterCards,
      profiles,
      usersProfile,
      wallets,
      walletAssets,
      cardTxs,
      publicTxs,
      auditLogs,
    ] = await Promise.all([
      safeSelect("virtual_cards", { orderBy: "issued_at" }),
      safeSelect("cards", { orderBy: "created_at" }),
      safeSelect("wallester_cards", { orderBy: "created_at" }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("wallets"),
      safeSelect("wallet_assets"),
      safeSelect("card_transactions", { orderBy: "created_at", limit: 1000 }),
      safeSelect("transactions", { orderBy: "created_at", limit: 1000 }),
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
    const tatumMap = new Map<string, number>();
    for (const wa of walletAssets) {
      const uid = str(wa.user_id);
      if (uid) tatumMap.set(uid, (tatumMap.get(uid) ?? 0) + num(wa.available_balance));
    }
    const ktapCardSumMap = new Map<string, number>();
    for (const vc of virtualCards) {
      const uid = str(vc.user_id);
      if (uid) ktapCardSumMap.set(uid, (ktapCardSumMap.get(uid) ?? 0) + num(vc.card_balance_usd));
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

    const txByCardMap = new Map<string, AnyRow[]>();
    const txByUserMap = new Map<string, AnyRow[]>();
    let totalCardTxCount = 0;
    let declinedCardTxCount = 0;

    for (const tx of cardTxs) {
      totalCardTxCount++;
      if (str(tx.status).toUpperCase() === "DECLINED" || str(tx.tx_type).toUpperCase() === "DECLINED") {
        declinedCardTxCount++;
      }
      const cid = str(tx.card_id);
      const uid = str(tx.user_id);
      if (cid) {
        const list = txByCardMap.get(cid) ?? [];
        list.push(tx);
        txByCardMap.set(cid, list);
      }
      if (uid) {
        const list = txByUserMap.get(uid) ?? [];
        list.push(tx);
        txByUserMap.set(uid, list);
      }
    }

    for (const tx of publicTxs) {
      const type = str(tx.transaction_type).toUpperCase();
      if (!type.includes("CARD")) continue;
      totalCardTxCount++;
      if (str(tx.status).toUpperCase() === "DECLINED") declinedCardTxCount++;
      const uid = str(tx.user_id);
      if (uid) {
        const list = txByUserMap.get(uid) ?? [];
        list.push({
          id: tx.id,
          merchant_name: tx.title || type,
          tx_type: type,
          billing_amount_usd: tx.source_amount || tx.destination_amount,
          safipay_fee_usd: tx.fee_amount,
          status: tx.status,
          created_at: tx.created_at,
        });
        txByUserMap.set(uid, list);
      }
    }

    const nowMs = Date.now();
    const normalizeCard = (
      c: AnyRow,
      sourceTable: "virtual_cards" | "cards" | "wallester_cards"
    ) => {
      const id = str(c.id);
      const userId = str(c.user_id);
      const prof = profileMap.get(userId) ?? {};
      const net = netMap.get(userId);
      const rawStatus = str(c.status, "ACTIVE").toUpperCase();
      const status = c.is_frozen ? "FROZEN" : rawStatus;
      const last4 = str(
        c.card_last4 || c.last_four || str(c.masked_pan).slice(-4),
        "0000"
      ).slice(-4);
      const expiryRaw = str(c.expiry_date);
      const expiryMonth = str(c.expiry_month || expiryRaw.split("/")[0], "12");
      const expiryYear = str(c.expiry_year || expiryRaw.split("/")[1], "2029");
      const lastActivity = str(c.last_activity_at || c.updated_at || c.issued_at || c.created_at);
      const daysSinceActivity = lastActivity
        ? Math.max(0, Math.floor((nowMs - Date.parse(lastActivity)) / (1000 * 60 * 60 * 24)))
        : 0;
      const vol60d = num(c.cumulative_60d_volume || c.monthly_spent);
      const atDormancyRisk = status !== "CLOSED" && vol60d < 200;

      const cardholderName =
        str(c.card_holder_name || c.cardholder_name) ||
        str(prof.full_name) ||
        `${str(prof.first_name)} ${str(prof.last_name)}`.trim() ||
        "Cardholder";

      const matchedTxs = txByCardMap.get(id) ?? txByUserMap.get(userId) ?? [];

      return {
        id,
        sourceTable,
        userId,
        providerCardId: str(c.ktap_card_id || c.wallester_card_id || c.card_id || id),
        last4,
        maskedPan: str(c.masked_pan, `•••• •••• •••• ${last4}`),
        expiryMonth,
        expiryYear,
        label: str(c.card_label || c.card_brand || "SafiPay Platinum Visa"),
        cardType: str(c.card_type, "VIRTUAL"),
        status,
        cumulative60dVolume: vol60d,
        dailyLimit: num(c.daily_limit || c.spending_limit),
        monthlyLimit: num(c.monthly_limit),
        cardBalanceUsd: num(c.card_balance_usd),
        accepted60DayPolicy: Boolean(c.accepted_60day_policy ?? true),
        daysSinceActivity,
        atDormancyRisk,
        alert45dSent: Boolean(c.alert_45d_sent),
        alert55dSent: Boolean(c.alert_55d_sent),
        issuedAt: str(c.issued_at || c.created_at),
        lastActivityAt: lastActivity,
        closedAt: str(c.closed_at),
        recentTransactions: matchedTxs.slice(0, 20),
        owner: {
          fullName: cardholderName,
          safiTag: str(prof.safi_tag || prof.safipay_tag),
          email: str(prof.email),
          phone: str(prof.phone_number || prof.phone),
          countryCode: str(prof.country_residence || prof.country_code || net?.countryCode || "AF").toUpperCase(),
          kycStatus: str(prof.kyc_status, "UNVERIFIED").toUpperCase(),
          walletBalanceUsd:
            (walletMap.get(userId) ?? 0) +
            (tatumMap.get(userId) ?? 0) +
            (ktapCardSumMap.get(userId) ?? 0),
          tatumBalanceUsd: tatumMap.get(userId) ?? 0,
          ktapBalanceUsd: ktapCardSumMap.get(userId) ?? 0,
          latestIp: net?.ip ?? "",
          latestDevice: net?.device ?? "",
        },
      };
    };

    const allCards = [
      ...virtualCards.map((c) => normalizeCard(c, "virtual_cards")),
      ...cards.map((c) => normalizeCard(c, "cards")),
      ...wallesterCards.map((c) => normalizeCard(c, "wallester_cards")),
    ];

    let filtered = allCards;
    if (statusFilter === "AT_RISK") {
      filtered = allCards.filter((c) => c.atDormancyRisk);
    } else if (statusFilter !== "ALL") {
      filtered = allCards.filter((c) => c.status === statusFilter);
    }

    if (q) {
      filtered = filtered.filter(
        (c) =>
          c.owner.fullName.toLowerCase().includes(q) ||
          c.owner.safiTag.toLowerCase().includes(q) ||
          c.owner.email.toLowerCase().includes(q) ||
          c.last4.includes(q) ||
          c.providerCardId.toLowerCase().includes(q)
      );
    }

    const activeCount = allCards.filter((c) => c.status === "ACTIVE").length;
    const frozenCount = allCards.filter((c) => c.status === "FROZEN").length;
    const closedCount = allCards.filter((c) => c.status === "CLOSED").length;
    const openCount = activeCount + frozenCount;
    const atRiskCount = allCards.filter((c) => c.atDormancyRisk).length;
    const declineRatePercent =
      totalCardTxCount > 0 ? (declinedCardTxCount / totalCardTxCount) * 100 : 0;

    return NextResponse.json(
      {
        cards: filtered,
        summary: {
          totalCards: allCards.length,
          activeCount,
          frozenCount,
          closedCount,
          openCount,
          atRiskCount,
          ktapMonthlyMaintenanceUsd: openCount * 2.0,
          declineRatePercent,
          totalCardTxCount,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load cards";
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
      cardId: string;
      userId: string;
      sourceTable: "virtual_cards" | "cards" | "wallester_cards";
      action: "FREEZE" | "UNFREEZE" | "CLOSE";
      reason?: string;
    };

    const { cardId, userId, sourceTable, action } = body;
    if (!cardId || !userId || !["FREEZE", "UNFREEZE", "CLOSE"].includes(action)) {
      return NextResponse.json({ error: "Invalid card action" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const nextStatus =
      action === "FREEZE" ? "FROZEN" : action === "UNFREEZE" ? "ACTIVE" : "CLOSED";

    if (sourceTable === "virtual_cards") {
      await supabase
        .from("virtual_cards")
        .update({
          status: nextStatus,
          closed_at: action === "CLOSE" ? now : null,
        })
        .eq("id", cardId);
    } else if (sourceTable === "wallester_cards") {
      await supabase
        .from("wallester_cards")
        .update({
          status: nextStatus,
          is_frozen: action === "FREEZE",
          updated_at: now,
        })
        .eq("id", cardId);
    } else {
      await supabase
        .from("cards")
        .update({
          status: nextStatus,
          updated_at: now,
        })
        .eq("id", cardId);
    }

    await supabase.rpc("enqueue_customer_push_notice", {
      p_key: `card:${cardId}:${nextStatus}:${now}`,
      p_user: userId,
      p_type: "CARD",
      p_payload: { status: nextStatus, reason: body.reason?.trim() || null },
    });

    await supabase.from("audit_logs").insert({
      user_id: userId,
      actor_role: "SUPER_ADMIN",
      action: `CARD_${action}`,
      resource_type: sourceTable,
      resource_id: cardId,
      details: { nextStatus, reason: body.reason },
    });

    const { data: prof } = await supabase
      .from("profiles")
      .select("email,first_name,last_name")
      .eq("id", userId)
      .maybeSingle();

    const emailRes = await sendDecisionEmail({
      to: (prof?.email as string | undefined) || "",
      fullName: `${prof?.first_name ?? ""} ${prof?.last_name ?? ""}`.trim() || "Customer",
      category: "CARD",
      status:
        action === "FREEZE" ? "FROZEN" : action === "UNFREEZE" ? "UNFROZEN" : "CLOSED",
      reason: body.reason,
      details: [`Card Reference: ${cardId.slice(0, 8)}`],
    });
    let emailQueued = false;
    if (!emailRes.sent) {
      const queued = await supabase.rpc("enqueue_customer_email", {
        p_key: `card:${cardId}:${nextStatus}:${now}`,
        p_user: userId,
        p_type: "CARD",
        p_payload: { status: nextStatus, reason: body.reason?.trim() || null },
      });
      emailQueued = !queued.error;
    }

    return NextResponse.json({
      ok: true,
      nextStatus,
      emailSent: emailRes.sent,
      emailQueued,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update card";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
