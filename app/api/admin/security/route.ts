import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";

type AnyRow = Record<string, unknown>;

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
    const severityFilter = (
      request.nextUrl.searchParams.get("severity") || "ALL"
    ).toUpperCase();

    const [
      securityLogs,
      userSecurityRows,
      complianceEvents,
      profiles,
      usersProfile,
      cards,
      virtualCards,
    ] = await Promise.all([
      safeSelect("security_audit_logs", { orderBy: "created_at", limit: 1500 }),
      safeSelect("user_security"),
      safeSelect("compliance_events", { orderBy: "created_at", limit: 500 }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("cards"),
      safeSelect("virtual_cards"),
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

    const items = securityLogs.map((log) => {
      const uid = str(log.user_id);
      const p = profileMap.get(uid) ?? {};
      const meta =
        typeof log.metadata === "object" && log.metadata !== null
          ? (log.metadata as AnyRow)
          : {};
      const fullName =
        str(p.full_name) ||
        `${str(p.first_name)} ${str(p.last_name)}`.trim() ||
        str(p.email).split("@")[0] ||
        (uid ? uid.slice(0, 8) : "User");

      return {
        id: str(log.id),
        userId: uid,
        eventType: str(log.event_type, "SESSION_EVENT"),
        severity: str(log.severity, "INFO").toUpperCase(),
        ipAddress: str(log.ip_address),
        deviceName: str(log.device_name || meta.device_model, "Unknown Device"),
        deviceModel: str(meta.device_model || log.device_name),
        osVersion: str(meta.os_version),
        deviceId: str(log.device_id),
        userAgent: str(log.user_agent),
        countryCode: str(meta.country_code).toUpperCase(),
        countryName: str(meta.country_name),
        city: str(meta.city),
        createdAt: str(log.created_at),
        user: {
          fullName,
          safiTag: str(p.safi_tag || p.safipay_tag),
          email: str(p.email),
          phone: str(p.phone_number || p.phone),
          kycStatus: str(p.kyc_status, "UNVERIFIED").toUpperCase(),
          isFrozen: Boolean(p.is_blacklisted || p.is_account_frozen),
        },
      };
    });

    let filtered = items;
    if (severityFilter !== "ALL") {
      filtered = filtered.filter((i) => i.severity === severityFilter);
    }
    if (q) {
      filtered = filtered.filter(
        (i) =>
          i.user.fullName.toLowerCase().includes(q) ||
          i.user.safiTag.toLowerCase().includes(q) ||
          i.user.email.toLowerCase().includes(q) ||
          i.ipAddress.toLowerCase().includes(q) ||
          i.deviceName.toLowerCase().includes(q) ||
          i.countryCode.toLowerCase().includes(q) ||
          i.countryName.toLowerCase().includes(q) ||
          i.city.toLowerCase().includes(q) ||
          i.eventType.toLowerCase().includes(q)
      );
    }

    const uniqueIps = new Set(items.map((i) => i.ipAddress).filter(Boolean)).size;
    const uniqueCountries = new Set(items.map((i) => i.countryCode).filter(Boolean)).size;
    const uniqueDevices = new Set(items.map((i) => i.deviceName).filter(Boolean)).size;
    const lockedUsers = userSecurityRows.filter(
      (s) => Number(s.failed_pin_attempts || 0) >= 3 || Boolean(s.locked_until)
    ).length;

    const securityStates = userSecurityRows.map((s) => {
      const uid = str(s.user_id);
      const p = profileMap.get(uid) ?? {};
      return {
        userId: uid,
        fullName:
          str(p.full_name) ||
          `${str(p.first_name)} ${str(p.last_name)}`.trim() ||
          str(p.email),
        email: str(p.email),
        isPinEnabled: Boolean(s.is_pin_enabled),
        isBiometricEnabled: Boolean(s.is_biometric_enabled),
        failedPinAttempts: Number(s.failed_pin_attempts || 0),
        lockedUntil: s.locked_until ? String(s.locked_until) : null,
        requirePinForTransfers: Boolean(s.require_pin_for_transfers),
        updatedAt: str(s.updated_at),
      };
    });

    return NextResponse.json(
      {
        logs: filtered,
        securityStates,
        complianceEvents,
        summary: {
          totalLogs: items.length,
          uniqueIps,
          uniqueCountries,
          uniqueDevices,
          lockedUsers,
          openComplianceEvents: complianceEvents.filter((c) => !c.resolved).length,
          trackedCards: cards.length + virtualCards.length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load activity";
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
      action: "UNLOCK_PIN" | "RESOLVE_COMPLIANCE";
      userId?: string;
      eventId?: string;
    };

    const supabase = getSupabaseAdmin();

    if (body.action === "UNLOCK_PIN" && body.userId) {
      await supabase
        .from("user_security")
        .update({
          failed_pin_attempts: 0,
          locked_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", body.userId);

      await supabase.from("audit_logs").insert({
        user_id: body.userId,
        actor_role: "SUPER_ADMIN",
        action: "ADMIN_UNLOCKED_PIN",
        resource_type: "user_security",
        resource_id: body.userId,
      });

      return NextResponse.json({ ok: true });
    }

    if (body.action === "RESOLVE_COMPLIANCE" && body.eventId) {
      await supabase
        .from("compliance_events")
        .update({ resolved: true })
        .eq("id", body.eventId);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Invalid security action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Security update failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
