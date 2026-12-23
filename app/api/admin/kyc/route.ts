import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";
import { sendDecisionEmail } from "@/lib/mailer";
import { TatumGatewayClient, resolveRuntimeTatumConfig } from "@/lib/tatum/client";
import { redactTatumSecrets } from "@/lib/tatum/security";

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
      kycVerifications,
      kycSubmissions,
      profiles,
      usersProfile,
      wallets,
      userWallets,
      cards,
      virtualCards,
      auditLogs,
    ] = await Promise.all([
      supabase.auth.admin
        .listUsers({ page: 1, perPage: 1000 })
        .catch(() => ({ data: { users: [] } })),
      safeSelect("kyc_verifications", { orderBy: "created_at" }),
      safeSelect("kyc_submissions", { orderBy: "submitted_at" }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("wallets"),
      safeSelect("user_wallets"),
      safeSelect("cards"),
      safeSelect("virtual_cards"),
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
      const existing = profileMap.get(u.id) ?? {};
      profileMap.set(u.id, {
        ...existing,
        email: existing.email || u.email || "",
        phone_number: existing.phone_number || existing.phone || u.phone || "",
        auth_created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at,
      });
    }

    const walletMap = new Map<string, number>();
    for (const w of [...wallets, ...userWallets]) {
      const uid = str(w.user_id);
      if (!uid) continue;
      walletMap.set(uid, (walletMap.get(uid) ?? 0) + num(w.available_balance));
    }

    const cardCountMap = new Map<string, number>();
    for (const c of [...cards, ...virtualCards]) {
      const uid = str(c.user_id);
      if (!uid) continue;
      cardCountMap.set(uid, (cardCountMap.get(uid) ?? 0) + 1);
    }

    const securityMap = new Map<
      string,
      { ip: string; device: string; countryCode: string; city: string; logs: number }
    >();
    for (const l of auditLogs) {
      const uid = str(l.user_id);
      if (!uid) continue;
      const meta =
        typeof l.metadata === "object" && l.metadata !== null
          ? (l.metadata as AnyRow)
          : {};
      const cur = securityMap.get(uid) ?? {
        ip: str(l.ip_address),
        device: str(l.device_name || meta.device_model),
        countryCode: str(meta.country_code),
        city: str(meta.city),
        logs: 0,
      };
      cur.logs += 1;
      securityMap.set(uid, cur);
    }

    const normalize = (row: AnyRow, sourceTable: "kyc_verifications" | "kyc_submissions") => {
      const userId = str(row.user_id);
      const prof = profileMap.get(userId) ?? {};
      const sec = securityMap.get(userId);

      const fullName =
        str(row.full_name) ||
        str(prof.full_name) ||
        `${str(prof.first_name)} ${str(prof.last_name)}`.trim() ||
        str(row.email || prof.email).split("@")[0] ||
        "Applicant";

      return {
        id: str(row.id),
        sourceTable,
        userId,
        status: str(row.status, "PENDING").toUpperCase(),
        documentType: str(row.document_type || prof.id_type, "DOCUMENT"),
        documentNumber: str(row.document_number || prof.passport_or_id_number),
        issuingCountry: str(row.issuing_country || row.country_residence || prof.country_residence),
        idIssueDate: str(row.id_issue_date || prof.id_issue_date),
        idExpiryDate: str(row.id_expiry_date || prof.id_expiry_date),
        frontKey: str(row.front_image_url || row.front_r2_key),
        backKey: str(row.back_image_url || row.back_r2_key),
        selfieKey: str(row.selfie_image_url || row.selfie_r2_key),
        livenessVideoKey: str(row.liveness_video_url),
        proofOfAddressKey: str(row.proof_of_address_url),
        verificationTier: str(row.verification_tier || prof.kyc_tier || "TIER_1"),
        rejectionReason: str(row.rejection_reason || prof.kyc_rejection_reason),
        reviewerNotes: str(row.reviewer_notes || row.admin_notes),
        submittedAt: str(row.submitted_at || row.created_at),
        verifiedAt: str(row.verified_at || row.reviewed_at),
        user: {
          fullName,
          safiTag: str(prof.safi_tag || prof.safipay_tag),
          email: str(row.email || prof.email),
          phone: str(row.phone_number || prof.phone_number || prof.phone),
          dateOfBirth: str(row.date_of_birth || prof.date_of_birth),
          nationality: str(row.nationality || prof.nationality),
          countryResidence: str(row.country_residence || prof.country_residence || prof.country_code),
          residentialAddress: str(row.residential_address || prof.residential_address),
          occupation: str(prof.occupation),
          incomeRange: str(prof.income_range),
          isFrozen: Boolean(prof.is_blacklisted || prof.is_account_frozen),
          walletBalanceUsd: walletMap.get(userId) ?? 0,
          cardsCount: cardCountMap.get(userId) ?? 0,
          latestIp: sec?.ip ?? "",
          latestDevice: sec?.device ?? "",
          latestCity: sec?.city ?? "",
          latestCountryCode: sec?.countryCode ?? "",
          securityLogsCount: sec?.logs ?? 0,
        },
      };
    };

    let items = [
      ...kycVerifications.map((r) => normalize(r, "kyc_verifications")),
      ...kycSubmissions.map((r) => normalize(r, "kyc_submissions")),
    ];

    if (statusFilter !== "ALL") {
      items = items.filter((item) => item.status === statusFilter);
    }

    if (q) {
      items = items.filter(
        (item) =>
          item.user.fullName.toLowerCase().includes(q) ||
          item.user.safiTag.toLowerCase().includes(q) ||
          item.user.email.toLowerCase().includes(q) ||
          item.documentNumber.toLowerCase().includes(q) ||
          item.userId.toLowerCase().includes(q)
      );
    }

    items.sort(
      (a, b) => Date.parse(b.submittedAt || "0") - Date.parse(a.submittedAt || "0")
    );

    const allMerged = [
      ...kycVerifications.map((r) => str(r.status, "PENDING").toUpperCase()),
      ...kycSubmissions.map((r) => str(r.status, "PENDING").toUpperCase()),
    ];

    return NextResponse.json(
      {
        items,
        summary: {
          total: allMerged.length,
          pending: allMerged.filter((s) => s === "PENDING").length,
          approved: allMerged.filter((s) => s === "APPROVED").length,
          rejected: allMerged.filter((s) => s === "REJECTED").length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load KYC queue";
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
      submissionId: string;
      userId: string;
      sourceTable?: "kyc_verifications" | "kyc_submissions";
      decision: "APPROVED" | "REJECTED";
      reason?: string;
      reviewerNotes?: string;
    };

    const { submissionId, userId, decision } = body;
    if (!submissionId || !userId || !["APPROVED", "REJECTED"].includes(decision)) {
      return NextResponse.json({ error: "Invalid KYC decision payload" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const cleanReason =
      decision === "REJECTED"
        ? body.reason?.trim() || "Document verification did not meet compliance standards."
        : null;
    const notes = body.reviewerNotes?.trim() || null;

    const source = body.sourceTable === "kyc_submissions" ? "kyc_submissions" : "kyc_verifications";
    const { data: current, error: lookupError } = await supabase.from(source)
      .select("id,user_id,status").eq("id", submissionId).eq("user_id", userId).maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!current) return NextResponse.json({ error: "Verification not found" }, { status: 404 });
    if (String(current.status).toUpperCase() !== "PENDING") {
      return NextResponse.json({ error: "Verification has already been reviewed" }, { status: 409 });
    }
    if (body.sourceTable === "kyc_submissions") {
      const { error } = await supabase
        .from("kyc_submissions")
        .update({
          status: decision,
          admin_notes: notes || cleanReason,
          reviewed_at: now,
        })
        .eq("id", submissionId).eq("user_id", userId).eq("status", current.status);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await supabase
        .from("kyc_verifications")
        .update({
          status: decision,
          rejection_reason: cleanReason,
          reviewer_notes: notes,
          verified_at: decision === "APPROVED" ? now : null,
          updated_at: now,
        })
        .eq("id", submissionId).eq("user_id", userId).eq("status", current.status);
      if (error) throw new Error(error.message);
    }

    await supabase
      .from("profiles")
      .update({
        kyc_status: decision,
        updated_at: now,
      })
      .eq("id", userId);

    await supabase
      .from("users_profile")
      .update({
        kyc_status: decision,
        kyc_rejection_reason: cleanReason,
        updated_at: now,
      })
      .eq("id", userId);

    const noticeResult = await supabase.rpc("enqueue_customer_push_notice", {
      p_key: `kyc:${submissionId}:${decision}`,
      p_user: userId,
      p_type: decision === "APPROVED" ? "KYC_APPROVED" : "KYC_REJECTED",
      p_payload: { status: decision, reason: cleanReason || notes || null },
    });

    // Auto-provision permanent Tatum MPC wallet & TRON/Polygon deposit addresses on KYC approval
    let walletProvisioned = false;
    let walletProvisionError: string | null = null;
    if (decision === "APPROVED") {
      try {
        const runtimeCfg = await resolveRuntimeTatumConfig();
        if (runtimeCfg.apiKey) {
          const tatum = new TatumGatewayClient({
            env: runtimeCfg.env,
            apiKey: runtimeCfg.apiKey,
            webhookBaseUrl: runtimeCfg.webhookBaseUrl,
          });
          await tatum.provisionUserPermanentWallets(userId);
          walletProvisioned = true;
        } else {
          walletProvisionError = `Tatum ${runtimeCfg.env} API key not configured`;
        }
      } catch (walletErr) {
        walletProvisionError = redactTatumSecrets(
          walletErr instanceof Error ? walletErr.message : "Wallet provisioning failed"
        );
        console.error("Auto wallet provisioning on KYC approval failed:", walletProvisionError);
      }
    }

    await supabase.from("audit_logs").insert({
      user_id: userId,
      actor_role: "SUPER_ADMIN",
      action: `KYC_${decision}`,
      resource_type: body.sourceTable || "kyc_verifications",
      resource_id: submissionId,
      details: { decision, reason: cleanReason, notes },
    });

    // Resolve recipient email & name for automatic SMTP email
    const [{ data: profRow }, { data: kycRow }, authUserRes] = await Promise.all([
      supabase.from("profiles").select("email,first_name,last_name").eq("id", userId).maybeSingle(),
      supabase.from("kyc_verifications").select("email,full_name,document_type").eq("id", submissionId).maybeSingle(),
      supabase.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    ]);

    const recipientEmail =
      (kycRow?.email as string | undefined) ||
      (profRow?.email as string | undefined) ||
      authUserRes.data?.user?.email ||
      "";
    const fullName =
      (kycRow?.full_name as string | undefined) ||
      `${profRow?.first_name ?? ""} ${profRow?.last_name ?? ""}`.trim() ||
      recipientEmail.split("@")[0] ||
      "SafiPay Customer";

    const emailResult = await sendDecisionEmail({
      to: recipientEmail,
      fullName,
      category: "KYC",
      status: decision,
      reason: cleanReason || notes || undefined,
      details: kycRow?.document_type
        ? [`Document Type: ${kycRow.document_type}`]
        : undefined,
    });
    let emailQueued = false;
    if (!emailResult.sent) {
      const queued = await supabase.rpc("enqueue_customer_email", {
        p_key: `kyc:${submissionId}:${decision}`,
        p_user: userId,
        p_type: decision === "APPROVED" ? "KYC_APPROVED" : "KYC_REJECTED",
        p_payload: { status: decision, reason: cleanReason || notes || null },
      });
      emailQueued = !queued.error;
    }

    return NextResponse.json({
      ok: true,
      decision,
      emailSent: emailResult.sent,
      emailError: emailResult.error,
      emailQueued,
      pushNoticeQueued: !noticeResult.error,
      walletProvisioned,
      walletProvisionError,
      recipientEmail,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update KYC";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
