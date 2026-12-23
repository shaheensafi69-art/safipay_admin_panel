import { allowBitrefillTestProducts } from "../../supabase-commerce";
import {
  type CreateInvoiceRequest,
  type DigitalProviderAdapter,
  type NormalizedOrderResult,
  type NormalizedPackage,
  type NormalizedProviderAccount,
  type NormalizedProviderInvoice,
  type NormalizedProviderOffer,
} from "../contracts";
import {
  bitrefillRequest,
  getBitrefillConfig,
  sanitizeNextCursor,
} from "./client";

type AnyObj = Record<string, unknown>;

const OFFICIAL_TEST_PRODUCT_IDS = new Set([
  "test-gift-card-link",
  "test-gift-card-code",
  "test-phone-refill",
  "test-gift-card-link-fail",
  "test-gift-card-code-fail",
  "test-phone-refill-fail",
]);

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v != null ? String(v) : fallback;
}

function isTestProduct(id: string): boolean {
  return OFFICIAL_TEST_PRODUCT_IDS.has(id) || id.startsWith("test-");
}

function normalizeProduct(p: AnyObj, btcUsdRate = 0): NormalizedProviderOffer {
  const id = str(p.id);
  const rawPackages = Array.isArray(p.packages) ? (p.packages as AnyObj[]) : [];
  const packages: NormalizedPackage[] = rawPackages.map((pkg) => {
    const rawPrice = num(pkg.price || pkg.eurPrice || pkg.usdPrice || pkg.value);
    const decimals = num(pkg.price_decimals, 0);
    const priceCur = str(pkg.price_currency || p.currency, "USD").toUpperCase();
    const scaled = decimals > 0 ? rawPrice / Math.pow(10, decimals) : rawPrice;
    const priceUsd =
      priceCur === "USD"
        ? scaled
        : priceCur === "BTC" && btcUsdRate > 0
        ? Number((scaled * btcUsdRate).toFixed(4))
        : scaled;
    return {
      externalPackageId: str(pkg.id),
      faceValue: pkg.value != null ? num(pkg.value) : undefined,
      faceCurrency: str(p.currency, "USD").toUpperCase(),
      priceUsd,
    };
  });

  const range = (p.range as AnyObj | undefined) ?? undefined;
  const firstPkgPrice = packages[0]?.priceUsd ?? 0;
  const minVal = range ? num(range.min) : num(p.min_value);
  const basePrice = firstPkgPrice > 0 ? firstPkgPrice : minVal > 0 ? minVal : 0.01;

  const rawCats = Array.isArray(p.categories)
    ? p.categories.map((c) => str(c).toLowerCase()).filter(Boolean)
    : [];
  const recip = str(p.recipient_type).toLowerCase();
  const isEsim =
    rawCats.includes("esim") ||
    rawCats.includes("esims") ||
    id.toLowerCase().includes("esim");
  const isRefill =
    !isEsim && (recip === "phone_number" || rawCats.includes("refill"));
  const typeRaw = isEsim ? "esim" : isRefill ? "phone_refill" : "gift_card";

  const meaningfulCats = rawCats.filter((c) => c !== "pin" && c !== "none");
  const category = meaningfulCats[0] || rawCats[0] || (isEsim ? "esim" : isRefill ? "refill" : "gift-cards");
  // Per Bitrefill v2 OpenAPI docs: https://cdn.bitrefill.com/primg/{opts}/{product.id}.{webp|png}
  const imageUrl = id
    ? `https://cdn.bitrefill.com/primg/w250h100i1/${encodeURIComponent(id)}.webp`
    : undefined;
  const rawTerms = str(p.termsAndConditions || p.description);
  const cleanDesc = rawTerms.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  return {
    externalProductId: id,
    category,
    region: str(p.country_code || p.country || "GLOBAL").toUpperCase(),
    countryName: str(p.country_name) || undefined,
    name: str(p.name, id),
    baseName: str(p.base_name) || undefined,
    description: cleanDesc || undefined,
    imageUrl,
    typeRaw,
    recipientType: str(p.recipient_type) || undefined,
    wholesalePrice: basePrice,
    wholesaleCurrency: "USD",
    inStock: p.in_stock === false ? 0 : 100,
    isTest: isTestProduct(id),
    packages,
    minValue: minVal > 0 ? minVal : undefined,
    maxValue: range ? num(range.max) : num(p.max_value) || undefined,
    stepValue: range ? num(range.step) : num(p.step) || undefined,
  };
}

function normalizeInvoiceState(raw: string): NormalizedProviderInvoice["stateNormalized"] {
  const s = raw.toLowerCase();
  if (s === "unpaid") return "UNPAID";
  if (s === "complete" || s === "completed") return "COMPLETE";
  if (["payment_detected", "payment_confirmed", "pending"].includes(s)) return "PENDING";
  if (["blocked", "denied", "payment_error", "expired"].includes(s)) return "FAILED";
  return "UNKNOWN";
}

export class BitrefillAdapter implements DigitalProviderAdapter {
  readonly slug = "bitrefill";
  readonly capabilities = {
    supportsGiftCards: true,
    supportsPhoneRefills: true,
    supportsEsim: true,
    supportsInvoicePayFlow: true,
    supportsWebhook: true,
    supportsRefund: false,
  };

  isConfigured(): boolean {
    return getBitrefillConfig() !== null;
  }

  hasBusinessAuth(): boolean {
    return getBitrefillConfig()?.authMode === "business_basic";
  }

  async ping(): Promise<{ ok: boolean; mode: string; message?: string }> {
    const cfg = getBitrefillConfig();
    if (!cfg) return { ok: false, mode: "unconfigured", message: "Missing Bitrefill credentials" };
    const res = await bitrefillRequest<AnyObj>({ method: "GET", path: "/ping" });
    return {
      ok: res.status >= 200 && res.status < 300,
      mode: cfg.authMode,
      message: res.status >= 200 && res.status < 300 ? "Bitrefill API reachable" : `HTTP ${res.status}`,
    };
  }

  async getBalance(): Promise<NormalizedProviderAccount[]> {
    const res = await bitrefillRequest<AnyObj>({
      method: "GET",
      path: "/accounts/balance",
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Bitrefill /accounts/balance failed (HTTP ${res.status})`);
    }
    const payload = (res.data.data as AnyObj | undefined) ?? res.data;
    const list = Array.isArray(payload.balances) ? (payload.balances as AnyObj[]) : [];
    if (list.length > 0) {
      return list.map((b) => {
        const cur = str(b.currency, "USD").toUpperCase();
        return {
          externalAccountId: `bitrefill_${cur.toLowerCase()}`,
          currency: cur,
          balance: num(b.balance),
          status: "ACTIVE",
        };
      });
    }
    const balance = num(payload.balance);
    const currency = str(payload.currency, "USD").toUpperCase();
    return [
      {
        externalAccountId: `bitrefill_${currency.toLowerCase()}`,
        currency,
        balance,
        status: "ACTIVE",
      },
    ];
  }

  async fetchBtcUsdSpot(): Promise<number> {
    try {
      const r = await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot");
      const j = (await r.json()) as { data?: { amount?: string } };
      const rate = Number(j?.data?.amount);
      return Number.isFinite(rate) && rate > 0 ? rate : 0;
    } catch {
      return 0;
    }
  }

  async listProducts(cursor?: string, cachedBtcUsd?: number): Promise<{
    items: NormalizedProviderOffer[];
    nextCursor: string | null;
  }> {
    const includeTest = allowBitrefillTestProducts();
    const path =
      cursor ||
      `/products?limit=50${includeTest ? "&include_test_products=true" : ""}`;
    const [res, btcUsdRate] = await Promise.all([
      bitrefillRequest<AnyObj>({ method: "GET", path }),
      cachedBtcUsd && cachedBtcUsd > 0
        ? Promise.resolve(cachedBtcUsd)
        : this.fetchBtcUsdSpot(),
    ]);
    if (res.status === 429) {
      throw new Error("RATE_LIMIT_429");
    }
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Bitrefill /products failed (HTTP ${res.status})`);
    }
    const rawList = Array.isArray(res.data.data)
      ? (res.data.data as AnyObj[])
      : Array.isArray(res.data)
      ? (res.data as AnyObj[])
      : [];
    const items = rawList
      .map((p) => normalizeProduct(p, btcUsdRate))
      .filter((item) => includeTest || !item.isTest);

    const meta = (res.data.meta as AnyObj | undefined) ?? {};
    const nextCursor = sanitizeNextCursor(str(meta._next));
    return { items, nextCursor };
  }

  async listEsims(cursor?: string, cachedBtcUsd?: number): Promise<{
    items: NormalizedProviderOffer[];
    nextCursor: string | null;
  }> {
    const path = cursor || "/products/esims?limit=50";
    const [res, btcUsdRate] = await Promise.all([
      bitrefillRequest<AnyObj>({ method: "GET", path }),
      cachedBtcUsd && cachedBtcUsd > 0
        ? Promise.resolve(cachedBtcUsd)
        : this.fetchBtcUsdSpot(),
    ]);
    if (res.status === 429) {
      throw new Error("RATE_LIMIT_429");
    }
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Bitrefill /products/esims failed (HTTP ${res.status})`);
    }
    const rawList = Array.isArray(res.data.data)
      ? (res.data.data as AnyObj[])
      : Array.isArray(res.data)
      ? (res.data as AnyObj[])
      : [];
    const items = rawList.map((p) => ({
      ...normalizeProduct(p, btcUsdRate),
      typeRaw: "esim",
      category: "esim",
    }));
    const meta = (res.data.meta as AnyObj | undefined) ?? {};
    const nextCursor = sanitizeNextCursor(str(meta._next));
    return { items, nextCursor };
  }

  async getProduct(externalProductId: string): Promise<NormalizedProviderOffer | null> {
    if (!allowBitrefillTestProducts() && isTestProduct(externalProductId)) {
      return null;
    }
    const [res, btcUsdRate] = await Promise.all([
      bitrefillRequest<AnyObj>({
        method: "GET",
        path: `/products/${encodeURIComponent(externalProductId)}`,
      }),
      this.fetchBtcUsdSpot(),
    ]);
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Bitrefill /products/${externalProductId} failed (HTTP ${res.status})`);
    }
    const payload = (res.data.data as AnyObj | undefined) ?? res.data;
    return normalizeProduct(payload, btcUsdRate);
  }

  async lookupPhone(phoneNumberE164: string): Promise<{
    operatorFound: boolean;
    unsupportedCountry?: boolean;
    message?: string;
    data: AnyObj | null;
  }> {
    const res = await bitrefillRequest<AnyObj>({
      method: "GET",
      path: `/check_phone_number?phone_number=${encodeURIComponent(phoneNumberE164)}`,
    });
    if (res.status >= 200 && res.status < 300 && res.data) {
      const payload = res.data.data;
      if (
        res.data.operator_found === false ||
        Array.isArray(payload) ||
        !payload ||
        typeof payload !== "object" ||
        !(payload as AnyObj).id
      ) {
        return {
          operatorFound: false,
          message:
            typeof res.data.message === "string"
              ? res.data.message
              : "Operator could not be identified",
          data: null,
        };
      }
      return { operatorFound: true, data: payload as AnyObj };
    }
    const errCode = str(res.data?.error_code);
    if (res.status >= 400 && res.status < 500 && errCode !== "unauthorized") {
      return {
        operatorFound: false,
        unsupportedCountry: errCode === "unsuported_country" || errCode === "unsupported_country",
        message: str(res.data?.message, `Lookup unavailable (HTTP ${res.status})`),
        data: null,
      };
    }
    throw new Error(`Bitrefill phone lookup failed (HTTP ${res.status})`);
  }

  async createInvoice(req: CreateInvoiceRequest): Promise<NormalizedProviderInvoice> {
    if (!this.hasBusinessAuth()) {
      throw new Error("Bitrefill Business Basic credentials (API_ID & API_SECRET) are required for reseller invoices.");
    }
    const isEsim = req.kind === "esim";
    const productEntry: AnyObj = {
      product_id: req.externalProductId,
      quantity: req.quantity,
    };
    if (req.externalPackageId) productEntry.package_id = req.externalPackageId;
    else if (req.value != null) productEntry.value = isEsim ? String(req.value) : req.value;
    if (req.phoneNumber) productEntry.phone_number = req.phoneNumber;

    const res = await bitrefillRequest<AnyObj>({
      method: "POST",
      path: isEsim ? "/esims" : "/invoices",
      body: {
        products: [productEntry],
        payment_method: "balance",
        auto_pay: false,
        send_email: false,
      },
      timeoutMs: 30000,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Bitrefill createInvoice failed (HTTP ${res.status})`);
    }
    const d = (res.data.data as AnyObj | undefined) ?? res.data;
    const stateRaw = str(d.status, "unpaid");
    return {
      externalInvoiceId: str(d.id),
      stateRaw,
      stateNormalized: normalizeInvoiceState(stateRaw),
      paymentAmount: d.payment != null ? num((d.payment as AnyObj).price) : undefined,
      paymentCurrency: d.payment != null ? str((d.payment as AnyObj).currency) : undefined,
      orderIds: Array.isArray(d.orders)
        ? (d.orders as AnyObj[]).map((o) => str(o.id)).filter(Boolean)
        : [],
    };
  }

  async getInvoice(externalInvoiceId: string, kind = "gift_card"): Promise<NormalizedProviderInvoice> {
    const path =
      kind === "esim"
        ? `/esims/invoice/${encodeURIComponent(externalInvoiceId)}`
        : `/invoices/${encodeURIComponent(externalInvoiceId)}`;
    const res = await bitrefillRequest<AnyObj>({ method: "GET", path });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Bitrefill getInvoice failed (HTTP ${res.status})`);
    }
    const d = (res.data.data as AnyObj | undefined) ?? res.data;
    const stateRaw = str(d.status, "unknown");
    return {
      externalInvoiceId: str(d.id || externalInvoiceId),
      stateRaw,
      stateNormalized: normalizeInvoiceState(stateRaw),
      paymentAmount: d.payment != null ? num((d.payment as AnyObj).price) : undefined,
      paymentCurrency: d.payment != null ? str((d.payment as AnyObj).currency) : undefined,
      orderIds: Array.isArray(d.orders)
        ? (d.orders as AnyObj[]).map((o) => str(o.id)).filter(Boolean)
        : [],
    };
  }

  async payInvoice(externalInvoiceId: string, kind = "gift_card"): Promise<NormalizedProviderInvoice> {
    if (!this.hasBusinessAuth()) {
      throw new Error("Bitrefill Business Basic credentials are required to pay invoices.");
    }
    const path =
      kind === "esim"
        ? `/esims/invoice/${encodeURIComponent(externalInvoiceId)}/pay`
        : `/invoices/${encodeURIComponent(externalInvoiceId)}/pay`;
    const res = await bitrefillRequest<AnyObj>({
      method: "POST",
      path,
      body: {},
      timeoutMs: 60000,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Bitrefill payInvoice failed (HTTP ${res.status})`);
    }
    const d = (res.data.data as AnyObj | undefined) ?? res.data;
    const stateRaw = str(d.status, "pending");
    return {
      externalInvoiceId: str(d.id || externalInvoiceId),
      stateRaw,
      stateNormalized: normalizeInvoiceState(stateRaw),
      orderIds: Array.isArray(d.orders)
        ? (d.orders as AnyObj[]).map((o) => str(o.id)).filter(Boolean)
        : [],
    };
  }

  async getOrder(externalOrderId: string): Promise<NormalizedOrderResult> {
    const res = await bitrefillRequest<AnyObj>({
      method: "GET",
      path: `/orders/${encodeURIComponent(externalOrderId)}`,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      return {
        status: "UNKNOWN",
        pins: [],
        errorCode: `HTTP_${res.status}`,
        sanitizedMessage: "Unable to verify Bitrefill order status.",
      };
    }
    const d = (res.data.data as AnyObj | undefined) ?? res.data;
    const s = str(d.status).toLowerCase();
    const redemp = (d.redemption_info as AnyObj | undefined) ?? {};
    const pins: Array<Record<string, unknown>> = [];
    if (Object.keys(redemp).length > 0) {
      pins.push(redemp);
    } else if (d.code || d.pin || d.link) {
      pins.push({ code: d.code, pin: d.pin, link: d.link });
    }

    if (s === "delivered" || s === "complete") {
      return { status: "DELIVERED", providerOrderId: str(d.id || externalOrderId), pins };
    }
    if (["created", "payment_detected", "processing"].includes(s)) {
      return { status: "PROCESSING", providerOrderId: str(d.id || externalOrderId), pins };
    }
    if (s === "failed" || s === "refunded") {
      return { status: "FAILED", providerOrderId: str(d.id || externalOrderId), pins, errorCode: s.toUpperCase() };
    }
    return { status: "UNKNOWN", providerOrderId: str(d.id || externalOrderId), pins };
  }
}
