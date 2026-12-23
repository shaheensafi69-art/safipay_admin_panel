import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function getKeyBuffer(): Buffer {
  const hex = (
    process.env.DIGITAL_PIN_ENCRYPTION_KEY ||
    process.env.BROLEXY_PIN_ENCRYPTION_KEY ||
    ""
  ).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      "DIGITAL_PIN_ENCRYPTION_KEY must be a 64-character hex AES-256 key.",
    );
  }
  return Buffer.from(hex, "hex");
}

export interface EncryptedPinRecord {
  encryptedPayload: string;
  nonce: string;
  authTag: string;
  keyVersion: string;
}

export function encryptPinPayload(
  payload: Record<string, unknown>,
  keyVersion = "v1",
): EncryptedPinRecord {
  const key = getKeyBuffer();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedPayload: encrypted.toString("base64"),
    nonce: nonce.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
  };
}

export function decryptPinPayload(record: {
  encrypted_payload: string;
  nonce: string;
  auth_tag: string;
}): Record<string, unknown> {
  const key = getKeyBuffer();
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(record.nonce, "base64"),
  );
  decipher.setAuthTag(Buffer.from(record.auth_tag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(record.encrypted_payload, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString("utf8")) as Record<string, unknown>;
}
