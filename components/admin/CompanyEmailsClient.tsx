"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  CheckCircle2,
  FileText,
  Forward,
  Inbox,
  Italic,
  Link2,
  List,
  ListOrdered,
  Mail,
  MailPlus,
  Paperclip,
  RefreshCw,
  RemoveFormatting,
  Reply,
  ReplyAll,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Underline,
  X,
} from "lucide-react";

interface MailboxItem {
  email: string;
  label: string;
  isDefault: boolean;
}

interface EmailMsg {
  uid: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  messageId: string;
  inReplyTo: string;
  seen: boolean;
  snippet: string;
  bodyText: string;
  bodyHtml?: string;
}

interface DraftAttachment {
  filename: string;
  contentType: string;
  size: number;
  contentBase64: string;
}

type MailFolder =
  | "INBOX"
  | "INBOX.Sent"
  | "INBOX.Drafts"
  | "INBOX.Junk"
  | "INBOX.Trash";

const FOLDERS: Array<{ id: MailFolder; label: string; icon: typeof Inbox }> = [
  { id: "INBOX", label: "Inbox", icon: Inbox },
  { id: "INBOX.Sent", label: "Sent", icon: Send },
  { id: "INBOX.Drafts", label: "Drafts", icon: FileText },
  { id: "INBOX.Junk", label: "Junk", icon: ShieldAlert },
  { id: "INBOX.Trash", label: "Trash", icon: Trash2 },
];

function OutlookComposer({
  modeLabel,
  fromMailbox,
  initialTo,
  initialCc = "",
  initialSubject,
  initialHtml = "",
  inReplyTo,
  onCancel,
  onSent,
  onError,
}: {
  modeLabel: string;
  fromMailbox: string;
  initialTo: string;
  initialCc?: string;
  initialSubject: string;
  initialHtml?: string;
  inReplyTo?: string;
  onCancel: () => void;
  onSent: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [to, setTo] = useState(initialTo);
  const [cc, setCc] = useState(initialCc);
  const [bcc, setBcc] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(Boolean(initialCc));
  const [subject, setSubject] = useState(initialSubject);
  const [priority, setPriority] = useState<"normal" | "high">("normal");
  const [includeSignature, setIncludeSignature] = useState(true);
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [sending, setSending] = useState(false);

  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.innerHTML = initialHtml;
    }
  }, [initialHtml]);

  const exec = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
  };

  const handleInsertLink = () => {
    const url = window.prompt("Enter link URL (https://...):");
    if (url && /^https?:\/\//i.test(url.trim())) {
      exec("createLink", url.trim());
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const loaded: DraftAttachment[] = [];
    for (const f of files.slice(0, 8)) {
      if (f.size > 6 * 1024 * 1024) {
        onError(`File "${f.name}" exceeds 6 MB limit.`);
        continue;
      }
      const b64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || "");
          resolve(res.includes(",") ? res.split(",")[1] : res);
        };
        reader.readAsDataURL(f);
      });
      loaded.push({
        filename: f.name,
        contentType: f.type || "application/octet-stream",
        size: f.size,
        contentBase64: b64,
      });
    }
    setAttachments((prev) => [...prev, ...loaded]);
    e.target.value = "";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const rawHtml = editorRef.current?.innerHTML || "";
    const rawText = editorRef.current?.innerText?.trim() || "";
    if (!to.trim() || !subject.trim() || !rawText) {
      onError("Please fill in recipient, subject, and message.");
      return;
    }

    const sigHtml = includeSignature
      ? `<br><div style="margin-top:14px;padding-top:10px;border-top:1px solid #e5ece9;font-size:12px;color:#5c706a;"><strong>SafiPay Executive Team</strong><br>${fromMailbox} &bull; SAFI INTERNATIONAL CAPITAL LTD</div>`
      : "";
    const sigText = includeSignature
      ? `\n\n--\nSafiPay Executive Team\n${fromMailbox} • SAFI INTERNATIONAL CAPITAL LTD`
      : "";

    setSending(true);
    try {
      const res = await fetch("/api/admin/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: inReplyTo ? "reply" : "compose",
          fromMailbox,
          to: to.trim(),
          cc: cc.trim() || undefined,
          bcc: bcc.trim() || undefined,
          subject: subject.trim(),
          bodyText: rawText + sigText,
          bodyHtml: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;color:#172b28;line-height:1.6;">${rawHtml}${sigHtml}</div>`,
          priority,
          attachments: attachments.map(
            ({ filename, contentType, contentBase64 }) => ({
              filename,
              contentType,
              contentBase64,
            })
          ),
          inReplyTo,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send email");
      onSent(`Email sent from ${fromMailbox} to ${to.trim()}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-[#cde0da] bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#edf3f0] pb-2.5">
        <div className="flex items-center gap-2 text-xs font-extrabold text-[#173c37]">
          <Send className="h-3.5 w-3.5 text-[#278b78]" />
          <span>{modeLabel}</span>
          <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 text-[11px] font-bold text-[#1d7463]">
            From: {fromMailbox}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCcBcc((v) => !v)}
            className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
              showCcBcc
                ? "bg-[#eaf3f0] text-[#1d7463]"
                : "text-[#5c706a] hover:bg-[#f4f8f6]"
            }`}
          >
            Cc / Bcc
          </button>
          <button
            type="button"
            onClick={() =>
              setPriority((p) => (p === "high" ? "normal" : "high"))
            }
            title="High Importance"
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
              priority === "high"
                ? "bg-[#fdecec] text-[#c93e3e]"
                : "text-[#5c706a] hover:bg-[#f4f8f6]"
            }`}
          >
            <AlertTriangle className="h-3 w-3" />
            High Priority
          </button>
          <button
            type="button"
            onClick={() => setIncludeSignature((s) => !s)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
              includeSignature
                ? "bg-[#eaf3f0] text-[#1d7463]"
                : "text-[#5c706a] hover:bg-[#f4f8f6]"
            }`}
          >
            <Sparkles className="h-3 w-3" />
            Signature
          </button>
        </div>
      </div>

      {/* Recipient & Subject Fields */}
      <div className="space-y-2 text-xs">
        <div className="flex items-center gap-2 rounded-xl border border-[#e3ece9] bg-[#f9fcfb] px-3 py-1.5">
          <span className="w-14 shrink-0 font-bold text-[#6b8079]">To</span>
          <input
            type="text"
            required
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="recipient@example.com"
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] focus:outline-none"
          />
        </div>

        {showCcBcc && (
          <>
            <div className="flex items-center gap-2 rounded-xl border border-[#e3ece9] bg-[#f9fcfb] px-3 py-1.5">
              <span className="w-14 shrink-0 font-bold text-[#6b8079]">Cc</span>
              <input
                type="text"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="cc1@domain.com, cc2@domain.com"
                className="w-full bg-transparent text-xs font-semibold text-[#172b28] focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-[#e3ece9] bg-[#f9fcfb] px-3 py-1.5">
              <span className="w-14 shrink-0 font-bold text-[#6b8079]">Bcc</span>
              <input
                type="text"
                value={bcc}
                onChange={(e) => setBcc(e.target.value)}
                placeholder="bcc@domain.com"
                className="w-full bg-transparent text-xs font-semibold text-[#172b28] focus:outline-none"
              />
            </div>
          </>
        )}

        <div className="flex items-center gap-2 rounded-xl border border-[#e3ece9] bg-[#f9fcfb] px-3 py-1.5">
          <span className="w-14 shrink-0 font-bold text-[#6b8079]">
            Subject
          </span>
          <input
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject..."
            className="w-full bg-transparent text-xs font-bold text-[#172b28] focus:outline-none"
          />
        </div>
      </div>

      {/* Outlook Rich Formatting Toolbar */}
      <div className="mt-3 flex flex-wrap items-center gap-1 rounded-t-xl border border-b-0 border-[#e3ece9] bg-[#f4f8f6] px-2 py-1.5">
        <button
          type="button"
          onClick={() => exec("bold")}
          title="Bold"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("italic")}
          title="Italic"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("underline")}
          title="Underline"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <Underline className="h-3.5 w-3.5" />
        </button>
        <div className="mx-1 h-4 w-px bg-[#d6e3df]" />
        <button
          type="button"
          onClick={() => exec("insertUnorderedList")}
          title="Bulleted List"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <List className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("insertOrderedList")}
          title="Numbered List"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <ListOrdered className="h-3.5 w-3.5" />
        </button>
        <div className="mx-1 h-4 w-px bg-[#d6e3df]" />
        <button
          type="button"
          onClick={() => exec("justifyLeft")}
          title="Align Left"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <AlignLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("justifyCenter")}
          title="Align Center"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <AlignCenter className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("justifyRight")}
          title="Align Right"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <AlignRight className="h-3.5 w-3.5" />
        </button>
        <div className="mx-1 h-4 w-px bg-[#d6e3df]" />
        <button
          type="button"
          onClick={handleInsertLink}
          title="Insert Link"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <Link2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("removeFormat")}
          title="Clear Formatting"
          className="rounded-lg p-1.5 text-[#3b524c] hover:bg-white"
        >
          <RemoveFormatting className="h-3.5 w-3.5" />
        </button>
        <div className="mx-1 h-4 w-px bg-[#d6e3df]" />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleFilesSelected}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-[#173c37] shadow-2xs hover:bg-[#eaf3f0]"
        >
          <Paperclip className="h-3 w-3" />
          Attach
        </button>
      </div>

      {/* Rich Text Body */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        data-placeholder="Write your message..."
        className="safi-scroll min-h-[150px] max-h-[260px] overflow-y-auto rounded-b-xl border border-[#e3ece9] bg-white p-3.5 text-sm leading-relaxed text-[#172b28] focus:border-[#278b78] focus:outline-none"
      />

      {attachments.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {attachments.map((att, idx) => (
            <span
              key={`${att.filename}-${idx}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#dce8e4] bg-[#f4f8f6] px-2.5 py-1 text-[11px] font-semibold text-[#173c37]"
            >
              <Paperclip className="h-3 w-3 text-[#278b78]" />
              <span className="max-w-[160px] truncate">{att.filename}</span>
              <span className="text-[#879a93]">
                ({Math.max(1, Math.round(att.size / 1024))} KB)
              </span>
              <button
                type="button"
                onClick={() =>
                  setAttachments((prev) => prev.filter((_, i) => i !== idx))
                }
                className="text-[#879a93] hover:text-[#c93e3e]"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-[#5c706a]"
        >
          Discard
        </button>
        <button
          type="submit"
          disabled={sending}
          className="clay-primary-pill inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {sending ? "Sending..." : "Send"}
        </button>
      </div>
    </form>
  );
}

export function CompanyEmailsClient() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const paramMailbox = searchParams.get("mailbox")?.toLowerCase() || "";
  const paramAdd = searchParams.get("add") === "1";

  const [mailboxes, setMailboxes] = useState<MailboxItem[]>([]);
  const [activeMailbox, setActiveMailbox] = useState<string>(
    paramMailbox || "support@safipay.net"
  );
  const [activeFolder, setActiveFolder] = useState<MailFolder>("INBOX");
  const [messages, setMessages] = useState<EmailMsg[]>([]);
  const [selected, setSelected] = useState<EmailMsg | null>(null);
  const [mobileShowReader, setMobileShowReader] = useState(false);
  const [viewMode, setViewMode] = useState<"rich" | "text">("rich");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [imapError, setImapError] = useState<string | null>(null);

  // Reply box is CLOSED by default! Opens only on Reply / Reply All / Forward click.
  const [replyMode, setReplyMode] = useState<
    null | "reply" | "replyAll" | "forward"
  >(null);
  const [statusBanner, setStatusBanner] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [showAddModal, setShowAddModal] = useState(paramAdd);
  const [newEmail, setNewEmail] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newPass, setNewPass] = useState("");
  const [addingMailbox, setAddingMailbox] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [showComposeModal, setShowComposeModal] = useState(false);

  const loadInbox = useCallback(
    async (mailbox: string, folder: MailFolder = activeFolder) => {
      setLoading(true);
      setImapError(null);
      setStatusBanner(null);
      setReplyMode(null);
      try {
        const res = await fetch(
          `/api/admin/emails?mailbox=${encodeURIComponent(mailbox)}&folder=${encodeURIComponent(folder)}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Unable to load mailbox.");
        }
        setMailboxes(data.mailboxes || []);
        setActiveMailbox(data.activeMailbox || mailbox);
        const list = (data.messages || []) as EmailMsg[];
        setMessages(list);
        setSelected(list[0] || null);
        if (data.imapError) setImapError(data.imapError);
      } catch (err) {
        setImapError(
          err instanceof Error ? err.message : "Failed to load inbox"
        );
      } finally {
        setLoading(false);
      }
    },
    [activeFolder]
  );

  useEffect(() => {
    const target = paramMailbox || activeMailbox || "support@safipay.net";
    setActiveMailbox(target);
    loadInbox(target, activeFolder);
  }, [paramMailbox, activeFolder]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (paramAdd) setShowAddModal(true);
  }, [paramAdd]);

  const handleSelectMailbox = (email: string) => {
    setActiveMailbox(email);
    router.push(`/emails?mailbox=${encodeURIComponent(email)}`);
  };

  const handleSelectMessage = async (msg: EmailMsg) => {
    setSelected(msg);
    setMobileShowReader(true);
    setReplyMode(null);
    setStatusBanner(null);
    if (!msg.seen) {
      setMessages((prev) =>
        prev.map((m) => (m.uid === msg.uid ? { ...m, seen: true } : m))
      );
      window.dispatchEvent(
        new CustomEvent("safipay:mail-read", {
          detail: { mailbox: activeMailbox },
        })
      );
      fetch("/api/admin/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mark_read",
          mailbox: activeMailbox,
          folder: activeFolder,
          uid: msg.uid,
        }),
      }).catch(() => {});
    }
  };

  const handleDeleteMessage = async (msg: EmailMsg) => {
    try {
      const res = await fetch("/api/admin/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          mailbox: activeMailbox,
          folder: activeFolder,
          uid: msg.uid,
        }),
      });
      if (!res.ok) throw new Error("Delete failed");
      const remaining = messages.filter((m) => m.uid !== msg.uid);
      setMessages(remaining);
      setSelected(remaining[0] || null);
      setReplyMode(null);
    } catch {
      setStatusBanner({ ok: false, text: "Unable to delete message." });
    }
  };

  const extractReplyAddress = (fromHeader: string) => {
    const match = fromHeader.match(/<([^>]+)>/);
    return (match ? match[1] : fromHeader).trim();
  };

  const senderDisplayName = (fromHeader: string) => {
    const clean = fromHeader.replace(/<[^>]+>/, "").replace(/["']/g, "").trim();
    return clean || extractReplyAddress(fromHeader);
  };

  const senderInitials = (fromHeader: string) => {
    const clean = senderDisplayName(fromHeader);
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (clean[0] || "M").toUpperCase();
  };

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.from.toLowerCase().includes(q) ||
        m.subject.toLowerCase().includes(q) ||
        m.snippet.toLowerCase().includes(q)
    );
  }, [messages, searchQuery]);

  const handleAddMailbox = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addingMailbox) return;
    setAddingMailbox(true);
    setAddError(null);
    try {
      const res = await fetch("/api/admin/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_mailbox",
          email: newEmail.trim(),
          label: newLabel.trim(),
          password: newPass.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to add mailbox");
      setMailboxes(data.mailboxes || []);
      const added = newEmail.trim().toLowerCase();
      setShowAddModal(false);
      setNewEmail("");
      setNewLabel("");
      setNewPass("");
      handleSelectMailbox(added);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to add mailbox");
    } finally {
      setAddingMailbox(false);
    }
  };

  const unreadCount = messages.filter((m) => !m.seen).length;
  const activeMailboxMeta = mailboxes.find((m) => m.email === activeMailbox);

  return (
    <div className="space-y-4">
      {/* Calm Single-Row Toolbar */}
      <div className="clay-surface flex flex-wrap items-center justify-between gap-3 rounded-[24px] px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl bg-[#eaf3f0] px-3 py-1.5 text-xs font-extrabold text-[#173c37]">
            <Mail className="h-3.5 w-3.5 text-[#1d7463]" />
            <span>{activeMailbox}</span>
            {activeMailboxMeta?.label && (
              <span className="text-[10.5px] font-semibold text-[#5c706a]">
                ({activeMailboxMeta.label})
              </span>
            )}
          </div>
          <div className="h-4 w-px bg-[#dce8e4]" />
          <div className="flex flex-wrap items-center gap-1">
            {FOLDERS.map((f) => {
              const Icon = f.icon;
              const active = activeFolder === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFolder(f.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? "clay-primary-pill text-white"
                      : "text-[#5c706a] hover:bg-[#edf5f2] hover:text-[#172b28]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{f.label}</span>
                  {f.id === "INBOX" && unreadCount > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-extrabold ${
                        active
                          ? "bg-white/25 text-white"
                          : "bg-[#1d7463] text-white"
                      }`}
                    >
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowComposeModal(true)}
            className="clay-primary-pill inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white"
          >
            <Send className="h-3.5 w-3.5" />
            Compose
          </button>
          <button
            type="button"
            onClick={() => loadInbox(activeMailbox, activeFolder)}
            disabled={loading}
            className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-[#173c37] disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-[#173c37]"
          >
            <MailPlus className="h-3.5 w-3.5" />
            Add Email
          </button>
        </div>
      </div>

      {imapError && (
        <div className="flex items-center gap-2 rounded-2xl border border-[#f5dfa8] bg-[#fef6e7] px-4 py-3 text-xs font-semibold text-[#9a630d]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>
            IMAP Notice ({activeMailbox}): {imapError}
          </span>
        </div>
      )}

      {statusBanner && (
        <div
          className={`flex items-center justify-between gap-2 rounded-2xl px-4 py-3 text-xs font-semibold ${
            statusBanner.ok
              ? "border border-[#cde3dc] bg-[#eaf3f0] text-[#1d7463]"
              : "border border-[#f7c5c5] bg-[#fdecec] text-[#c93e3e]"
          }`}
        >
          <span className="flex items-center gap-2">
            {statusBanner.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Spacious 2-Column Reading Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Clean Message List */}
        <div
          className={`clay-surface flex-col rounded-[26px] p-4 lg:col-span-4 lg:flex ${
            mobileShowReader ? "hidden" : "flex"
          }`}
        >
          <div className="mb-3 flex items-center gap-2">
            <div className="clay-inset flex flex-1 items-center gap-2 rounded-xl px-3 py-2.5">
              <Search className="h-3.5 w-3.5 text-[#879a93]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search sender or subject..."
                className="w-full bg-transparent text-xs font-medium text-[#172b28] placeholder-[#879a93] focus:outline-none"
              />
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center text-xs font-semibold text-[#879a93]">
              Loading {activeMailbox}...
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="rounded-2xl bg-[#f4f8f6] p-8 text-center text-xs font-semibold text-[#5c706a]">
              No messages in this folder.
            </div>
          ) : (
            <div className="safi-scroll max-h-[680px] space-y-2 overflow-y-auto pr-1">
              {filteredMessages.map((m) => {
                const active = selected?.uid === m.uid;
                return (
                  <button
                    key={m.uid}
                    type="button"
                    onClick={() => handleSelectMessage(m)}
                    className={`w-full rounded-2xl p-3.5 text-left transition ${
                      active
                        ? "clay-primary-pill text-white"
                        : "bg-[#f6faf8] text-[#172b28] hover:bg-[#eaf3f0]"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-[#e3f0ec] text-[#173c37]"
                        }`}
                      >
                        {senderInitials(m.from)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 truncate text-xs font-extrabold">
                            {!m.seen && (
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  active ? "bg-white" : "bg-[#249b69]"
                                }`}
                              />
                            )}
                            <span className="truncate">
                              {senderDisplayName(m.from)}
                            </span>
                          </span>
                          <span
                            className={`shrink-0 text-[10px] font-semibold ${
                              active ? "text-white/75" : "text-[#879a93]"
                            }`}
                          >
                            {m.date ? m.date.slice(0, 16) : ""}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[13px] font-bold">
                          {m.subject}
                        </div>
                        <div
                          className={`mt-0.5 line-clamp-1 text-[11.5px] ${
                            active ? "text-white/80" : "text-[#5c706a]"
                          }`}
                        >
                          {m.snippet}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Calm, Spacious Reading Canvas */}
        <div
          className={`clay-surface flex-col rounded-[26px] p-4 sm:p-6 lg:col-span-8 lg:flex ${
            mobileShowReader ? "flex" : "hidden"
          }`}
        >
          {mobileShowReader && (
            <button
              type="button"
              onClick={() => setMobileShowReader(false)}
              className="clay-badge mb-3 inline-flex w-fit items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold text-[#173c37] lg:hidden"
            >
              ← Back to Inbox
            </button>
          )}
          {selected ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e5ece9] pb-5">
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-extrabold leading-snug text-[#172b28]">
                    {selected.subject}
                  </h2>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#eaf3f0] text-xs font-extrabold text-[#173c37]">
                      {senderInitials(selected.from)}
                    </div>
                    <div className="min-w-0 flex-1 text-xs text-[#5c706a]">
                      <div className="truncate text-[13px] font-bold text-[#172b28]">
                        {selected.from}
                      </div>
                      <div className="mt-0.5 truncate">
                        To: {selected.to} • {selected.date}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action Bar (Reply / Reply All / Forward / View Toggle / Delete) */}
                <div className="flex flex-wrap shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setReplyMode((m) => (m === "reply" ? null : "reply"))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                      replyMode === "reply"
                        ? "clay-primary-pill text-white"
                        : "clay-badge text-[#173c37]"
                    }`}
                  >
                    <Reply className="h-3.5 w-3.5" />
                    Reply
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setReplyMode((m) =>
                        m === "replyAll" ? null : "replyAll"
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                      replyMode === "replyAll"
                        ? "clay-primary-pill text-white"
                        : "clay-badge text-[#173c37]"
                    }`}
                  >
                    <ReplyAll className="h-3.5 w-3.5" />
                    Reply All
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setReplyMode((m) => (m === "forward" ? null : "forward"))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                      replyMode === "forward"
                        ? "clay-primary-pill text-white"
                        : "clay-badge text-[#173c37]"
                    }`}
                  >
                    <Forward className="h-3.5 w-3.5" />
                    Forward
                  </button>

                  {selected.bodyHtml && (
                    <div className="flex rounded-xl bg-[#f1f6f4] p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setViewMode("rich")}
                        className={`rounded-lg px-2.5 py-1 transition ${
                          viewMode === "rich"
                            ? "bg-white text-[#173c37] shadow-xs"
                            : "text-[#6b8079]"
                        }`}
                      >
                        Rich
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("text")}
                        className={`rounded-lg px-2.5 py-1 transition ${
                          viewMode === "text"
                            ? "bg-white text-[#173c37] shadow-xs"
                            : "text-[#6b8079]"
                        }`}
                      >
                        Text
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => handleDeleteMessage(selected)}
                    title="Move to Trash"
                    className="clay-badge rounded-xl p-2 text-[#c93e3e] hover:bg-[#fdecec]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Dynamic Full-Content Email Body */}
              <div className="my-5 flex-1">
                {selected.bodyHtml && viewMode === "rich" ? (
                  <iframe
                    key={`${selected.uid}-${viewMode}`}
                    title="Email content"
                    sandbox="allow-same-origin"
                    scrolling="no"
                    onLoad={(e) => {
                      const doc = e.currentTarget.contentDocument;
                      if (doc?.body) {
                        const h = Math.max(140, doc.body.scrollHeight + 8);
                        e.currentTarget.style.height = `${h}px`;
                      }
                    }}
                    srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:#ffffff;}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.65;color:#172b28;padding:20px;word-break:break-word;}img{max-width:100%;height:auto;}a{color:#1d7463;}table{max-width:100%!important;}</style></head><body>${selected.bodyHtml}</body></html>`}
                    style={{ height: "240px" }}
                    className="w-full rounded-2xl border border-[#e5ece9] bg-white transition-[height] duration-150"
                  />
                ) : (
                  <div className="whitespace-pre-wrap break-words rounded-2xl bg-[#f7faf9] p-6 text-[13.5px] leading-7 text-[#172b28]">
                    {selected.bodyText}
                  </div>
                )}
              </div>

              {/* Collapsible Reply / Reply All / Forward Composer (Closed by default!) */}
              {replyMode && (
                <OutlookComposer
                  key={`${selected.uid}-${replyMode}`}
                  modeLabel={
                    replyMode === "reply"
                      ? "Reply"
                      : replyMode === "replyAll"
                        ? "Reply All"
                        : "Forward"
                  }
                  fromMailbox={activeMailbox}
                  initialTo={
                    replyMode === "forward"
                      ? ""
                      : extractReplyAddress(selected.from)
                  }
                  initialCc={
                    replyMode === "replyAll" && selected.to !== activeMailbox
                      ? extractReplyAddress(selected.to)
                      : ""
                  }
                  initialSubject={
                    replyMode === "forward"
                      ? selected.subject.toLowerCase().startsWith("fwd:")
                        ? selected.subject
                        : `Fwd: ${selected.subject}`
                      : selected.subject.toLowerCase().startsWith("re:")
                        ? selected.subject
                        : `Re: ${selected.subject}`
                  }
                  initialHtml={
                    replyMode === "forward"
                      ? `<br><br><div style="padding-left:12px;border-left:2px solid #cde0da;color:#5c706a;font-size:12.5px;"><strong>---------- Forwarded message ----------</strong><br>From: ${selected.from}<br>Date: ${selected.date}<br>Subject: ${selected.subject}<br><br>${selected.bodyText.replace(/\n/g, "<br>")}</div>`
                      : ""
                  }
                  inReplyTo={
                    replyMode === "forward"
                      ? undefined
                      : selected.messageId || undefined
                  }
                  onCancel={() => setReplyMode(null)}
                  onSent={(msg) => {
                    setReplyMode(null);
                    setStatusBanner({ ok: true, text: msg });
                  }}
                  onError={(msg) => setStatusBanner({ ok: false, text: msg })}
                />
              )}
            </>
          ) : (
            <div className="flex h-full min-h-[460px] flex-col items-center justify-center text-center text-xs font-semibold text-[#879a93]">
              <Mail className="mb-2 h-9 w-9 text-[#b5c7c1]" />
              Select an email on the left to read comfortably.
            </div>
          )}
        </div>
      </div>

      {/* Add New Email Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="clay-surface w-full max-w-md rounded-[26px] p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#172b28]">
                Add New Company Email
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="clay-badge rounded-xl p-1.5 text-[#5c706a]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAddMailbox} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#5c706a]">
                  Email Address (@safipay.net)
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="finance@safipay.net"
                  className="clay-inset w-full rounded-xl px-3 py-2 text-sm text-[#172b28] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#5c706a]">
                  Display Label
                </label>
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Finance Team"
                  className="clay-inset w-full rounded-xl px-3 py-2 text-sm text-[#172b28] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#5c706a]">
                  Mailbox Password (optional — defaults to company password)
                </label>
                <input
                  type="password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="Leave blank to use default"
                  className="clay-inset w-full rounded-xl px-3 py-2 text-sm text-[#172b28] focus:outline-none"
                />
              </div>
              {addError && (
                <p className="text-xs font-bold text-[#c93e3e]">{addError}</p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="clay-badge rounded-xl px-4 py-2 text-xs font-bold text-[#5c706a]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingMailbox}
                  className="clay-primary-pill rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {addingMailbox ? "Adding..." : "Add Mailbox"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full Outlook-Style Compose Modal */}
      {showComposeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl">
            <OutlookComposer
              modeLabel="New Message"
              fromMailbox={activeMailbox}
              initialTo=""
              initialSubject=""
              onCancel={() => setShowComposeModal(false)}
              onSent={(msg) => {
                setShowComposeModal(false);
                setStatusBanner({ ok: true, text: msg });
              }}
              onError={(msg) => setStatusBanner({ ok: false, text: msg })}
            />
          </div>
        </div>
      )}
    </div>
  );
}
