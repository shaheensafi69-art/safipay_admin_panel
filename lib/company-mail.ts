import fs from "node:fs/promises";
import path from "node:path";
import tls from "node:tls";
import nodemailer from "nodemailer";

export interface CompanyMailbox {
  email: string;
  label: string;
  isDefault: boolean;
  password?: string;
}

export interface CompanyEmailMessage {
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
  bodyHtml: string;
}

export type CompanyMailFolder =
  | "INBOX"
  | "INBOX.Sent"
  | "INBOX.Drafts"
  | "INBOX.Junk"
  | "INBOX.Trash";

const ALLOWED_FOLDERS = new Set<CompanyMailFolder>([
  "INBOX",
  "INBOX.Sent",
  "INBOX.Drafts",
  "INBOX.Junk",
  "INBOX.Trash",
]);

export const DEFAULT_COMPANY_MAILBOXES: CompanyMailbox[] = [
  { email: "compliance@safipay.net", label: "Compliance", isDefault: true },
  { email: "contact@safipay.net", label: "Contact", isDefault: true },
  { email: "info@safipay.net", label: "Info", isDefault: true },
  { email: "legal@safipay.net", label: "Legal", isDefault: true },
  { email: "onboarding@safipay.net", label: "Onboarding", isDefault: true },
  { email: "support@safipay.net", label: "Support", isDefault: true },
  { email: "no-reply@safipay.net", label: "No-Reply", isDefault: true },
];

const MAILBOX_STORE_PATH = path.join(
  process.cwd(),
  ".data",
  "company-mailboxes.json"
);

function getDefaultMailboxPassword(): string {
  return process.env.COMPANY_EMAIL_PASS || "Jan##123@@";
}

export async function listCompanyMailboxes(): Promise<CompanyMailbox[]> {
  let custom: CompanyMailbox[] = [];
  try {
    const raw = await fs.readFile(MAILBOX_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      custom = parsed
        .filter((x) => x && typeof x.email === "string")
        .map((x) => ({
          email: String(x.email).trim().toLowerCase(),
          label: String(x.label || x.email.split("@")[0]),
          isDefault: false,
          password: typeof x.password === "string" ? x.password : undefined,
        }));
    }
  } catch {
    // No custom mailboxes yet
  }
  const seen = new Set(DEFAULT_COMPANY_MAILBOXES.map((m) => m.email));
  return [
    ...DEFAULT_COMPANY_MAILBOXES,
    ...custom.filter((m) => !seen.has(m.email)),
  ];
}

export async function addCompanyMailbox(input: {
  email: string;
  label?: string;
  password?: string;
}): Promise<CompanyMailbox[]> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@safipay\.net$/i.test(email)) {
    throw new Error("Mailbox must be a valid @safipay.net address.");
  }
  const current = await listCompanyMailboxes();
  if (current.some((m) => m.email === email)) {
    return current;
  }
  const customOnly = current.filter((m) => !m.isDefault);
  const label =
    input.label?.trim() ||
    email
      .split("@")[0]
      .replace(/(^|[-_])([a-z])/g, (_, p, c) => p + c.toUpperCase());
  customOnly.push({
    email,
    label,
    isDefault: false,
    password: input.password?.trim() || undefined,
  });
  await fs.mkdir(path.dirname(MAILBOX_STORE_PATH), { recursive: true });
  await fs.writeFile(
    MAILBOX_STORE_PATH,
    JSON.stringify(customOnly, null, 2),
    "utf8"
  );
  return listCompanyMailboxes();
}

export async function resolveMailboxCredentials(email: string): Promise<{
  email: string;
  label: string;
  password: string;
}> {
  const normalized = email.trim().toLowerCase();
  const all = await listCompanyMailboxes();
  const found =
    all.find((m) => m.email === normalized) ?? DEFAULT_COMPANY_MAILBOXES[0];
  return {
    email: found.email,
    label: found.label,
    password: found.password || getDefaultMailboxPassword(),
  };
}

function decodeMimeWords(input: string): string {
  return input
    .replace(/\r?\n[ \t]+/g, " ")
    .replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, _charset, enc, data) => {
      try {
        if (String(enc).toUpperCase() === "B") {
          return Buffer.from(data, "base64").toString("utf8");
        }
        const qp = String(data)
          .replace(/_/g, " ")
          .replace(/=([0-9A-F]{2})/gi, (__, hex) =>
            String.fromCharCode(parseInt(hex, 16))
          );
        return Buffer.from(qp, "latin1").toString("utf8");
      } catch {
        return data;
      }
    })
    .trim();
}

function decodeTransferEncoding(raw: string, encodingHint: string): string {
  const enc = encodingHint.toLowerCase();
  if (enc.includes("base64")) {
    try {
      const cleaned = raw.replace(/[^A-Za-z0-9+/=]/g, "");
      return Buffer.from(cleaned, "base64").toString("utf8");
    } catch {
      return raw;
    }
  }
  if (enc.includes("quoted-printable")) {
    const cleaned = raw
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_, hex) =>
        String.fromCharCode(parseInt(hex, 16))
      );
    try {
      return Buffer.from(cleaned, "latin1").toString("utf8");
    } catch {
      return cleaned;
    }
  }
  return raw;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|table)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function sanitizeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function parseMimeEntity(
  headerBlock: string,
  bodyRaw: string,
  depth = 0
): { text: string; html: string } {
  if (depth > 6) return { text: "", html: "" };
  const unfoldedHeaders = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  const ctype =
    unfoldedHeaders.match(/^Content-Type:\s*([^\r\n]+)/im)?.[1] || "text/plain";
  const cte =
    unfoldedHeaders.match(/^Content-Transfer-Encoding:\s*([^\r\n]+)/im)?.[1] ||
    "";
  const boundaryMatch = ctype.match(/boundary\s*=\s*"?([^"\r\n;]+)"?/i);

  if (/multipart\//i.test(ctype) && boundaryMatch?.[1]) {
    const boundary = boundaryMatch[1];
    const parts = bodyRaw.split(`--${boundary}`);
    let bestText = "";
    let bestHtml = "";
    for (const part of parts) {
      const trimmedPart = part.trim();
      if (!trimmedPart || trimmedPart === "--") continue;
      const sepMatch = part.match(/\r?\n\r?\n/);
      if (!sepMatch || sepMatch.index === undefined) continue;
      const pHeaders = part.slice(0, sepMatch.index);
      const pBody = part.slice(sepMatch.index + sepMatch[0].length);
      const res = parseMimeEntity(pHeaders, pBody, depth + 1);
      if (res.text && !bestText) bestText = res.text;
      if (res.html && !bestHtml) bestHtml = res.html;
    }
    return { text: bestText, html: bestHtml };
  }

  let decoded = decodeTransferEncoding(bodyRaw.trim(), cte);
  // Extra guard: if a part was raw base64 without matching header
  if (
    !cte &&
    /^[A-Za-z0-9+/=\r\n]{80,}$/.test(decoded.trim()) &&
    !decoded.includes(" ")
  ) {
    try {
      const attempt = Buffer.from(
        decoded.replace(/\s+/g, ""),
        "base64"
      ).toString("utf8");
      if (/[a-zA-Z0-9\u0600-\u06FF]{5,}/.test(attempt)) {
        decoded = attempt;
      }
    } catch {
      // ignore
    }
  }

  if (/text\/html/i.test(ctype)) {
    const safeHtml = sanitizeHtml(decoded);
    return { text: stripHtml(safeHtml), html: safeHtml };
  }
  if (/text\/plain/i.test(ctype) || !/^(image|application|audio|video)\//i.test(ctype)) {
    return { text: decoded.trim(), html: "" };
  }
  return { text: "", html: "" };
}

function imapEscape(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

class SimpleImapClient {
  private socket!: tls.TLSSocket;
  private buffer = Buffer.alloc(0);
  private tagCounter = 1;
  private waiters: Array<() => void> = [];

  async connect(host: string, port: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const sock = tls.connect(
        { host, port, servername: host, rejectUnauthorized: true },
        () => resolve()
      );
      this.socket = sock;
      sock.setTimeout(15000, () => {
        sock.destroy(new Error("IMAP connection timed out"));
      });
      sock.on("data", (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        const ws = this.waiters.splice(0, this.waiters.length);
        ws.forEach((fn) => fn());
      });
      sock.on("error", (err) => reject(err));
    });
    await this.readUntil((buf) => /\r\n$/.test(buf.toString("latin1")));
    this.buffer = Buffer.alloc(0);
  }

  private readUntil(pred: (buf: Buffer) => boolean): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const check = () => {
        if (pred(this.buffer)) {
          resolve(this.buffer);
          return;
        }
        this.waiters.push(() => check());
      };
      this.socket.once("error", reject);
      check();
    });
  }

  async command(cmd: string): Promise<Buffer> {
    const tag = `A${String(this.tagCounter++).padStart(4, "0")}`;
    this.buffer = Buffer.alloc(0);
    this.socket.write(`${tag} ${cmd}\r\n`);
    const tagRe = new RegExp(`(^|\\r\\n)${tag} (OK|NO|BAD)[^\\r\\n]*\\r\\n`);
    const respBuf = await this.readUntil((buf) =>
      tagRe.test(buf.toString("latin1"))
    );
    const respTxt = respBuf.toString("latin1");
    const statusMatch = respTxt.match(
      new RegExp(`(?:^|\\r\\n)${tag} (OK|NO|BAD) ([^\\r\\n]*)\\r\\n`)
    );
    if (!statusMatch || statusMatch[1] !== "OK") {
      throw new Error(statusMatch?.[2] || `IMAP command failed: ${cmd}`);
    }
    return respBuf;
  }

  close() {
    try {
      this.socket.end();
    } catch {
      // ignore
    }
  }
}

function parseHeaderField(headers: string, name: string): string {
  const re = new RegExp(`^${name}:\\s*(.+(?:\\r?\\n[ \\t]+.+)*)`, "im");
  const m = headers.match(re);
  return m ? decodeMimeWords(m[1]) : "";
}

function parseFetchLiterals(blockBuf: Buffer): string[] {
  const literals: string[] = [];
  const blockLatin = blockBuf.toString("latin1");
  let cursor = 0;
  while (cursor < blockLatin.length) {
    const rest = blockLatin.slice(cursor);
    const litMatch = rest.match(/\{(\d+)\}\r\n/);
    if (!litMatch || litMatch.index === undefined) break;
    const size = Number(litMatch[1]);
    const byteStart = cursor + litMatch.index + litMatch[0].length;
    const content = blockBuf
      .subarray(byteStart, byteStart + size)
      .toString("utf8");
    literals.push(content);
    cursor = byteStart + size;
  }
  return literals;
}

export async function fetchCompanyInbox(
  mailboxEmail: string,
  folderInput: string = "INBOX",
  limit = 25
): Promise<CompanyEmailMessage[]> {
  const folder: CompanyMailFolder = ALLOWED_FOLDERS.has(
    folderInput as CompanyMailFolder
  )
    ? (folderInput as CompanyMailFolder)
    : "INBOX";
  const creds = await resolveMailboxCredentials(mailboxEmail);
  const host = (process.env.IMAP_HOST || "imap.hostinger.com").trim();
  const port = Number(process.env.IMAP_PORT || "993");

  const client = new SimpleImapClient();
  try {
    await client.connect(host, port);
    await client.command(
      `LOGIN ${imapEscape(creds.email)} ${imapEscape(creds.password)}`
    );
    await client.command(`SELECT ${imapEscape(folder)}`);
    const searchBuf = await client.command("UID SEARCH ALL");
    const searchLine = searchBuf
      .toString("latin1")
      .split(/\r?\n/)
      .find((l) => l.startsWith("* SEARCH"));
    const allUids = (searchLine || "")
      .replace("* SEARCH", "")
      .trim()
      .split(/\s+/)
      .filter((x) => /^\d+$/.test(x));

    if (allUids.length === 0) {
      await client.command("LOGOUT").catch(() => {});
      return [];
    }

    const recentUids = allUids.slice(-limit).reverse();
    const uidSet = recentUids.join(",");
    const fetchBuf = await client.command(
      `UID FETCH ${uidSet} (UID FLAGS BODY.PEEK[]<0.65536>)`
    );

    const fetchLatin = fetchBuf.toString("latin1");
    const fetchRegex = /\*\s+\d+\s+FETCH\s+\(/g;
    const offsets: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = fetchRegex.exec(fetchLatin)) !== null) {
      offsets.push(match.index);
    }

    const messages: CompanyEmailMessage[] = [];
    for (let i = 0; i < offsets.length; i++) {
      const start = offsets[i];
      const end = i + 1 < offsets.length ? offsets[i + 1] : fetchBuf.length;
      const blockBuf = fetchBuf.subarray(start, end);
      const blockHeader = blockBuf
        .subarray(0, Math.min(256, blockBuf.length))
        .toString("latin1");

      const uidMatch = blockHeader.match(/UID\s+(\d+)/i);
      const uid = uidMatch?.[1] || "";
      if (!uid) continue;
      const seen = /\\Seen/i.test(blockHeader);

      const literals = parseFetchLiterals(blockBuf);
      const rawRfc822 = literals[0] || "";
      const splitMatch = rawRfc822.match(/\r?\n\r?\n/);
      const headerBlock =
        splitMatch && splitMatch.index !== undefined
          ? rawRfc822.slice(0, splitMatch.index)
          : rawRfc822;
      const bodyRaw =
        splitMatch && splitMatch.index !== undefined
          ? rawRfc822.slice(splitMatch.index + splitMatch[0].length)
          : "";

      const parsed = parseMimeEntity(headerBlock, bodyRaw);
      const bodyText = parsed.text || stripHtml(parsed.html) || "(No readable text body)";
      const snippet = bodyText
        .replace(/^[-_=]{2,}.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 140);

      messages.push({
        uid,
        from: parseHeaderField(headerBlock, "From") || "Unknown Sender",
        to: parseHeaderField(headerBlock, "To") || creds.email,
        subject: parseHeaderField(headerBlock, "Subject") || "(No Subject)",
        date: parseHeaderField(headerBlock, "Date"),
        messageId: parseHeaderField(headerBlock, "Message-ID"),
        inReplyTo: parseHeaderField(headerBlock, "In-Reply-To"),
        seen,
        snippet: snippet || "(Empty message)",
        bodyText,
        bodyHtml: parsed.html,
      });
    }

    await client.command("LOGOUT").catch(() => {});
    return messages.sort((a, b) => Number(b.uid) - Number(a.uid));
  } finally {
    client.close();
  }
}

export async function fetchAllMailboxCounts(): Promise<
  Record<string, { total: number; unseen: number }>
> {
  const mailboxes = await listCompanyMailboxes();
  const host = (process.env.IMAP_HOST || "imap.hostinger.com").trim();
  const port = Number(process.env.IMAP_PORT || "993");
  const out: Record<string, { total: number; unseen: number }> = {};

  await Promise.allSettled(
    mailboxes.map(async (mb) => {
      const creds = await resolveMailboxCredentials(mb.email);
      const client = new SimpleImapClient();
      try {
        await client.connect(host, port);
        await client.command(
          `LOGIN ${imapEscape(creds.email)} ${imapEscape(creds.password)}`
        );
        const statusBuf = await client.command(
          `STATUS "INBOX" (MESSAGES UNSEEN)`
        );
        const statusTxt = statusBuf.toString("latin1");
        const msgMatch = statusTxt.match(/MESSAGES\s+(\d+)/i);
        const unseenMatch = statusTxt.match(/UNSEEN\s+(\d+)/i);
        out[mb.email] = {
          total: msgMatch ? Number(msgMatch[1]) : 0,
          unseen: unseenMatch ? Number(unseenMatch[1]) : 0,
        };
        await client.command("LOGOUT").catch(() => {});
      } catch {
        // Skip unreachable mailbox without failing others
      } finally {
        client.close();
      }
    })
  );

  return out;
}

export async function markMessageSeen(
  mailboxEmail: string,
  folder: string,
  uid: string
): Promise<void> {
  if (!/^\d+$/.test(uid)) return;
  const creds = await resolveMailboxCredentials(mailboxEmail);
  const host = (process.env.IMAP_HOST || "imap.hostinger.com").trim();
  const port = Number(process.env.IMAP_PORT || "993");
  const client = new SimpleImapClient();
  try {
    await client.connect(host, port);
    await client.command(
      `LOGIN ${imapEscape(creds.email)} ${imapEscape(creds.password)}`
    );
    await client.command(`SELECT ${imapEscape(folder || "INBOX")}`);
    await client.command(`UID STORE ${uid} +FLAGS (\\Seen)`);
    await client.command("LOGOUT").catch(() => {});
  } finally {
    client.close();
  }
}

export async function deleteCompanyMessage(
  mailboxEmail: string,
  folder: string,
  uid: string
): Promise<void> {
  if (!/^\d+$/.test(uid)) return;
  const creds = await resolveMailboxCredentials(mailboxEmail);
  const host = (process.env.IMAP_HOST || "imap.hostinger.com").trim();
  const port = Number(process.env.IMAP_PORT || "993");
  const client = new SimpleImapClient();
  try {
    await client.connect(host, port);
    await client.command(
      `LOGIN ${imapEscape(creds.email)} ${imapEscape(creds.password)}`
    );
    await client.command(`SELECT ${imapEscape(folder || "INBOX")}`);
    if (folder !== "INBOX.Trash") {
      await client
        .command(`UID MOVE ${uid} ${imapEscape("INBOX.Trash")}`)
        .catch(async () => {
          await client.command(`UID COPY ${uid} ${imapEscape("INBOX.Trash")}`);
          await client.command(`UID STORE ${uid} +FLAGS (\\Deleted)`);
          await client.command("EXPUNGE");
        });
    } else {
      await client.command(`UID STORE ${uid} +FLAGS (\\Deleted)`);
      await client.command("EXPUNGE");
    }
    await client.command("LOGOUT").catch(() => {});
  } finally {
    client.close();
  }
}

export interface OutgoingAttachment {
  filename: string;
  contentType?: string;
  contentBase64: string;
}

export async function sendCompanyEmail(params: {
  fromMailbox: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  inReplyTo?: string;
  priority?: "high" | "normal" | "low";
  attachments?: OutgoingAttachment[];
}): Promise<{ messageId: string }> {
  const creds = await resolveMailboxCredentials(params.fromMailbox);
  const host = (process.env.SMTP_HOST || "smtp.hostinger.com").trim();
  const port = Number(process.env.SMTP_PORT || "465");
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === "true"
      : port === 465;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user: creds.email,
      pass: creds.password,
    },
  });

  const info = await transporter.sendMail({
    from: `"SafiPay ${creds.label}" <${creds.email}>`,
    to: params.to.trim(),
    ...(params.cc?.trim() ? { cc: params.cc.trim() } : {}),
    ...(params.bcc?.trim() ? { bcc: params.bcc.trim() } : {}),
    subject: params.subject.trim(),
    text: params.bodyText,
    ...(params.bodyHtml?.trim() ? { html: params.bodyHtml } : {}),
    ...(params.priority ? { priority: params.priority } : {}),
    ...(params.attachments && params.attachments.length > 0
      ? {
          attachments: params.attachments.map((att) => ({
            filename: att.filename,
            content: Buffer.from(att.contentBase64, "base64"),
            ...(att.contentType ? { contentType: att.contentType } : {}),
          })),
        }
      : {}),
    ...(params.inReplyTo
      ? { inReplyTo: params.inReplyTo, references: params.inReplyTo }
      : {}),
  });

  return { messageId: info.messageId || "" };
}
