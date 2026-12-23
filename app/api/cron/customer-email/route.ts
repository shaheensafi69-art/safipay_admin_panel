import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendCustomerEventEmail } from "@/lib/mailer";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";

export const maxDuration = 60;

function getFirebaseMessaging() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not configured");
  const source = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");
  const serviceAccount = JSON.parse(source) as {
    project_id: string; client_email: string; private_key: string;
  };
  if (serviceAccount.project_id !== "safipay-38d9b") {
    throw new Error("Firebase service account belongs to a different project");
  }
  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error("Firebase service account JSON is incomplete");
  }
  const app = getApps().find((item) => item.name === "safipay-push") ||
    initializeApp({ credential: cert({
      projectId: serviceAccount.project_id,
      clientEmail: serviceAccount.client_email,
      privateKey: serviceAccount.private_key,
    }) }, "safipay-push");
  return getMessaging(app);
}

function pushCopy(type: string, payload: Record<string, unknown>) {
  const status = String(payload.status || "").replaceAll("_", " ").toLowerCase();
  const copy: Record<string, { title: string; body: string; route: string }> = {
    ACCOUNT_FROZEN: { title: "Account temporarily frozen", body: "Open SafiPay to review the reason and next steps.", route: "/home" },
    ACCOUNT_REOPENED: { title: "Account access restored", body: "Your account is available again.", route: "/home" },
    PROOF_REQUEST: { title: "Documents requested for a transaction", body: "Open SafiPay to see what information is needed.", route: "/account/requests" },
    KYC_APPROVED: { title: "Identity verification approved", body: "Your identity verification is approved.", route: "/verification/status" },
    KYC_REJECTED: { title: "Identity verification needs attention", body: "Open SafiPay to review the required changes.", route: "/verification/status" },
    LOGIN: { title: "New sign-in to your account", body: "A sign-in was recorded for your account.", route: "/profile/login-activity" },
    PASSWORD_CHANGED: { title: "Password changed", body: "If you did not make this change, contact SafiPay Support.", route: "/profile/security/login-activity" },
    EMAIL_CHANGED: { title: "Account email changed", body: "If you did not make this change, contact SafiPay Support.", route: "/profile/security/login-activity" },
    PHONE_CHANGED: { title: "Phone number changed", body: "If you did not make this change, contact SafiPay Support.", route: "/profile/security/login-activity" },
    PROOF_REVIEWED: { title: "Transaction document review completed", body: `Your document review is ${status || "complete"}. Open SafiPay for details.`, route: "/account/requests" },
    DEPOSIT: { title: "Deposit status updated", body: `Your deposit is ${status || "updated"}. Open SafiPay for details.`, route: "/transactions" },
    WITHDRAWAL: { title: "Withdrawal status updated", body: `Your withdrawal is ${status || "updated"}. Open SafiPay for details.`, route: "/transactions" },
    TRANSFER: { title: "Transfer status updated", body: `Your transfer is ${status || "updated"}. Open SafiPay for details.`, route: "/transactions" },
    PAYMENT: { title: "Payment status updated", body: `Your payment is ${status || "updated"}. Open SafiPay for details.`, route: "/transactions" },
    CARD: { title: "Virtual card status updated", body: `Your card status is ${status || "updated"}.`, route: "/cards" },
    THREE_DS_CHALLENGE: {
      title: "Approve 3D Secure Purchase",
      body: payload.merchant
        ? `Confirm ${payload.amount ?? ""} ${payload.currency ?? ""} at ${payload.merchant}.`.trim()
        : "Open SafiPay to approve or decline your card purchase.",
      route: "/cards",
    },
    WALLET_ADJUSTMENT: { title: "Wallet balance updated", body: "A wallet balance adjustment was recorded.", route: "/transactions" },
    SUPPORT_REPLY: { title: "New reply from SafiPay Support", body: "Open SafiPay to read the latest reply.", route: "/support" },
    ADDRESS_APPEAL: { title: "Address appeal reviewed", body: "Open SafiPay to review the address appeal decision.", route: "/profile/personal-information" },
  };
  return copy[type] || { title: "Important SafiPay account update", body: "Open SafiPay to review this update.", route: "/notifications" };
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") || "";
  const expected = secret ? `Bearer ${secret}` : "";
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  if (!expected || suppliedBytes.length !== expectedBytes.length ||
      !timingSafeEqual(suppliedBytes, expectedBytes)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = getSupabaseAdmin();
  const { data, error } = await db.rpc("claim_customer_emails", { p_limit: 10 });
  if (error) return NextResponse.json({ error: "Unable to claim notices" }, { status: 503 });
  let sent = 0;
  let failed = 0;
  await Promise.all((data || []).map(async (row: {
    id: string; event_type: string; payload: Record<string, unknown>; email: string; full_name: string; attempts: number;
  }) => {
    const result = await sendCustomerEventEmail({
      to: row.email || "", fullName: row.full_name, eventType: row.event_type, payload: row.payload || {},
    });
    const update = result.sent
      ? { sent_at: new Date().toISOString(), lease_until: null, last_error: null }
      : { lease_until: null, last_error: (result.error || "Delivery failed").slice(0, 500),
          available_at: new Date(Date.now() + Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7)) * 1000).toISOString() };
    const saved = await db.from("customer_email_outbox").update(update).eq("id", row.id);
    if (result.sent && !saved.error) sent++; else failed++;
  }));
  const { data: pushRows, error: pushClaimError } = await db.rpc("claim_customer_pushes", { p_limit: 10 });
  let pushSent = 0;
  let pushFailed = pushClaimError ? 1 : 0;
  if (!pushClaimError) {
    await Promise.all((pushRows || []).map(async (row: {
      id: string; user_id: string; event_type: string; payload: Record<string, unknown>; attempts: number;
    }) => {
      const { data: devices, error: deviceError } = await db
        .from("user_push_devices").select("installation_id").eq("user_id", row.user_id);
      if (deviceError) {
        pushFailed++;
        await db.from("customer_push_outbox").update({
          lease_until: null, last_error: deviceError.message.slice(0, 500),
          available_at: new Date(Date.now() + Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7)) * 1000).toISOString(),
        }).eq("id", row.id);
        return;
      }
      const tokens = (devices || []).map((device: { installation_id: string }) => device.installation_id);
      if (!tokens.length) {
        await db.from("customer_push_outbox").update({ sent_at: new Date().toISOString(), lease_until: null }).eq("id", row.id);
        pushSent++;
        return;
      }
      try {
        const copy = pushCopy(row.event_type, row.payload || {});
        const result = await getFirebaseMessaging().sendEachForMulticast({
          tokens,
          notification: { title: copy.title, body: copy.body },
          data: { eventId: row.id, type: row.event_type, route: copy.route },
          android: { priority: "high", notification: { channelId: "safipay_activity", sound: "default" } },
          apns: { headers: { "apns-priority": "10" }, payload: { aps: { sound: "default" } } },
          webpush: {
            notification: {
              title: copy.title,
              body: copy.body,
              icon: "https://web.safipay.net/icons/Icon-192.png",
            },
            fcmOptions: { link: `https://web.safipay.net/#${copy.route}` },
          },
        });
        const invalidTokens = result.responses.flatMap((response, index) =>
          !response.success && ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(response.error?.code || "")
            ? [tokens[index]] : []);
        if (invalidTokens.length) await db.from("user_push_devices").delete().in("installation_id", invalidTokens);
        if (result.successCount > 0) {
          const saved = await db.from("customer_push_outbox").update({
            sent_at: new Date().toISOString(), lease_until: null, last_error: null,
          }).eq("id", row.id);
          if (saved.error) pushFailed++; else pushSent++;
        } else {
          const reason = result.responses.find((response) => response.error)?.error?.message || "Push delivery failed";
          pushFailed++;
          await db.from("customer_push_outbox").update({
            lease_until: null, last_error: reason.slice(0, 500),
            available_at: new Date(Date.now() + Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7)) * 1000).toISOString(),
          }).eq("id", row.id);
        }
      } catch (error) {
        pushFailed++;
        const reason = error instanceof Error ? error.message : "Push delivery failed";
        await db.from("customer_push_outbox").update({
          lease_until: null, last_error: reason.slice(0, 500),
          available_at: new Date(Date.now() + Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7)) * 1000).toISOString(),
        }).eq("id", row.id);
      }
    }));
  }
  return NextResponse.json({ emailSent: sent, emailFailed: failed, pushSent, pushFailed }, {
    status: failed || pushFailed ? 503 : 200,
  });
}
