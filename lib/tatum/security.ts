import crypto from "crypto";

function getShareEncryptionKey(): Buffer {
  const raw =
    process.env.TATUM_SHARE_ENCRYPTION_KEY ||
    process.env.ADMIN_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "safipay-tatum-share-dev-key";
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

function getSharedVaultKey(): Buffer {
  const raw =
    process.env.TATUM_SHARE_ENCRYPTION_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.ADMIN_SESSION_SECRET ||
    "safipay-tatum-vault-dev-key";
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

function encryptWithKey(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${ciphertext.toString("base64")}`;
}

function decryptWithKey(envelope: string, key: Buffer): string {
  const parts = (envelope || "").split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted MPC share envelope");
  }
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/**
 * Encrypts sensitive MPC shares / tokens server-side with AES-256-GCM.
 * Never persisted in plaintext and never exposed to client bundles.
 */
export function encryptServerSecret(plaintext: string): string {
  return encryptWithKey(plaintext, getShareEncryptionKey());
}

export function decryptServerSecret(envelope: string): string {
  return decryptWithKey(envelope, getShareEncryptionKey());
}

export function encryptVaultCredential(plaintext: string): string {
  return encryptWithKey(plaintext, getSharedVaultKey());
}

export function decryptVaultCredential(envelope: string): string {
  return decryptWithKey(envelope, getSharedVaultKey());
}

/**
 * Verifies Tatum Notification webhook using HMAC SHA-512 Base64 against `x-payload-hash`.
 * Supports raw body string or compact JSON serialization per Tatum docs.
 */
export function verifyTatumWebhookSignature(params: {
  rawBody: string;
  payloadHashHeader: string | null | undefined;
  hmacSecret: string;
}): { valid: boolean; reason?: string } {
  const { rawBody, payloadHashHeader, hmacSecret } = params;
  if (!hmacSecret || hmacSecret.trim() === "" || hmacSecret.startsWith("PENDING_")) {
    return { valid: false, reason: "MISSING_HMAC_SECRET" };
  }
  const provided = (payloadHashHeader || "").trim();
  if (!provided) {
    return { valid: false, reason: "MISSING_X_PAYLOAD_HASH" };
  }

  // Try raw body first (exact bytes) and compact JSON.stringify(JSON.parse(rawBody)) fallback per Tatum specification
  const candidates = [rawBody];
  try {
    const compact = JSON.stringify(JSON.parse(rawBody));
    if (compact !== rawBody) candidates.push(compact);
  } catch {
    return { valid: false, reason: "INVALID_JSON" };
  }

  const providedBuf = Buffer.from(provided, "utf8");
  for (const payloadStr of candidates) {
    const expectedBase64 = crypto
      .createHmac("sha512", hmacSecret.trim())
      .update(payloadStr, "utf8")
      .digest("base64");
    const expectedBuf = Buffer.from(expectedBase64, "utf8");
    if (
      expectedBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return { valid: true };
    }
  }

  return { valid: false, reason: "HASH_MISMATCH" };
}

export function redactTatumSecrets(text: string): string {
  return (text || "")
    .replace(/t-[A-Za-z0-9-]+/g, "t-[REDACTED]")
    .replace(/v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+/g, "[MPC_SHARE_REDACTED]");
}
