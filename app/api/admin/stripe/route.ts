import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";

type AnyRow = Record<string, unknown>;

function num(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const p = Number(v);
    if (Number.isFinite(p)) return p;
  }
  return fallback;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v != null ? String(v) : fallback;
}

export async function GET(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const stateFilter = (
      request.nextUrl.searchParams.get("state") || "ALL"
    ).toUpperCase();
    const destFilter = (
      request.nextUrl.searchParams.get("destination") || "ALL"
    ).toUpperCase();
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

    const supabase = getSupabaseAdmin();
    const [
      authRes,
      stripeFunding,
      profiles,
      usersProfile,
      virtualCards,
      auditLogs,
    ] = await Promise.all([
      supabase.auth.admin
        .listUsers({ page: 1, perPage: 1000 })
        .catch(() => ({ data: { users: [] } })),
      safeSelect("stripe_funding", { orderBy: "created_at", limit: 1500 }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("virtual_cards"),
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
    for (const u of authRes.data?.users || []) {
      const cur = profileMap.get(u.id) ?? {};
      profileMap.set(u.id, {
        ...cur,
        email: cur.email || u.email || "",
        phone_number: cur.phone_number || cur.phone || u.phone || "",
      });
    }

    const cardMap = new Map<string, AnyRow>();
    for (const vc of virtualCards) {
      if (vc.id) cardMap.set(String(vc.id), vc);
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

    const items = stripeFunding.map((sf) => {
      const uid = str(sf.user_id);
      const p = profileMap.get(uid) ?? {};
      const net = netMap.get(uid);
      const fullName =
        str(p.full_name) ||
        `${str(p.first_name)} ${str(p.last_name)}`.trim() ||
        str(p.email).split("@")[0] ||
        "User";

      const cardId = str(sf.card_id);
      const isVault = cardId === "CRYPTO_VAULT";
      const vc = !isVault && cardId ? cardMap.get(cardId) : null;
      const grossUsd = num(sf.gross) / 100;
      const netUsd = num(sf.net) / 100;
      const stripeFeeUsd = num(sf.processing) / 100;
      const safipayCommissionUsd = num(sf.commission) / 100;
      const state = str(sf.state, "pending").toUpperCase();

      return {
        id: str(sf.id),
        userId: uid,
        intent: str(sf.intent),
        charge: str(sf.charge),
        customerId: str(sf.customer_id),
        live: Boolean(sf.live),
        destination: isVault ? "TATUM_VAULT" : "KTAP_CARD",
        destinationLabel: isVault
          ? `Tatum ${str(sf.provider_card, "USDC")} Vault`
          : `KTAP Card •••• ${str(vc?.last4 || vc?.last_four || cardId.slice(-4) || "0000")}`,
        cardId,
        providerCard: str(sf.provider_card),
        grossUsd,
        netUsd,
        stripeFeeUsd,
        safipayCommissionUsd,
        actualFee: num(sf.actual_fee),
        feeCurrency: str(sf.fee_currency, "usd").toUpperCase(),
        state,
        createdAt: str(sf.created_at),
        updatedAt: str(sf.updated_at),
        owner: {
          fullName,
          safiTag: str(p.safi_tag || p.safipay_tag),
          email: str(p.email),
          countryCode: str(p.country_residence || p.country_code || net?.countryCode || "AF").toUpperCase(),
          latestIp: net?.ip ?? "",
        },
        raw: sf,
      };
    });

    let filtered = items;
    if (stateFilter !== "ALL") {
      filtered = filtered.filter((i) => i.state === stateFilter);
    }
    if (destFilter !== "ALL") {
      filtered = filtered.filter((i) => i.destination === destFilter);
    }
    if (q) {
      filtered = filtered.filter(
        (i) =>
          i.intent.toLowerCase().includes(q) ||
          i.charge.toLowerCase().includes(q) ||
          i.destinationLabel.toLowerCase().includes(q) ||
          i.owner.fullName.toLowerCase().includes(q) ||
          i.owner.safiTag.toLowerCase().includes(q) ||
          i.owner.email.toLowerCase().includes(q)
      );
    }

    const settledStates = new Set(["CREDITED", "TEST_PAID"]);
    const settled = items.filter((i) => settledStates.has(i.state));
    const totalGrossUsd = settled.reduce((s, i) => s + i.grossUsd, 0);
    const totalNetUsd = settled.reduce((s, i) => s + i.netUsd, 0);
    const totalStripeFeeUsd = settled.reduce((s, i) => s + i.stripeFeeUsd, 0);
    const totalCommissionUsd = settled.reduce((s, i) => s + i.safipayCommissionUsd, 0);
    const tatumCount = settled.filter((i) => i.destination === "TATUM_VAULT").length;
    const ktapCount = settled.filter((i) => i.destination === "KTAP_CARD").length;

    return NextResponse.json(
      {
        payments: filtered,
        summary: {
          totalCount: items.length,
          settledCount: settled.length,
          pendingCount: items.filter((i) => i.state === "PENDING" || i.state === "LOADING").length,
          reviewCount: items.filter((i) => i.state === "REVIEW").length,
          totalGrossUsd,
          totalNetUsd,
          totalStripeFeeUsd,
          totalCommissionUsd,
          tatumCount,
          ktapCount,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load Stripe payments";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
