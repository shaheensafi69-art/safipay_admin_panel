import crypto from "crypto";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "./supabase-admin";

export const ADMIN_SESSION_COOKIE = "safipay_admin_session";

export interface AdminAccountPublic {
  id: string;
  fullName: string;
  email: string;
  role: string;
  department: string;
  permissions: Record<string, boolean>;
  telegramChatId: string;
  isActive: boolean;
  lastLoginAt: string | null;
  lastLoginIp: string | null;
  createdAt: string;
  isSignedInSession: boolean;
}

function getSigningSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "safipay-admin-dev-secret"
  ).trim();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = (storedHash || "").split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function createSessionToken(adminId: string, email: string): string {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({ adminId, email, exp }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined
): { adminId: string; email: string } | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("base64url");
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as { adminId?: string; email?: string; exp?: number };
    if (!parsed.adminId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return { adminId: parsed.adminId, email: parsed.email || "" };
  } catch {
    return null;
  }
}

export function mapAdminRow(
  row: Record<string, unknown>,
  isSignedInSession: boolean
): AdminAccountPublic {
  return {
    id: String(row.id || ""),
    fullName: String(row.full_name || "Admin"),
    email: String(row.email || ""),
    role: String(row.role || "ADMIN"),
    department: String(row.department || "Operations"),
    permissions:
      typeof row.permissions === "object" && row.permissions !== null
        ? (row.permissions as Record<string, boolean>)
        : {},
    telegramChatId: String(row.telegram_chat_id || ""),
    isActive: Boolean(row.is_active ?? true),
    lastLoginAt: (row.last_login_at as string | null) ?? null,
    lastLoginIp: (row.last_login_ip as string | null) ?? null,
    createdAt: String(row.created_at || ""),
    isSignedInSession,
  };
}

export async function getActiveAdminFromCookie(): Promise<AdminAccountPublic | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
    const verified = verifySessionToken(token);
    if (!verified) return null;

    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from("admin_staff_accounts")
      .select("*")
      .eq("id", verified.adminId)
      .ilike("email", verified.email)
      .eq("is_active", true)
      .maybeSingle();

    return data ? mapAdminRow(data, true) : null;
  } catch {
    return null;
  }
}

export async function requireAdminSession(): Promise<AdminAccountPublic | null> {
  return getActiveAdminFromCookie();
}
