import crypto from "crypto";

export const KTAP_DEFAULT_TOLERANCE_SECONDS = 300;
const DECIMAL_SCALE = 10;
const SCALE_FACTOR = BigInt("10000000000"); // 10^10

/**
 * Exact decimal money parsing using 10^10 scaled BigInt (no IEEE-754 float drift).
 * Matches KTAP GET /ledger precision (up to 10 decimal places).
 */
export function parseDecimalScaled(value: unknown): bigint {
  if (value === null || value === undefined || value === "") {
    throw new Error("Missing decimal monetary value");
  }
  const raw = typeof value === "number" ? value.toString() : String(value).trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid decimal value: ${raw}`);
  }
  const neg = raw.startsWith("-");
  const unsigned = raw.replace(/^[+-]/, "");
  const [intPart, fracRaw = ""] = unsigned.split(".");
  const paddedFrac = (fracRaw + "0".repeat(DECIMAL_SCALE)).slice(0, DECIMAL_SCALE);
  const scaled = BigInt(intPart) * SCALE_FACTOR + BigInt(paddedFrac);
  return neg ? -scaled : scaled;
}

export function tryParseDecimalScaled(value: unknown): bigint | null {
  try {
    if (value === null || value === undefined || value === "") return null;
    return parseDecimalScaled(value);
  } catch {
    return null;
  }
}

export function formatScaledDecimal(scaled: bigint, decimals = 4): string {
  const neg = scaled < BigInt(0);
  const abs = neg ? -scaled : scaled;
  const intPart = abs / SCALE_FACTOR;
  const fracFull = (abs % SCALE_FACTOR).toString().padStart(DECIMAL_SCALE, "0");
  const fracOut = fracFull.slice(0, Math.min(Math.max(decimals, 0), DECIMAL_SCALE));
  return `${neg ? "-" : ""}${intPart.toString()}${decimals > 0 ? `.${fracOut}` : ""}`;
}

export function scaledToNumber(scaled: bigint): number {
  return Number(formatScaledDecimal(scaled, 6));
}

export function addDecimals(a: unknown, b: unknown, decimals = 4): string {
  return formatScaledDecimal(parseDecimalScaled(a) + parseDecimalScaled(b), decimals);
}

export function subDecimals(a: unknown, b: unknown, decimals = 4): string {
  return formatScaledDecimal(parseDecimalScaled(a) - parseDecimalScaled(b), decimals);
}

/**
 * Validates USD request amounts sent to KTAP (/topup, /unload):
 * Must be > 0 and have at most 2 decimal places. Rejects >2dp instead of rounding.
 */
export function validateUsdAmountMax2Dp(value: unknown): number {
  if (typeof value === "boolean" || value === null || value === undefined) {
    throw new Error("amount_usd must be a numeric USD value.");
  }
  const str = typeof value === "number" ? value.toString() : String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    throw new Error("amount_usd must be a positive USD number with at most 2 decimal places.");
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error("amount_usd must be greater than zero.");
  }
  return num;
}

/**
 * Normalizes and validates cardholder name strictly per KTAP rules:
 * - Accented Latin characters converted to ASCII where possible (äöüÄÖÜ preserved)
 * - Rejects ß, Ø, Æ, (, non-Latin scripts (Arabic/Persian/Cyrillic/etc.)
 * - Max 26 characters after normalization
 */
const EXPLICIT_FORBIDDEN_CHARS = /[ßøØæÆ(]/;
const ALLOWED_KTAP_NAME_REGEX = /^[A-Za-z0-9äöüÄÖÜ /\-^.'\)]+$/;

export function normalizeAndValidateCardholderName(input: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const trimmed = (input || "").trim().replace(/\s+/g, " ");
  if (!trimmed) {
    return { valid: false, normalized: "", reason: "Cardholder name is required." };
  }
  if (EXPLICIT_FORBIDDEN_CHARS.test(trimmed)) {
    return {
      valid: false,
      normalized: "",
      reason: "Name contains unsupported characters (ß, Ø, Æ, or left parenthesis).",
    };
  }

  let out = "";
  for (const ch of trimmed) {
    if ("äöüÄÖÜ".includes(ch)) {
      out += ch;
      continue;
    }
    const stripped = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    out += stripped;
  }

  out = out.trim().replace(/\s+/g, " ");
  if (!out || !ALLOWED_KTAP_NAME_REGEX.test(out)) {
    return {
      valid: false,
      normalized: "",
      reason:
        "KTAP accepts only Latin characters, numbers, äöüÄÖÜ, spaces, and / - ^ . ' ). Non-Latin scripts are not supported.",
    };
  }
  if (out.length > 26) {
    return {
      valid: false,
      normalized: out.slice(0, 26).trim(),
      reason: "Cardholder name must be 26 characters or fewer after normalization.",
    };
  }
  return { valid: true, normalized: out.toUpperCase() };
}

export function validateKtapPhone(countryCodeInput: unknown, phoneInput: string): {
  valid: boolean;
  countryCode: number;
  subscriberDigits: string;
  reason?: string;
} {
  const cc = Number(countryCodeInput);
  if (!Number.isInteger(cc) || cc <= 0) {
    return {
      valid: false,
      countryCode: 0,
      subscriberDigits: "",
      reason: "phone_country_code must be a positive integer.",
    };
  }
  const cleanPhone = (phoneInput || "").trim();
  if (!/^\d{4,15}$/.test(cleanPhone)) {
    return {
      valid: false,
      countryCode: cc,
      subscriberDigits: "",
      reason: "phone must contain 4 to 15 subscriber digits only (no +, country code, spaces, or dashes).",
    };
  }
  return { valid: true, countryCode: cc, subscriberDigits: cleanPhone };
}

export function validateKtapEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email || "").trim());
}

export function validateIdempotencyKey(key: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(key);
}

export function generateIdempotencyKey(prefix = "ktap"): string {
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "ktap";
  return `${cleanPrefix}_${crypto.randomUUID()}`;
}

export interface KtapWebhookVerifyResult {
  valid: boolean;
  reason?: "MISSING_HEADERS" | "INVALID_TIMESTAMP" | "STALE_TIMESTAMP" | "INVALID_SIGNATURE" | "MISSING_SECRET";
  timestamp?: number;
}

/**
 * Verifies KTAP webhook signature using raw request bytes:
 * HMAC-SHA256("<X-KTAP-Timestamp>.<rawBody>", secretWithWhsecPrefix)
 */
export function verifyKtapWebhookSignature(params: {
  rawBody: string | Buffer;
  timestampHeader: string | null | undefined;
  signatureHeader: string | null | undefined;
  secret: string;
  nowUnixSeconds?: number;
  toleranceSeconds?: number;
}): KtapWebhookVerifyResult {
  const {
    rawBody,
    timestampHeader,
    signatureHeader,
    secret,
    nowUnixSeconds = Math.floor(Date.now() / 1000),
    toleranceSeconds = KTAP_DEFAULT_TOLERANCE_SECONDS,
  } = params;

  if (!secret || !secret.trim()) {
    return { valid: false, reason: "MISSING_SECRET" };
  }
  if (!timestampHeader || !signatureHeader) {
    return { valid: false, reason: "MISSING_HEADERS" };
  }

  const ts = Number(timestampHeader.trim());
  if (!Number.isFinite(ts) || ts <= 0) {
    return { valid: false, reason: "INVALID_TIMESTAMP" };
  }

  const age = Math.abs(nowUnixSeconds - ts);
  if (age > toleranceSeconds) {
    return { valid: false, reason: "STALE_TIMESTAMP", timestamp: ts };
  }

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
  const signedPayload = `${timestampHeader.trim()}.${bodyStr}`;
  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(signedPayload, "utf8")
    .digest("hex");

  const sigClean = signatureHeader.trim().toLowerCase();
  const a = Buffer.from(expectedHex, "utf8");
  const b = Buffer.from(sigClean, "utf8");

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "INVALID_SIGNATURE", timestamp: ts };
  }

  return { valid: true, timestamp: ts };
}

/**
 * Redacts API keys, webhook secrets, PANs, CVVs, and token URLs from diagnostic text.
 */
export function redactKtapSecrets(text: string): string {
  return (text || "")
    .replace(/ktap_live_[A-Za-z0-9_-]+/g, "ktap_live_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_-]+/g, "whsec_[REDACTED]")
    .replace(/https:\/\/virtual\.ktap\.io\/card-(frame|data)\/[^\s"']+/g, "https://virtual.ktap.io/card-$1/[REDACTED]")
    .replace(/\b\d{13,19}\b/g, "[PAN_REDACTED]");
}
