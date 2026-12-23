import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { sendDecisionEmail } from "@/lib/mailer";
import { safeSelect } from "@/lib/supabase-admin";

export async function GET() {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const [telegramRecipients, settingsRows] = await Promise.all([
      safeSelect("telegram_admin_recipients"),
      safeSelect("platform_settings", { limit: 1 }),
    ]);

    const ktapKey = (process.env.KTAP_API_KEY || "").trim();
    const ktapMode =
      !ktapKey || ktapKey.startsWith("PENDING_") ? "SIMULATION" : "PRODUCTION";

    return NextResponse.json(
      {
        activeAdmin,
        infrastructure: {
          supabaseUrl: process.env.SUPABASE_URL || "",
          supabaseConfigured: Boolean(
            process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
          ),
          r2Configured: Boolean(
            process.env.R2_ACCOUNT_ID &&
              process.env.R2_ACCESS_KEY_ID &&
              process.env.R2_SECRET_ACCESS_KEY
          ),
          r2BucketName: process.env.R2_BUCKET_NAME || "safipay-kyc-private",
          ktapBaseUrl: process.env.KTAP_BASE_URL || "https://api.ktap.io/v1",
          ktapMode,
          smtpHost: process.env.SMTP_HOST || "smtp.hostinger.com",
          smtpPort: Number(process.env.SMTP_PORT || "465"),
          smtpSenderEmail: process.env.SMTP_FROM_EMAIL || "no-reply@safipay.net",
          smtpConfigured: Boolean(process.env.SMTP_PASS),
          telegramBotConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
          telegramRecipientsCount: telegramRecipients.filter((r) => r.is_active)
            .length,
          maintenanceMode: Boolean(settingsRows[0]?.maintenance_mode ?? false),
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load system settings";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const active = await requireAdminSession();
    if (!active) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as {
      action: "TEST_SMTP" | "TEST_TELEGRAM";
      targetEmail?: string;
      chatId?: string;
    };

    if (body.action === "TEST_SMTP") {
      const target = body.targetEmail?.trim() || active.email || "";
      const res = await sendDecisionEmail({
        to: target,
        fullName: active?.fullName || "SafiPay Admin",
        category: "KYC",
        status: "APPROVED",
        reason: "SMTP Hostinger test notification triggered from Admin Console Settings.",
        details: ["Sender: no-reply@safipay.net", "Transport: SSL/TLS Port 465"],
      });
      if (!res.sent) {
        return NextResponse.json(
          { error: res.error || "SMTP test failed" },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, message: `Test email sent to ${target}` });
    }

    if (body.action === "TEST_TELEGRAM") {
      const botToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
      const recipients = await safeSelect<{ chat_id: string }>("telegram_admin_recipients", {
        filters: [{ column: "is_active", op: "eq", value: "true" }],
        limit: 1,
      });
      const chatId = body.chatId?.trim() || recipients[0]?.chat_id;

      if (!chatId) {
        return NextResponse.json({ error: "No active Telegram recipient configured." }, { status: 400 });
      }

      if (!botToken) {
        return NextResponse.json(
          { error: "TELEGRAM_BOT_TOKEN missing in .env.local" },
          { status: 400 }
        );
      }

      const r = await fetch(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: "✅ SafiPay Admin Console ping: @safipay_bot live connection verified.",
          }),
        }
      );
      if (!r.ok) {
        const errTxt = await r.text();
        return NextResponse.json(
          { error: `Telegram API error: ${errTxt}` },
          { status: 500 }
        );
      }
      return NextResponse.json({
        ok: true,
        message: `Telegram test ping sent to chat ${chatId}`,
      });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Test failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
