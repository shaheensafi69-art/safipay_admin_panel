import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";
import { syncRestrictionCards } from "@/lib/account-restrictions";

type AnyRow = Record<string, unknown>;

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v != null ? String(v) : fallback;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;
    const supabase = getSupabaseAdmin();

    const [
      authRes,
      profiles,
      usersProfile,
      wallets,
      userWallets,
      walletBalances,
      walletAssets,
      cards,
      virtualCards,
      wallesterCards,
      transactions,
      cardTransactions,
      deposits,
      remittances,
      paymentRequests,
      kycVerifications,
      kycSubmissions,
      addressAppeals,
      securityRows,
      auditLogs,
      recipients,
      supportTickets,
      supportThreads,
      notificationPrefs,
      privacySettings,
      stripeFunding,
    ] = await Promise.all([
      supabase.auth.admin.getUserById(id).catch(() => ({ data: { user: null } })),
      safeSelect("profiles", {
        filters: [{ column: "id", op: "eq", value: id }],
      }),
      safeSelect("users_profile", {
        filters: [{ column: "id", op: "eq", value: id }],
      }),
      safeSelect("wallets", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("user_wallets", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("wallet_balances", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("wallet_assets", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("cards", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("virtual_cards", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("wallester_cards", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("transactions", {
        filters: [
          {
            column: "user_id",
            op: "or",
            value: `user_id.eq.${id},counterparty_user_id.eq.${id}`,
          },
        ],
        orderBy: "created_at",
        limit: 200,
      }),
      safeSelect("card_transactions", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
        limit: 200,
      }),
      safeSelect("deposits", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
        limit: 100,
      }),
      safeSelect("remittances", {
        filters: [{ column: "sender_user_id", op: "eq", value: id }],
        orderBy: "created_at",
        limit: 100,
      }),
      safeSelect("payment_requests", {
        filters: [
          {
            column: "requester_id",
            op: "or",
            value: `requester_id.eq.${id},payer_id.eq.${id}`,
          },
        ],
        orderBy: "created_at",
        limit: 100,
      }),
      safeSelect("kyc_verifications", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
      }),
      safeSelect("kyc_submissions", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "submitted_at",
      }),
      safeSelect("address_change_appeals", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
      }),
      safeSelect("user_security", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("security_audit_logs", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
        limit: 200,
      }),
      safeSelect("recipients", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
      }),
      safeSelect("support_tickets", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
      }),
      safeSelect("support_chat_threads", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "updated_at",
      }),
      safeSelect("notification_preferences", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("privacy_settings", {
        filters: [{ column: "user_id", op: "eq", value: id }],
      }),
      safeSelect("stripe_funding", {
        filters: [{ column: "user_id", op: "eq", value: id }],
        orderBy: "created_at",
        limit: 100,
      }),
    ]);

    const authUser = authRes.data?.user ?? null;
    const mergedProfile: AnyRow = {
      ...(usersProfile[0] ?? {}),
      ...(profiles[0] ?? {}),
    };

    // Strip raw pin_hash before returning security status
    const rawSecurity = securityRows[0] ?? null;
    const securityState = rawSecurity
      ? {
          is_pin_enabled: Boolean(rawSecurity.is_pin_enabled),
          is_biometric_enabled: Boolean(rawSecurity.is_biometric_enabled),
          failed_pin_attempts: Number(rawSecurity.failed_pin_attempts ?? 0),
          locked_until: rawSecurity.locked_until ?? null,
          require_pin_for_transfers: Boolean(
            rawSecurity.require_pin_for_transfers
          ),
          updated_at: rawSecurity.updated_at ?? null,
        }
      : null;

    // Aggregate Unique Devices & IP Addresses from `security_audit_logs`
    const deviceSummaryMap = new Map<
      string,
      {
        key: string;
        deviceName: string;
        deviceModel: string;
        osVersion: string;
        deviceId: string;
        userAgent: string;
        ipAddresses: string[];
        countries: string[];
        cities: string[];
        lastEventType: string;
        lastSeenAt: string;
        eventsCount: number;
      }
    >();

    const ipSummaryMap = new Map<
      string,
      {
        ipAddress: string;
        countryCode: string;
        countryName: string;
        city: string;
        lastDevice: string;
        lastSeenAt: string;
        hits: number;
      }
    >();

    for (const log of auditLogs) {
      const meta =
        typeof log.metadata === "object" && log.metadata !== null
          ? (log.metadata as AnyRow)
          : {};
      const ip = str(log.ip_address);
      const deviceName = str(log.device_name || meta.device_model || "Unknown Device");
      const deviceModel = str(meta.device_model || deviceName);
      const osVersion = str(meta.os_version || "");
      const deviceId = str(log.device_id || "");
      const userAgent = str(log.user_agent || "");
      const countryCode = str(meta.country_code || "");
      const countryName = str(meta.country_name || "");
      const city = str(meta.city || "");
      const eventType = str(log.event_type || "SESSION_EVENT");
      const createdAt = str(log.created_at);

      const devKey = `${deviceId || deviceModel}::${osVersion}`;
      const existingDev = deviceSummaryMap.get(devKey) ?? {
        key: devKey,
        deviceName,
        deviceModel,
        osVersion,
        deviceId,
        userAgent,
        ipAddresses: [],
        countries: [],
        cities: [],
        lastEventType: eventType,
        lastSeenAt: createdAt,
        eventsCount: 0,
      };
      if (ip && !existingDev.ipAddresses.includes(ip)) {
        existingDev.ipAddresses.push(ip);
      }
      if (countryCode && !existingDev.countries.includes(countryCode)) {
        existingDev.countries.push(countryCode);
      }
      if (city && !existingDev.cities.includes(city)) {
        existingDev.cities.push(city);
      }
      existingDev.eventsCount += 1;
      deviceSummaryMap.set(devKey, existingDev);

      if (ip) {
        const existingIp = ipSummaryMap.get(ip) ?? {
          ipAddress: ip,
          countryCode,
          countryName,
          city,
          lastDevice: deviceName,
          lastSeenAt: createdAt,
          hits: 0,
        };
        existingIp.hits += 1;
        ipSummaryMap.set(ip, existingIp);
      }
    }

    return NextResponse.json(
      {
        id,
        auth: authUser
          ? {
              id: authUser.id,
              email: authUser.email,
              phone: authUser.phone,
              created_at: authUser.created_at,
              last_sign_in_at: authUser.last_sign_in_at,
              email_confirmed_at: authUser.email_confirmed_at,
              phone_confirmed_at: authUser.phone_confirmed_at,
              providers: authUser.app_metadata?.providers ?? [],
              user_metadata: authUser.user_metadata ?? {},
            }
          : null,
        profile: mergedProfile,
        wallets: [...wallets.map(w => ({ ...w, adjustment_supported: true })), ...userWallets],
        walletBalances,
        walletAssets,
        stripeFunding,
        cards: [...virtualCards, ...cards, ...wallesterCards],
        transactions,
        cardTransactions,
        deposits,
        remittances,
        paymentRequests,
        kycVerifications: [...kycVerifications, ...kycSubmissions],
        addressAppeals,
        securityState,
        securityAuditLogs: auditLogs,
        uniqueDevices: Array.from(deviceSummaryMap.values()),
        uniqueIps: Array.from(ipSummaryMap.values()),
        recipients,
        supportTickets,
        supportThreads,
        notificationPreferences: notificationPrefs[0] ?? null,
        privacySettings: privacySettings[0] ?? null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load user details";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;
    const body = (await request.json()) as {
      action: "FREEZE" | "UNFREEZE" | "APPROVE_KYC" | "REJECT_KYC";
      reason?: string;
      instructions?: string;
      topics?: unknown;
    };

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();

    if (body.action === "FREEZE" || body.action === "UNFREEZE") {
      const frozen = body.action === "FREEZE";
      const reason = body.reason?.trim() || null;
      const instructions = body.instructions?.trim() || null;
      if (frozen && (!reason || !instructions || reason.length > 2000 || instructions.length > 2000)) {
        return NextResponse.json({ error: "Enter a customer facing reason and instructions (up to 2000 characters each)." }, { status: 400 });
      }
      const { error: freezeError } = frozen
        ? await supabase.rpc("admin_freeze_with_topics", {
            p_user: id, p_reason: reason, p_instructions: instructions,
            p_topics: body.topics ?? [{ topic: "COMPLIANCE" }],
          })
        : await supabase.rpc("admin_set_account_restriction", {
            p_user: id, p_frozen: false, p_reason: reason, p_instructions: instructions,
          });
      if (freezeError) throw new Error(freezeError.message);

      await supabase.from("audit_logs").insert({
        user_id: id,
        actor_role: "SUPER_ADMIN",
        action: body.action,
        resource_type: "USER_ACCOUNT",
        resource_id: id,
        details: { reason, instructions, topics: frozen ? body.topics ?? [] : [] },
      });

      const cardsSynced = await syncRestrictionCards(id, frozen, activeAdmin);
      return NextResponse.json({ ok: true, frozen, cardsSynced,
        warning: cardsSynced ? null : "Account updated. Some card restrictions still need synchronization. Retry this action." });
    }

    if (body.action === "APPROVE_KYC" || body.action === "REJECT_KYC") {
      const nextStatus = body.action === "APPROVE_KYC" ? "APPROVED" : "REJECTED";
      const reason =
        nextStatus === "REJECTED"
          ? body.reason?.trim() || "Document verification failed admin review."
          : null;

      await supabase
        .from("profiles")
        .update({
          kyc_status: nextStatus,
          updated_at: now,
        })
        .eq("id", id);

      await supabase
        .from("users_profile")
        .update({
          kyc_status: nextStatus,
          kyc_rejection_reason: reason,
          updated_at: now,
        })
        .eq("id", id);

      await supabase
        .from("kyc_verifications")
        .update({
          status: nextStatus,
          rejection_reason: reason,
          verified_at: nextStatus === "APPROVED" ? now : null,
          updated_at: now,
        })
        .eq("user_id", id)
        .eq("status", "PENDING");

      await supabase.from("audit_logs").insert({
        user_id: id,
        actor_role: "SUPER_ADMIN",
        action: body.action,
        resource_type: "KYC_STATUS",
        resource_id: id,
        details: { nextStatus, reason },
      });

      return NextResponse.json({ ok: true, kycStatus: nextStatus });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update user";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
