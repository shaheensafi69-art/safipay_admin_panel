import { createHash, randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { BitrefillAdapter } from "../providers/bitrefill/adapter";
import { decryptPinPayload, encryptPinPayload } from "../security/pin-vault";
import {
  getBitrefillEnvironment,
  getCommerceAdmin,
  isBitrefillSalesEnabled,
} from "../supabase-commerce";

function hashPayload(input: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

async function holdCustomerFundsUsd(params: {
  userId: string;
  amountUsd: number;
  orderId: string;
}): Promise<{ holdSource: "wallet_assets" | "wallets"; assetId: string }> {
  const mainDb = getSupabaseAdmin();
  const { userId, amountUsd, orderId } = params;

  const { data: assets } = await mainDb
    .from("wallet_assets")
    .select("id, asset_symbol, available_balance, reserved_balance")
    .eq("user_id", userId)
    .order("available_balance", { ascending: false });

  const eligibleAsset = (assets ?? []).find(
    (a) => Number(a.available_balance) >= amountUsd,
  );
  if (eligibleAsset) {
    const nextAvail = Number(
      (Number(eligibleAsset.available_balance) - amountUsd).toFixed(8),
    );
    const nextRes = Number(
      (Number(eligibleAsset.reserved_balance) + amountUsd).toFixed(8),
    );
    const { data: updated, error } = await mainDb
      .from("wallet_assets")
      .update({
        available_balance: nextAvail,
        reserved_balance: nextRes,
        updated_at: new Date().toISOString(),
      })
      .eq("id", eligibleAsset.id)
      .gte("available_balance", amountUsd)
      .select("id")
      .single();
    if (!error && updated) {
      return { holdSource: "wallet_assets", assetId: eligibleAsset.id as string };
    }
  }

  const { data: wallets } = await mainDb
    .from("wallets")
    .select("id, available_balance, withhold_balance")
    .eq("user_id", userId)
    .eq("currency_code", "USD");

  const wallet = (wallets ?? []).find(
    (w) => Number(w.available_balance) >= amountUsd,
  );
  if (!wallet) {
    throw new Error("Insufficient available wallet balance for this purchase.");
  }

  const nextAvail = Number(
    (Number(wallet.available_balance) - amountUsd).toFixed(2),
  );
  const nextHold = Number(
    (Number(wallet.withhold_balance ?? 0) + amountUsd).toFixed(2),
  );
  const { data: updatedW, error: wErr } = await mainDb
    .from("wallets")
    .update({
      available_balance: nextAvail,
      withhold_balance: nextHold,
      updated_at: new Date().toISOString(),
    })
    .eq("id", wallet.id)
    .gte("available_balance", amountUsd)
    .select("id")
    .single();

  if (wErr || !updatedW) {
    throw new Error("Unable to lock wallet funds; please try again.");
  }

  await mainDb.from("audit_logs").insert({
    user_id: userId,
    actor_role: "SYSTEM",
    action: "DIGITAL_ORDER_HOLD",
    resource_type: "digital_orders",
    resource_id: orderId,
    details: { amountUsd, holdSource: "wallets", assetId: wallet.id },
  });

  return { holdSource: "wallets", assetId: wallet.id as string };
}

async function finalizeHold(params: {
  action: "CAPTURE" | "RELEASE";
  userId: string;
  holdId: string;
  amountUsd: number;
  orderId: string;
  title: string;
}) {
  const mainDb = getSupabaseAdmin();
  const [holdSource, assetId] = params.holdId.split(":");
  if (!holdSource || !assetId) return;

  if (holdSource === "wallet_assets") {
    const { data: asset } = await mainDb
      .from("wallet_assets")
      .select("available_balance, reserved_balance")
      .eq("id", assetId)
      .single();
    if (asset) {
      const nextRes = Math.max(
        0,
        Number((Number(asset.reserved_balance) - params.amountUsd).toFixed(8)),
      );
      const nextAvail =
        params.action === "RELEASE"
          ? Number((Number(asset.available_balance) + params.amountUsd).toFixed(8))
          : Number(asset.available_balance);
      await mainDb
        .from("wallet_assets")
        .update({
          available_balance: nextAvail,
          reserved_balance: nextRes,
          updated_at: new Date().toISOString(),
        })
        .eq("id", assetId);
    }
  } else if (holdSource === "wallets") {
    const { data: wallet } = await mainDb
      .from("wallets")
      .select("available_balance, withhold_balance")
      .eq("id", assetId)
      .single();
    if (wallet) {
      const nextHold = Math.max(
        0,
        Number((Number(wallet.withhold_balance ?? 0) - params.amountUsd).toFixed(2)),
      );
      const nextAvail =
        params.action === "RELEASE"
          ? Number((Number(wallet.available_balance) + params.amountUsd).toFixed(2))
          : Number(wallet.available_balance);
      await mainDb
        .from("wallets")
        .update({
          available_balance: nextAvail,
          withhold_balance: nextHold,
          updated_at: new Date().toISOString(),
        })
        .eq("id", assetId);
    }
  }

  if (params.action === "CAPTURE") {
    await mainDb.from("transactions").insert({
      user_id: params.userId,
      transaction_type: "DIGITAL_GIFT_CARD",
      title: params.title,
      source_amount: params.amountUsd,
      destination_amount: params.amountUsd,
      source_currency: "USD",
      destination_currency: "USD",
      status: "COMPLETED",
      reference_code: params.orderId,
    });
  }
}

export async function createDigitalOrder(params: {
  userId: string;
  quoteId: string;
  idempotencyKey: string;
  packageId?: string;
  phoneNumber?: string;
}) {
  if (!isBitrefillSalesEnabled()) {
    throw new Error(
      "Digital product sales are currently disabled pending Bitrefill Business approval.",
    );
  }

  const db = getCommerceAdmin();
  const env = getBitrefillEnvironment();
  const requestHash = hashPayload({
    quoteId: params.quoteId,
    packageId: params.packageId || null,
  });

  // 1. Strict Idempotency Check
  const { data: existingOrder } = await db
    .from("digital_orders")
    .select("*")
    .eq("user_id", params.userId)
    .eq("idempotency_key", params.idempotencyKey)
    .maybeSingle();

  if (existingOrder) {
    if (existingOrder.request_hash !== requestHash) {
      const err = new Error("Idempotency-Key reused with different payload.");
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    return existingOrder;
  }

  // 2. Validate Quote & Provider State
  const { data: quote, error: qErr } = await db
    .from("digital_quotes")
    .select("*, digital_provider_offers!inner(*, digital_providers!inner(*), digital_products!inner(*))")
    .eq("id", params.quoteId)
    .eq("user_id", params.userId)
    .single();

  if (qErr || !quote) throw new Error("Quote not found.");
  if (quote.consumed_order_id) throw new Error("Quote has already been used.");
  if (Date.parse(String(quote.expires_at)) < Date.now()) {
    throw new Error("Quote has expired. Please request a fresh price.");
  }

  const offer = quote.digital_provider_offers as Record<string, unknown>;
  const provider = offer.digital_providers as Record<string, unknown>;
  const product = offer.digital_products as Record<string, unknown>;

  if (!provider.enabled || !offer.enabled || !product.enabled) {
    throw new Error("Digital provider or product is currently unavailable.");
  }

  const adapter = new BitrefillAdapter();
  if (!adapter.isConfigured() || !adapter.hasBusinessAuth()) {
    throw new Error("Bitrefill Business credentials are required for reseller fulfillment.");
  }

  const { data: providerAccount } = await db
    .from("digital_provider_accounts")
    .select("*")
    .eq("provider_id", provider.id)
    .eq("environment", env)
    .eq("provider_status", "ACTIVE")
    .order("reported_balance", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!providerAccount) {
    throw new Error("No ACTIVE Bitrefill balance account available.");
  }

  const liveOffer = await adapter.getProduct(String(offer.external_product_id));
  if (!liveOffer || liveOffer.inStock < Number(quote.quantity)) {
    throw new Error("Product is out of stock at Bitrefill.");
  }

  const orderId = randomUUID();
  const saleTotalUsd = Number(quote.total_minor) / 100;

  // 3. Atomic Hold on SafiPay Main Wallet
  const hold = await holdCustomerFundsUsd({
    userId: params.userId,
    amountUsd: saleTotalUsd,
    orderId,
  });
  const holdId = `${hold.holdSource}:${hold.assetId}`;

  // 4. Insert Order + Mark Quote Consumed
  const { data: order, error: oErr } = await db
    .from("digital_orders")
    .insert({
      id: orderId,
      user_id: params.userId,
      quote_id: quote.id,
      wallet_id: quote.funding_wallet_id,
      idempotency_key: params.idempotencyKey,
      request_hash: requestHash,
      state: "DISPATCHING",
      quantity: quote.quantity,
      wallet_currency: quote.wallet_currency,
      sale_total_minor: quote.total_minor,
      estimated_cost: quote.wholesale_cost_snapshot,
      fx_rate: quote.fx_rate,
      hold_id: holdId,
    })
    .select("*")
    .single();

  if (oErr || !order) {
    await finalizeHold({
      action: "RELEASE",
      userId: params.userId,
      holdId,
      amountUsd: saleTotalUsd,
      orderId,
      title: String(product.title || "Digital Card"),
    });
    throw new Error(oErr?.message || "Failed to initialize order.");
  }

  await db
    .from("digital_quotes")
    .update({ consumed_order_id: order.id })
    .eq("id", quote.id);

  // 5. Bitrefill Two-Phase Flow: Create unpaid invoice -> verify -> pay
  const referenceId = `BF_${order.id.replace(/-/g, "").slice(0, 28)}_1`;
  const { data: attempt } = await db
    .from("digital_order_attempts")
    .insert({
      order_id: order.id,
      provider_id: provider.id,
      provider_account_id: providerAccount.id,
      environment: env,
      external_product_id: String(offer.external_product_id),
      reference_id: referenceId,
      attempt_no: 1,
      status: "DISPATCHING",
    })
    .select("*")
    .single();

  try {
    const kind =
      String(product.product_type || "").toLowerCase() === "esim"
        ? "esim"
        : params.phoneNumber
        ? "phone_refill"
        : "gift_card";

    const inv = await adapter.createInvoice({
      externalProductId: String(offer.external_product_id),
      externalPackageId: params.packageId || liveOffer.packages[0]?.externalPackageId,
      quantity: Number(quote.quantity),
      phoneNumber: params.phoneNumber,
      kind,
    });

    await db.from("digital_provider_invoices").insert({
      order_id: order.id,
      quote_id: quote.id,
      provider_id: provider.id,
      environment: env,
      external_invoice_id: inv.externalInvoiceId,
      kind,
      state_raw: inv.stateRaw,
      state_normalized: inv.stateNormalized,
      payment_amount: inv.paymentAmount ?? null,
      payment_currency: inv.paymentCurrency ?? null,
    });

    const paid = await adapter.payInvoice(inv.externalInvoiceId, kind);
    const providerOrderId = paid.orderIds[0] || inv.orderIds[0];

    if (providerOrderId) {
      const orderRes = await adapter.getOrder(providerOrderId);
      if (orderRes.status === "DELIVERED" && orderRes.pins.length > 0) {
        const deliverableRows = orderRes.pins.map((pin, idx) => {
          const enc = encryptPinPayload(pin);
          return {
            order_id: order.id,
            attempt_id: attempt?.id,
            pin_index: idx,
            encrypted_payload: enc.encryptedPayload,
            nonce: enc.nonce,
            auth_tag: enc.authTag,
            key_version: enc.keyVersion,
          };
        });
        await db.from("digital_deliverables").insert(deliverableRows);
        await db
          .from("digital_order_attempts")
          .update({
            status: "SUCCESS",
            provider_order_id: providerOrderId,
            checked_at: new Date().toISOString(),
          })
          .eq("id", attempt?.id);

        await finalizeHold({
          action: "CAPTURE",
          userId: params.userId,
          holdId,
          amountUsd: saleTotalUsd,
          orderId: order.id,
          title: `Bitrefill • ${String(product.title || offer.raw_name)}`,
        });

        const { data: finalOrder } = await db
          .from("digital_orders")
          .update({
            state: "COMPLETED",
            capture_tx_id: `cap_${order.id}`,
            actual_cost: quote.wholesale_cost_snapshot,
            actual_cost_currency: quote.cost_currency,
            updated_at: new Date().toISOString(),
          })
          .eq("id", order.id)
          .select("*")
          .single();

        return finalOrder ?? order;
      }
    }

    await db
      .from("digital_order_attempts")
      .update({
        status: "PROVIDER_PENDING",
        provider_order_id: providerOrderId ?? null,
        checked_at: new Date().toISOString(),
      })
      .eq("id", attempt?.id);

    await db
      .from("digital_orders")
      .update({ state: "PROVIDER_PENDING", updated_at: new Date().toISOString() })
      .eq("id", order.id);

    return { ...order, state: "PROVIDER_PENDING" };
  } catch (err) {
    await db
      .from("digital_order_attempts")
      .update({
        status: "UNKNOWN",
        last_error_code: err instanceof Error ? err.message.slice(0, 64) : "UNKNOWN",
        checked_at: new Date().toISOString(),
      })
      .eq("id", attempt?.id);
    await db
      .from("digital_orders")
      .update({ state: "UNKNOWN", updated_at: new Date().toISOString() })
      .eq("id", order.id);
    return { ...order, state: "UNKNOWN" };
  }
}

export async function revealOrderDeliverables(params: {
  orderId: string;
  userId: string;
}) {
  const db = getCommerceAdmin();
  const { data: order } = await db
    .from("digital_orders")
    .select("*")
    .eq("id", params.orderId)
    .eq("user_id", params.userId)
    .single();

  if (!order) throw new Error("Order not found.");
  if (order.state !== "COMPLETED") {
    throw new Error("Codes are only available once order is COMPLETED.");
  }

  const { data: rows } = await db
    .from("digital_deliverables")
    .select("*")
    .eq("order_id", order.id)
    .order("pin_index", { ascending: true });

  const pins = (rows ?? []).map((r) => decryptPinPayload(r));

  await db
    .from("digital_deliverables")
    .update({ revealed_at: new Date().toISOString() })
    .eq("order_id", order.id)
    .is("revealed_at", null);

  await db.from("digital_audit_events").insert({
    actor: params.userId,
    action: "REVEAL_DELIVERABLE",
    entity_type: "digital_orders",
    entity_id: order.id,
    sanitized_metadata: { pinCount: pins.length },
  });

  return { orderId: order.id, pins };
}
