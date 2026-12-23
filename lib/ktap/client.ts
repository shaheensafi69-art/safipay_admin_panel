import {
  redactKtapSecrets,
  validateIdempotencyKey,
  validateUsdAmountMax2Dp,
} from "./security";

export const KTAP_OFFICIAL_BASE_URL = "https://virtual.ktap.io/api/partner/v1";

export type KtapCardStatus =
  | "ACTIVE"
  | "FROZEN"
  | "BLOCKED"
  | "EXPIRED"
  | "DELETED"
  | "UNKNOWN";

export function normalizeKtapStatus(raw: unknown): KtapCardStatus {
  const up = String(raw || "").trim().toUpperCase();
  switch (up) {
    case "ACTIVE":
    case "FROZEN":
    case "BLOCKED":
    case "EXPIRED":
    case "DELETED":
      return up;
    default:
      return "UNKNOWN";
  }
}

export class KtapApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryAfterSeconds?: number;
  public readonly missingScope?: string;
  public readonly isAmbiguous: boolean;
  public readonly conflictCase?:
    | "IN_FLIGHT_OR_RECONCILING"
    | "REVERSED"
    | "BOUND_TO_OTHER_CARD"
    | "UNKNOWN";

  constructor(
    status: number,
    code: string,
    message: string,
    opts?: {
      retryAfterSeconds?: number;
      missingScope?: string;
      isAmbiguous?: boolean;
      conflictCase?:
        | "IN_FLIGHT_OR_RECONCILING"
        | "REVERSED"
        | "BOUND_TO_OTHER_CARD"
        | "UNKNOWN";
    }
  ) {
    super(redactKtapSecrets(message));
    this.name = "KtapApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = opts?.retryAfterSeconds;
    this.missingScope = opts?.missingScope;
    this.isAmbiguous = Boolean(opts?.isAmbiguous);
    this.conflictCase = opts?.conflictCase;
  }
}

export interface KtapMeResponse {
  partner: { id: string; name: string; contact_email: string; created_at: string };
  key: {
    name: string;
    prefix: string;
    scopes: string[];
    mode: string;
    rate_limit_per_minute: number;
  };
  cards: { total: number; active: number; limit: number };
  float: {
    funded_usd: number;
    spent_usd: number;
    balance_usd: number;
    limit_usd: number | null;
    available_usd: number;
  };
  fees: Record<string, unknown>;
  earnings: Record<string, unknown>;
}

export interface KtapCardRecord {
  id: string;
  partner_ref: string | null;
  card_holder_name: string;
  last4: string;
  status: string;
  created_at: string;
}

export interface KtapCardDetailResponse {
  card: KtapCardRecord;
  balance_usd: number | null;
}

export interface KtapTopupResponse {
  card_id: string;
  amount_requested_usd: number;
  fee_usd: number;
  credited_usd: number;
  partner_balance_usd: number;
}

export interface KtapUnloadResponse {
  card_id: string;
  unloaded_usd: number;
  partner_balance_usd: number;
}

export interface KtapCloseResponse {
  card_id: string;
  returned_usd: number;
  partner_balance_usd: number;
}

export interface KtapPanIframeResponse {
  card_id: string;
  details_url: string;
  expiration_month: number;
  expiration_year: number;
}

export interface KtapPanTokenResponse {
  url: string;
  expires_in: number;
  single_use: boolean;
}

export interface KtapCardLimits {
  card_id: string;
  daily_limit: number | null;
  weekly_limit: number | null;
  monthly_limit: number | null;
  per_transaction_limit_usd: number;
}

export interface KtapWebhookInfo {
  url: string;
  active: boolean;
  updated_at: string;
}

export interface KtapClientOptions {
  baseUrl?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function getKtapEnvConfig() {
  const effectiveBaseUrl = KTAP_OFFICIAL_BASE_URL;

  const apiKey = (process.env.KTAP_API_KEY || "").trim();
  const webhookSecret = (process.env.KTAP_WEBHOOK_SECRET || "").trim();
  const webhookUrl = (
    process.env.KTAP_WEBHOOK_URL ||
    "https://adminpanelmanage.safipay.net/api/ktap/webhook"
  ).trim();

  const isConfigured =
    Boolean(apiKey) &&
    !apiKey.startsWith("PENDING_") &&
    !apiKey.startsWith("REPLACE_");

  return {
    baseUrl: effectiveBaseUrl,
    apiKey,
    webhookSecret,
    webhookUrl,
    isConfigured,
    keyPrefix: isConfigured ? `••••${apiKey.slice(-4)}...` : "NOT_CONFIGURED",
  };
}

export async function resolveRuntimeKtapConfig() {
  const env = getKtapEnvConfig();
  let apiKey = env.isConfigured ? env.apiKey : "";
  let webhookSecret =
    env.webhookSecret && !env.webhookSecret.startsWith("PENDING_") ? env.webhookSecret : "";
  let baseUrl = env.baseUrl;
  let webhookUrl = env.webhookUrl;
  let autoApprove3ds = true;
  let source: "env" | "vault" | "unconfigured" = apiKey ? "env" : "unconfigured";

  {
    try {
      const [{ getSupabaseAdmin }, { decryptVaultCredential }] = await Promise.all([
        import("../supabase-admin"),
        import("../tatum/security"),
      ]);
      const supabase = getSupabaseAdmin();
      const { data: cred } = await supabase
        .from("wallet_provider_credentials")
        .select("*")
        .eq("id", "tatum_default")
        .maybeSingle();

      if (cred) {
        if (cred.encrypted_ktap_api_key) {
          apiKey = decryptVaultCredential(String(cred.encrypted_ktap_api_key));
          source = "vault";
        }
        if (cred.encrypted_ktap_webhook_secret) {
          webhookSecret = decryptVaultCredential(String(cred.encrypted_ktap_webhook_secret));
        }
        if (!process.env.KTAP_API_BASE_URL && !process.env.KTAP_BASE_URL && cred.ktap_base_url) {
          const b = String(cred.ktap_base_url).trim().replace(/\/+$/, "");
          baseUrl = b === KTAP_OFFICIAL_BASE_URL ? b : KTAP_OFFICIAL_BASE_URL;
        }
        if (!process.env.KTAP_WEBHOOK_URL && cred.ktap_webhook_url) {
          const storedUrl = String(cred.ktap_webhook_url).trim();
          webhookUrl = storedUrl.includes("bustling-pink-squid-88.hostingersite.com")
            ? "https://adminpanelmanage.safipay.net/api/ktap/webhook" : storedUrl;
        }
        if (typeof cred.ktap_auto_approve_3ds === "boolean") {
          autoApprove3ds = cred.ktap_auto_approve_3ds;
        }
      }
    } catch {
      // Fallback safely to env values
    }
  }

  const isConfigured =
    Boolean(apiKey) &&
    !apiKey.startsWith("PENDING_") &&
    !apiKey.startsWith("REPLACE_");
  if (!isConfigured) source = "unconfigured";

  return {
    baseUrl,
    apiKey,
    webhookSecret,
    webhookUrl,
    autoApprove3ds,
    isConfigured,
    keyPrefix: isConfigured ? `••••${apiKey.slice(-4)}...` : "NOT_CONFIGURED",
    source,
  };
}

function classifyConflict(message: string): KtapApiError["conflictCase"] {
  const lower = message.toLowerCase();
  if (lower.includes("different card") || lower.includes("another card")) {
    return "BOUND_TO_OTHER_CARD";
  }
  if (lower.includes("refund") || lower.includes("returned") || lower.includes("reversed")) {
    return "REVERSED";
  }
  if (lower.includes("in progress") || lower.includes("not finished") || lower.includes("still")) {
    return "IN_FLIGHT_OR_RECONCILING";
  }
  return "UNKNOWN";
}

export class KtapPartnerClient {
  private baseUrl: string;
  private apiKey: string;
  private readonly explicitKeyProvided: boolean;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options?: KtapClientOptions) {
    const env = getKtapEnvConfig();
    this.baseUrl = (options?.baseUrl || env.baseUrl).replace(/\/+$/, "");
    this.explicitKeyProvided = options?.apiKey !== undefined;
    this.apiKey = options?.apiKey ?? env.apiKey;
    this.fetchFn = options?.fetchImpl ?? fetch;
    this.timeoutMs = options?.timeoutMs ?? 15000;
  }

  static async fromRuntimeConfig(): Promise<KtapPartnerClient> {
    const cfg = await resolveRuntimeKtapConfig();
    return new KtapPartnerClient({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
    });
  }

  public isConfigured(): boolean {
    return (
      Boolean(this.apiKey) &&
      !this.apiKey.startsWith("PENDING_") &&
      !this.apiKey.startsWith("REPLACE_")
    );
  }

  private async ensureRuntimeResolved(): Promise<void> {
    if (this.explicitKeyProvided || this.isConfigured()) return;
    const cfg = await resolveRuntimeKtapConfig();
    if (cfg.isConfigured) {
      this.apiKey = cfg.apiKey;
      this.baseUrl = cfg.baseUrl;
    }
  }

  private async request<T>(
    method: string,
    path: string,
    opts?: {
      body?: Record<string, unknown>;
      idempotencyKey?: string;
      isMoneyTransfer?: boolean;
    }
  ): Promise<T> {
    await this.ensureRuntimeResolved();
    if (this.baseUrl !== KTAP_OFFICIAL_BASE_URL) {
      throw new KtapApiError(400, "BAD_REQUEST", "Unsupported KTAP API base URL.");
    }
    if (!this.isConfigured()) {
      throw new KtapApiError(
        401,
        "UNAUTHORIZED",
        "KTAP_API_KEY is not configured in server environment."
      );
    }

    const headers: Record<string, string> = {
      "X-API-Key": this.apiKey,
      Accept: "application/json",
    };

    if (opts?.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    if (opts?.idempotencyKey) {
      if (!validateIdempotencyKey(opts.idempotencyKey)) {
        throw new KtapApiError(
          400,
          "BAD_REQUEST",
          "Idempotency-Key must match ^[A-Za-z0-9_-]{1,128}$."
        );
      }
      headers["Idempotency-Key"] = opts.idempotencyKey;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (err) {
      clearTimeout(timer);
      const isTimeout = err instanceof Error && err.name === "AbortError";
      throw new KtapApiError(
        502,
        "UNAVAILABLE",
        isTimeout
          ? "KTAP request timed out; financial outcome may be unknown."
          : "Network error reaching KTAP API.",
        { isAmbiguous: Boolean(opts?.isMoneyTransfer || isTimeout) }
      );
    }
    clearTimeout(timer);

    const rawText = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      throw new KtapApiError(
        res.status,
        res.status >= 500 ? "UNAVAILABLE" : "BAD_REQUEST",
        `Unexpected non-JSON response (${res.status}) from KTAP.`,
        { isAmbiguous: Boolean(opts?.isMoneyTransfer && res.status >= 500) }
      );
    }

    if (!res.ok || parsed.data === undefined) {
      const code = String(parsed.code || (res.status >= 500 ? "UNAVAILABLE" : "BAD_REQUEST"));
      const msg = String(parsed.error || `KTAP error HTTP ${res.status}`);
      const retryAfterHeader = res.headers.get("Retry-After");
      const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined;
      const conflictCase =
        res.status === 409 && code === "ALREADY_PROCESSED"
          ? classifyConflict(msg)
          : undefined;
      const ambiguous =
        res.status === 500 ||
        (res.status === 502 && Boolean(opts?.isMoneyTransfer)) ||
        conflictCase === "IN_FLIGHT_OR_RECONCILING";

      throw new KtapApiError(res.status, code, msg, {
        retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
        isAmbiguous: ambiguous,
        conflictCase,
      });
    }

    return parsed.data as T;
  }

  getMe() {
    return this.request<KtapMeResponse>("GET", "/me");
  }

  getFees() {
    return this.request<Record<string, unknown>>("GET", "/fees");
  }

  updateMarkup(markupPct: number) {
    return this.request<Record<string, unknown>>("PUT", "/fees", {
      body: { markup_pct: markupPct },
    });
  }

  createCard(
    input: {
      card_holder_name: string;
      phone_country_code: number;
      phone: string;
      email: string;
      partner_ref?: string;
    },
    idempotencyKey: string
  ) {
    return this.request<{ card: KtapCardRecord }>("POST", "/cards", {
      body: {
        card_holder_name: input.card_holder_name,
        phone_country_code: Math.trunc(input.phone_country_code),
        phone: input.phone,
        email: input.email,
        ...(input.partner_ref ? { partner_ref: input.partner_ref } : {}),
      },
      idempotencyKey,
      isMoneyTransfer: true,
    });
  }

  listCards(limit = 50, offset = 0) {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const safeOffset = Math.max(Math.trunc(offset), 0);
    return this.request<{ cards: KtapCardRecord[]; count: number }>(
      "GET",
      `/cards?limit=${safeLimit}&offset=${safeOffset}`
    );
  }

  getCard(cardId: string) {
    return this.request<KtapCardDetailResponse>("GET", `/cards/${encodeURIComponent(cardId)}`);
  }

  getCardDepositAddresses(cardId: string) {
    return this.request<{
      card_id: string;
      addresses: Array<{
        network: string;
        name: string;
        status: string;
        address: string | null;
        accepted_assets: string[];
        min_deposit_usd: number;
      }>;
    }>("GET", `/cards/${encodeURIComponent(cardId)}/deposit-addresses`);
  }

  getCardBalances(body: {
    card_ids?: string[];
    refresh?: boolean;
    limit?: number;
    page?: number;
  }) {
    return this.request<{
      balances: Array<{
        card_id: string;
        ok: boolean;
        balance_usd: number | null;
        as_of: string | null;
        error: string | null;
      }>;
      count: number;
      page: number;
      total: number;
      total_pages: number;
    }>("POST", "/cards/balances", { body });
  }

  topupCard(cardId: string, amountUsd: unknown, idempotencyKey: string) {
    const validAmt = validateUsdAmountMax2Dp(amountUsd);
    return this.request<KtapTopupResponse>(
      "POST",
      `/cards/${encodeURIComponent(cardId)}/topup`,
      {
        body: { amount_usd: validAmt },
        idempotencyKey,
        isMoneyTransfer: true,
      }
    );
  }

  unloadCard(cardId: string, amountUsd: unknown, idempotencyKey: string) {
    const validAmt = validateUsdAmountMax2Dp(amountUsd);
    return this.request<KtapUnloadResponse>(
      "POST",
      `/cards/${encodeURIComponent(cardId)}/unload`,
      {
        body: { amount_usd: validAmt },
        idempotencyKey,
        isMoneyTransfer: true,
      }
    );
  }

  freezeCard(cardId: string, frozen: boolean) {
    return this.request<{ card_id: string; frozen: boolean }>(
      "POST",
      `/cards/${encodeURIComponent(cardId)}/freeze`,
      { body: { frozen: Boolean(frozen) } }
    );
  }

  closeCard(cardId: string) {
    return this.request<KtapCloseResponse>(
      "POST",
      `/cards/${encodeURIComponent(cardId)}/close`,
      { isMoneyTransfer: true }
    );
  }

  getCardPanIframe(cardId: string) {
    return this.request<KtapPanIframeResponse>(
      "GET",
      `/cards/${encodeURIComponent(cardId)}/pan`
    );
  }

  mintCardPanToken(cardId: string) {
    return this.request<KtapPanTokenResponse>(
      "POST",
      `/cards/${encodeURIComponent(cardId)}/pan-token`
    );
  }

  getCardLimits(cardId: string) {
    return this.request<KtapCardLimits>(
      "GET",
      `/cards/${encodeURIComponent(cardId)}/limits`
    );
  }

  updateCardLimits(
    cardId: string,
    limits: { daily_limit?: number; weekly_limit?: number; monthly_limit?: number }
  ) {
    return this.request<KtapCardLimits>(
      "PUT",
      `/cards/${encodeURIComponent(cardId)}/limits`,
      { body: limits }
    );
  }

  updateCardPhone(cardId: string, phoneCountryCode: number, phone: string) {
    return this.request<{ card_id: string; updated: boolean }>(
      "PUT",
      `/cards/${encodeURIComponent(cardId)}/phone`,
      {
        body: {
          phone_country_code: Math.trunc(phoneCountryCode),
          phone,
        },
      }
    );
  }

  setCardThreeDsWebhook(cardId: string) {
    return this.request<{ card_id: string; three_ds_method: string }>(
      "PUT",
      `/cards/${encodeURIComponent(cardId)}/3ds`,
      { body: { method: "webhook" } }
    );
  }

  respondThreeDsChallenge(cardId: string, code: string, approve: boolean) {
    return this.request<Record<string, unknown>>(
      "POST",
      `/cards/${encodeURIComponent(cardId)}/3ds/respond`,
      { body: { code, approve: Boolean(approve) } }
    );
  }

  getLedger(limit = 50, page = 1) {
    const l = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const p = Math.max(Math.trunc(page), 1);
    return this.request<{
      entries: Array<{
        amount_usd: number;
        kind: string;
        reference: string;
        card_id: string | null;
        description: string;
        created_at: string;
      }>;
      count: number;
      page: number;
      total: number;
      total_pages: number;
    }>("GET", `/ledger?limit=${l}&page=${p}`);
  }

  getCardTransactions(
    cardId: string,
    params?: { limit?: number; page?: number; from_date?: string; to_date?: string }
  ) {
    const q = new URLSearchParams();
    q.set("limit", String(Math.min(Math.max(Math.trunc(params?.limit ?? 25), 1), 25)));
    q.set("page", String(Math.max(Math.trunc(params?.page ?? 1), 1)));
    if (params?.from_date) q.set("from_date", params.from_date);
    if (params?.to_date) q.set("to_date", params.to_date);
    return this.request<{
      card_id: string;
      transactions: Array<Record<string, unknown>>;
      count: number;
      page: number;
      total_pages: number;
      total: number;
    }>("GET", `/cards/${encodeURIComponent(cardId)}/transactions?${q.toString()}`);
  }

  getWebhookRegistration() {
    return this.request<{ webhook: KtapWebhookInfo | null }>("GET", "/webhook");
  }

  registerWebhook(url: string, rotate = false) {
    return this.request<{
      webhook: { url: string };
      secret?: string;
      note?: string;
    }>("PUT", "/webhook", {
      body: rotate ? { url, rotate: true } : { url },
    });
  }

  getEvents(params?: { type?: string; since?: string; limit?: number; page?: number }) {
    const q = new URLSearchParams();
    if (params?.type) q.set("type", params.type);
    if (params?.since) q.set("since", params.since);
    q.set("limit", String(Math.min(Math.max(Math.trunc(params?.limit ?? 50), 1), 100)));
    q.set("page", String(Math.max(Math.trunc(params?.page ?? 1), 1)));
    return this.request<{
      events: Array<{
        id: string;
        type: string;
        payload: Record<string, unknown>;
        delivered: boolean;
        delivered_at: string | null;
        attempts: number;
        created_at: string;
      }>;
      count: number;
      page: number;
      total: number;
      total_pages: number;
    }>("GET", `/events?${q.toString()}`);
  }

  redeliverEvent(eventId: string) {
    return this.request<{ event_id: string; type: string; queued: boolean }>(
      "POST",
      `/events/${encodeURIComponent(eventId)}/redeliver`
    );
  }
}
