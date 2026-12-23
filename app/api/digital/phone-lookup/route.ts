import { NextRequest, NextResponse } from "next/server";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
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
    const body = (await request.json()) as {
      phoneNumber?: string;
      countryIso2?: string;
    };
    const rawInput = (body.phoneNumber || "").trim();
    const defaultCountry = (body.countryIso2 || "").trim().toUpperCase() as
      | CountryCode
      | "";

    const parsed = parsePhoneNumberFromString(
      rawInput,
      defaultCountry || undefined,
    );
    const phone =
      parsed?.number || rawInput.replace(/[\s\-()]/g, "").replace(/^00/, "+");

    if (!/^\+[1-9]\d{6,14}$/.test(phone) || (parsed && !parsed.isValid())) {
      return NextResponse.json(
        { error: "Enter a valid mobile number for the selected country." },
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

    const detectedIso = (parsed?.country || defaultCountry || "GLOBAL").toUpperCase();

    const [lookupRes, btcUsd] = await Promise.all([
      adapter.lookupPhone(phone),
      adapter.fetchBtcUsdSpot(),
    ]);

    const db = getCommerceAdmin();
    const env = getBitrefillEnvironment();
    const salesEnabled = isBitrefillSalesEnabled();
    const { data: rules } = await db
      .from("digital_pricing_rules")
      .select("*")
      .eq("enabled", true);
    const activeRules = (rules ?? []) as PricingRuleRow[];

    const lookup = lookupRes.data;
    if (!lookupRes.operatorFound || !lookup || !lookup.id) {
      // Load country PHONE_REFILL operators as clean fallback options
      const { data: countryOffers } = await db
        .from("digital_provider_offers")
        .select(
          "id, product_id, external_product_id, raw_name, wholesale_price, provider_stock, digital_products!inner(id, title, category_id, brand_id, product_type, redemption_region, image_ref, localized_description, enabled), digital_provider_packages(external_package_id, face_value, face_currency, wholesale_price)",
        )
        .eq("environment", env)
        .eq("enabled", true)
        .eq("quarantined", false)
        .eq("digital_products.product_type", "PHONE_REFILL")
        .eq("digital_products.redemption_region", detectedIso)
        .limit(30);

      const altOperators = (countryOffers ?? []).map((o) => {
        const prod = o.digital_products as unknown as Record<string, unknown>;
        const rule = resolveBestPricingRule(activeRules, {
          offerId: String(o.id),
          productId: String(o.product_id),
          brandId: (prod?.brand_id as string | null) ?? null,
          categoryId: (prod?.category_id as string | null) ?? null,
        });
        const basePrice = computeOfferSalePrice({
          unitWholesaleUsd: Number(o.wholesale_price || 0.01),
          quantity: 1,
          rule,
        });
        const pkgs = ((o.digital_provider_packages as AnyObj[] | null) ?? []).map(
          (pkg) => {
            const w = Number(pkg.wholesale_price || 0);
            const p =
              w > 0
                ? computeOfferSalePrice({
                    unitWholesaleUsd: w,
                    quantity: 1,
                    rule,
                  })
                : basePrice;
            return {
              externalPackageId: String(pkg.external_package_id || ""),
              faceValue: pkg.face_value != null ? Number(pkg.face_value) : null,
              faceCurrency: String(pkg.face_currency || "USD").toUpperCase(),
              priceUsd: p.totalMinor / 100,
              originalPriceUsd: p.originalTotalMinor / 100,
              discountPercent: p.discountBps / 100,
            };
          },
        );
        return {
          offerId: String(o.id),
          productId: String(o.product_id),
          externalProductId: String(o.external_product_id),
          title: String(prod?.title || o.raw_name),
          region: detectedIso,
          imageRef: prod?.image_ref ? String(prod.image_ref) : null,
          inStock: Number(o.provider_stock) > 0,
          packages: pkgs,
        };
      });

      return NextResponse.json(
        {
          operatorFound: false,
          salesEnabled,
          countryIso2: detectedIso,
          normalizedPhone: phone,
          message:
            lookupRes.message ||
            "Carrier could not be auto-identified for this number.",
          operator: null,
          packages: [],
          altOperators,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const extId = String(lookup.id);
    const { data: offer } = await db
      .from("digital_provider_offers")
      .select("id, product_id, digital_products(category_id, brand_id)")
      .eq("environment", env)
      .eq("external_product_id", extId)
      .maybeSingle();

    const prodMeta =
      (offer?.digital_products as unknown as Record<string, unknown> | null) ??
      {};
    const rule = resolveBestPricingRule(activeRules, {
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

    const imageRef = `https://cdn.bitrefill.com/primg/w250h100i1/${encodeURIComponent(extId)}.webp`;

    return NextResponse.json(
      {
        operatorFound: true,
        salesEnabled,
        countryIso2: String(lookup.country_code || detectedIso).toUpperCase(),
        normalizedPhone: phone,
        operator: {
          offerId: offer?.id ? String(offer.id) : extId,
          productId: offer?.product_id ? String(offer.product_id) : extId,
          externalProductId: extId,
          title: String(lookup.name || extId),
          baseName: String(lookup.base_name || lookup.name || ""),
          region: String(lookup.country_code || detectedIso).toUpperCase(),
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
