"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BellRing,
  Bot,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileText,
  Globe,
  Lock,
  Mail,
  MessageSquareHeart,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Ticket,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from "lucide-react";
import type { AdminAccountPublic } from "@/lib/admin-auth";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

interface CustomerContext {
  userId: string;
  fullName: string;
  safiTag: string;
  email: string;
  phone: string;
  countryCode: string;
  kycStatus: string;
  isFrozen: boolean;
  walletBalanceUsd: number;
  cardsCount: number;
  latestIp: string;
  latestDevice: string;
  latestCity: string;
  latestCountryCode?: string;
  latestCountryName?: string;
}

interface ChatThreadItem {
  id: string;
  userId: string;
  subject: string;
  status: string;
  assignedAdminId: string;
  assignedAdminName: string;
  adminJoinedAt: string;
  lastMessagePreview: string;
  createdAt: string;
  updatedAt: string;
  customer: CustomerContext;
}

interface SupportTicketItem {
  id: string;
  userId: string;
  ticketRef: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  description: string;
  attachmentR2Key?: string;
  attachmentName?: string;
  attachmentMime?: string;
  createdAt: string;
  updatedAt: string;
  customer: CustomerContext;
}

type AnyRow = Record<string, unknown>;

interface SupportResponse {
  activeAdmin: AdminAccountPublic | null;
  threads: ChatThreadItem[];
  tickets: SupportTicketItem[];
  threadMessages: AnyRow[];
  ticketMessages: AnyRow[];
  telegramRecipients: AnyRow[];
  summary: {
    openChats: number;
    openTickets: number;
    activeTelegramAdmins: number;
  };
}

function s(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v != null ? String(v) : fallback;
}

export function SupportCenterClient() {
  const [tab, setTab] = useState<"chat" | "tickets" | "telegram">("chat");
  const [selectedThreadId, setSelectedThreadId] = useState<string>("");
  const [selectedTicketId, setSelectedTicketId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [ticketFilter, setTicketFilter] = useState("ALL");
  const [data, setData] = useState<SupportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [chatDraft, setChatDraft] = useState("");
  const [chatAttachment, setChatAttachment] = useState<{
    key: string;
    name: string;
    mime: string;
  } | null>(null);
  const [ticketReply, setTicketReply] = useState("");
  const [ticketAttachment, setTicketAttachment] = useState<{
    key: string;
    name: string;
    mime: string;
  } | null>(null);
  const [ticketNextStatus, setTicketNextStatus] = useState("RESOLVED");
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

  const chatFileRef = useRef<HTMLInputElement>(null);
  const ticketFileRef = useRef<HTMLInputElement>(null);

  const uploadAdminFile = async (
    file: File,
    target: "chat" | "ticket"
  ) => {
    setUploading(true);
    setToast(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/admin/r2-upload", {
        method: "POST",
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Upload failed");
      const att = {
        key: String(json.key),
        name: String(json.name || file.name),
        mime: String(json.mime || file.type || "application/octet-stream"),
      };
      if (target === "chat") setChatAttachment(att);
      else setTicketAttachment(att);
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "File upload failed",
      });
    } finally {
      setUploading(false);
    }
  };

  // Telegram Recipient Form
  const [tgChatId, setTgChatId] = useState("");
  const [tgName, setTgName] = useState("");
  const [tgRole, setTgRole] = useState("SUPPORT_ADMIN");
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const chatScrollRef = useRef<HTMLDivElement>(null);

  const fetchSupport = useCallback(async () => {
    const params = new URLSearchParams();
    if (selectedThreadId) params.set("threadId", selectedThreadId);
    if (selectedTicketId) params.set("ticketId", selectedTicketId);

    const res = await fetch(`/api/admin/support?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load support center");
    return json as SupportResponse;
  }, [selectedThreadId, selectedTicketId]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      const json = await fetchSupport();
      setData(json);
    } finally {
      setLoading(false);
    }
  }, [fetchSupport]);

  // Initial load + 4s live polling for real-time chat & ticket updates
  useEffect(() => {
    let active = true;
    const sync = () => {
      fetchSupport()
        .then((json) => {
          if (!active) return;
          setData(json);
          if (!selectedThreadId && json.threads.length > 0) {
            setSelectedThreadId(json.threads[0].id);
          }
          if (!selectedTicketId && json.tickets.length > 0) {
            setSelectedTicketId(json.tickets[0].id);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    };

    sync();
    const interval = setInterval(sync, 4000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [fetchSupport, selectedThreadId, selectedTicketId]);

  const threads = (data?.threads ?? []).filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      t.customer.fullName.toLowerCase().includes(q) ||
      t.customer.safiTag.toLowerCase().includes(q) ||
      t.customer.email.toLowerCase().includes(q) ||
      t.subject.toLowerCase().includes(q) ||
      t.lastMessagePreview.toLowerCase().includes(q)
    );
  });

  const activeThread =
    threads.find((t) => t.id === selectedThreadId) || threads[0] || null;

  const tickets = (data?.tickets ?? []).filter((tk) => {
    if (ticketFilter !== "ALL" && tk.status !== ticketFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      tk.subject.toLowerCase().includes(q) ||
      tk.ticketRef.toLowerCase().includes(q) ||
      tk.category.toLowerCase().includes(q) ||
      tk.customer.fullName.toLowerCase().includes(q) ||
      tk.customer.email.toLowerCase().includes(q)
    );
  });

  const activeTicket =
    tickets.find((tk) => tk.id === selectedTicketId) || tickets[0] || null;

  const joinChat = async () => {
    if (!activeThread) return;
    setSending(true);
    try {
      const res = await fetch("/api/admin/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "JOIN_CHAT",
          threadId: activeThread.id,
          userId: activeThread.userId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to join chat");
      setToast({
        ok: true,
        msg: `Joined chat as "${json.adminName}" (now visible live in user's mobile app).`,
      });
      await refreshNow();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to join",
      });
    } finally {
      setSending(false);
    }
  };

  const sendChatReply = async () => {
    if (!activeThread || (!chatDraft.trim() && !chatAttachment)) return;
    setSending(true);
    try {
      const res = await fetch("/api/admin/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "SEND_CHAT_MESSAGE",
          threadId: activeThread.id,
          userId: activeThread.userId,
          message: chatDraft.trim(),
          attachmentR2Key: chatAttachment?.key,
          attachmentName: chatAttachment?.name,
          attachmentMime: chatAttachment?.mime,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Send failed");
      setChatDraft("");
      setChatAttachment(null);
      await refreshNow();
      setTimeout(() => {
        if (chatScrollRef.current) {
          chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
        }
      }, 80);
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Send failed",
      });
    } finally {
      setSending(false);
    }
  };

  const updateChatStatus = async (status: "RESOLVED" | "OPEN") => {
    if (!activeThread) return;
    setSending(true);
    try {
      await fetch("/api/admin/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "UPDATE_CHAT_STATUS",
          threadId: activeThread.id,
          userId: activeThread.userId,
          status,
        }),
      });
      await refreshNow();
    } finally {
      setSending(false);
    }
  };

  const sendTicketReply = async () => {
    if (!activeTicket || (!ticketReply.trim() && !ticketAttachment)) return;
    setSending(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "REPLY_TICKET",
          ticketId: activeTicket.id,
          userId: activeTicket.userId,
          message: ticketReply.trim(),
          status: ticketNextStatus,
          notifyEmail,
          attachmentR2Key: ticketAttachment?.key,
          attachmentName: ticketAttachment?.name,
          attachmentMime: ticketAttachment?.mime,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Ticket reply failed");
      setTicketReply("");
      setTicketAttachment(null);
      setToast({
        ok: true,
        msg: `Reply saved & ticket marked ${json.status}${
          json.emailSent
            ? " • Solution email sent from support@safipay.net"
            : json.emailError
            ? ` (email error: ${json.emailError})`
            : ""
        }`,
      });
      await refreshNow();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Reply failed",
      });
    } finally {
      setSending(false);
    }
  };

  const addTelegramRecipient = async () => {
    if (!tgChatId.trim() || !tgName.trim()) return;
    setSending(true);
    try {
      const res = await fetch("/api/admin/support/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: tgChatId.trim(),
          adminName: tgName.trim(),
          role: tgRole,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to add Telegram ID");
      setTgChatId("");
      setTgName("");
      setToast({ ok: true, msg: "Added Telegram admin recipient cleanly." });
      await refreshNow();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to add Telegram ID",
      });
    } finally {
      setSending(false);
    }
  };

  const toggleTelegramRecipient = async (id: string, currentActive: boolean) => {
    await fetch("/api/admin/support/telegram", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, isActive: !currentActive }),
    });
    await refreshNow();
  };

  const deleteTelegramRecipient = async (id: string) => {
    await fetch(`/api/admin/support/telegram?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    await refreshNow();
  };

  const testTelegramPing = async (chatId: string) => {
    const res = await fetch("/api/admin/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "TEST_TELEGRAM", chatId }),
    });
    const json = await res.json();
    setToast({
      ok: res.ok,
      msg: res.ok ? json.message : json.error || "Ping failed",
    });
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Top KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Live Concierge Chats
            </span>
            <MessageSquareHeart className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : data?.threads.length ?? 0}
          </p>
          <p className="mt-1 text-xs text-white/80">
            {data?.summary.openChats ?? 0} Active / Awaiting Reply (4s Realtime Sync)
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              Support Tickets
            </span>
            <Ticket className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.tickets.length ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            {data?.summary.openTickets ?? 0} Open / In Progress
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
              Telegram @safipay_bot
            </span>
            <Bot className="h-4 w-4 text-[#1c8559]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.activeTelegramAdmins ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Active Telegram Alert Admins
          </p>
        </div>
      </section>

      {/* Tabs + Search Bar */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "chat", label: `Live Support Chat (${data?.threads.length ?? 0})`, icon: MessageSquareHeart },
            { id: "tickets", label: `Support Tickets (${data?.tickets.length ?? 0})`, icon: Ticket },
            { id: "telegram", label: `Telegram Multi-Admin (${data?.telegramRecipients.length ?? 0})`, icon: Bot },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as "chat" | "tickets" | "telegram")}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                  active
                    ? "clay-primary-pill text-white"
                    : "clay-badge text-[#5c706a]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-1 items-center justify-end gap-2">
          <div className="clay-inset flex min-w-[220px] flex-1 items-center gap-2 rounded-2xl px-3.5 py-2 lg:max-w-sm">
            <Search className="h-4 w-4 text-[#879a93]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, @SafiTag, subject or ref..."
              className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={refreshNow}
            disabled={loading}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[11px] font-extrabold text-[#173c37]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Sync
          </button>
        </div>
      </section>

      {toast && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-bold ${
            toast.ok
              ? "border-[#bde6d3] bg-[#e7f7ef] text-[#1c8559]"
              : "border-[#f5c2c2] bg-[#fdecec] text-[#c93e3e]"
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {toast.msg}
          </span>
        </div>
      )}

      {/* TAB 1: REAL-TIME LIVE CHAT CONSOLE */}
      {tab === "chat" && (
        <section className="grid gap-4 lg:grid-cols-12">
          {/* Left: Conversations Inbox */}
          <div className="clay-surface flex h-[620px] flex-col overflow-hidden rounded-[26px] lg:col-span-4">
            <div className="border-b border-[#edf2f0] px-5 py-3.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#173c37]">
                Active Conversations ({threads.length})
              </h3>
            </div>

            <div className="safi-scroll flex-1 divide-y divide-[#eef3f1] overflow-y-auto">
              {threads.length === 0 ? (
                <div className="p-8 text-center text-xs font-semibold text-[#879a93]">
                  No live chat threads yet. When a user opens Live Concierge Chat
                  in the mobile app, it appears here &amp; pings Telegram.
                </div>
              ) : (
                threads.map((th) => {
                  const isActive = activeThread?.id === th.id;
                  return (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => setSelectedThreadId(th.id)}
                      className={`w-full px-4 py-3.5 text-left transition ${
                        isActive ? "bg-[#eaf3f0]" : "hover:bg-[#f6fbf9]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-extrabold text-[#172b28]">
                          {countryFlagEmoji(th.customer.countryCode)}{" "}
                          {th.customer.fullName}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(
                            th.status
                          )}`}
                        >
                          {th.status}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] font-semibold text-[#278b78]">
                        {th.assignedAdminName
                          ? `Agent: ${th.assignedAdminName}`
                          : "Unassigned • Needs Agent"}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-[#5c706a]">
                        {th.lastMessagePreview || th.subject}
                      </p>
                      <p className="mt-1 text-[10px] text-[#879a93]">
                        {formatDateTime(th.updatedAt)}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Center: Live Chat Messages + Reply Composer */}
          <div className="clay-surface flex h-[620px] flex-col overflow-hidden rounded-[26px] lg:col-span-5">
            {activeThread ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf2f0] bg-white/80 px-5 py-3.5">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#172b28]">
                      {activeThread.customer.fullName}
                    </h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#5c706a]">
                      <span>
                        {activeThread.assignedAdminName
                          ? `Assigned to ${activeThread.assignedAdminName}`
                          : "Waiting for admin to join"}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${
                          activeThread.status === "OPEN" && !activeThread.assignedAdminName
                            ? "bg-[#e7f7ef] text-[#1c8559]"
                            : "bg-[#f1f5f4] text-[#5c706a]"
                        }`}
                      >
                        {activeThread.status === "OPEN" && !activeThread.assignedAdminName
                          ? "Bot Alerts ON"
                          : "Bot Silenced"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={joinChat}
                      className="clay-badge flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-extrabold text-[#173c37]"
                    >
                      <UserCheck className="h-3.5 w-3.5 text-[#278b78]" />
                      {activeThread.assignedAdminName ? "Take Over" : "Join Chat"}
                    </button>
                    {activeThread.status !== "RESOLVED" ? (
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => updateChatStatus("RESOLVED")}
                        className="rounded-xl bg-[#e7f7ef] px-3 py-1.5 text-[11px] font-extrabold text-[#1c8559]"
                      >
                        Resolve
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => updateChatStatus("OPEN")}
                        className="rounded-xl bg-[#fef6e7] px-3 py-1.5 text-[11px] font-extrabold text-[#c7851c]"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                </div>

                {/* Message Bubbles */}
                <div
                  ref={chatScrollRef}
                  className="safi-scroll flex-1 space-y-3 overflow-y-auto p-4"
                >
                  {(data?.threadMessages ?? []).map((msg) => {
                    const role = s(msg.sender_role, "USER").toUpperCase();
                    if (role === "SYSTEM") {
                      return (
                        <div key={s(msg.id)} className="text-center">
                          <span className="inline-block rounded-full bg-[#eaf3f0] px-3 py-1 text-[10.5px] font-bold text-[#173c37]">
                            {s(msg.message)}
                          </span>
                        </div>
                      );
                    }
                    const isAdmin = role === "ADMIN";
                    const attKey = s(msg.attachment_r2_key);
                    const attName = s(msg.attachment_name, "Attachment");
                    const attMime = s(msg.attachment_mime);
                    const isImg =
                      attMime.startsWith("image/") ||
                      /\.(jpg|jpeg|png|webp|gif)$/i.test(attName);
                    const viewUrl = attKey
                      ? `/api/admin/r2-view?key=${encodeURIComponent(attKey)}`
                      : "";
                    return (
                      <div
                        key={s(msg.id)}
                        className={`flex flex-col ${
                          isAdmin ? "items-end" : "items-start"
                        }`}
                      >
                        <span className="mb-1 px-1 text-[10px] font-bold text-[#879a93]">
                          {s(msg.sender_name)} • {formatDateTime(s(msg.created_at))}
                        </span>
                        <div
                          className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                            isAdmin
                              ? "clay-primary-pill text-white"
                              : "clay-inset text-[#172b28]"
                          }`}
                        >
                          {viewUrl && isImg && (
                            <a
                              href={viewUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mb-2 block overflow-hidden rounded-xl"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={viewUrl}
                                alt={attName}
                                className="max-h-44 w-full rounded-xl object-cover"
                              />
                            </a>
                          )}
                          {viewUrl && !isImg && (
                            <a
                              href={viewUrl}
                              target="_blank"
                              rel="noreferrer"
                              className={`mb-2 inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-bold underline ${
                                isAdmin
                                  ? "bg-white/15 text-white"
                                  : "bg-white text-[#173c37]"
                              }`}
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {attName}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <p>{s(msg.message)}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Quick Canned Replies + Composer (Locked if Resolved/Closed) */}
                {activeThread.status === "RESOLVED" ||
                activeThread.status === "CLOSED" ? (
                  <div className="border-t border-[#edf2f0] bg-[#f3f8f6] p-4 text-center">
                    <p className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#173c37]">
                      <Lock className="h-3.5 w-3.5 text-[#1c8559]" />
                      Conversation {activeThread.status} — Closed for Customer
                    </p>
                    <p className="mt-1 text-[11px] text-[#5c706a]">
                      The user can no longer message this thread and must open a
                      new support chat.
                    </p>
                  </div>
                ) : (
                  <div className="border-t border-[#edf2f0] bg-white/70 p-3.5 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        "Hello! How can I assist you today?",
                        "We are reviewing your KYC documents now.",
                        "Your issue has been resolved cleanly.",
                      ].map((quick) => (
                        <button
                          key={quick}
                          type="button"
                          onClick={() => setChatDraft(quick)}
                          className="rounded-lg bg-[#eaf3f0] px-2.5 py-1 text-[10px] font-bold text-[#173c37] hover:bg-[#d8eae4]"
                        >
                          {quick}
                        </button>
                      ))}
                    </div>

                    {chatAttachment && (
                      <div className="flex items-center justify-between rounded-xl bg-[#eaf3f0] px-3 py-1.5 text-[11px] font-bold text-[#173c37]">
                        <span className="truncate">
                          Attached: {chatAttachment.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setChatAttachment(null)}
                          className="text-[#c93e3e]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <input
                        ref={chatFileRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) uploadAdminFile(f, "chat");
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploading || sending}
                        onClick={() => chatFileRef.current?.click()}
                        title="Attach image or document"
                        className="clay-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-[#173c37]"
                      >
                        <Paperclip className="h-4 w-4" />
                      </button>
                      <input
                        type="text"
                        value={chatDraft}
                        onChange={(e) => setChatDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            sendChatReply();
                          }
                        }}
                        placeholder={`Reply as ${
                          data?.activeAdmin?.fullName || "Admin"
                        }...`}
                        className="clay-inset flex-1 rounded-2xl px-4 py-2.5 text-xs font-semibold text-[#172b28] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={
                          sending ||
                          uploading ||
                          (!chatDraft.trim() && !chatAttachment)
                        }
                        onClick={sendChatReply}
                        className="clay-primary-pill flex h-10 w-10 items-center justify-center rounded-2xl text-white disabled:opacity-60"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-center text-xs font-bold text-[#879a93]">
                Select a conversation on the left to inspect &amp; reply live.
              </div>
            )}
          </div>

          {/* Right: Customer Context Inspector */}
          <div className="clay-surface h-[620px] overflow-y-auto rounded-[26px] p-5 lg:col-span-3">
            {activeThread ? (
              <div className="space-y-4 text-xs">
                <div>
                  <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#278b78]">
                    Customer Context
                  </p>
                  <h4 className="mt-1 text-base font-extrabold text-[#172b28]">
                    {activeThread.customer.fullName}
                  </h4>
                  <p className="font-mono text-[11px] font-bold text-[#5c706a]">
                    {activeThread.customer.safiTag
                      ? `@${activeThread.customer.safiTag}`
                      : activeThread.userId.slice(0, 12)}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="clay-inset rounded-xl p-3">
                    <p className="flex items-center gap-1 text-[10px] font-bold text-[#879a93]">
                      <Wallet className="h-3 w-3" /> Balance
                    </p>
                    <p className="mt-1 font-mono font-extrabold text-[#172b28]">
                      {formatUsd(activeThread.customer.walletBalanceUsd)}
                    </p>
                  </div>
                  <div className="clay-inset rounded-xl p-3">
                    <p className="flex items-center gap-1 text-[10px] font-bold text-[#879a93]">
                      <CreditCard className="h-3 w-3" /> Cards
                    </p>
                    <p className="mt-1 font-mono font-extrabold text-[#172b28]">
                      {activeThread.customer.cardsCount}
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-[#eef3f1]">
                  {[
                    ["Email", activeThread.customer.email || "—"],
                    ["Phone", activeThread.customer.phone || "—"],
                    [
                      "Country",
                      `${countryFlagEmoji(activeThread.customer.countryCode)} ${
                        activeThread.customer.countryCode
                      }`,
                    ],
                    ["KYC Status", activeThread.customer.kycStatus],
                    ["Account Frozen", activeThread.customer.isFrozen ? "YES" : "NO"],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2 py-2">
                      <span className="font-semibold text-[#879a93]">{k}</span>
                      <span className="text-right font-bold text-[#172b28] break-all">
                        {v}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="clay-inset space-y-2 rounded-2xl p-3.5">
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#879a93]">
                    Live Online Location &amp; Device
                  </p>
                  <p className="flex items-center gap-1.5 font-extrabold text-[#172b28]">
                    <span className="text-base leading-none">
                      {countryFlagEmoji(
                        activeThread.customer.latestCountryCode ||
                          activeThread.customer.countryCode
                      )}
                    </span>
                    <span>
                      {activeThread.customer.latestCity
                        ? `${activeThread.customer.latestCity}, `
                        : ""}
                      {activeThread.customer.latestCountryName ||
                        activeThread.customer.latestCountryCode ||
                        activeThread.customer.countryCode ||
                        "Unknown Location"}
                    </span>
                  </p>
                  <p className="flex items-center gap-1.5 font-mono text-[11px] font-bold text-[#173c37]">
                    <Globe className="h-3.5 w-3.5 text-[#278b78]" />
                    IP: {activeThread.customer.latestIp || "—"}
                  </p>
                  <p className="flex items-center gap-1.5 text-[11px] text-[#5c706a]">
                    <Smartphone className="h-3.5 w-3.5 text-[#879a93]" />
                    {activeThread.customer.latestDevice || "No device telemetry"}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#879a93]">
                Customer wallet, KYC, IP &amp; device context appears here.
              </p>
            )}
          </div>
        </section>
      )}

      {/* TAB 2: SUPPORT TICKETS */}
      {tab === "tickets" && (
        <section className="grid gap-4 lg:grid-cols-12">
          <div className="clay-surface flex h-[620px] flex-col overflow-hidden rounded-[26px] lg:col-span-5">
            <div className="flex items-center justify-between border-b border-[#edf2f0] px-4 py-3">
              <span className="text-xs font-extrabold uppercase text-[#173c37]">
                Tickets ({tickets.length})
              </span>
              <select
                value={ticketFilter}
                onChange={(e) => setTicketFilter(e.target.value)}
                aria-label="Filter tickets"
                className="clay-badge rounded-xl px-2.5 py-1 text-[11px] font-bold"
              >
                <option value="ALL">All Statuses</option>
                <option value="OPEN">OPEN</option>
                <option value="IN_PROGRESS">IN_PROGRESS</option>
                <option value="RESOLVED">RESOLVED</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </div>

            <div className="safi-scroll flex-1 divide-y divide-[#eef3f1] overflow-y-auto">
              {tickets.length === 0 ? (
                <div className="p-10 text-center text-xs font-semibold text-[#879a93]">
                  No support tickets submitted yet.
                </div>
              ) : (
                tickets.map((tk) => {
                  const isActive = activeTicket?.id === tk.id;
                  return (
                    <button
                      key={tk.id}
                      type="button"
                      onClick={() => setSelectedTicketId(tk.id)}
                      className={`w-full px-4 py-3.5 text-left transition ${
                        isActive ? "bg-[#eaf3f0]" : "hover:bg-[#f6fbf9]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-extrabold text-[#278b78]">
                          {tk.ticketRef} • {tk.category}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(
                            tk.status
                          )}`}
                        >
                          {tk.status}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs font-extrabold text-[#172b28]">
                        {tk.subject}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#5c706a]">
                        {tk.customer.fullName} ({tk.customer.email}) •{" "}
                        {formatDateTime(tk.createdAt)}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="clay-surface flex h-[620px] flex-col overflow-hidden rounded-[26px] p-5 lg:col-span-7">
            {activeTicket ? (
              <div className="flex h-full flex-col justify-between gap-4">
                <div className="safi-scroll flex-1 space-y-4 overflow-y-auto pr-1">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#edf2f0] pb-4">
                    <div>
                      <span className="rounded-lg bg-[#eaf3f0] px-2.5 py-0.5 font-mono text-[10.5px] font-extrabold text-[#173c37]">
                        {activeTicket.ticketRef} • {activeTicket.category}
                      </span>
                      <h3 className="mt-1.5 text-lg font-extrabold text-[#172b28]">
                        {activeTicket.subject}
                      </h3>
                      <p className="text-xs text-[#5c706a]">
                        {countryFlagEmoji(activeTicket.customer.countryCode)}{" "}
                        {activeTicket.customer.fullName} •{" "}
                        {activeTicket.customer.email} • Wallet:{" "}
                        {formatUsd(activeTicket.customer.walletBalanceUsd)} • IP:{" "}
                        {activeTicket.customer.latestIp || "—"}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-[10.5px] font-extrabold ${statusPillClasses(
                        activeTicket.status
                      )}`}
                    >
                      {activeTicket.status}
                    </span>
                  </div>

                  <div className="clay-inset space-y-3 rounded-2xl p-4 text-xs leading-relaxed text-[#172b28]">
                    <p className="text-[10.5px] font-extrabold uppercase text-[#879a93]">
                      Customer Description
                    </p>
                    <p>{activeTicket.description || "No additional description."}</p>

                    {activeTicket.attachmentR2Key && (
                      <div className="border-t border-[#dce6e2] pt-3">
                        <p className="mb-1.5 text-[10px] font-extrabold uppercase text-[#278b78]">
                          Customer Attachment
                        </p>
                        <a
                          href={`/api/admin/r2-view?key=${encodeURIComponent(
                            activeTicket.attachmentR2Key
                          )}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 font-bold text-[#173c37] shadow-xs hover:text-[#278b78]"
                        >
                          <Paperclip className="h-3.5 w-3.5" />
                          {activeTicket.attachmentName || "View Uploaded File"}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    )}
                  </div>

                  {(data?.ticketMessages ?? []).length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-extrabold uppercase text-[#173c37]">
                        Ticket Conversation Log
                      </p>
                      {(data?.ticketMessages ?? []).map((tm) => (
                        <div
                          key={s(tm.id)}
                          className="rounded-2xl border border-[#d7e6e0] bg-[#f3f8f6] p-3 text-xs"
                        >
                          <div className="flex justify-between text-[10px] font-bold text-[#879a93]">
                            <span>{s(tm.sender_type, "ADMIN")}</span>
                            <span>{formatDateTime(s(tm.created_at))}</span>
                          </div>
                          <p className="mt-1 text-[#172b28]">{s(tm.message)}</p>
                          {s(tm.attachment_r2_key) && (
                            <a
                              href={`/api/admin/r2-view?key=${encodeURIComponent(
                                s(tm.attachment_r2_key)
                              )}`}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-2 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-[#173c37]"
                            >
                              <Paperclip className="h-3 w-3" />
                              {s(tm.attachment_name, "Attachment")}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border-t border-[#edf2f0] pt-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-extrabold text-[#173c37]">
                    <span className="flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-[#278b78]" />
                      Solution Reply &amp; Official Email via support@safipay.net
                    </span>
                    {ticketAttachment && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#eaf3f0] px-2 py-0.5 text-[10.5px]">
                        {ticketAttachment.name}
                        <button
                          type="button"
                          onClick={() => setTicketAttachment(null)}
                          className="text-[#c93e3e]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                  </div>

                  <textarea
                    rows={3}
                    value={ticketReply}
                    onChange={(e) => setTicketReply(e.target.value)}
                    placeholder="Write the solution message to save on the ticket and email the customer from support@safipay.net..."
                    className="clay-inset w-full rounded-2xl p-3 text-xs font-medium text-[#172b28] focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <input
                        ref={ticketFileRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) uploadAdminFile(f, "ticket");
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploading || sending}
                        onClick={() => ticketFileRef.current?.click()}
                        className="clay-badge flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold text-[#173c37]"
                      >
                        <Paperclip className="h-3.5 w-3.5" />
                        Attach File
                      </button>

                      <select
                        value={ticketNextStatus}
                        onChange={(e) => setTicketNextStatus(e.target.value)}
                        aria-label="Ticket next status"
                        className="clay-badge rounded-xl px-3 py-2 text-xs font-extrabold"
                      >
                        <option value="RESOLVED">Mark RESOLVED</option>
                        <option value="IN_PROGRESS">Mark IN_PROGRESS</option>
                        <option value="CLOSED">Mark CLOSED</option>
                      </select>

                      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#5c706a]">
                        <input
                          type="checkbox"
                          checked={notifyEmail}
                          onChange={(e) => setNotifyEmail(e.target.checked)}
                          className="h-4 w-4 accent-[#278b78]"
                        />
                        Email from support@safipay.net
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={
                        sending ||
                        uploading ||
                        (!ticketReply.trim() && !ticketAttachment)
                      }
                      onClick={sendTicketReply}
                      className="clay-primary-pill flex items-center gap-1.5 rounded-2xl px-5 py-2.5 text-xs font-extrabold text-white disabled:opacity-60"
                    >
                      <Send className="h-3.5 w-3.5" /> Save &amp; Send Email
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-xs font-bold text-[#879a93]">
                Select a ticket on the left to inspect &amp; respond.
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: TELEGRAM MULTI-ADMIN RECIPIENTS */}
      {tab === "telegram" && (
        <section className="grid gap-5 lg:grid-cols-2">
          <div className="clay-surface space-y-4 rounded-[26px] p-6">
            <h3 className="flex items-center gap-2 text-base font-extrabold text-[#172b28]">
              <Plus className="h-5 w-5 text-[#278b78]" />
              Add Admin Telegram Notification Chat ID
            </h3>
            <p className="text-xs text-[#5c706a]">
              Whenever a user messages Live Concierge Support in the Flutter app,{" "}
              <span className="font-mono font-bold">@safipay_bot</span> instantly
              notifies every active Chat ID below.
            </p>

            <div className="space-y-3 text-xs">
              <input
                type="text"
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
                placeholder="Telegram Chat ID (e.g. 5195615040)"
                className="clay-inset w-full rounded-2xl px-4 py-3 font-mono font-bold"
              />
              <input
                type="text"
                value={tgName}
                onChange={(e) => setTgName(e.target.value)}
                placeholder="Admin Name (e.g. Support Lead)"
                className="clay-inset w-full rounded-2xl px-4 py-3 font-bold"
              />
              <input
                type="text"
                value={tgRole}
                onChange={(e) => setTgRole(e.target.value)}
                placeholder="Role Label"
                className="clay-inset w-full rounded-2xl px-4 py-3 font-bold"
              />
              <button
                type="button"
                disabled={sending}
                onClick={addTelegramRecipient}
                className="clay-primary-pill flex w-full items-center justify-center gap-1.5 rounded-2xl py-3 text-xs font-extrabold text-white"
              >
                <BellRing className="h-4 w-4" />
                Save Telegram Admin Recipient
              </button>
            </div>
          </div>

          <div className="clay-surface space-y-3 rounded-[26px] p-6">
            <h3 className="text-base font-extrabold text-[#172b28]">
              Active Bot Recipients ({data?.telegramRecipients.length ?? 0})
            </h3>
            <div className="space-y-2.5">
              {(data?.telegramRecipients ?? []).map((r) => (
                <div
                  key={s(r.id)}
                  className="clay-inset flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3.5 text-xs"
                >
                  <div>
                    <p className="font-extrabold text-[#172b28]">
                      {s(r.admin_name)}
                    </p>
                    <p className="font-mono text-[11px] font-bold text-[#278b78]">
                      Chat ID: {s(r.chat_id)} • {s(r.role)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => testTelegramPing(s(r.chat_id))}
                      className="clay-badge rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-[#173c37]"
                    >
                      Ping
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        toggleTelegramRecipient(s(r.id), Boolean(r.is_active))
                      }
                      className={`rounded-xl px-2.5 py-1.5 text-[10.5px] font-extrabold ${
                        r.is_active
                          ? "bg-[#e7f7ef] text-[#1c8559]"
                          : "bg-[#f1f5f4] text-[#879a93]"
                      }`}
                    >
                      {r.is_active ? "ACTIVE" : "PAUSED"}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteTelegramRecipient(s(r.id))}
                      className="rounded-xl bg-[#fdecec] p-2 text-[#c93e3e]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
