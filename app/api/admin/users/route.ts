import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";

type AnyRow = Record<string, unknown>;

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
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
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const kycFilter = (
      request.nextUrl.searchParams.get("kyc") || "ALL"
    ).toUpperCase();
    const frozenFilter = (
      request.nextUrl.searchParams.get("frozen") || "ALL"
    ).toUpperCase();

    const supabase = getSupabaseAdmin();

    const [
      authUsersRes,
      profiles,
      usersProfile,
      wallets,
      userWallets,
      walletAssets,
      cards,
      virtualCards,
      wallesterCards,
      auditLogs,
      transactions,
      kycRows,
      appealRows,
      userSecurityRows,
    ] = await Promise.all([
      supabase.auth.admin.listUsers({ page: 1, perPage: 1000 }).catch(() => ({
        data: { users: [] },
      })),
      safeSelect("profiles", { orderBy: "created_at" }),
      safeSelect("users_profile", { orderBy: "created_at" }),
      safeSelect("wallets"),
      safeSelect("user_wallets"),
      safeSelect("wallet_assets"),
      safeSelect("cards"),
      safeSelect("virtual_cards"),
      safeSelect("wallester_cards"),
      safeSelect("security_audit_logs", { orderBy: "created_at", limit: 2000 }),
      safeSelect("transactions", { orderBy: "created_at", limit: 2000 }),
      safeSelect("kyc_verifications", { orderBy: "created_at" }),
      safeSelect("address_change_appeals", { orderBy: "created_at" }),
      safeSelect("user_security"),
    ]);

    const profileMap = new Map<string, AnyRow>();
    for (const p of usersProfile) {
      if (p.id) profileMap.set(String(p.id), { ...p });
    }
    for (const p of profiles) {
      if (p.id) {
        profileMap.set(String(p.id), {
          ...(profileMap.get(String(p.id)) ?? {}),
          ...p,
        });
      }
    }

    const authMap = new Map<
      string,
      {
        id: string;
        email: string;
        phone: string;
        created_at: string;
        last_sign_in_at: string | null;
        email_confirmed_at: string | null;
      }
    >();

    for (const u of authUsersRes.data?.users || []) {
      authMap.set(u.id, {
        id: u.id,
        email: u.email ?? "",
        phone: u.phone ?? "",
        created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at ?? null,
        email_confirmed_at: u.email_confirmed_at ?? null,
      });
      if (!profileMap.has(u.id)) {
        profileMap.set(u.id, {
          id: u.id,
          email: u.email ?? "",
          first_name: u.user_metadata?.first_name ?? "",
          last_name: u.user_metadata?.last_name ?? "",
          safi_tag:
            u.user_metadata?.safi_tag ?? u.user_metadata?.safipay_tag ?? "",
          kyc_status: "UNVERIFIED",
          created_at: u.created_at,
        });
      }
    }

    // Group balances, cards, devices/IPs, transactions, security
    const walletByUser = new Map<
      string,
      { totalUsd: number; pendingUsd: number; walletsCount: number }
    >();
    for (const w of [...wallets, ...userWallets]) {
      const uid = str(w.user_id);
      if (!uid) continue;
      const cur = walletByUser.get(uid) ?? {
        totalUsd: 0,
        pendingUsd: 0,
        walletsCount: 0,
      };
      cur.totalUsd += num(w.available_balance);
      cur.pendingUsd += num(w.withhold_balance);
      cur.walletsCount += 1;
      walletByUser.set(uid, cur);
    }

    const tatumByUser = new Map<
      string,
      { totalUsd: number; pendingUsd: number; usdtUsd: number; usdcUsd: number }
    >();
    for (const wa of walletAssets) {
      const uid = str(wa.user_id);
      if (!uid) continue;
      const cur = tatumByUser.get(uid) ?? {
        totalUsd: 0,
        pendingUsd: 0,
        usdtUsd: 0,
        usdcUsd: 0,
      };
      const avail = num(wa.available_balance);
      const pend = num(wa.pending_balance) + num(wa.reserved_balance);
      const sym = str(wa.asset_symbol).toUpperCase();
      cur.totalUsd += avail;
      cur.pendingUsd += pend;
      if (sym === "USDT") cur.usdtUsd += avail;
      if (sym === "USDC") cur.usdcUsd += avail;
      tatumByUser.set(uid, cur);
    }

    const ktapByUser = new Map<string, number>();
    for (const vc of virtualCards) {
      const uid = str(vc.user_id);
      if (!uid) continue;
      ktapByUser.set(uid, (ktapByUser.get(uid) ?? 0) + num(vc.card_balance_usd));
    }

    const cardsByUser = new Map<string, number>();
    for (const c of [...cards, ...virtualCards, ...wallesterCards]) {
      const uid = str(c.user_id);
      if (!uid) continue;
      cardsByUser.set(uid, (cardsByUser.get(uid) ?? 0) + 1);
    }

    const txStatsByUser = new Map<
      string,
      { count: number; volumeUsd: number }
    >();
    for (const tx of transactions) {
      const uid = str(tx.user_id);
      if (!uid) continue;
      const cur = txStatsByUser.get(uid) ?? { count: 0, volumeUsd: 0 };
      cur.count += 1;
      cur.volumeUsd += num(tx.source_amount) || num(tx.destination_amount);
      txStatsByUser.set(uid, cur);
    }

    const logsByUser = new Map<
      string,
      {
        latestIp: string;
        latestCountryCode: string;
        latestCountryName: string;
        latestCity: string;
        latestDevice: string;
        latestEventAt: string;
        ips: Set<string>;
        devices: Set<string>;
        eventsCount: number;
      }
    >();

    for (const log of auditLogs) {
      const uid = str(log.user_id);
      if (!uid) continue;
      const meta =
        typeof log.metadata === "object" && log.metadata !== null
          ? (log.metadata as AnyRow)
          : {};
      const ip = str(log.ip_address);
      const dev = str(log.device_name || meta.device_model);
      const countryCode = str(meta.country_code);
      const countryName = str(meta.country_name);
      const city = str(meta.city);
      const createdAt = str(log.created_at);

      const cur = logsByUser.get(uid) ?? {
        latestIp: ip,
        latestCountryCode: countryCode,
        latestCountryName: countryName,
        latestCity: city,
        latestDevice: dev,
        latestEventAt: createdAt,
        ips: new Set<string>(),
        devices: new Set<string>(),
        eventsCount: 0,
      };
      if (ip) cur.ips.add(ip);
      if (dev) cur.devices.add(dev);
      cur.eventsCount += 1;
      logsByUser.set(uid, cur);
    }

    const securityMap = new Map<string, AnyRow>();
    for (const sec of userSecurityRows) {
      if (sec.user_id) securityMap.set(String(sec.user_id), sec);
    }

    const pendingAppealsByUser = new Map<string, number>();
    for (const a of appealRows) {
      if (str(a.status).toUpperCase() === "PENDING") {
        const uid = str(a.user_id);
        pendingAppealsByUser.set(uid, (pendingAppealsByUser.get(uid) ?? 0) + 1);
      }
    }

    const kycLatestByUser = new Map<string, string>();
    for (const k of kycRows) {
      const uid = str(k.user_id);
      if (uid && !kycLatestByUser.has(uid)) {
        kycLatestByUser.set(uid, str(k.status).toUpperCase());
      }
    }

    let users = Array.from(profileMap.entries()).map(([id, p]) => {
      const auth = authMap.get(id);
      const w = walletByUser.get(id);
      const tatum = tatumByUser.get(id);
      const ktapUsd = ktapByUser.get(id) ?? 0;
      const legacyUsd = w?.totalUsd ?? 0;
      const tatumUsd = tatum?.totalUsd ?? 0;
      const logSummary = logsByUser.get(id);
      const txStats = txStatsByUser.get(id);
      const sec = securityMap.get(id);

      const firstName = str(p.first_name);
      const lastName = str(p.last_name);
      const fullName =
        str(p.full_name) ||
        `${firstName} ${lastName}`.trim() ||
        str(p.email || auth?.email).split("@")[0] ||
        "Unnamed User";
      const safiTag = str(p.safi_tag || p.safipay_tag);
      const email = str(p.email || auth?.email);
      const phone = str(p.phone_number || p.phone || auth?.phone);
      const countryCode = str(
        p.country_residence || p.country_code || logSummary?.latestCountryCode || "AF"
      ).toUpperCase();
      const kycStatus = str(
        p.kyc_status || kycLatestByUser.get(id) || "UNVERIFIED"
      ).toUpperCase();
      const isFrozen = Boolean(p.is_blacklisted || p.is_account_frozen);

      return {
        id,
        fullName,
        firstName,
        lastName,
        safiTag,
        email,
        phone,
        nationality: str(p.nationality),
        countryCode,
        residentialAddress: str(p.residential_address),
        dateOfBirth: str(p.date_of_birth),
        kycStatus,
        kycTier: str(p.kyc_tier || "TIER_1"),
        isFrozen,
        freezeReason: str(p.blacklist_reason),
        emailVerified: Boolean(p.email_verified || auth?.email_confirmed_at),
        phoneVerified: Boolean(p.phone_verified),
        twoFactorEnabled: Boolean(p.two_factor_enabled),
        bioLoginEnabled: Boolean(p.bio_login_enabled || sec?.is_biometric_enabled),
        pinEnabled: Boolean(sec?.is_pin_enabled),
        imageUrl: str(p.image_url),
        referralCode: str(p.referral_code),
        preferredLanguage: str(p.preferred_language || p.preferred_lang || "en"),
        legacyWalletUsd: legacyUsd,
        tatumBalanceUsd: tatumUsd,
        tatumUsdtUsd: tatum?.usdtUsd ?? 0,
        tatumUsdcUsd: tatum?.usdcUsd ?? 0,
        ktapBalanceUsd: ktapUsd,
        walletBalanceUsd: legacyUsd + tatumUsd + ktapUsd,
        pendingBalanceUsd: (w?.pendingUsd ?? 0) + (tatum?.pendingUsd ?? 0),
        walletsCount: w?.walletsCount ?? 0,
        cardsCount: cardsByUser.get(id) ?? 0,
        txCount: txStats?.count ?? 0,
        txVolumeUsd: txStats?.volumeUsd ?? 0,
        pendingAppealsCount: pendingAppealsByUser.get(id) ?? 0,
        latestIp: logSummary?.latestIp ?? "",
        latestDevice: logSummary?.latestDevice ?? "",
        latestCity: logSummary?.latestCity ?? "",
        latestCountryCode: logSummary?.latestCountryCode ?? "",
        latestCountryName: logSummary?.latestCountryName ?? "",
        uniqueIpsCount: logSummary?.ips.size ?? 0,
        uniqueDevicesCount: logSummary?.devices.size ?? 0,
        securityEventsCount: logSummary?.eventsCount ?? 0,
        lastSignInAt: auth?.last_sign_in_at ?? logSummary?.latestEventAt ?? null,
        createdAt: str(p.created_at || auth?.created_at),
      };
    });

    if (q) {
      users = users.filter(
        (u) =>
          u.fullName.toLowerCase().includes(q) ||
          u.safiTag.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          u.id.toLowerCase().includes(q) ||
          u.latestIp.toLowerCase().includes(q) ||
          u.latestDevice.toLowerCase().includes(q) ||
          u.countryCode.toLowerCase().includes(q)
      );
    }

    if (kycFilter !== "ALL") {
      users = users.filter((u) => u.kycStatus === kycFilter);
    }

    if (frozenFilter === "FROZEN") {
      users = users.filter((u) => u.isFrozen);
    } else if (frozenFilter === "ACTIVE") {
      users = users.filter((u) => !u.isFrozen);
    }

    users.sort(
      (a, b) => Date.parse(b.createdAt || "0") - Date.parse(a.createdAt || "0")
    );

    const summary = {
      totalUsers: profileMap.size,
      approvedKyc: users.filter((u) => u.kycStatus === "APPROVED").length,
      pendingKyc: users.filter((u) => u.kycStatus === "PENDING").length,
      frozenUsers: users.filter((u) => u.isFrozen).length,
      totalCustodyUsd: users.reduce((s, u) => s + u.walletBalanceUsd, 0),
      totalTatumUsd: users.reduce((s, u) => s + u.tatumBalanceUsd, 0),
      totalKtapUsd: users.reduce((s, u) => s + u.ktapBalanceUsd, 0),
    };

    return NextResponse.json(
      { users, summary },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load users directory";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
