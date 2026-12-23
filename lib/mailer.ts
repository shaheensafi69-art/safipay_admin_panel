import nodemailer from "nodemailer";

export interface EmailSendResult {
  sent: boolean;
  messageId?: string;
  error?: string;
}

function getSmtpTransporter(kind: "security" | "support" = "security") {
  if (kind === "support") {
    const host = (
      process.env.SUPPORT_SMTP_HOST ||
      process.env.SMTP_HOST ||
      "smtp.hostinger.com"
    ).trim();
    const port = Number(
      process.env.SUPPORT_SMTP_PORT || process.env.SMTP_PORT || "465"
    );
    const secure =
      process.env.SUPPORT_SMTP_SECURE !== undefined
        ? process.env.SUPPORT_SMTP_SECURE === "true"
        : port === 465;
    const user = (
      process.env.SUPPORT_SMTP_USER || "support@safipay.net"
    ).trim();
    const pass =
      process.env.SUPPORT_SMTP_PASS || process.env.SMTP_PASS || "";
    if (!pass) {
      throw new Error("Missing SUPPORT_SMTP_PASS in admin_panel/.env.local");
    }
    return nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });
  }

  const host = (process.env.SMTP_HOST || "smtp.hostinger.com").trim();
  const port = Number(process.env.SMTP_PORT || "465");
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === "true"
      : port === 465;
  const user = (process.env.SMTP_USER || "no-reply@safipay.net").trim();
  const pass = process.env.SMTP_PASS || "";

  if (!pass) {
    throw new Error("Missing SMTP_PASS in admin_panel/.env.local");
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSafiPayEmailHtml(params: {
  badge: string;
  badgeColor: string;
  badgeBg: string;
  heading: string;
  greetingName: string;
  bodyParagraphs: string[];
  highlightBox?: { title: string; lines: string[]; tone?: "success" | "danger" | "neutral" };
  footerNote: string;
}): string {
  const boxBorder =
    params.highlightBox?.tone === "danger"
      ? "#f3c5c5"
      : params.highlightBox?.tone === "success"
      ? "#bce4d1"
      : "#d8e6e1";
  const boxBg =
    params.highlightBox?.tone === "danger"
      ? "#fdf3f3"
      : params.highlightBox?.tone === "success"
      ? "#effaf4"
      : "#f3f8f6";

  const boxHtml = params.highlightBox
    ? `
      <div style="margin:22px 0;padding:18px 20px;border-radius:16px;background:${boxBg};border:1px solid ${boxBorder};">
        <div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:#173C37;margin-bottom:8px;">
          ${escapeHtml(params.highlightBox.title)}
        </div>
        ${params.highlightBox.lines
          .map(
            (line) =>
              `<div style="font-size:14px;line-height:1.6;color:#172B28;margin:4px 0;">${escapeHtml(
                line
              )}</div>`
          )
          .join("")}
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:28px 16px;background:#F7F9F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#172B28;">
  <div style="max-width:580px;margin:0 auto;background:#FFFFFF;border-radius:26px;border:1px solid #E8EEEB;overflow:hidden;box-shadow:0 12px 32px rgba(23,60,55,0.08);">
    <div style="background:linear-gradient(135deg,#2EA08A 0%,#173C37 100%);padding:26px 28px;color:#FFFFFF;">
      <div style="font-size:21px;font-weight:800;letter-spacing:-0.02em;">SafiPay</div>
      <div style="font-size:11px;font-weight:700;opacity:0.82;letter-spacing:0.08em;text-transform:uppercase;margin-top:3px;">SAFI INTERNATIONAL CAPITAL LTD</div>
    </div>
    <div style="padding:28px;">
      <span style="display:inline-block;padding:5px 12px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;background:${params.badgeBg};color:${params.badgeColor};">
        ${escapeHtml(params.badge)}
      </span>
      <h1 style="margin:16px 0 12px;font-size:22px;line-height:1.3;font-weight:800;color:#172B28;">
        ${escapeHtml(params.heading)}
      </h1>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#172B28;">
        Dear <strong>${escapeHtml(params.greetingName)}</strong>,
      </p>
      ${params.bodyParagraphs
        .map(
          (p) =>
            `<p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:#475D57;">${escapeHtml(
              p
            )}</p>`
        )
        .join("")}
      ${boxHtml}
      <p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#6E827B;">
        ${escapeHtml(params.footerNote)}
      </p>
    </div>
    <div style="padding:18px 28px;background:#F3F8F6;border-top:1px solid #E8EEEB;font-size:11px;color:#7C9089;line-height:1.5;">
      This is an automated compliance and security notice from SafiPay (safipay.net). Need help? Contact support@safipay.net or open Live Support inside your SafiPay mobile app.
    </div>
  </div>
</body>
</html>`;
}

export async function sendDecisionEmail(params: {
  to: string;
  fullName: string;
  category: "KYC" | "ADDRESS_APPEAL" | "CARD" | "WALLET_ADJUSTMENT" | "SUPPORT_TICKET";
  status: "APPROVED" | "REJECTED" | "FROZEN" | "UNFROZEN" | "CLOSED" | "CREDITED" | "DEBITED" | "REPLIED";
  reason?: string;
  details?: string[];
}): Promise<EmailSendResult> {
  const recipient = (params.to || "").trim();
  if (!recipient || !recipient.includes("@")) {
    return { sent: false, error: "Customer has no valid email address." };
  }

  try {
    const transporter = getSmtpTransporter();
    const fromName = (process.env.SMTP_FROM_NAME || "SafiPay Security").trim();
    const fromEmail = (process.env.SMTP_FROM_EMAIL || "no-reply@safipay.net").trim();

    let subject = "SafiPay Account Notification";
    let badge = "Compliance Update";
    let badgeColor = "#173C37";
    let badgeBg = "#EAF3F0";
    let heading = "Account Status Updated";
    let bodyParagraphs: string[] = [];
    let highlightBox:
      | { title: string; lines: string[]; tone?: "success" | "danger" | "neutral" }
      | undefined;

    if (params.category === "KYC" && params.status === "APPROVED") {
      subject = "SafiPay Identity Verification (KYC) Approved";
      badge = "KYC Approved";
      badgeColor = "#1C8559";
      badgeBg = "#E7F7EF";
      heading = "Your Identity Has Been Verified";
      bodyParagraphs = [
        "Congratulations! Our compliance team has reviewed and approved your identity verification documents.",
        "Full SafiPay account capabilities—including Virtual Visa Card issuance, Crypto deposits, Visa Direct, and P2P transfers—are now unlocked in your mobile app.",
      ];
      highlightBox = {
        title: "Verification Summary",
        lines: [
          "Status: APPROVED",
          ...(params.details || []),
          ...(params.reason ? [`Reviewer Note: ${params.reason}`] : []),
        ],
        tone: "success",
      };
    } else if (params.category === "KYC" && params.status === "REJECTED") {
      subject = "Action Required: SafiPay Identity Verification Update";
      badge = "KYC Rejected";
      badgeColor = "#C93E3E";
      badgeBg = "#FDECEC";
      heading = "Identity Verification Requires Resubmission";
      bodyParagraphs = [
        "Our compliance team reviewed your recent verification submission and could not approve it at this time.",
        "Please open the SafiPay app, go to Verification, correct the item noted below, and upload clear, uncropped images of your document and selfie.",
      ];
      highlightBox = {
        title: "Reason for Rejection",
        lines: [
          params.reason || "Submitted document image was unclear or details did not match.",
          ...(params.details || []),
        ],
        tone: "danger",
      };
    } else if (params.category === "ADDRESS_APPEAL" && params.status === "APPROVED") {
      subject = "SafiPay Residential Address Change Approved";
      badge = "Address Updated";
      badgeColor = "#1C8559";
      badgeBg = "#E7F7EF";
      heading = "Your Residential Address Appeal Was Approved";
      bodyParagraphs = [
        "Our compliance desk has approved your residential address change appeal and updated your verified SafiPay profile.",
      ];
      highlightBox = {
        title: "Updated Verified Address",
        lines: [
          ...(params.details || []),
          ...(params.reason ? [`Admin Note: ${params.reason}`] : []),
        ],
        tone: "success",
      };
    } else if (params.category === "ADDRESS_APPEAL" && params.status === "REJECTED") {
      subject = "SafiPay Address Change Appeal Update";
      badge = "Appeal Declined";
      badgeColor = "#C93E3E";
      badgeBg = "#FDECEC";
      heading = "Your Address Change Appeal Was Not Approved";
      bodyParagraphs = [
        "After reviewing your residential address appeal and supporting proof document, we could not approve the requested change.",
        "You may submit a new appeal with a clearer utility bill, bank statement, or residency document.",
      ];
      highlightBox = {
        title: "Compliance Review Reason",
        lines: [
          params.reason || "Supporting proof of address could not be verified.",
          ...(params.details || []),
        ],
        tone: "danger",
      };
    } else if (params.category === "CARD") {
      subject = `SafiPay Virtual Visa Card ${params.status}`;
      badge = `Card ${params.status}`;
      badgeColor = params.status === "UNFROZEN" ? "#1C8559" : "#C93E3E";
      badgeBg = params.status === "UNFROZEN" ? "#E7F7EF" : "#FDECEC";
      heading = `Virtual Visa Card Status: ${params.status}`;
      bodyParagraphs = [
        `An administrative action updated your SafiPay Virtual Visa card status to ${params.status}.`,
      ];
      highlightBox = {
        title: "Card Action Details",
        lines: [
          ...(params.details || []),
          ...(params.reason ? [`Note: ${params.reason}`] : []),
        ],
        tone: params.status === "UNFROZEN" ? "success" : "neutral",
      };
    } else if (params.category === "WALLET_ADJUSTMENT") {
      subject = `SafiPay Wallet ${params.status === "CREDITED" ? "Credit" : "Debit"} Notice`;
      badge = `Wallet ${params.status}`;
      badgeColor = params.status === "CREDITED" ? "#1C8559" : "#C7851C";
      badgeBg = params.status === "CREDITED" ? "#E7F7EF" : "#FEF6E7";
      heading = `Your SafiPay Wallet Was ${params.status === "CREDITED" ? "Credited" : "Adjusted"}`;
      bodyParagraphs = [
        "An authorized SafiPay finance adjustment has been recorded on your USD wallet ledger.",
      ];
      highlightBox = {
        title: "Ledger Adjustment Summary",
        lines: [
          ...(params.details || []),
          ...(params.reason ? [`Reason: ${params.reason}`] : []),
        ],
        tone: params.status === "CREDITED" ? "success" : "neutral",
      };
    } else if (params.category === "SUPPORT_TICKET") {
      subject = "SafiPay Support Ticket Update";
      badge = "Concierge Reply";
      badgeColor = "#173C37";
      badgeBg = "#EAF3F0";
      heading = "New Response on Your Support Ticket";
      bodyParagraphs = [
        "Our support specialist has reviewed and replied to your support ticket.",
      ];
      highlightBox = {
        title: "Support Response",
        lines: [
          ...(params.reason ? [params.reason] : []),
          ...(params.details || []),
        ],
        tone: "neutral",
      };
    }

    const html = buildSafiPayEmailHtml({
      badge,
      badgeColor,
      badgeBg,
      heading,
      greetingName: params.fullName || "Valued Customer",
      bodyParagraphs,
      highlightBox,
      footerNote: "Thank you for banking beyond borders with SafiPay.",
    });

    const info = await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to: recipient,
      subject,
      html,
    });

    return { sent: true, messageId: info.messageId };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : "Failed to send SMTP email",
    };
  }
}

export async function sendSupportTicketEmail(params: {
  to: string;
  fullName: string;
  ticketRef: string;
  ticketSubject: string;
  ticketStatus: string;
  adminName: string;
  replyBody: string;
  attachment?: { filename: string; content: Buffer; contentType?: string } | null;
}): Promise<EmailSendResult> {
  const recipient = (params.to || "").trim();
  if (!recipient || !recipient.includes("@")) {
    return { sent: false, error: "Customer has no valid email address." };
  }

  try {
    const transporter = getSmtpTransporter("support");
    const fromName = (
      process.env.SUPPORT_SMTP_FROM_NAME || "SafiPay Support"
    ).trim();
    const fromEmail = (
      process.env.SUPPORT_SMTP_FROM_EMAIL || "support@safipay.net"
    ).trim();

    const html = buildSafiPayEmailHtml({
      badge: `Ticket ${params.ticketRef} • ${params.ticketStatus}`,
      badgeColor: params.ticketStatus === "RESOLVED" ? "#1C8559" : "#173C37",
      badgeBg: params.ticketStatus === "RESOLVED" ? "#E7F7EF" : "#EAF3F0",
      heading: `Update on "${params.ticketSubject}"`,
      greetingName: params.fullName || "Valued Customer",
      bodyParagraphs: [
        `${params.adminName} from SafiPay Support has reviewed your request and sent the message below:`,
      ],
      highlightBox: {
        title: `Official Reply from ${params.adminName}`,
        lines: params.replyBody.split("\n").filter(Boolean),
        tone: params.ticketStatus === "RESOLVED" ? "success" : "neutral",
      },
      footerNote:
        "You can reply directly to support@safipay.net or open Live Support inside your SafiPay app.",
    });

    const info = await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      replyTo: fromEmail,
      to: recipient,
      subject: `[${params.ticketRef}] ${params.ticketSubject}`,
      html,
      attachments: params.attachment
        ? [
            {
              filename: params.attachment.filename,
              content: params.attachment.content,
              contentType: params.attachment.contentType,
            },
          ]
        : undefined,
    });

    return { sent: true, messageId: info.messageId };
  } catch (err) {
    return {
      sent: false,
      error:
        err instanceof Error ? err.message : "Failed to send support email",
    };
  }
}

export async function sendCustomerEventEmail(params: {
  to: string;
  fullName: string;
  eventType: string;
  payload: Record<string, unknown>;
}): Promise<EmailSendResult> {
  const events: Record<string, { heading: string; message: string; badge: string }> = {
    ACCOUNT_FROZEN: { heading: "Your account has been restricted", message: "Financial activity is currently restricted. Review the instructions in your SafiPay app or contact support.", badge: "Account security" },
    ACCOUNT_REOPENED: { heading: "Your account access has been restored", message: "Your account restriction has been removed. Available services can now be accessed in SafiPay.", badge: "Account security" },
    PROOF_REQUEST: { heading: "Documentation required for a transaction", message: "Our compliance team needs supporting documentation for a transaction. Open SafiPay to securely submit the requested document.", badge: "Action required" },
    LOGIN: { heading: "New sign in to SafiPay", message: "A new session was created for your account. If this was not you, secure your account and contact support immediately.", badge: "Security alert" },
    DEPOSIT: { heading: "Your deposit has been credited", message: "A deposit was credited to your SafiPay account.", badge: "Deposit" },
    WITHDRAWAL: { heading: "Withdrawal status update", message: "Your withdrawal status has changed. Open SafiPay for the latest details.", badge: "Withdrawal" },
    TRANSFER: { heading: "Transfer confirmation", message: "A transfer was recorded on your SafiPay account.", badge: "Transfer" },
    PAYMENT: { heading: "Payment status update", message: "A payment was recorded on your SafiPay account.", badge: "Payment" },
    CARD: { heading: "Virtual card status update", message: "An administrative action changed a virtual card on your SafiPay account.", badge: "Card security" },
    WALLET_ADJUSTMENT: { heading: "Wallet balance update", message: "An authorized SafiPay wallet adjustment was recorded.", badge: "Wallet activity" },
    SUPPORT_REPLY: { heading: "New reply from SafiPay Support", message: "Our support team sent you a new message. Sign in to SafiPay to review it.", badge: "Support update" },
    ADDRESS_APPEAL: { heading: "Address appeal reviewed", message: "Our compliance team reviewed your address appeal. Open SafiPay to review the decision.", badge: "Account update" },
    PASSWORD_CHANGED: { heading: "Your SafiPay password was changed", message: "A password change was recorded for your account. Contact SafiPay Support immediately if you did not make this change.", badge: "Security alert" },
    EMAIL_CHANGED: { heading: "Your SafiPay email was changed", message: "An account email change was recorded. Contact SafiPay Support immediately if you did not make this change.", badge: "Security alert" },
    PHONE_CHANGED: { heading: "Your SafiPay phone number was changed", message: "An account phone number change was recorded. Contact SafiPay Support immediately if you did not make this change.", badge: "Security alert" },
    PROOF_REVIEWED: { heading: "Transaction document review completed", message: "Our compliance team completed a review of your transaction document. Open SafiPay for the outcome.", badge: "Compliance update" },
  };
  const event = events[params.eventType];
  if (!event || !params.to.includes("@")) return { sent: false, error: "Invalid event or recipient" };
  try {
    const isSupport = params.eventType === "SUPPORT_REPLY";
    const transport = getSmtpTransporter(isSupport ? "support" : "security");
    const fromName = isSupport
      ? (process.env.SUPPORT_SMTP_FROM_NAME || "SafiPay Support").trim()
      : (process.env.SMTP_FROM_NAME || "SafiPay Security").trim();
    const fromEmail = isSupport
      ? (process.env.SUPPORT_SMTP_FROM_EMAIL || "support@safipay.net").trim()
      : (process.env.SMTP_FROM_EMAIL || "no-reply@safipay.net").trim();
    const p = params.payload;
    const lines = [
      p.reference && `Reference: ${String(p.reference)}`,
      p.reason && `Reason: ${String(p.reason)}`,
      p.instructions && `Required action: ${String(p.instructions)}`,
      p.amount && `Amount: ${String(p.amount)} ${String(p.asset || "")}`,
      p.status && `Status: ${String(p.status)}`,
      p.direction && `Direction: ${String(p.direction)}`,
      p.time && `Time: ${String(p.time)}`,
    ].filter((line): line is string => typeof line === "string");
    const html = buildSafiPayEmailHtml({
      badge: event.badge, badgeColor: "#173C37", badgeBg: "#EAF3F0",
      heading: event.heading, greetingName: params.fullName || "Valued Customer",
      bodyParagraphs: [event.message],
      highlightBox: lines.length ? { title: "Details", lines, tone: "neutral" } : undefined,
      footerNote: "Open the SafiPay app to review this notice. Never share your PIN or password.",
    });
    const info = await transport.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      replyTo: "support@safipay.net", to: params.to, subject: `SafiPay | ${event.heading}`, html,
      text: [`Dear ${params.fullName || "Valued Customer"},`, event.message, ...lines, "Contact support@safipay.net for assistance."].join("\n\n"),
    });
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : "SMTP delivery failed" };
  }
}
