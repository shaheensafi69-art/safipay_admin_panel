import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import {
  addCompanyMailbox,
  deleteCompanyMessage,
  fetchAllMailboxCounts,
  fetchCompanyInbox,
  listCompanyMailboxes,
  markMessageSeen,
  sendCompanyEmail,
} from "@/lib/company-mail";

export async function GET(request: NextRequest) {
  try {
    await requireAdminSession();
    const mailboxes = await listCompanyMailboxes();
    if (request.nextUrl.searchParams.get("counts") === "1") {
      const counts = await fetchAllMailboxCounts();
      return NextResponse.json(
        {
          mailboxes: mailboxes.map(({ email, label, isDefault }) => ({
            email,
            label,
            isDefault,
          })),
          counts,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    const requested =
      request.nextUrl.searchParams.get("mailbox")?.trim().toLowerCase() ||
      mailboxes[0]?.email ||
      "support@safipay.net";
    const folder =
      request.nextUrl.searchParams.get("folder")?.trim() || "INBOX";

    const activeMailbox =
      mailboxes.find((m) => m.email === requested)?.email ||
      mailboxes[0]?.email ||
      "support@safipay.net";

    let messages: Awaited<ReturnType<typeof fetchCompanyInbox>> = [];
    let imapError: string | null = null;
    try {
      messages = await fetchCompanyInbox(activeMailbox, folder, 30);
    } catch (err) {
      imapError =
        err instanceof Error ? err.message : "Unable to connect to IMAP server.";
    }

    return NextResponse.json(
      {
        mailboxes: mailboxes.map(({ email, label, isDefault }) => ({
          email,
          label,
          isDefault,
        })),
        activeMailbox,
        folder,
        messages,
        imapError,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unauthorized";
    const status = message.toLowerCase().includes("unauthorized") ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdminSession();
    const body = await request.json();
    const action = String(body.action || "reply");

    if (action === "add_mailbox") {
      const email = String(body.email || "").trim().toLowerCase();
      const label = typeof body.label === "string" ? body.label : undefined;
      const password =
        typeof body.password === "string" ? body.password : undefined;
      const mailboxes = await addCompanyMailbox({ email, label, password });
      return NextResponse.json({
        ok: true,
        mailboxes: mailboxes.map(({ email: e, label: l, isDefault }) => ({
          email: e,
          label: l,
          isDefault,
        })),
      });
    }

    if (action === "mark_read") {
      await markMessageSeen(
        String(body.mailbox || ""),
        String(body.folder || "INBOX"),
        String(body.uid || "")
      );
      return NextResponse.json({ ok: true });
    }

    if (action === "delete") {
      await deleteCompanyMessage(
        String(body.mailbox || ""),
        String(body.folder || "INBOX"),
        String(body.uid || "")
      );
      return NextResponse.json({ ok: true });
    }

    const fromMailbox = String(body.fromMailbox || "").trim().toLowerCase();
    const to = String(body.to || "").trim();
    const cc = typeof body.cc === "string" ? body.cc.trim() : undefined;
    const bcc = typeof body.bcc === "string" ? body.bcc.trim() : undefined;
    const subject = String(body.subject || "").trim();
    const bodyText = String(body.bodyText || "").trim();
    const bodyHtml =
      typeof body.bodyHtml === "string" ? body.bodyHtml.trim() : undefined;
    const priority =
      body.priority === "high" || body.priority === "low"
        ? body.priority
        : "normal";
    const attachments = Array.isArray(body.attachments)
      ? body.attachments
          .filter(
            (a: unknown) =>
              a &&
              typeof (a as { filename?: unknown }).filename === "string" &&
              typeof (a as { contentBase64?: unknown }).contentBase64 ===
                "string"
          )
          .slice(0, 10)
      : undefined;
    const inReplyTo =
      typeof body.inReplyTo === "string" ? body.inReplyTo.trim() : undefined;

    if (!fromMailbox || !to || !subject || (!bodyText && !bodyHtml)) {
      return NextResponse.json(
        { error: "From mailbox, recipient, subject, and message are required." },
        { status: 400 }
      );
    }

    const sent = await sendCompanyEmail({
      fromMailbox,
      to,
      cc,
      bcc,
      subject,
      bodyText: bodyText || " ",
      bodyHtml,
      priority,
      attachments,
      inReplyTo,
    });

    return NextResponse.json({ ok: true, messageId: sent.messageId });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unable to process email action.";
    const status = message.toLowerCase().includes("unauthorized") ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
