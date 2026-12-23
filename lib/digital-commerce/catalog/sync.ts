import { BitrefillAdapter } from "../providers/bitrefill/adapter";
import { type NormalizedProviderOffer } from "../providers/contracts";
import {
  getBitrefillEnvironment,
  getCommerceAdmin,
} from "../supabase-commerce";

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "general"
  );
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function syncBitrefillBalance(actor = "system") {
  const db = getCommerceAdmin();
  const env = getBitrefillEnvironment();
  const adapter = new BitrefillAdapter();

  const { data: provider } = await db
    .from("digital_providers")
    .select("*")
    .eq("slug", "bitrefill")
    .single();
  if (!provider) throw new Error("Bitrefill provider record not found.");

  const { data: run } = await db
    .from("digital_sync_runs")
    .insert({
      provider_id: provider.id,
      environment: env,
      sync_type: "ACCOUNTS",
      status: "RUNNING",
    })
    .select("id")
    .single();

  try {
    if (!adapter.isConfigured()) {
      throw new Error("Bitrefill API credentials are not configured.");
    }
    const accounts = await adapter.getBalance();
    const now = new Date().toISOString();

    for (const acc of accounts) {
      await db.from("digital_provider_accounts").upsert(
        {
          provider_id: provider.id,
          environment: env,
          external_account_id: acc.externalAccountId,
          currency: acc.currency,
          reported_balance: acc.balance,
          provider_status: acc.status,
          observed_at: now,
          updated_at: now,
        },
        { onConflict: "provider_id,environment,external_account_id" },
      );
    }

    await db
      .from("digital_sync_runs")
      .update({
        status: "SUCCEEDED",
        items_processed: accounts.length,
        finished_at: now,
      })
      .eq("id", run?.id);

    await db.from("digital_audit_events").insert({
      actor,
      action: "SYNC_BITREFILL_BALANCE",
      entity_type: "digital_provider",
      entity_id: provider.id,
      sanitized_metadata: { environment: env, count: accounts.length },
    });

    return { ok: true, count: accounts.length, accounts };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Balance sync failed";
    await db
      .from("digital_sync_runs")
      .update({
        status: "FAILED",
        failure_count: 1,
        error_message: msg,
        finished_at: new Date().toISOString(),
      })
      .eq("id", run?.id);
    throw err;
  }
}

export async function syncBitrefillCatalog(
  actor = "system",
  maxPages = 200,
  startOffset = 0,
) {
  const db = getCommerceAdmin();
  const env = getBitrefillEnvironment();
  const adapter = new BitrefillAdapter();

  const { data: provider } = await db
    .from("digital_providers")
    .select("*")
    .eq("slug", "bitrefill")
    .single();
  if (!provider) throw new Error("Bitrefill provider record not found.");

  const { data: run } = await db
    .from("digital_sync_runs")
    .insert({
      provider_id: provider.id,
      environment: env,
      sync_type: "CATALOG",
      status: "RUNNING",
    })
    .select("id")
    .single();

  try {
    if (!adapter.isConfigured()) {
      throw new Error("Bitrefill API credentials are not configured.");
    }

    const generation = Date.now();
    const now = new Date().toISOString();
    const btcUsd = await adapter.fetchBtcUsdSpot();

    // Pre-load categories & existing external_product_id -> product_id map
    const catCache = new Map<string, string>();
    const { data: existingCats } = await db
      .from("digital_categories")
      .select("id, slug");
    for (const c of existingCats ?? []) {
      catCache.set(String(c.slug), String(c.id));
    }

    const offerProductMap = new Map<string, string>();
    let offset = 0;
    while (true) {
      const { data: existingOffers } = await db
        .from("digital_provider_offers")
        .select("external_product_id, product_id")
        .eq("provider_id", provider.id)
        .eq("environment", env)
        .range(offset, offset + 999);
      if (!existingOffers || existingOffers.length === 0) break;
      for (const eo of existingOffers) {
        offerProductMap.set(
          String(eo.external_product_id),
          String(eo.product_id),
        );
      }
      if (existingOffers.length < 1000) break;
      offset += 1000;
    }

    const processBatch = async (items: NormalizedProviderOffer[]) => {
      if (items.length === 0) return;

      // 1. Ensure all categories in this batch exist
      const newCatSlugs = new Map<string, string>();
      for (const item of items) {
        const slug = slugify(item.category || "gift-cards");
        if (!catCache.has(slug) && !newCatSlugs.has(slug)) {
          newCatSlugs.set(slug, item.category || "Gift Cards");
        }
      }
      if (newCatSlugs.size > 0) {
        const { data: upsertedCats } = await db
          .from("digital_categories")
          .upsert(
            Array.from(newCatSlugs.entries()).map(([slug, name]) => ({
              slug,
              name,
              updated_at: now,
            })),
            { onConflict: "slug" },
          )
          .select("id, slug");
        for (const c of upsertedCats ?? []) {
          catCache.set(String(c.slug), String(c.id));
        }
      }

      // 2. Bulk insert NEW products & batch-update existing products
      const toInsert: Array<{ offer: NormalizedProviderOffer; row: Record<string, unknown> }> = [];
      const toUpdate: Array<Record<string, unknown>> = [];

      for (const offer of items) {
        const catId = catCache.get(slugify(offer.category || "gift-cards")) ?? null;
        const invalidPrice = offer.wholesalePrice <= 0;
        const payload = {
          title: offer.name,
          category_id: catId,
          product_type: offer.typeRaw.toUpperCase(),
          redemption_region: offer.region || "GLOBAL",
          face_value: offer.packages[0]?.faceValue ?? offer.minValue ?? null,
          face_currency: offer.packages[0]?.faceCurrency ?? null,
          image_ref: offer.imageUrl ?? null,
          localized_description: {
            en: offer.description ?? "",
            countryName: offer.countryName ?? "",
            baseName: offer.baseName ?? "",
            recipientType: offer.recipientType ?? "",
          },
          enabled: !invalidPrice,
          updated_at: now,
        };
        const existingProdId = offerProductMap.get(offer.externalProductId);
        if (!existingProdId) {
          toInsert.push({
            offer,
            row: { ...payload, restrictions_verified: false },
          });
        } else {
          toUpdate.push({ id: existingProdId, ...payload });
        }
      }

      if (toInsert.length > 0) {
        const { data: insertedProds } = await db
          .from("digital_products")
          .insert(toInsert.map((x) => x.row))
          .select("id");
        (insertedProds ?? []).forEach((p, idx) => {
          offerProductMap.set(
            toInsert[idx].offer.externalProductId,
            String(p.id),
          );
        });
      }

      if (toUpdate.length > 0) {
        await db.from("digital_products").upsert(toUpdate, { onConflict: "id" });
      }

      // 3. Bulk upsert offers
      const offerRows = items
        .map((offer) => {
          const productId = offerProductMap.get(offer.externalProductId);
          if (!productId) return null;
          const invalidPrice = offer.wholesalePrice <= 0;
          return {
            product_id: productId,
            provider_id: provider.id,
            environment: env,
            external_product_id: offer.externalProductId,
            raw_category: offer.category,
            raw_region: offer.region,
            raw_name: offer.name,
            wholesale_price: invalidPrice ? 0.01 : offer.wholesalePrice,
            wholesale_currency: offer.wholesaleCurrency || "USD",
            provider_stock: offer.inStock,
            last_verified_at: now,
            catalog_generation: generation,
            enabled: !invalidPrice && offer.inStock > 0,
            quarantined: invalidPrice,
            quarantine_reason: invalidPrice ? "Invalid wholesale price <= 0" : null,
            updated_at: now,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);

      const { data: upsertedOffers } = await db
        .from("digital_provider_offers")
        .upsert(offerRows, {
          onConflict: "provider_id,environment,external_product_id",
        })
        .select("id, external_product_id");

      const offerIdByExt = new Map<string, string>();
      for (const uo of upsertedOffers ?? []) {
        offerIdByExt.set(String(uo.external_product_id), String(uo.id));
      }

      // 4. Bulk upsert packages (including per-package wholesale_price & variable range)
      const pkgRows: Record<string, unknown>[] = [];
      for (const offer of items) {
        const offerId = offerIdByExt.get(offer.externalProductId);
        if (!offerId) continue;
        if (offer.packages.length > 0) {
          for (const pkg of offer.packages) {
            pkgRows.push({
              offer_id: offerId,
              external_package_id: pkg.externalPackageId,
              face_value: pkg.faceValue ?? null,
              face_currency: pkg.faceCurrency ?? null,
              wholesale_price: pkg.priceUsd > 0 ? pkg.priceUsd : null,
              is_variable: false,
              active: true,
              last_synced_at: now,
            });
          }
        } else if (offer.minValue != null && offer.maxValue != null) {
          pkgRows.push({
            offer_id: offerId,
            external_package_id: `${offer.externalProductId}<&>range`,
            face_value: offer.minValue,
            face_currency: offer.wholesaleCurrency || "USD",
            wholesale_price: offer.wholesalePrice > 0 ? offer.wholesalePrice : null,
            min_value: offer.minValue,
            max_value: offer.maxValue,
            step_value: offer.stepValue ?? 1,
            is_variable: true,
            active: true,
            last_synced_at: now,
          });
        }
      }
      if (pkgRows.length > 0) {
        await db
          .from("digital_provider_packages")
          .upsert(pkgRows, { onConflict: "offer_id,external_package_id" });
      }
    };

    let pages = 0;
    let totalProcessed = 0;
    let completedFullScan = false;

    // A) Sync all /products pages (respecting 60 req/min rate limit + bounded GET retry)
    let cursor: string | undefined =
      startOffset > 0 ? `/products?limit=50&start=${startOffset}` : undefined;
    while (pages < maxPages) {
      let page: { items: NormalizedProviderOffer[]; nextCursor: string | null } | null = null;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          page = await adapter.listProducts(cursor, btcUsd);
          break;
        } catch (err) {
          const isRate = err instanceof Error && err.message === "RATE_LIMIT_429";
          if (attempt === 4) throw err;
          await sleep(isRate ? 15000 : 3000 * attempt);
        }
      }
      if (!page) break;
      pages += 1;
      await processBatch(page.items);
      totalProcessed += page.items.length;

      if (!page.nextCursor) {
        completedFullScan = true;
        break;
      }
      cursor = page.nextCursor;
      await sleep(1050);
    }

    // B) Sync all /products/esims pages
    let esimCursor: string | undefined;
    let esimPages = 0;
    while (esimPages < 10) {
      let ePage: { items: NormalizedProviderOffer[]; nextCursor: string | null } | null = null;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          ePage = await adapter.listEsims(esimCursor, btcUsd);
          break;
        } catch (err) {
          const isRate = err instanceof Error && err.message === "RATE_LIMIT_429";
          if (attempt === 4) throw err;
          await sleep(isRate ? 15000 : 3000 * attempt);
        }
      }
      if (!ePage) break;
      esimPages += 1;
      await processBatch(ePage.items);
      totalProcessed += ePage.items.length;
      if (!ePage.nextCursor) break;
      esimCursor = ePage.nextCursor;
      await sleep(1050);
    }

    if (completedFullScan) {
      await db
        .from("digital_provider_offers")
        .update({ enabled: false, updated_at: now })
        .eq("provider_id", provider.id)
        .eq("environment", env)
        .lt("catalog_generation", generation);
    }

    await db
      .from("digital_sync_runs")
      .update({
        status: "SUCCEEDED",
        items_processed: totalProcessed,
        finished_at: new Date().toISOString(),
      })
      .eq("id", run?.id);

    await db.from("digital_audit_events").insert({
      actor,
      action: "SYNC_BITREFILL_CATALOG",
      entity_type: "digital_provider",
      entity_id: provider.id,
      sanitized_metadata: {
        environment: env,
        pages: pages + esimPages,
        count: totalProcessed,
        completedFullScan,
      },
    });

    return { ok: true, pages: pages + esimPages, count: totalProcessed, completedFullScan };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Catalog sync failed";
    await db
      .from("digital_sync_runs")
      .update({
        status: "FAILED",
        failure_count: 1,
        error_message: msg,
        finished_at: new Date().toISOString(),
      })
      .eq("id", run?.id);
    throw err;
  }
}
