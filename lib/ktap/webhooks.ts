import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendPushToUser } from "@/lib/push";
import { KtapPartnerClient, normalizeKtapStatus } from "./client";
import { recordKtapLedgerEntry } from "./ledger";
import {
  formatScaledDecimal,
  parseDecimalScaled,
  redactKtapSecrets,
  verifyKtapWebhookSignature,
} from "./security";
import { normalizeWebhookCardTransaction } from "./transactions";

export interface KtapWebhookEnvelope {
  id: string;
  type: string;
  created_at?: string;
  data: Record<string, unknown>;
}

export interface WebhookIngestionResult {
  accepted: boolean;
  duplicate: boolean;
  status: number;
  eventId?: string;
  eventType?: string;
  processingStatus?: string;
  error?: string;
}

async function resolveCardOwner(ktapCardId: string, partnerRef: string | null) {
  const supabase = getSupabaseAdmin();

  if (ktapCardId) {
    const { data: vc } = await supabase
      .from("virtual_cards")
      .select("id, user_id, ktap_card_id, card_balance_usd, cumulative_60d_volume, status")
      .eq("ktap_card_id", ktapCardId)
      .maybeSingle();
    if (vc) {
      return { table: "virtual_cards" as const, record: vc };
    }

    const { data: legacyCard } = await supabase
      .from("cards")
      .select("id, user_id, ktap_card_id, wallester_card_id, card_balance_usd, monthly_spent, status")
      .or(`ktap_card_id.eq.${ktapCardId},wallester_card_id.eq.${ktapCardId}`)
      .maybeSingle();
    if (legacyCard) {
      return { table: "cards" as const, record: legacyCard };
    }
  }

  return { table: null, record: null, fallbackUserId: partnerRef };
}

async function sendInAppNotification(userId: string | null | undefined, title: string, body: string) {
  if (!userId) return;
  try {
    const supabase = getSupabaseAdmin();
    await supabase.from("notifications").insert({
      user_id: userId,
      title,
      body,
      type: "CARD_ACTIVITY",
      is_read: false,
    });
    await sendPushToUser({
      userId,
      title,
      body,
      type: "CARD_ACTIVITY",
      route: "/cards",
    });
  } catch {
    // Non-blocking notification insert
  }
}

async function sendTelegramPriorityAlert(message: string) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) return;
  const { data: recipients, error } = await getSupabaseAdmin()
    .from("telegram_admin_recipients")
    .select("chat_id")
    .eq("is_active", true);
  if (error) {
    console.error("Unable to load Telegram alert recipients");
    return;
  }
  const chatIds = [...new Set((recipients || []).map((r) => String(r.chat_id).trim()).filter(Boolean))];
  await Promise.allSettled(
    chatIds.map((chatId) =>
      fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: redactKtapSecrets(message) }),
      })
    )
  );
}

/**
 * Verifies, deduplicates, durably persists, and processes a verified KTAP webhook delivery.
 * Designed so ingestion + acknowledgement finish well under KTAP's 8-second window.
 */
export async function ingestKtapWebhook(params: {
  rawBody: string;
  headers: Headers | Record<string, string | null | undefined>;
  webhookSecret: string;
  nowUnixSeconds?: number;
}): Promise<WebhookIngestionResult> {
  const getHeader = (name: string): string | null => {
    if (params.headers instanceof Headers) return params.headers.get(name);
    const key = Object.keys(params.headers).find(
      (k) => k.toLowerCase() === name.toLowerCase()
    );
    return key ? (params.headers[key] ?? null) : null;
  };

  const tsHeader = getHeader("X-KTAP-Timestamp");
  const sigHeader = getHeader("X-KTAP-Signature");
  const deliveryHeader = getHeader("X-KTAP-Delivery");
  const eventHeader = getHeader("X-KTAP-Event");

  const verification = verifyKtapWebhookSignature({
    rawBody: params.rawBody,
    timestampHeader: tsHeader,
    signatureHeader: sigHeader,
    secret: params.webhookSecret,
    nowUnixSeconds: params.nowUnixSeconds,
  });

  if (!verification.valid) {
    return {
      accepted: false,
      duplicate: false,
      status: verification.reason === "MISSING_SECRET" ? 500 : 401,
      error: `Webhook signature verification failed: ${verification.reason}`,
    };
  }

  let parsed: KtapWebhookEnvelope;
  try {
    parsed = JSON.parse(params.rawBody) as KtapWebhookEnvelope;
  } catch {
    return {
      accepted: false,
      duplicate: false,
      status: 400,
      error: "Invalid webhook JSON body",
    };
  }

  const eventId = String(parsed.id || deliveryHeader || "").trim();
  const eventType = String(parsed.type || eventHeader || "unknown").trim();
  if (!eventId) {
    return {
      accepted: false,
      duplicate: false,
      status: 400,
      error: "Missing webhook event id",
    };
  }

  const supabase = getSupabaseAdmin();

  // Deduplicate on unique external_event_id BEFORE any processing
  const { error: insertErr } = await supabase.from("webhook_events").insert({
    provider: "KTAP",
    event_type: eventType,
    external_event_id: eventId,
    delivery_id: deliveryHeader || eventId,
    payload: parsed,
    status: "PENDING",
    verification_status: "VERIFIED",
    processing_status: "PENDING",
    raw_timestamp: verification.timestamp ?? null,
    event_created_at: parsed.created_at ?? null,
    received_at: new Date().toISOString(),
  });

  if (insertErr) {
    const isDuplicate =
      insertErr.code === "23505" || insertErr.message.toLowerCase().includes("duplicate");
    if (isDuplicate) {
      return {
        accepted: true,
        duplicate: true,
        status: 200,
        eventId,
        eventType,
        processingStatus: "DUPLICATE_IGNORED",
      };
    }
    return {
      accepted: false,
      duplicate: false,
      status: 500,
      eventId,
      eventType,
      error: insertErr.message,
    };
  }

  // Update webhook registration heartbeat cleanly
  await supabase
    .from("ktap_webhook_registrations")
    .update({ last_event_received_at: new Date().toISOString() })
    .eq("active", true);

  // Schedule/process cleanly within fast window (errors captured in inbox without losing receipt)
  try {
    await processVerifiedKtapEvent(parsed);
    await supabase
      .from("webhook_events")
      .update({
        status: "PROCESSED",
        processing_status: "PROCESSED",
        processed_at: new Date().toISOString(),
      })
      .eq("external_event_id", eventId);

    return {
      accepted: true,
      duplicate: false,
      status: 200,
      eventId,
      eventType,
      processingStatus: "PROCESSED",
    };
  } catch (err) {
    const errMsg = redactKtapSecrets(err instanceof Error ? err.message : "Processing error");
    await supabase
      .from("webhook_events")
      .update({
        status: "FAILED",
        processing_status: "FAILED",
        retry_count: 1,
        last_error: errMsg,
      })
      .eq("external_event_id", eventId);

    // Still return 200 once durably stored so KTAP does not mark delivery down,
    // while leaving status=FAILED visible for admin recovery & retry!
    return {
      accepted: true,
      duplicate: false,
      status: 200,
      eventId,
      eventType,
      processingStatus: "FAILED_DURABLY_STORED",
      error: errMsg,
    };
  }
}

export async function processVerifiedKtapEvent(envelope: KtapWebhookEnvelope): Promise<void> {
  const supabase = getSupabaseAdmin();
  const data = (envelope.data || {}) as Record<string, unknown>;
  const eventType = envelope.type;
  const ktapCardId = String(data.card_id || "");
  const partnerRef = data.partner_ref ? String(data.partner_ref) : null;

  // --------------------------------------------------------------------------
  // F. PRIORITY EVENT: card.3ds_challenge
  // --------------------------------------------------------------------------
  if (eventType === "card.3ds_challenge") {
    const ownerInfo = await resolveCardOwner(ktapCardId, partnerRef);
    const userId = (ownerInfo.record?.user_id as string | undefined) ?? partnerRef ?? null;
    const autoApproved = Boolean(data.auto_approved);
    const challengeCode = String(data.code || "");
    const occurredAt = data.occurred_at ? String(data.occurred_at) : new Date().toISOString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    await supabase.from("card_3ds_challenges").upsert(
      {
        challenge_code: challengeCode,
        event_id: envelope.id,
        card_id: (ownerInfo.record?.id as string | undefined) ?? null,
        ktap_card_id: ktapCardId,
        user_id: userId,
        partner_ref: partnerRef,
        merchant: String(data.merchant || "Online Merchant"),
        merchant_country: data.merchant_country ? String(data.merchant_country) : null,
        amount: formatScaledDecimal(parseDecimalScaled(data.amount ?? 0), 4),
        currency: String(data.currency || "USD"),
        auto_approved: autoApproved,
        decision: autoApproved ? "AUTO_APPROVED" : "PENDING",
        occurred_at: occurredAt,
        expires_at: expiresAt,
      },
      { onConflict: "event_id" }
    );

    if (autoApproved) {
      await sendInAppNotification(
        userId,
        "3D Secure Auto-Approved",
        `${String(data.merchant || "Merchant")} (${String(data.amount ?? 0)} ${String(data.currency || "USD")}) was automatically verified.`
      );
    } else {
      const merchantLabel = String(data.merchant || "Online Merchant");
      const amountLabel = formatScaledDecimal(parseDecimalScaled(data.amount ?? 0), 2);
      const currencyLabel = String(data.currency || "USD");
      await sendInAppNotification(
        userId,
        "Approve 3D Secure Purchase",
        `Action required: ${merchantLabel} requested ${amountLabel} ${currencyLabel}. Open SafiPay Cards to approve or decline.`
      );
      if (userId) {
        await supabase.rpc("enqueue_customer_push_notice", {
          p_key: `3ds:${envelope.id}`,
          p_user: userId,
          p_type: "THREE_DS_CHALLENGE",
          p_payload: {
            merchant: merchantLabel,
            amount: amountLabel,
            currency: currencyLabel,
            challengeCode,
          },
        }).then(() => undefined, () => undefined);
      }
    }
    return;
  }

  // --------------------------------------------------------------------------
  // A. card.issued
  // --------------------------------------------------------------------------
  if (eventType === "card.issued") {
    const ownerInfo = await resolveCardOwner(ktapCardId, partnerRef);
    const last4 = String(data.last4 || "0000").slice(-4);
    const holderName = String(data.card_holder_name || "");

    if (ownerInfo.table === "virtual_cards" && ownerInfo.record) {
      await supabase
        .from("virtual_cards")
        .update({
          card_last4: last4,
          card_holder_name: holderName || undefined,
          provider_status: "ACTIVE",
          status: "ACTIVE",
          partner_ref: partnerRef ?? undefined,
          three_ds_method: "webhook",
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);
    } else if (ownerInfo.table === "cards" && ownerInfo.record) {
      await supabase
        .from("cards")
        .update({
          last_four: last4,
          card_holder_name: holderName || undefined,
          provider_status: "ACTIVE",
          status: "ACTIVE",
          partner_ref: partnerRef ?? undefined,
          three_ds_method: "webhook",
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);
    }
    await sendInAppNotification(
      (ownerInfo.record?.user_id as string | undefined) ?? partnerRef,
      "Virtual Visa Issued",
      `Your card ending in •••• ${last4} is active and ready.`
    );
    return;
  }

  // --------------------------------------------------------------------------
  // B. card.topped_up
  // --------------------------------------------------------------------------
  if (eventType === "card.topped_up") {
    const ownerInfo = await resolveCardOwner(ktapCardId, partnerRef);
    const creditedScaled = parseDecimalScaled(data.credited_usd ?? data.amount_requested_usd ?? 0);
    const creditedStr = formatScaledDecimal(creditedScaled, 4);

    if (ownerInfo.table && ownerInfo.record) {
      const curBal = parseDecimalScaled(ownerInfo.record.card_balance_usd ?? 0);
      const nextBal = formatScaledDecimal(curBal + creditedScaled, 4);
      await supabase
        .from(ownerInfo.table)
        .update({
          card_balance_usd: nextBal,
          ...(ownerInfo.table === "virtual_cards" ? { last_activity_at: new Date().toISOString() } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);
    }

    // Confirm latest matching topup operation if pending/ambiguous
    await supabase
      .from("card_topup_operations")
      .update({
        operation_status: "CONFIRMED",
        credited_usd: creditedStr,
        provider_result: data,
        confirmed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("ktap_card_id", ktapCardId)
      .eq("direction", "TOPUP")
      .in("operation_status", ["PENDING", "AMBIGUOUS"]);

    await recordKtapLedgerEntry({
      userId: (ownerInfo.record?.user_id as string | undefined) ?? partnerRef,
      cardId: (ownerInfo.record?.id as string | undefined) ?? null,
      ktapCardId,
      accountCode: "MASTER_KTAP_FLOAT",
      entryType: "CREDIT",
      kind: "card_topup",
      amountUsd: creditedStr,
      balanceAfterUsd: data.partner_balance_usd ?? null,
      ktapReference: envelope.id,
      idempotencyKey: `wh_topup_${envelope.id}`,
      description: `KTAP confirmed card.topped_up ($${creditedStr})`,
      metadata: data,
      providerCreatedAt: envelope.created_at,
    });

    await sendInAppNotification(
      (ownerInfo.record?.user_id as string | undefined) ?? partnerRef,
      "Card Top-Up Confirmed",
      `$${formatScaledDecimal(creditedScaled, 2)} was added to your Virtual Visa card.`
    );
    return;
  }

  // --------------------------------------------------------------------------
  // C. card.authorized
  // --------------------------------------------------------------------------
  if (eventType === "card.authorized") {
    const tx = normalizeWebhookCardTransaction(eventType, data);
    const ownerInfo = await resolveCardOwner(tx.ktapCardId, tx.partnerRef);
    const userId = (ownerInfo.record?.user_id as string | undefined) ?? tx.partnerRef;

    const { data: existingTx } = await supabase
      .from("card_transactions")
      .select("id, status, billing_amount_usd, original_amount")
      .eq("ktap_tx_id", tx.ktapTxId)
      .maybeSingle();

    if (!existingTx) {
      if (userId && ownerInfo.table === "virtual_cards" && ownerInfo.record) {
        await supabase.from("card_transactions").insert({
          card_id: ownerInfo.record.id,
          ktap_card_id: tx.ktapCardId,
          user_id: userId,
          partner_ref: tx.partnerRef,
          ktap_tx_id: tx.ktapTxId,
          tx_type: "AUTHORIZATION",
          merchant_name: tx.merchantName,
          mcc: tx.mcc,
          mcc_category: tx.mccCategory,
          merchant_country: tx.merchantCountry,
          billing_amount_usd: tx.billingAmountUsd,
          original_amount: tx.originalAmount,
          original_currency: tx.originalCurrency,
          exchange_rate: tx.exchangeRate,
          provider_fee_usd: tx.providerFeeUsd,
          client_fee_usd: tx.clientFeeUsd,
          safipay_fee_usd: tx.providerFeeUsd,
          fee_breakdown: tx.feeBreakdown,
          status: "PENDING",
          is_pending: true,
          delivery_status: tx.deliveryStatus,
          raw_event_id: envelope.id,
          occurred_at: tx.occurredAt,
        });
      }
    } else if (existingTx.status === "SETTLED") {
      // Out-of-order case: settlement arrived BEFORE authorization!
      // Apply the authorization's exact fee & authorized amount if original_amount matches.
      await supabase
        .from("card_transactions")
        .update({
          provider_fee_usd: tx.providerFeeUsd,
          safipay_fee_usd: tx.providerFeeUsd,
          fee_breakdown: tx.feeBreakdown,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingTx.id);
    }

    if (ownerInfo.table && ownerInfo.record) {
      const curBal = parseDecimalScaled(ownerInfo.record.card_balance_usd ?? 0);
      const authScaled = parseDecimalScaled(tx.billingAmountUsd);
      const nextBal = curBal > authScaled ? curBal - authScaled : BigInt(0);
      const updates: Record<string, unknown> = {
        card_balance_usd: formatScaledDecimal(nextBal, 4),
        updated_at: new Date().toISOString(),
      };
      if (ownerInfo.table === "virtual_cards") {
        const curVol = parseDecimalScaled(ownerInfo.record.cumulative_60d_volume ?? 0);
        updates.cumulative_60d_volume = formatScaledDecimal(curVol + authScaled, 4);
        updates.last_activity_at = new Date().toISOString();
      }
      await supabase.from(ownerInfo.table).update(updates).eq("id", ownerInfo.record.id);
    }

    await recordKtapLedgerEntry({
      userId,
      cardId: (ownerInfo.record?.id as string | undefined) ?? null,
      ktapCardId: tx.ktapCardId,
      accountCode: "CARD_SPEND",
      entryType: "DEBIT",
      kind: "card_purchase",
      amountUsd: tx.billingAmountUsd,
      ktapReference: tx.ktapTxId,
      idempotencyKey: `wh_auth_${envelope.id}`,
      description: `Authorized ${tx.merchantName} ($${tx.billingAmountUsd}, fee $${tx.providerFeeUsd})`,
      metadata: data,
      providerCreatedAt: envelope.created_at,
    });

    await sendInAppNotification(
      userId,
      "Card Authorization",
      `${tx.merchantName}: $${formatScaledDecimal(parseDecimalScaled(tx.billingAmountUsd), 2)} (pending settlement).`
    );
    return;
  }

  // --------------------------------------------------------------------------
  // D. card.transaction (Cleared / Settled / Refund / Reversal, possibly out-of-order)
  // --------------------------------------------------------------------------
  if (eventType === "card.transaction") {
    const tx = normalizeWebhookCardTransaction(eventType, data);
    const ownerInfo = await resolveCardOwner(tx.ktapCardId, tx.partnerRef);
    const userId = (ownerInfo.record?.user_id as string | undefined) ?? tx.partnerRef;

    const { data: existingTx } = await supabase
      .from("card_transactions")
      .select("id, original_amount, billing_amount_usd, provider_fee_usd, status")
      .eq("ktap_tx_id", tx.ktapTxId)
      .maybeSingle();

    if (!existingTx) {
      // Out-of-order delivery: settlement arrived before authorization.
      // Store row with is_pending=false & note deferred reconciliation without double charging.
      if (userId && ownerInfo.table === "virtual_cards" && ownerInfo.record) {
        await supabase.from("card_transactions").insert({
          card_id: ownerInfo.record.id,
          ktap_card_id: tx.ktapCardId,
          user_id: userId,
          partner_ref: tx.partnerRef,
          ktap_tx_id: tx.ktapTxId,
          tx_type: tx.txType,
          merchant_name: tx.merchantName,
          mcc: tx.mcc,
          mcc_category: tx.mccCategory,
          merchant_country: tx.merchantCountry,
          billing_amount_usd: tx.billingAmountUsd,
          original_amount: tx.originalAmount,
          original_currency: tx.originalCurrency,
          exchange_rate: tx.exchangeRate,
          provider_fee_usd: tx.providerFeeUsd,
          client_fee_usd: tx.clientFeeUsd,
          safipay_fee_usd: tx.providerFeeUsd,
          fee_breakdown: tx.feeBreakdown,
          status: tx.status,
          is_pending: false,
          delivery_status: tx.deliveryStatus,
          raw_event_id: envelope.id,
          occurred_at: tx.occurredAt,
        });
      }
    } else {
      const sameOriginalAmount =
        parseDecimalScaled(existingTx.original_amount ?? 0) ===
        parseDecimalScaled(tx.originalAmount);

      const isRefundOrReversal = tx.txType === "REFUND" || tx.txType === "REVERSAL";
      // Per KTAP docs: a settlement does not repeat fee taken at authorization.
      // Keep authorization's amount_usd & fee_usd if original_amount unchanged on settlement.
      const finalAmount =
        !isRefundOrReversal && sameOriginalAmount
          ? String(existingTx.billing_amount_usd)
          : tx.billingAmountUsd;
      const finalFee =
        !isRefundOrReversal && sameOriginalAmount
          ? String(existingTx.provider_fee_usd ?? 0)
          : tx.providerFeeUsd;

      await supabase
        .from("card_transactions")
        .update({
          tx_type: tx.txType,
          status: tx.status,
          is_pending: false,
          billing_amount_usd: finalAmount,
          original_amount: tx.originalAmount,
          exchange_rate: tx.exchangeRate,
          provider_fee_usd: finalFee,
          safipay_fee_usd: finalFee,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingTx.id);

      if (!isRefundOrReversal && !sameOriginalAmount) {
        await supabase.from("ktap_discrepancies").insert({
          discrepancy_type: "SETTLEMENT_AMOUNT_CHANGED",
          severity: "MEDIUM",
          ktap_card_id: tx.ktapCardId,
          ktap_tx_id: tx.ktapTxId,
          description: `Settlement original_amount changed from ${existingTx.original_amount} to ${tx.originalAmount}; flagged for reconciliation.`,
          provider_data: data,
        });
      }
    }

    if (tx.txType === "REFUND" || tx.txType === "REVERSAL") {
      await recordKtapLedgerEntry({
        userId,
        cardId: (ownerInfo.record?.id as string | undefined) ?? null,
        ktapCardId: tx.ktapCardId,
        accountCode: "CARD_SPEND",
        entryType: "CREDIT",
        kind: tx.txType === "REFUND" ? "refund" : "card_reversal",
        amountUsd: tx.billingAmountUsd,
        ktapReference: tx.ktapTxId,
        idempotencyKey: `wh_rev_${envelope.id}`,
        description: `${tx.txType}: ${tx.merchantName}`,
        metadata: data,
        providerCreatedAt: envelope.created_at,
      });
    }
    return;
  }

  // --------------------------------------------------------------------------
  // E. card.declined
  // --------------------------------------------------------------------------
  if (eventType === "card.declined") {
    const tx = normalizeWebhookCardTransaction(eventType, data);
    const ownerInfo = await resolveCardOwner(tx.ktapCardId, tx.partnerRef);
    const userId = (ownerInfo.record?.user_id as string | undefined) ?? tx.partnerRef;
    const cardBlocked = Boolean(tx.declineReasonJson?.card_blocked);

    if (userId && ownerInfo.table === "virtual_cards" && ownerInfo.record) {
      await supabase.from("card_transactions").upsert(
        {
          card_id: ownerInfo.record.id,
          ktap_card_id: tx.ktapCardId,
          user_id: userId,
          partner_ref: tx.partnerRef,
          ktap_tx_id: tx.ktapTxId,
          tx_type: "DECLINED",
          merchant_name: tx.merchantName,
          mcc: tx.mcc,
          mcc_category: tx.mccCategory,
          merchant_country: tx.merchantCountry,
          billing_amount_usd: tx.billingAmountUsd,
          original_amount: tx.originalAmount,
          original_currency: tx.originalCurrency,
          exchange_rate: tx.exchangeRate,
          provider_fee_usd: "0.000000",
          client_fee_usd: "0.000000",
          safipay_fee_usd: "0.000000",
          fee_breakdown: { fx_usd: 0, atm_usd: 0 },
          status: "DECLINED",
          is_pending: false,
          decline_reason: tx.declineReasonText,
          decline_reason_json: tx.declineReasonJson,
          raw_event_id: envelope.id,
          occurred_at: tx.occurredAt,
        },
        { onConflict: "ktap_tx_id" }
      );
    }

    if (cardBlocked && ownerInfo.table && ownerInfo.record) {
      await supabase
        .from(ownerInfo.table)
        .update({
          status: "BLOCKED",
          provider_status: "BLOCKED",
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);

      await supabase.from("compliance_events").insert({
        user_id: userId,
        event_type: "KTAP_CARD_BLOCKED",
        severity: "CRITICAL",
        description: `Card ${tx.ktapCardId} blocked on decline (${tx.declineReasonText || "card_blocked=true"}). Requires KTAP support intervention.`,
      });
    }

    await sendInAppNotification(
      userId,
      cardBlocked ? "Card Blocked" : "Card Purchase Declined",
      `${tx.merchantName}: ${tx.declineReasonText || "Transaction declined"}`
    );
    return;
  }

  // --------------------------------------------------------------------------
  // G. card.closed / card.unloaded / card.status_changed
  // --------------------------------------------------------------------------
  if (eventType === "card.closed") {
    const ownerInfo = await resolveCardOwner(ktapCardId, partnerRef);
    if (ownerInfo.table && ownerInfo.record) {
      await supabase
        .from(ownerInfo.table)
        .update({
          status: ownerInfo.table === "virtual_cards" ? "DELETED" : "CLOSED",
          provider_status: "DELETED",
          card_balance_usd: "0.0000",
          ...(ownerInfo.table === "virtual_cards" ? { closed_at: new Date().toISOString() } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);
    }
    await recordKtapLedgerEntry({
      userId: (ownerInfo.record?.user_id as string | undefined) ?? partnerRef,
      cardId: (ownerInfo.record?.id as string | undefined) ?? null,
      ktapCardId,
      accountCode: "MASTER_KTAP_FLOAT",
      entryType: "CREDIT",
      kind: "refund",
      amountUsd: data.returned_usd ?? 0,
      ktapReference: `close:${ktapCardId}`,
      idempotencyKey: `wh_closed_${envelope.id}`,
      description: `Card closed & returned $${String(data.returned_usd ?? 0)} to float`,
      metadata: data,
      providerCreatedAt: envelope.created_at,
    });
    return;
  }

  if (eventType === "card.unloaded") {
    const ownerInfo = await resolveCardOwner(ktapCardId, partnerRef);
    const unloadScaled = parseDecimalScaled(data.amount_usd ?? 0);
    if (ownerInfo.table && ownerInfo.record) {
      const curBal = parseDecimalScaled(ownerInfo.record.card_balance_usd ?? 0);
      const nextBal = curBal > unloadScaled ? curBal - unloadScaled : BigInt(0);
      await supabase
        .from(ownerInfo.table)
        .update({
          card_balance_usd: formatScaledDecimal(nextBal, 4),
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);
    }
    await recordKtapLedgerEntry({
      userId: (ownerInfo.record?.user_id as string | undefined) ?? partnerRef,
      cardId: (ownerInfo.record?.id as string | undefined) ?? null,
      ktapCardId,
      accountCode: "MASTER_KTAP_FLOAT",
      entryType: "CREDIT",
      kind: "unload",
      amountUsd: data.amount_usd ?? 0,
      balanceAfterUsd: data.partner_balance_usd ?? null,
      ktapReference: envelope.id,
      idempotencyKey: `wh_unload_${envelope.id}`,
      description: `Unloaded $${String(data.amount_usd ?? 0)} back to float`,
      metadata: data,
      providerCreatedAt: envelope.created_at,
    });
    return;
  }

  if (eventType === "card.status_changed") {
    const ownerInfo = await resolveCardOwner(ktapCardId, partnerRef);
    const providerStatus = normalizeKtapStatus(data.status);
    if (ownerInfo.table && ownerInfo.record && providerStatus !== "UNKNOWN") {
      const mappedLocal =
        ownerInfo.table === "cards" && providerStatus === "DELETED"
          ? "CLOSED"
          : providerStatus;
      await supabase
        .from(ownerInfo.table)
        .update({
          status: mappedLocal,
          provider_status: providerStatus,
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);
    }
    return;
  }

  // --------------------------------------------------------------------------
  // H. deposit.credited (Direct Crypto Deposit to Card) / float.low / float.credited
  // --------------------------------------------------------------------------
  if (
    eventType === "deposit.credited" ||
    eventType === "card.deposit" ||
    eventType === "card.deposited" ||
    eventType === "card.crypto_deposit"
  ) {
    const ownerInfo = await resolveCardOwner(ktapCardId, partnerRef);
    const creditedScaled = parseDecimalScaled(data.credited_usd ?? data.amount_usd ?? data.amount ?? 0);
    const creditedStr = formatScaledDecimal(creditedScaled, 4);
    const userId = (ownerInfo.record?.user_id as string | undefined) ?? partnerRef ?? null;

    if (ownerInfo.table && ownerInfo.record && creditedScaled > BigInt(0)) {
      const curBal = parseDecimalScaled(ownerInfo.record.card_balance_usd ?? 0);
      await supabase
        .from(ownerInfo.table)
        .update({
          card_balance_usd: formatScaledDecimal(curBal + creditedScaled, 4),
          ...(ownerInfo.table === "virtual_cards"
            ? { last_activity_at: new Date().toISOString() }
            : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", ownerInfo.record.id);
    }

    const token = String(data.token ?? data.asset ?? data.currency ?? "USDC").toUpperCase();
    const network = String(data.network ?? data.chain ?? "CRYPTO").toUpperCase();
    const rawRef = String(data.deposit_id || data.transaction_id || data.tx_hash || envelope.id);
    const ktapTxId = rawRef.startsWith("dep_") ? rawRef : `dep_${rawRef}`;
    const merchantLabel = `Direct Crypto Deposit (${token} • ${network})`;

    if (userId && ownerInfo.table === "virtual_cards" && ownerInfo.record && creditedScaled > BigInt(0)) {
      await supabase.from("card_transactions").upsert(
        {
          card_id: ownerInfo.record.id,
          ktap_card_id: ktapCardId,
          user_id: userId,
          partner_ref: partnerRef,
          ktap_tx_id: ktapTxId,
          tx_type: "DEPOSIT",
          merchant_name: merchantLabel,
          mcc: "0000",
          billing_amount_usd: creditedStr,
          original_amount: formatScaledDecimal(parseDecimalScaled(data.original_amount ?? data.amount ?? creditedStr), 4),
          original_currency: token,
          provider_fee_usd: formatScaledDecimal(parseDecimalScaled(data.fee_usd ?? 0), 6),
          client_fee_usd: "0.000000",
          safipay_fee_usd: formatScaledDecimal(parseDecimalScaled(data.fee_usd ?? 0), 6),
          fee_breakdown: data.fee_breakdown || {},
          status: "SETTLED",
          is_pending: false,
          raw_event_id: envelope.id,
          occurred_at: normalizeWebhookCardTransaction(eventType, data).occurredAt,
        },
        { onConflict: "ktap_tx_id" }
      );
      const { data: existingPub } = await supabase
        .from("transactions")
        .select("id")
        .eq("user_id", userId)
        .eq("reference_id", ktapTxId)
        .limit(1);
      if (!existingPub || existingPub.length === 0) {
        await supabase.from("transactions").insert({
          user_id: userId,
          title: merchantLabel,
          category: "CARD_DEPOSIT",
          amount_usd: Number(formatScaledDecimal(creditedScaled, 2)),
          fee_usd: 0,
          is_credit: true,
          status: "COMPLETED",
          reference_id: ktapTxId,
        });
      }
    }

    await recordKtapLedgerEntry({
      userId,
      cardId: (ownerInfo.record?.id as string | undefined) ?? null,
      ktapCardId,
      accountCode: "CARD_DIRECT_DEPOSIT",
      entryType: "CREDIT",
      kind: "funding",
      amountUsd: creditedStr,
      ktapReference: rawRef,
      idempotencyKey: `wh_dep_${envelope.id}`,
      description: `KTAP ${eventType} ($${creditedStr})`,
      metadata: data,
      providerCreatedAt: envelope.created_at,
    });

    await sendInAppNotification(
      userId,
      "Card Crypto Deposit Credited",
      `$${formatScaledDecimal(creditedScaled, 2)} (${token} on ${network}) was credited directly to your Virtual Visa card.`
    );
    return;
  }

  if (eventType === "float.low") {
    await supabase.from("compliance_events").insert({
      event_type: "KTAP_FLOAT_LOW",
      severity: "HIGH",
      description: String(
        data.message ||
          `KTAP available_usd ($${String(data.available_usd ?? 0)}) fell below threshold ($${String(data.threshold_usd ?? 0)}).`
      ),
    });
    await sendTelegramPriorityAlert(
      `[KTAP Float Low] available_usd: $${String(data.available_usd ?? 0)} / threshold: $${String(data.threshold_usd ?? 0)}`
    );
    return;
  }

  if (eventType === "float.credited") {
    await recordKtapLedgerEntry({
      accountCode: "MASTER_KTAP_FLOAT",
      entryType: "CREDIT",
      kind: "funding",
      amountUsd: data.credited_usd ?? data.amount_usd ?? 0,
      balanceAfterUsd: data.balance_usd ?? null,
      ktapReference: String(data.funding_id || data.tx_hash || envelope.id),
      idempotencyKey: `wh_float_credit_${envelope.id}`,
      description: `KTAP float funded on ${String(data.network || "CHAIN")} (${String(data.token || "USD")})`,
      metadata: data,
      providerCreatedAt: envelope.created_at,
    });
    return;
  }

  // Unknown future KTAP event types: safely return without failing delivery
}

/**
 * Recovers missed events from GET /events and replays unprocessed rows through
 * the same deduplicating pipeline.
 */
export async function backfillAndRecoverEvents(
  client?: KtapPartnerClient,
  opts?: { type?: string; since?: string }
) {
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const supabase = getSupabaseAdmin();
  let page = 1;
  let totalImported = 0;
  let totalProcessed = 0;

  while (true) {
    const res = await client.getEvents({
      type: opts?.type,
      since: opts?.since,
      limit: 100,
      page,
    });
    for (const ev of res.events) {
      const { data: existing } = await supabase
        .from("webhook_events")
        .select("id, processing_status")
        .eq("external_event_id", ev.id)
        .maybeSingle();

      const envelope: KtapWebhookEnvelope = {
        id: ev.id,
        type: ev.type,
        created_at: ev.created_at,
        data: ev.payload || {},
      };

      if (!existing) {
        totalImported++;
        await supabase.from("webhook_events").insert({
          provider: "KTAP",
          event_type: ev.type,
          external_event_id: ev.id,
          delivery_id: ev.id,
          payload: envelope,
          status: "PENDING",
          verification_status: "RECOVERED_FROM_API",
          processing_status: "PENDING",
          event_created_at: ev.created_at,
          received_at: new Date().toISOString(),
        });
      }

      if (!existing || existing.processing_status === "FAILED" || existing.processing_status === "PENDING") {
        await processVerifiedKtapEvent(envelope);
        totalProcessed++;
        await supabase
          .from("webhook_events")
          .update({
            status: "PROCESSED",
            processing_status: "PROCESSED",
            processed_at: new Date().toISOString(),
            last_error: null,
          })
          .eq("external_event_id", ev.id);
      }
    }

    if (page >= res.total_pages || res.events.length === 0) break;
    page++;
  }

  return { totalImported, totalProcessed };
}
