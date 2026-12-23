import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import {
  syncBitrefillBalance,
  syncBitrefillCatalog,
} from "@/lib/digital-commerce/catalog/sync";
import { BitrefillAdapter } from "@/lib/digital-commerce/providers/bitrefill/adapter";
import { getBitrefillConfig } from "@/lib/digital-commerce/providers/bitrefill/client";
import {
  getBitrefillEnvironment,
  getCommerceAdmin,
  isBitrefillSalesEnabled,
  isDigitalCommerceEnabled,
} from "@/lib/digital-commerce/supabase-commerce";

export async function GET() {
  try {
    const admin = await requireAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const db = getCommerceAdmin();
    const env = getBitrefillEnvironment();
    const adapter = new BitrefillAdapter();
    const cfg = getBitrefillConfig();

    const [
      { data: providers },
      { data: accounts },
      { data: categories },
      { data: offers },
      { data: pricingRules },
      { data: orders },
      { data: attempts },
      { data: syncRuns },
      { data: auditEvents },
      { data: reconciliation },
    ] = await Promise.all([
      db.from("digital_providers").select("*").order("slug"),
      db.from("digital_provider_accounts").select("*").order("updated_at", { ascending: false }),
      db.from("digital_categories").select("*").order("sort_order", { ascending: true }),
      db
        .from("digital_provider_offers")
        .select("*, digital_products(id, title, category_id, redemption_region, face_value, face_currency, image_ref, localized_description, enabled), digital_provider_packages(external_package_id, face_value, face_currency)")
        .order("raw_category", { ascending: true })
        .limit(500),
      db.from("digital_pricing_rules").select("*").order("priority", { ascending: false }),
      db.from("digital_orders").select("*").order("created_at", { ascending: false }).limit(100),
      db.from("digital_order_attempts").select("*").order("created_at", { ascending: false }).limit(100),
      db.from("digital_sync_runs").select("*").order("started_at", { ascending: false }).limit(25),
      db.from("digital_audit_events").select("*").order("created_at", { ascending: false }).limit(40),
      db.from("digital_reconciliation").select("*").order("created_at", { ascending: false }).limit(25),
    ]);

    const orderRows = orders ?? [];
    const completedOrders = orderRows.filter((o) => o.state === "COMPLETED");
    const unknownOrders = orderRows.filter((o) =>
      ["DISPATCHING", "PROVIDER_PENDING", "UNKNOWN", "MANUAL_REVIEW"].includes(String(o.state)),
    );
    const grossSalesUsd = completedOrders.reduce(
      (s, o) => s + Number(o.sale_total_minor || 0) / 100,
      0,
    );
    const confirmedCostUsd = completedOrders.reduce(
      (s, o) => s + Number(o.actual_cost || o.estimated_cost || 0),
      0,
    );

    return NextResponse.json(
      {
        digitalCommerceEnabled: isDigitalCommerceEnabled(),
        salesEnabled: isBitrefillSalesEnabled(),
        environment: env,
        providerConfigured: adapter.isConfigured(),
        authMode: cfg?.authMode ?? "unconfigured",
        maskedCredential: cfg?.maskedKey ?? "Not Set",
        providers: providers ?? [],
        accounts: accounts ?? [],
        categories: categories ?? [],
        offers: offers ?? [],
        pricingRules: pricingRules ?? [],
        orders: orderRows,
        attempts: attempts ?? [],
        syncRuns: syncRuns ?? [],
        auditEvents: auditEvents ?? [],
        reconciliation: reconciliation ?? [],
        summary: {
          totalOrders: orderRows.length,
          completedCount: completedOrders.length,
          unknownCount: unknownOrders.length,
          grossSalesUsd,
          confirmedCostUsd,
          netMarginUsd: grossSalesUsd - confirmedCostUsd,
          activeOffersCount: (offers ?? []).filter((o) => o.enabled).length,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load Digital Commerce console" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const db = getCommerceAdmin();
    const actor = admin.email || "super_admin";
    const body = (await request.json()) as {
      action: string;
      providerId?: string;
      offerId?: string;
      ruleId?: string;
      enabled?: boolean;
      referenceId?: string;
      scope?: string;
      scopeId?: string | null;
      markupBps?: number;
      discountBps?: number;
      fixedFeeMinor?: number;
      minMarginMinor?: number;
      maxPriceMinor?: number | null;
      priority?: number;
    };

    if (body.action === "PING_PROVIDER") {
      const adapter = new BitrefillAdapter();
      return NextResponse.json(await adapter.ping());
    }
    if (body.action === "SYNC_ACCOUNTS") {
      return NextResponse.json(await syncBitrefillBalance(actor));
    }
    if (body.action === "SYNC_CATALOG") {
      return NextResponse.json(await syncBitrefillCatalog(actor));
    }
    if (body.action === "TOGGLE_PROVIDER" && body.providerId) {
      await db
        .from("digital_providers")
        .update({ enabled: Boolean(body.enabled), updated_at: new Date().toISOString() })
        .eq("id", body.providerId);
      await db.from("digital_audit_events").insert({
        actor,
        action: body.enabled ? "ENABLE_PROVIDER" : "PAUSE_PROVIDER",
        entity_type: "digital_providers",
        entity_id: body.providerId,
      });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "CREATE_PRICING_RULE") {
      const markupBps = Math.max(0, Math.floor(Number(body.markupBps ?? 300)));
      const discountBps = Math.max(0, Math.min(5000, Math.floor(Number(body.discountBps ?? 0))));
      const fixedFeeMinor = Math.max(0, Math.floor(Number(body.fixedFeeMinor ?? 0)));
      const minMarginMinor = Math.max(0, Math.floor(Number(body.minMarginMinor ?? 10)));
      const maxPriceMinor =
        body.maxPriceMinor != null && Number(body.maxPriceMinor) > 0
          ? Math.floor(Number(body.maxPriceMinor))
          : null;
      const priority = Math.max(1, Math.floor(Number(body.priority ?? 100)));
      await db.from("digital_pricing_rules").insert({
        scope: body.scope || "global",
        scope_id: body.scope === "global" ? null : body.scopeId || null,
        markup_bps: markupBps,
        discount_bps: discountBps,
        fixed_fee_minor: fixedFeeMinor,
        min_margin_minor: minMarginMinor,
        max_price_minor: maxPriceMinor,
        priority,
        enabled: true,
        audit_actor: actor,
      });
      await db.from("digital_audit_events").insert({
        actor,
        action: "CREATE_PRICING_RULE",
        entity_type: "digital_pricing_rules",
        sanitized_metadata: {
          scope: body.scope || "global",
          scopeId: body.scopeId || null,
          markupBps,
          fixedFeeMinor,
          minMarginMinor,
        },
      });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "UPDATE_PRICING_RULE" && body.ruleId) {
      const { data: cur } = await db
        .from("digital_pricing_rules")
        .select("*")
        .eq("id", body.ruleId)
        .single();
      if (!cur) throw new Error("Pricing rule not found.");
      const markupBps =
        body.markupBps != null
          ? Math.max(0, Math.floor(Number(body.markupBps)))
          : Number(cur.markup_bps);
      const discountBps =
        body.discountBps != null
          ? Math.max(0, Math.min(5000, Math.floor(Number(body.discountBps))))
          : Number(cur.discount_bps ?? 0);
      const fixedFeeMinor =
        body.fixedFeeMinor != null
          ? Math.max(0, Math.floor(Number(body.fixedFeeMinor)))
          : Number(cur.fixed_fee_minor);
      const minMarginMinor =
        body.minMarginMinor != null
          ? Math.max(0, Math.floor(Number(body.minMarginMinor)))
          : Number(cur.min_margin_minor);
      const enabled = body.enabled != null ? Boolean(body.enabled) : Boolean(cur.enabled);
      await db
        .from("digital_pricing_rules")
        .update({
          markup_bps: markupBps,
          discount_bps: discountBps,
          fixed_fee_minor: fixedFeeMinor,
          min_margin_minor: minMarginMinor,
          enabled,
          version: Number(cur.version || 1) + 1,
          audit_actor: actor,
          updated_at: new Date().toISOString(),
        })
        .eq("id", body.ruleId);
      await db.from("digital_audit_events").insert({
        actor,
        action: "UPDATE_PRICING_RULE",
        entity_type: "digital_pricing_rules",
        entity_id: body.ruleId,
        sanitized_metadata: { markupBps, fixedFeeMinor, minMarginMinor, enabled },
      });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "TOGGLE_OFFER" && body.offerId) {
      await db
        .from("digital_provider_offers")
        .update({ enabled: Boolean(body.enabled), updated_at: new Date().toISOString() })
        .eq("id", body.offerId);
      await db.from("digital_audit_events").insert({
        actor,
        action: body.enabled ? "ENABLE_OFFER" : "DISABLE_OFFER",
        entity_type: "digital_provider_offers",
        entity_id: body.offerId,
      });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "CHECK_ORDER_STATUS" && body.referenceId) {
      const adapter = new BitrefillAdapter();
      const status = await adapter.getOrder(body.referenceId);
      return NextResponse.json({ ok: true, status });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Action failed" },
      { status: 400 },
    );
  }
}
