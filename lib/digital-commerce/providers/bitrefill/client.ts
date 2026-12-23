const ALLOWED_BITREFILL_HOSTS = new Set(["api.bitrefill.com"]);

export interface BitrefillClientConfig {
  baseUrl: string;
  authMode: "business_basic" | "personal_bearer";
  authHeader: string;
  maskedKey: string;
}

export function getBitrefillConfig(): BitrefillClientConfig | null {
  const baseUrl = (
    process.env.BITREFILL_API_URL || "https://api.bitrefill.com/v2"
  ).replace(/\/+$/, "");

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("Invalid BITREFILL_API_URL");
  }
  if (parsed.protocol !== "https:" || !ALLOWED_BITREFILL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Disallowed Bitrefill host: ${parsed.hostname}`);
  }

  const apiId = (process.env.BITREFILL_API_ID || "").trim();
  const apiSecret = (process.env.BITREFILL_API_SECRET || "").trim();
  if (apiId && apiSecret) {
    const encoded = Buffer.from(`${apiId}:${apiSecret}`, "utf8").toString("base64");
    return {
      baseUrl,
      authMode: "business_basic",
      authHeader: `Basic ${encoded}`,
      maskedKey: `${apiId.slice(0, 4)}***`,
    };
  }

  const bearer = (process.env.BITREFILL_API_KEY || "").trim();
  if (bearer) {
    return {
      baseUrl,
      authMode: "personal_bearer",
      authHeader: `Bearer ${bearer}`,
      maskedKey: `${bearer.slice(0, 4)}***${bearer.slice(-4)}`,
    };
  }

  return null;
}

const ALLOWED_CURSOR_HOSTS = new Set([
  "api.bitrefill.com",
  "api-bitrefill.com",
]);

export function sanitizeNextCursor(nextUrl: string | null | undefined): string | null {
  if (!nextUrl || typeof nextUrl !== "string") return null;
  try {
    const u = new URL(nextUrl, "https://api.bitrefill.com");
    if (u.protocol !== "https:" || !ALLOWED_CURSOR_HOSTS.has(u.hostname)) {
      return null;
    }
    if (!u.pathname.startsWith("/v2/")) return null;
    return `${u.pathname.replace(/^\/v2/, "")}${u.search}`;
  } catch {
    return null;
  }
}

export async function bitrefillRequest<T>(params: {
  method: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ status: number; data: T | null; rawText: string }> {
  const cfg = getBitrefillConfig();
  if (!cfg) {
    throw new Error("Bitrefill API credentials are not configured.");
  }

  const cleanPath = params.path.startsWith("/") ? params.path : `/${params.path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 25000);

  try {
    const res = await fetch(`${cfg.baseUrl}${cleanPath}`, {
      method: params.method,
      redirect: "error",
      signal: controller.signal,
      headers: {
        Authorization: cfg.authHeader,
        Accept: "application/json",
        ...(params.method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      body: params.method === "POST" ? JSON.stringify(params.body ?? {}) : undefined,
    });

    const rawText = await res.text();
    let data: T | null = null;
    try {
      data = rawText ? (JSON.parse(rawText) as T) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data, rawText };
  } finally {
    clearTimeout(timeout);
  }
}
