import { NextRequest, NextResponse } from "next/server";
import {
  computeOfferSalePrice,
  resolveBestPricingRule,
  type PricingRuleRow,
} from "@/lib/digital-commerce/pricing/quote";
import { BitrefillAdapter } from "@/lib/digital-commerce/providers/bitrefill/adapter";
import {
  getBitrefillEnvironment,
  getCommerceAdmin,
  isBitrefillSalesEnabled,
} from "@/lib/digital-commerce/supabase-commerce";

type AnyObj = Record<string, unknown>;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { phoneNumber?: string };
    const phone = (body.phoneNumber || "").replace(/[\s\-()]/g, "").trim();
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) {
      return NextResponse.json(
        { error: "Enter a valid E.164 phone number (e.g. +93700123456)." },
        { status: 400 },
      );
    }

    const adapter = new BitrefillAdapter();
    if (!adapter.isConfigured()) {
      return NextResponse.json(
        { error: "Bitrefill API is not configured." },
        { status: 503 },
      );
    }

    const [lookup, btcUsd] = await Promise.all([
      adapter.lookupPhone(phone),
      adapter.fetchBtcUsdSpot(),
    ]);

    if (!lookup || !lookup.id) {
      return NextResponse.json(
        { operatorFound: false, operator: null, packages: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const extId = String(lookup.id);
    const db = getCommerceAdmin();
    const env = getBitrefillEnvironment();

    const [{ data: offer }, { data: rules }] = await Promise.all([
      db
        .from("digital_provider_offers")
        .select("id, product_id, digital_products(category_id, brand_id)")
        .eq("environment", env)
        .eq("external_product_id", extId)
        .maybeSingle(),
      db.from("digital_pricing_rules").select("*").eq("enabled", true),
    ]);

    const prodMeta =
      (offer?.digital_products as unknown as Record<string, unknown> | null) ??
      {};
    const rule = resolveBestPricingRule((rules ?? []) as PricingRuleRow[], {
      offerId: String(offer?.id || extId),
      productId: String(offer?.product_id || extId),
      brandId: (prodMeta.brand_id as string | null) ?? null,
      categoryId: (prodMeta.category_id as string | null) ?? null,
    });

    const rawPkgs = Array.isArray(lookup.packages)
      ? (lookup.packages as AnyObj[])
      : [];
    const packages = rawPkgs.map((pkg) => {
      const rawPrice = Number(pkg.price || 0);
      const decimals = Number(pkg.price_decimals || 0);
      const priceCur = String(pkg.price_currency || "USD").toUpperCase();
      const scaled = decimals > 0 ? rawPrice / Math.pow(10, decimals) : rawPrice;
      const costUsd =
        priceCur === "USD"
          ? scaled
          : priceCur === "BTC" && btcUsd > 0
          ? Number((scaled * btcUsd).toFixed(4))
          : scaled;

      const computed = computeOfferSalePrice({
        unitWholesaleUsd: Math.max(0.01, costUsd),
        quantity: 1,
        rule,
      });

      return {
        externalPackageId: String(pkg.id || ""),
        faceValue: pkg.value != null ? Number(pkg.value) : null,
        faceCurrency: String(lookup.currency || "USD").toUpperCase(),
        priceUsd: computed.totalMinor / 100,
        originalPriceUsd: computed.originalTotalMinor / 100,
        discountPercent: computed.discountBps / 100,
      };
    });

    const imgSlug = typeof lookup.image === "string" ? lookup.image : "";
    const imageRef = imgSlug
      ? `https://www.bitrefill.com/content/cn/b_rgb%3Affffff%2Cc_pad%2Ch_240%2Cw_380/v2/${encodeURIComponent(imgSlug)}.png`
      : null;

    return NextResponse.json(
      {
        operatorFound: true,
        salesEnabled: isBitrefillSalesEnabled(),
        operator: {
          offerId: offer?.id ? String(offer.id) : extId,
          productId: offer?.product_id ? String(offer.product_id) : extId,
          externalProductId: extId,
          title: String(lookup.name || extId),
          baseName: String(lookup.base_name || lookup.name || ""),
          region: String(lookup.country_code || "GLOBAL").toUpperCase(),
          countryName: String(lookup.country_name || ""),
          currency: String(lookup.currency || "USD").toUpperCase(),
          imageRef,
          inStock: lookup.in_stock !== false,
        },
        packages,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Phone lookup failed" },
      { status: 500 },
    );
  }
}
