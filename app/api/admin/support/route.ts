import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { sendSupportTicketEmail } from "@/lib/mailer";
import { createR2PresignedGetUrl, extractR2ObjectKey } from "@/lib/r2-signer";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

function resolveCountryName(iso2: string, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  const code = iso2.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code)) {
    try {
      return regionNames.of(code) || code;
    } catch {
      return code;
    }
  }
  return "";
}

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

    const threadId = request.nextUrl.searchParams.get("threadId") || "";
    const ticketId = request.nextUrl.searchParams.get("ticketId") || "";

    const [
      threads,
      tickets,
      telegramRecipients,
      profiles,
      usersProfile,
      wallets,
      cards,
      virtualCards,
      auditLogs,
    ] = await Promise.all([
      safeSelect("support_chat_threads", { orderBy: "updated_at", limit: 300 }),
      safeSelect("support_tickets", { orderBy: "created_at", limit: 300 }),
      safeSelect("telegram_admin_recipients", {
        orderBy: "created_at",
        ascending: true,
      }),
      safeSelect("profiles"),
      safeSelect("users_profile"),
      safeSelect("wallets"),
      safeSelect("cards"),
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

    const walletMap = new Map<string, number>();
    for (const w of wallets) {
      const uid = str(w.user_id);
      if (uid) walletMap.set(uid, (walletMap.get(uid) ?? 0) + num(w.available_balance));
    }

    const cardsMap = new Map<string, number>();
    for (const c of [...cards, ...virtualCards]) {
      const uid = str(c.user_id);
      if (uid) cardsMap.set(uid, (cardsMap.get(uid) ?? 0) + 1);
    }

    const netMap = new Map<
      string,
      {
        ip: string;
        device: string;
        countryCode: string;
        countryName: string;
        city: string;
      }
    >();
    for (const l of auditLogs) {
      const uid = str(l.user_id);
      if (!uid || netMap.has(uid)) continue;
      const meta =
        typeof l.metadata === "object" && l.metadata ? (l.metadata as AnyRow) : {};
      const cc = str(meta.country_code).toUpperCase();
      netMap.set(uid, {
        ip: str(l.ip_address),
        device: str(l.device_name || meta.device_model),
        countryCode: cc,
        countryName: resolveCountryName(cc, str(meta.country_name)),
        city: str(meta.city),
      });
    }

    const makeCustomerContext = (userId: string) => {
      const p = profileMap.get(userId) ?? {};
      const net = netMap.get(userId);
      const fullName =
        str(p.full_name) ||
        `${str(p.first_name)} ${str(p.last_name)}`.trim() ||
        str(p.email).split("@")[0] ||
        "Customer";
      const profileCc = str(
        p.country_residence || p.country_code || net?.countryCode || "AF"
      ).toUpperCase();
      const onlineCc = (net?.countryCode || profileCc).toUpperCase();
      return {
        userId,
        fullName,
        safiTag: str(p.safi_tag || p.safipay_tag),
        email: str(p.email),
        phone: str(p.phone_number || p.phone),
        countryCode: profileCc,
        kycStatus: str(p.kyc_status, "UNVERIFIED").toUpperCase(),
        isFrozen: Boolean(p.is_blacklisted || p.is_account_frozen),
        walletBalanceUsd: walletMap.get(userId) ?? 0,
        cardsCount: cardsMap.get(userId) ?? 0,
        latestIp: net?.ip ?? "",
        latestDevice: net?.device ?? "",
        latestCity: net?.city ?? "",
        latestCountryCode: onlineCc,
        latestCountryName: resolveCountryName(onlineCc, net?.countryName),
      };
    };

    const enrichedThreads = threads.map((t) => ({
      id: str(t.id),
      userId: str(t.user_id),
      subject: str(t.subject, "Live Concierge Support"),
      status: str(t.status, "OPEN").toUpperCase(),
      assignedAdminId: str(t.assigned_admin_id),
      assignedAdminName: str(t.assigned_admin_name),
      adminJoinedAt: str(t.admin_joined_at),
      lastMessagePreview: str(t.last_message_preview),
      createdAt: str(t.created_at),
      updatedAt: str(t.updated_at),
      customer: makeCustomerContext(str(t.user_id)),
    }));

    const enrichedTickets = tickets.map((t) => ({
      id: str(t.id),
      userId: str(t.user_id),
      ticketRef: str(t.ticket_ref || str(t.id).slice(0, 8)),
      subject: str(t.subject),
      category: str(t.category, "GENERAL").toUpperCase(),
      status: str(t.status, "OPEN").toUpperCase(),
      priority: str(t.priority, "NORMAL").toUpperCase(),
      description: str(t.description),
      attachmentR2Key: str(t.attachment_r2_key),
      attachmentName: str(t.attachment_name),
      attachmentMime: str(t.attachment_mime),
      createdAt: str(t.created_at),
      updatedAt: str(t.updated_at),
      customer: makeCustomerContext(str(t.user_id)),
    }));

    const activeThreadId = threadId || enrichedThreads[0]?.id || "";
    const activeTicketId = ticketId || enrichedTickets[0]?.id || "";

    const [threadMessages, ticketMessages] = await Promise.all([
      activeThreadId
        ? safeSelect("support_chat_messages", {
            filters: [{ column: "thread_id", op: "eq", value: activeThreadId }],
            orderBy: "created_at",
            ascending: true,
            limit: 300,
          })
        : Promise.resolve([]),
      activeTicketId
        ? safeSelect("ticket_messages", {
            filters: [{ column: "ticket_id", op: "eq", value: activeTicketId }],
            orderBy: "created_at",
            ascending: true,
            limit: 100,
          })
        : Promise.resolve([]),
    ]);

    return NextResponse.json(
      {
        activeAdmin,
        threads: enrichedThreads,
        tickets: enrichedTickets,
        threadMessages,
        ticketMessages,
        telegramRecipients,
        summary: {
          openChats: enrichedThreads.filter(
            (t) => !["RESOLVED", "CLOSED"].includes(t.status)
          ).length,
          openTickets: enrichedTickets.filter(
            (t) => !["RESOLVED", "CLOSED"].includes(t.status)
          ).length,
          activeTelegramAdmins: telegramRecipients.filter((r) => r.is_active)
            .length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to load support center";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as {
      mode:
        | "JOIN_CHAT"
        | "SEND_CHAT_MESSAGE"
        | "UPDATE_CHAT_STATUS"
        | "REPLY_TICKET"
        | "UPDATE_TICKET_STATUS";
      threadId?: string;
      ticketId?: string;
      userId?: string;
      message?: string;
      status?: string;
      notifyEmail?: boolean;
      attachmentR2Key?: string;
      attachmentName?: string;
      attachmentMime?: string;
    };

    const supabase = getSupabaseAdmin();
    const adminName = activeAdmin.fullName || "SafiPay Specialist";
    const now = new Date().toISOString();

    if (body.mode === "JOIN_CHAT" && body.threadId && body.userId) {
      await supabase
        .from("support_chat_threads")
        .update({
          status: "ASSIGNED",
          assigned_admin_id: activeAdmin?.id || null,
          assigned_admin_name: adminName,
          admin_joined_at: now,
          updated_at: now,
        })
        .eq("id", body.threadId);

      await supabase.from("support_chat_messages").insert({
        thread_id: body.threadId,
        user_id: body.userId,
        sender_role: "SYSTEM",
        sender_name: adminName,
        message: `${adminName} joined the live support chat.`,
        is_read: false,
      });

      return NextResponse.json({ ok: true, adminName });
    }

    if (body.mode === "SEND_CHAT_MESSAGE" && body.threadId && body.userId) {
      const msgText = (body.message || "").trim();
      const hasFile = Boolean(body.attachmentR2Key);
      if (!msgText && !hasFile) {
        return NextResponse.json({ error: "Empty message" }, { status: 400 });
      }

      const { data: thread } = await supabase
        .from("support_chat_threads")
        .select("status, assigned_admin_name")
        .eq("id", body.threadId)
        .maybeSingle();

      const curStatus = String(thread?.status || "OPEN").toUpperCase();
      if (curStatus === "RESOLVED" || curStatus === "CLOSED") {
        return NextResponse.json(
          { error: "Conversation is resolved. Reopen or let user start a new chat." },
          { status: 400 }
        );
      }

      // Auto-assign admin name on first reply if not joined yet
      if (!thread?.assigned_admin_name) {
        await supabase
          .from("support_chat_threads")
          .update({
            status: "ASSIGNED",
            assigned_admin_id: activeAdmin.id,
            assigned_admin_name: adminName,
            admin_joined_at: now,
          })
          .eq("id", body.threadId);
      }

      const finalMsg =
        msgText || `Sent attachment (${body.attachmentName || "file"})`;

      await supabase.from("support_chat_messages").insert({
        thread_id: body.threadId,
        user_id: body.userId,
        sender_role: "ADMIN",
        sender_name: adminName,
        message: finalMsg,
        attachment_r2_key: body.attachmentR2Key || null,
        attachment_name: body.attachmentName || null,
        attachment_mime: body.attachmentMime || null,
        is_read: false,
      });

      await supabase
        .from("support_chat_threads")
        .update({
          last_message_preview: finalMsg,
          updated_at: now,
        })
        .eq("id", body.threadId);

      await supabase.rpc("enqueue_customer_email", {
        p_key: `support-chat:${body.threadId}:${now}`,
        p_user: body.userId,
        p_type: "SUPPORT_REPLY",
        p_payload: { reason: finalMsg.slice(0, 1000), status: "REPLY" },
      });

      return NextResponse.json({ ok: true });
    }

    if (body.mode === "UPDATE_CHAT_STATUS" && body.threadId && body.userId) {
      const nextStatus = (body.status || "RESOLVED").toUpperCase();
      await supabase
        .from("support_chat_threads")
        .update({ status: nextStatus, updated_at: now })
        .eq("id", body.threadId);

      await supabase.from("support_chat_messages").insert({
        thread_id: body.threadId,
        user_id: body.userId,
        sender_role: "SYSTEM",
        sender_name: adminName,
        message: `Conversation marked ${nextStatus} by ${adminName}.`,
        is_read: false,
      });
      await supabase.rpc("enqueue_customer_email", {
        p_key: `support-chat-status:${body.threadId}:${nextStatus}:${now}`,
        p_user: body.userId,
        p_type: "SUPPORT_REPLY",
        p_payload: { status: nextStatus },
      });

      return NextResponse.json({ ok: true, status: nextStatus });
    }

    if (body.mode === "REPLY_TICKET" && body.ticketId && body.userId) {
      const msgText = (body.message || "").trim();
      const nextStatus = (body.status || "IN_PROGRESS").toUpperCase();
      if (!msgText && !body.attachmentR2Key) {
        return NextResponse.json(
          { error: "Reply message or attachment cannot be empty" },
          { status: 400 }
        );
      }

      const finalMsg =
        msgText || `Attached file (${body.attachmentName || "document"})`;

      await supabase.from("ticket_messages").insert({
        ticket_id: body.ticketId,
        sender_type: "ADMIN",
        sender_id: activeAdmin.id,
        message: `${adminName}: ${finalMsg}`,
        attachment_r2_key: body.attachmentR2Key || null,
        attachment_name: body.attachmentName || null,
        attachment_mime: body.attachmentMime || null,
      });

      await supabase
        .from("support_tickets")
        .update({ status: nextStatus, updated_at: now })
        .eq("id", body.ticketId);

      const noticeKey = `support-ticket:${body.ticketId}:${now}`;
      await supabase.rpc("enqueue_customer_push_notice", {
        p_key: noticeKey,
        p_user: body.userId,
        p_type: "SUPPORT_REPLY",
        p_payload: { reason: finalMsg.slice(0, 1000), status: nextStatus },
      });

      await supabase.from("audit_logs").insert({
        user_id: body.userId,
        actor_role: activeAdmin.role,
        action: "SUPPORT_TICKET_REPLIED",
        resource_type: "support_tickets",
        resource_id: body.ticketId,
        details: {
          nextStatus,
          adminName,
          attachmentR2Key: body.attachmentR2Key || null,
        },
      });

      let emailSent = false;
      let emailError: string | undefined;
      {
        const [{ data: prof }, { data: ticket }] = await Promise.all([
          supabase
            .from("profiles")
            .select("email,first_name,last_name")
            .eq("id", body.userId)
            .maybeSingle(),
          supabase
            .from("support_tickets")
            .select("ticket_ref,subject")
            .eq("id", body.ticketId)
            .maybeSingle(),
        ]);

        let emailAttachment: {
          filename: string;
          content: Buffer;
          contentType?: string;
        } | null = null;
        if (body.attachmentR2Key) {
          try {
            const r2Key = extractR2ObjectKey(body.attachmentR2Key);
            const url = r2Key
              ? createR2PresignedGetUrl(r2Key, 300)
              : body.attachmentR2Key;
            const fileRes = await fetch(url);
            if (fileRes.ok) {
              emailAttachment = {
                filename: body.attachmentName || "attachment",
                content: Buffer.from(await fileRes.arrayBuffer()),
                contentType: body.attachmentMime || undefined,
              };
            }
          } catch {}
        }

        const res = await sendSupportTicketEmail({
          to: (prof?.email as string | undefined) || "",
          fullName:
            `${prof?.first_name ?? ""} ${prof?.last_name ?? ""}`.trim() ||
            "Customer",
          ticketRef: (ticket?.ticket_ref as string | undefined) || "TICKET",
          ticketSubject:
            (ticket?.subject as string | undefined) || "Support Inquiry",
          ticketStatus: nextStatus,
          adminName,
          replyBody: finalMsg,
          attachment: emailAttachment,
        });
        emailSent = res.sent;
        emailError = res.error;
        if (!res.sent) {
          const queued = await supabase.rpc("enqueue_customer_email", {
            p_key: noticeKey,
            p_user: body.userId,
            p_type: "SUPPORT_REPLY",
            p_payload: { reason: finalMsg.slice(0, 1000), status: nextStatus },
          });
          if (queued.error) emailError = `${emailError || "Email failed"}; retry queue unavailable`;
        }
      }

      return NextResponse.json({
        ok: true,
        status: nextStatus,
        emailSent,
        emailError,
      });
    }

    if (body.mode === "UPDATE_TICKET_STATUS" && body.ticketId) {
      const nextStatus = (body.status || "RESOLVED").toUpperCase();
      const { data: ticket } = await supabase
        .from("support_tickets").select("user_id").eq("id", body.ticketId).maybeSingle();
      await supabase
        .from("support_tickets")
        .update({ status: nextStatus, updated_at: now })
        .eq("id", body.ticketId);
      if (ticket?.user_id) {
        await supabase.rpc("enqueue_customer_email", {
          p_key: `support-ticket-status:${body.ticketId}:${nextStatus}:${now}`,
          p_user: ticket.user_id,
          p_type: "SUPPORT_REPLY",
          p_payload: { status: nextStatus },
        });
      }
      return NextResponse.json({ ok: true, status: nextStatus });
    }

    return NextResponse.json({ error: "Invalid support action" }, { status: 400 });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to process support action";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
