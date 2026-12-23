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

    const supabase = getSupabaseAdmin();
    const [
      authRes,
      appeals,
      profiles,
      usersProfile,
      wallets,
      cards,
      auditLogs,
    ] = await Promise.all([
      supabase.auth.admin
        .listUsers({ page: 1, perPage: 1000 })
        .catch(() => ({ data: { users: [] } })),
      safeSelect("address_change_appeals", { orderBy: "created_at" }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("wallets"),
      safeSelect("cards"),
      safeSelect("security_audit_logs", { orderBy: "created_at", limit: 1500 }),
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
    for (const u of authRes.data?.users || []) {
      const cur = profileMap.get(u.id) ?? {};
      profileMap.set(u.id, {
        ...cur,
        email: cur.email || u.email || "",
        phone_number: cur.phone_number || cur.phone || u.phone || "",
      });
    }

    const walletMap = new Map<string, number>();
    for (const w of wallets) {
      const uid = str(w.user_id);
      if (uid) walletMap.set(uid, (walletMap.get(uid) ?? 0) + num(w.available_balance));
    }

    const cardsMap = new Map<string, number>();
    for (const c of cards) {
      const uid = str(c.user_id);
      if (uid) cardsMap.set(uid, (cardsMap.get(uid) ?? 0) + 1);
    }

    const ipMap = new Map<string, { ip: string; city: string; countryCode: string; device: string }>();
    for (const l of auditLogs) {
      const uid = str(l.user_id);
      if (!uid || ipMap.has(uid)) continue;
      const meta =
        typeof l.metadata === "object" && l.metadata !== null
          ? (l.metadata as AnyRow)
          : {};
      ipMap.set(uid, {
        ip: str(l.ip_address),
        city: str(meta.city),
        countryCode: str(meta.country_code),
        device: str(l.device_name || meta.device_model),
      });
    }

    let items = appeals.map((a) => {
      const userId = str(a.user_id);
      const prof = profileMap.get(userId) ?? {};
      const net = ipMap.get(userId);
      const fullName =
        str(prof.full_name) ||
        `${str(prof.first_name)} ${str(prof.last_name)}`.trim() ||
        str(prof.email).split("@")[0] ||
        "User";

      return {
        id: str(a.id),
        userId,
        currentAddress: str(a.current_address || prof.residential_address),
        requestedStreet: str(a.requested_street),
        requestedCity: str(a.requested_city),
        requestedPostalCode: str(a.requested_postal_code),
        requestedCountry: str(a.requested_country),
        reason: str(a.reason),
        proofR2Key: str(a.proof_r2_key),
        status: str(a.status, "PENDING").toUpperCase(),
        adminNotes: str(a.admin_notes),
        reviewedAt: str(a.reviewed_at),
        createdAt: str(a.created_at),
        user: {
          fullName,
          safiTag: str(prof.safi_tag || prof.safipay_tag),
          email: str(prof.email),
          phone: str(prof.phone_number || prof.phone),
          kycStatus: str(prof.kyc_status, "UNVERIFIED").toUpperCase(),
          currentCountryCode: str(prof.country_residence || prof.country_code),
          walletBalanceUsd: walletMap.get(userId) ?? 0,
          cardsCount: cardsMap.get(userId) ?? 0,
          latestIp: net?.ip ?? "",
          latestCity: net?.city ?? "",
          latestCountryCode: net?.countryCode ?? "",
          latestDevice: net?.device ?? "",
        },
      };
    });

    if (statusFilter !== "ALL") {
      items = items.filter((item) => item.status === statusFilter);
    }

    if (q) {
      items = items.filter(
        (item) =>
          item.user.fullName.toLowerCase().includes(q) ||
          item.user.safiTag.toLowerCase().includes(q) ||
          item.user.email.toLowerCase().includes(q) ||
          item.requestedCity.toLowerCase().includes(q) ||
          item.requestedCountry.toLowerCase().includes(q) ||
          item.requestedStreet.toLowerCase().includes(q)
      );
    }

    const allStatuses = appeals.map((a) => str(a.status, "PENDING").toUpperCase());

    return NextResponse.json(
      {
        items,
        summary: {
          total: allStatuses.length,
          pending: allStatuses.filter((s) => s === "PENDING").length,
          approved: allStatuses.filter((s) => s === "APPROVED").length,
          rejected: allStatuses.filter((s) => s === "REJECTED").length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load appeals";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as {
      appealId: string;
      userId: string;
      decision: "APPROVED" | "REJECTED";
      adminNotes?: string;
    };

    const { appealId, userId, decision } = body;
    if (!appealId || !userId || !["APPROVED", "REJECTED"].includes(decision)) {
      return NextResponse.json({ error: "Invalid appeal decision" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const notes =
      body.adminNotes?.trim() ||
      (decision === "REJECTED"
        ? "Proof of address could not be verified."
        : "Approved and residential address updated.");

    const { data: appeal } = await supabase
      .from("address_change_appeals")
      .select("*")
      .eq("id", appealId)
      .maybeSingle();

    await supabase
      .from("address_change_appeals")
      .update({
        status: decision,
        admin_notes: notes,
        reviewed_at: now,
        updated_at: now,
      })
      .eq("id", appealId);

    const formattedNewAddress = appeal
      ? [
          appeal.requested_street,
          appeal.requested_city,
          appeal.requested_postal_code,
          appeal.requested_country,
        ]
          .filter(Boolean)
          .join(", ")
      : "";

    if (decision === "APPROVED" && appeal) {
      await supabase
        .from("profiles")
        .update({
          residential_address: formattedNewAddress,
          city: appeal.requested_city,
          postal_code: appeal.requested_postal_code,
          country_residence: appeal.requested_country,
          updated_at: now,
        })
        .eq("id", userId);

      await supabase
        .from("users_profile")
        .update({
          residential_address: formattedNewAddress,
          city: appeal.requested_city,
          postal_code: appeal.requested_postal_code,
          updated_at: now,
        })
        .eq("id", userId);
    }

    const noticeKey = `address-appeal:${appealId}:${decision}`;
    await supabase.rpc("enqueue_customer_push_notice", {
      p_key: noticeKey,
      p_user: userId,
      p_type: "ADDRESS_APPEAL",
      p_payload: { status: decision, reason: notes || null },
    });

    await supabase.from("audit_logs").insert({
      user_id: userId,
      actor_role: "SUPER_ADMIN",
      action: `ADDRESS_APPEAL_${decision}`,
      resource_type: "address_change_appeals",
      resource_id: appealId,
      details: { decision, notes, formattedNewAddress },
    });

    const [{ data: profRow }, authUserRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("email,first_name,last_name")
        .eq("id", userId)
        .maybeSingle(),
      supabase.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    ]);

    const recipientEmail =
      (profRow?.email as string | undefined) || authUserRes.data?.user?.email || "";
    const fullName =
      `${profRow?.first_name ?? ""} ${profRow?.last_name ?? ""}`.trim() ||
      recipientEmail.split("@")[0] ||
      "SafiPay Customer";

    const emailResult = await sendDecisionEmail({
      to: recipientEmail,
      fullName,
      category: "ADDRESS_APPEAL",
      status: decision,
      reason: notes,
      details: formattedNewAddress
        ? [`Requested Address: ${formattedNewAddress}`]
        : undefined,
    });
    let emailQueued = false;
    if (!emailResult.sent) {
      const queued = await supabase.rpc("enqueue_customer_email", {
        p_key: noticeKey,
        p_user: userId,
        p_type: "ADDRESS_APPEAL",
        p_payload: { status: decision, reason: notes || null },
      });
      emailQueued = !queued.error;
    }

    return NextResponse.json({
      ok: true,
      decision,
      emailSent: emailResult.sent,
      emailError: emailResult.error,
      emailQueued,
      recipientEmail,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update appeal";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
