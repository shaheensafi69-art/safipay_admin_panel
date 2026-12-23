import { NextRequest, NextResponse } from "next/server";
import {
  computeOfferSalePrice,
  resolveBestPricingRule,
  type PricingRuleRow,
} from "@/lib/digital-commerce/pricing/quote";
import {
  getBitrefillEnvironment,
  getCommerceAdmin,
  isBitrefillSalesEnabled,
} from "@/lib/digital-commerce/supabase-commerce";

export async function GET(request: NextRequest) {
  try {
    const db = getCommerceAdmin();
    const env = getBitrefillEnvironment();
    const enabled = isBitrefillSalesEnabled();
    const categorySlug = (request.nextUrl.searchParams.get("category") || "").trim();
    const region = (request.nextUrl.searchParams.get("region") || "").trim().toUpperCase();
    const typeFilter = (request.nextUrl.searchParams.get("type") || "").trim().toLowerCase();
    const q = (request.nextUrl.searchParams.get("search") || "").trim().toLowerCase();

    const [{ data: categories }, { data: rules }, { data: providers }] =
      await Promise.all([
        db
          .from("digital_categories")
          .select("id, slug, name, icon_ref, sort_order")
          .eq("visible", true)
          .order("sort_order", { ascending: true }),
        db.from("digital_pricing_rules").select("*").eq("enabled", true),
        db.from("digital_providers").select("slug, name, enabled"),
      ]);

    // Paginate offers so we never get truncated at PostgREST's 1000-row default
    const offers: Record<string, unknown>[] = [];
    const pageSize = 1000;
    for (let offset = 0; offset < 10000; offset += pageSize) {
        let query = db
        .from("digital_provider_offers")
        .select(
          "id, product_id, external_product_id, raw_category, raw_region, raw_name, wholesale_price, wholesale_currency, provider_stock, last_verified_at, enabled, quarantined, digital_products!inner(id, title, category_id, brand_id, product_type, redemption_region, face_value, face_currency, image_ref, localized_description, enabled), digital_provider_packages(external_package_id, face_value, face_currency, wholesale_price, min_value, max_value, step_value, is_variable)",
        )
        .eq("environment", env)
        .eq("enabled", true)
        .eq("quarantined", false)
        .range(offset, offset + pageSize - 1);

      if (region && region !== "ALL") {
        query = query.eq("digital_products.redemption_region", region);
      }
      if (typeFilter === "refill" || typeFilter === "phone_refill") {
        query = query.eq("digital_products.product_type", "PHONE_REFILL");
      } else if (typeFilter === "esim") {
        query = query.eq("digital_products.product_type", "ESIM");
      } else if (typeFilter === "gift-card" || typeFilter === "gift_card") {
        query = query.eq("digital_products.product_type", "GIFT_CARD");
      }

      const { data: pageData, error: pageErr } = await query;
      if (pageErr) throw pageErr;
      const rows = (pageData ?? []) as Record<string, unknown>[];
      offers.push(...rows);
      if (rows.length < pageSize) break;
    }

    const anyProviderEnabled = (providers ?? []).some((p) => p.enabled);

    let items = (offers ?? [])
      .filter((o) => {
        const prod = o.digital_products as unknown as Record<string, unknown>;
        return Boolean(prod?.enabled);
      })
      .map((o) => {
        const prod = o.digital_products as unknown as Record<string, unknown>;
        const rule = resolveBestPricingRule((rules ?? []) as PricingRuleRow[], {
          offerId: o.id as string,
          productId: o.product_id as string,
          brandId: prod.brand_id as string | null,
          categoryId: prod.category_id as string | null,
        });
        const price = computeOfferSalePrice({
          unitWholesaleUsd: Number(o.wholesale_price),
          quantity: 1,
          rule,
        });
        const rawPackages = (o.digital_provider_packages as Array<Record<string, unknown>> | null) ?? [];
        const publicPackages = rawPackages.map((pkg) => {
          const pkgWholesale = Number(pkg.wholesale_price ?? 0);
          const pkgPrice =
            pkgWholesale > 0
              ? computeOfferSalePrice({
                  unitWholesaleUsd: pkgWholesale,
                  quantity: 1,
                  rule,
                })
              : price;
          return {
            external_package_id: pkg.external_package_id,
            face_value: pkg.face_value,
            face_currency: pkg.face_currency,
            min_value: pkg.min_value,
            max_value: pkg.max_value,
            step_value: pkg.step_value,
            is_variable: pkg.is_variable,
            priceUsd: pkgPrice.totalMinor / 100,
            originalPriceUsd: pkgPrice.originalTotalMinor / 100,
            discountPercent: pkgPrice.discountBps / 100,
          };
        });
        const descObj = (prod.localized_description as Record<string, unknown> | null) ?? {};
        // Public-safe payload: NO wholesale_price or provider IDs leaked
        return {
          offerId: o.id,
          productId: o.product_id,
          title: String(prod.title || o.raw_name),
          description: String(descObj.en || ""),
          countryName: String(descObj.countryName || ""),
          category: String(o.raw_category || "Gift Cards"),
          categoryId: prod.category_id,
          productType: String(prod.product_type || "GIFT_CARD"),
          recipientType: String(descObj.recipientType || ""),
          region: String(prod.redemption_region || o.raw_region || "GLOBAL"),
          faceValue: prod.face_value,
          faceCurrency: prod.face_currency,
          imageRef: prod.image_ref,
          packages: publicPackages,
          inStock: Number(o.provider_stock),
          originalPriceUsd: price.originalTotalMinor / 100,
          discountPercent: price.discountBps / 100,
          priceUsd: price.totalMinor / 100,
          currency: "USD",
          available: enabled && anyProviderEnabled && Number(o.provider_stock) > 0,
        };
      });

    if (categorySlug && categorySlug !== "all") {
      const targetCat = (categories ?? []).find((c) => c.slug === categorySlug);
      if (targetCat) {
        items = items.filter((i) => i.categoryId === targetCat.id);
      }
    }
    if (region && region !== "ALL") {
      items = items.filter((i) => i.region.toUpperCase() === region);
    }
    if (q) {
      items = items.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q) ||
          i.region.toLowerCase().includes(q),
      );
    }

    return NextResponse.json(
      {
        enabled: enabled && anyProviderEnabled,
        environment: env,
        categories: categories ?? [],
        products: items,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load digital catalog" },
      { status: 500 },
    );
  }
}
