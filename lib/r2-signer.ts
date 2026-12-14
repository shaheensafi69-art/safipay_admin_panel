import crypto from "crypto";

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export function extractR2ObjectKey(rawKeyOrUrl: string | null | undefined): string | null {
  const raw = (rawKeyOrUrl || "").trim();
  if (!raw) return null;

  const bucket = (process.env.R2_BUCKET_NAME || "safipay-kyc-private").trim();

  if (raw.startsWith("r2://")) {
    const withoutScheme = raw.slice(5);
    const idx = withoutScheme.indexOf("/");
    return idx >= 0 ? withoutScheme.slice(idx + 1) : withoutScheme;
  }

  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const u = new URL(raw);
      const r2PublicBase = (process.env.R2_PUBLIC_BASE_URL || "").trim();
      const s3Endpoint = (process.env.R2_S3_ENDPOINT || "").trim();
      const isR2Host =
        u.hostname.endsWith(".r2.cloudflarestorage.com") ||
        u.hostname.endsWith(".r2.dev") ||
        (r2PublicBase && raw.startsWith(r2PublicBase)) ||
        (s3Endpoint && raw.startsWith(s3Endpoint));

      if (!isR2Host) {
        return null; // External regular URL (e.g. Supabase Storage URL)
      }

      let path = u.pathname.replace(/^\/+/, "");
      if (path.startsWith(`${bucket}/`)) {
        path = path.slice(bucket.length + 1);
      }
      return decodeURIComponent(path);
    } catch {
      return null;
    }
  }

  return raw.replace(/^\/+/, "");
}

export function createR2PresignedUrl(
  method: "GET" | "PUT",
  objectKey: string,
  expiresSeconds = 900
): string {
  const accountId = (process.env.R2_ACCOUNT_ID || "").trim();
  const bucket = (process.env.R2_BUCKET_NAME || "safipay-kyc-private").trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const endpointRaw = (
    process.env.R2_S3_ENDPOINT ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "")
  ).trim();

  if (!endpointRaw || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error("Missing Cloudflare R2 S3 credentials in .env.local");
  }

  const endpoint = new URL(endpointRaw);
  const host = endpoint.host;
  const cleanKey = objectKey.replace(/^\/+/, "");
  const encodedPath = `/${encodeRfc3986(bucket)}/${cleanKey
    .split("/")
    .map(encodeRfc3986)
    .join("/")}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const queryParams: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  queryParams.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");

  const canonicalRequest = [
    method,
    encodedPath,
    canonicalQuery,
    `host:${host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  return `${endpoint.origin}${encodedPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export function createR2PresignedGetUrl(
  objectKey: string,
  expiresSeconds = 900
): string {
  return createR2PresignedUrl("GET", objectKey, expiresSeconds);
}

export function createR2PresignedPutUrl(
  objectKey: string,
  expiresSeconds = 900
): string {
  return createR2PresignedUrl("PUT", objectKey, expiresSeconds);
}
