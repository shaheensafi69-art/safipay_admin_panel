import { getCommerceAdmin } from "../supabase-commerce";

export interface PricingRuleRow {
  id: string;
  scope: "global" | "category" | "brand" | "product" | "offer";
  scope_id: string | null;
  display_currency: string;
  markup_bps: number;
  discount_bps?: number;
  fixed_fee_minor: number;
  min_margin_minor: number;
  max_price_minor: number | null;
  priority: number;
  version: number;
  enabled: boolean;
}

export interface ComputedPrice {
  unitWholesaleUsd: number;
  wholesaleTotalUsd: number;
  feeMinor: number;
  discountMinor: number;
  discountBps: number;
  originalTotalMinor: number;
  totalMinor: number;
  ruleVersion: number;
}

const SCOPE_RANK: Record<PricingRuleRow["scope"], number> = {
  offer: 5,
  product: 4,
  brand: 3,
  category: 2,
  global: 1,
};

export function resolveBestPricingRule(
  rules: PricingRuleRow[],
  ids: {
    offerId: string;
    productId: string;
    brandId?: string | null;
    categoryId?: string | null;
  },
): PricingRuleRow {
  const matching = rules.filter((r) => {
    if (!r.enabled) return false;
    switch (r.scope) {
      case "offer":
        return r.scope_id === ids.offerId;
      case "product":
        return r.scope_id === ids.productId;
      case "brand":
        return Boolean(ids.brandId && r.scope_id === ids.brandId);
      case "category":
        return Boolean(ids.categoryId && r.scope_id === ids.categoryId);
      case "global":
        return true;
    }
  });

  matching.sort((a, b) => {
    const rankDiff = SCOPE_RANK[b.scope] - SCOPE_RANK[a.scope];
    if (rankDiff !== 0) return rankDiff;
    return b.priority - a.priority;
  });

  return (
    matching[0] ?? {
      id: "default",
      scope: "global",
      scope_id: null,
      display_currency: "USD",
      markup_bps: 300,
      fixed_fee_minor: 0,
      min_margin_minor: 10,
      max_price_minor: null,
      priority: 10,
      version: 1,
      enabled: true,
    }
  );
}

export function computeOfferSalePrice(params: {
  unitWholesaleUsd: number;
  quantity: number;
  rule: PricingRuleRow;
}): ComputedPrice {
  const { unitWholesaleUsd, quantity, rule } = params;
  const wholesaleTotalUsd = Number((unitWholesaleUsd * quantity).toFixed(8));
  const wholesaleMinor = Math.ceil(wholesaleTotalUsd * 100);
  const pctMarkupMinor = Math.ceil((wholesaleMinor * rule.markup_bps) / 10000);
  const rawMarginMinor = pctMarkupMinor + Number(rule.fixed_fee_minor || 0);
  const minMarginMinor = Number(rule.min_margin_minor || 0);
  const preDiscountFeeMinor = Math.max(rawMarginMinor, minMarginMinor);
  let originalTotalMinor = wholesaleMinor + preDiscountFeeMinor;

  if (rule.max_price_minor && originalTotalMinor > rule.max_price_minor) {
    originalTotalMinor = Number(rule.max_price_minor);
  }

  const discountBps = Math.max(0, Math.min(5000, Number(rule.discount_bps || 0)));
  const rawDiscountMinor =
    discountBps > 0 ? Math.floor((originalTotalMinor * discountBps) / 10000) : 0;
  const maxAllowedDiscount = Math.max(0, originalTotalMinor - (wholesaleMinor + minMarginMinor));
  const discountMinor = Math.min(rawDiscountMinor, maxAllowedDiscount);
  const totalMinor = Math.max(wholesaleMinor + minMarginMinor, originalTotalMinor - discountMinor);
  const feeMinor = Math.max(0, totalMinor - wholesaleMinor);

  return {
    unitWholesaleUsd,
    wholesaleTotalUsd,
    feeMinor,
    discountMinor,
    discountBps,
    originalTotalMinor,
    totalMinor,
    ruleVersion: rule.version,
  };
}

export async function createDigitalQuote(params: {
  userId: string;
  offerId: string;
  quantity: number;
  fundingWalletId: string;
  ttlSeconds?: number;
}) {
  const db = getCommerceAdmin();
  const qty = Math.floor(params.quantity);
  if (qty <= 0 || qty > 10) {
    throw new Error("Quantity must be between 1 and 10.");
  }

  const { data: offer, error: offerErr } = await db
    .from("digital_provider_offers")
    .select("*, digital_products!inner(*)")
    .eq("id", params.offerId)
    .single();

  if (offerErr || !offer) {
    throw new Error("Digital product offer not found.");
  }
  const product = offer.digital_products as Record<string, unknown>;
  if (!offer.enabled || offer.quarantined || !product.enabled) {
    throw new Error("This digital product is currently unavailable.");
  }
  if (Number(offer.provider_stock) < qty) {
    throw new Error("Insufficient provider stock for requested quantity.");
  }

  const { data: rules } = await db
    .from("digital_pricing_rules")
    .select("*")
    .eq("enabled", true);

  const rule = resolveBestPricingRule((rules ?? []) as PricingRuleRow[], {
    offerId: offer.id,
    productId: offer.product_id,
    brandId: product.brand_id as string | null,
    categoryId: product.category_id as string | null,
  });

  const pricing = computeOfferSalePrice({
    unitWholesaleUsd: Number(offer.wholesale_price),
    quantity: qty,
    rule,
  });

  const expiresAt = new Date(
    Date.now() + (params.ttlSeconds ?? 45) * 1000,
  ).toISOString();

  const { data: quote, error: quoteErr } = await db
    .from("digital_quotes")
    .insert({
      user_id: params.userId,
      offer_id: offer.id,
      quantity: qty,
      funding_wallet_id: params.fundingWalletId,
      wallet_currency: "USD",
      wholesale_cost_snapshot: pricing.wholesaleTotalUsd,
      cost_currency: offer.wholesale_currency || "USD",
      fx_rate: 1,
      fx_source: "USD_PARITY",
      price_rule_version: pricing.ruleVersion,
      fee_minor: pricing.feeMinor,
      total_minor: pricing.totalMinor,
      expires_at: expiresAt,
    })
    .select("*")
    .single();

  if (quoteErr || !quote) {
    throw new Error(quoteErr?.message || "Unable to create quote.");
  }

  return {
    quoteId: quote.id as string,
    offerId: offer.id as string,
    productTitle: String(product.title || offer.raw_name),
    region: String(product.redemption_region || offer.raw_region || "GLOBAL"),
    quantity: qty,
    walletCurrency: "USD",
    feeUsd: pricing.feeMinor / 100,
    totalUsd: pricing.totalMinor / 100,
    totalMinor: pricing.totalMinor,
    expiresAt,
  };
}
