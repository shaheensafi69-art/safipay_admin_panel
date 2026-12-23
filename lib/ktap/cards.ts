import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession, type AdminAccountPublic } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { KtapApiError, KtapPartnerClient, normalizeKtapStatus, resolveRuntimeKtapConfig } from "./client";
import { recordKtapLedgerEntry } from "./ledger";
import {
  formatScaledDecimal,
  generateIdempotencyKey,
  normalizeAndValidateCardholderName,
  parseDecimalScaled,
  redactKtapSecrets,
  validateIdempotencyKey,
  validateKtapEmail,
  validateKtapPhone,
  validateUsdAmountMax2Dp,
} from "./security";

export function ktapErrorToNextResponse(err: unknown) {
  if (err instanceof KtapApiError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        isAmbiguous: err.isAmbiguous,
        conflictCase: err.conflictCase ?? null,
        retryAfterSeconds: err.retryAfterSeconds ?? null,
      },
      { status: err.status, headers: { "Cache-Control": "no-store" } }
    );
  }
  const msg = redactKtapSecrets(err instanceof Error ? err.message : "Card request failed");
  return NextResponse.json(
    { error: msg, code: "INTERNAL_ERROR" },
    { status: 500, headers: { "Cache-Control": "no-store" } }
  );
}

export interface CardActor {
  type: "USER" | "ADMIN";
  userId?: string;
  admin?: AdminAccountPublic;
}

export async function resolveCardActor(request: NextRequest): Promise<CardActor | null> {
  const admin = await requireAdminSession();
  if (admin) {
    return { type: "ADMIN", admin };
  }

  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return null;
  return { type: "USER", userId: data.user.id };
}

export async function isKycApproved(userId: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { data: restricted, error: restrictionError } = await supabase.rpc("account_is_restricted", { p_user: userId });
  if (restrictionError || restricted) return false;
  const { data: verification, error } = await supabase
    .from("kyc_verifications")
    .select("status")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return false;
  if (verification) {
    return ["APPROVED", "VERIFIED"].includes(String(verification.status).toUpperCase());
  }
  const { data: profile, error: profileError } = await supabase
    .from("profiles").select("kyc_status").eq("id", userId).maybeSingle();
  return !profileError && ["APPROVED", "VERIFIED"].includes(String(profile?.kyc_status || "").toUpperCase());
}

export async function resolveOwnedCard(
  cardIdOrKtapId: string,
  actor: CardActor
): Promise<{
  table: "virtual_cards" | "cards";
  row: Record<string, unknown>;
  ktapCardId: string;
} | null> {
  const supabase = getSupabaseAdmin();

  const vcQuery = supabase
    .from("virtual_cards")
    .select("*")
    .or(`id.eq.${cardIdOrKtapId},ktap_card_id.eq.${cardIdOrKtapId}`)
    .maybeSingle();

  const { data: vc } = await vcQuery;
  if (vc) {
    if (actor.type === "USER" && String(vc.user_id) !== actor.userId) {
      throw new KtapApiError(404, "NOT_FOUND", "Card not found for your account.");
    }
    return {
      table: "virtual_cards",
      row: vc as Record<string, unknown>,
      ktapCardId: String(vc.ktap_card_id || vc.id),
    };
  }

  const { data: c } = await supabase
    .from("cards")
    .select("*")
    .or(`id.eq.${cardIdOrKtapId},ktap_card_id.eq.${cardIdOrKtapId},wallester_card_id.eq.${cardIdOrKtapId}`)
    .maybeSingle();

  if (c) {
    if (actor.type === "USER" && String(c.user_id) !== actor.userId) {
      throw new KtapApiError(404, "NOT_FOUND", "Card not found for your account.");
    }
    return {
      table: "cards",
      row: c as Record<string, unknown>,
      ktapCardId: String(c.ktap_card_id || c.wallester_card_id || c.id),
    };
  }

  return null;
}

export interface IssueCardParams {
  userId: string;
  cardHolderName: string;
  phoneCountryCode: number;
  phone: string;
  email: string;
  accepted60DayPolicy: boolean;
  initialTopUpUsd?: number;
  idempotencyKey?: string;
  topupIdempotencyKey?: string;
}

export async function issueVirtualCard(
  params: IssueCardParams,
  client?: KtapPartnerClient
) {
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  if (!params.accepted60DayPolicy) {
    throw new KtapApiError(
      400,
      "BAD_REQUEST",
      "You must accept the 60-day / $200 activity policy before issuing a card."
    );
  }

  const nameCheck = normalizeAndValidateCardholderName(params.cardHolderName);
  if (!nameCheck.valid) {
    throw new KtapApiError(400, "INVALID_NAME", nameCheck.reason || "Invalid cardholder name.");
  }

  const phoneCheck = validateKtapPhone(params.phoneCountryCode, params.phone);
  if (!phoneCheck.valid) {
    throw new KtapApiError(400, "INVALID_PHONE", phoneCheck.reason || "Invalid phone number.");
  }

  if (!validateKtapEmail(params.email)) {
    throw new KtapApiError(400, "INVALID_EMAIL", "Valid email address is required.");
  }

  const orderKey =
    params.idempotencyKey && validateIdempotencyKey(params.idempotencyKey)
      ? params.idempotencyKey
      : generateIdempotencyKey("issue");

  const supabase = getSupabaseAdmin();

  // Check if already issued under same idempotencyKey locally
  const { data: existingIssued } = await supabase
    .from("virtual_cards")
    .select("*")
    .eq("issuance_idempotency_key", orderKey)
    .maybeSingle();

  if (existingIssued) {
    return { card: existingIssued, replayed: true };
  }

  // Verify KYC / freeze eligibility on users_profile or profiles
  const [{ data: uProf }, { data: pProf }, { data: settings }] = await Promise.all([
    supabase
      .from("users_profile")
      .select("kyc_status, is_account_frozen")
      .eq("id", params.userId)
      .maybeSingle(),
    supabase
      .from("profiles")
      .select("kyc_status, account_status")
      .eq("id", params.userId)
      .maybeSingle(),
    supabase.from("platform_settings").select("*").eq("id", 1).maybeSingle(),
  ]);

  if (!(await isKycApproved(params.userId))) {
    throw new KtapApiError(
      403,
      "FORBIDDEN",
      "Customer KYC verification must be APPROVED before issuing a Virtual Visa card."
    );
  }
  if (uProf?.is_account_frozen || String(pProf?.account_status || "").toUpperCase() === "FROZEN") {
    throw new KtapApiError(403, "FORBIDDEN", "Customer account is frozen.");
  }

  // Card activity and 3DS require a verified callback before issuing.
  const runtime = await resolveRuntimeKtapConfig();
  if (!runtime.webhookSecret) {
    throw new KtapApiError(503, "UNAVAILABLE", "Card service webhook is not configured.");
  }
  const webhook = await client.getWebhookRegistration();
  if (webhook.webhook?.url !== runtime.webhookUrl) {
    throw new KtapApiError(503, "UNAVAILABLE", "Card service webhook registration needs attention.");
  }
  // Verify provider card allowance & available float balance before ordering
  const me = await client.getMe();
  if (me.cards.total >= me.cards.limit) {
    throw new KtapApiError(
      409,
      "QUOTA",
      `KTAP lifetime card allowance reached (${me.cards.total}/${me.cards.limit}). Contact KTAP to raise your quota.`
    );
  }

  const issuanceFeeScaled = parseDecimalScaled(settings?.card_issuance_fee_usd ?? 8.0);
  let initialLoadScaled = BigInt(0);
  let initialLoadNum = 0;
  if (params.initialTopUpUsd !== undefined && params.initialTopUpUsd > 0) {
    initialLoadNum = validateUsdAmountMax2Dp(params.initialTopUpUsd);
    initialLoadScaled = parseDecimalScaled(initialLoadNum);
    const minLoadScaled = parseDecimalScaled(settings?.min_initial_card_load_usd ?? 10.0);
    if (initialLoadScaled < minLoadScaled) {
      throw new KtapApiError(
        400,
        "BAD_REQUEST",
        `Minimum initial load is $${formatScaledDecimal(minLoadScaled, 2)}.`
      );
    }
    const providerAvailScaled = parseDecimalScaled(me.float.available_usd);
    if (initialLoadScaled > providerAvailScaled) {
      throw new KtapApiError(
        402,
        "INSUFFICIENT_FUNDS",
        `Provider float available_usd ($${formatScaledDecimal(providerAvailScaled, 2)}) is lower than requested load.`
      );
    }
  }

  // Create card on KTAP with mandatory Idempotency-Key
  const created = await client.createCard(
    {
      card_holder_name: nameCheck.normalized,
      phone_country_code: phoneCheck.countryCode,
      phone: phoneCheck.subscriberDigits,
      email: params.email.trim(),
      partner_ref: params.userId,
    },
    orderKey
  );

  const ktapCard = created.card;
  const providerStatus = normalizeKtapStatus(ktapCard.status);

  // Persist local virtual_cards record
  const { data: insertedCard, error: insertErr } = await supabase
    .from("virtual_cards")
    .insert({
      user_id: params.userId,
      ktap_card_id: ktapCard.id,
      partner_ref: ktapCard.partner_ref || params.userId,
      card_holder_name: ktapCard.card_holder_name,
      phone_country_code: phoneCheck.countryCode,
      card_last4: String(ktapCard.last4 || "0000").slice(-4),
      expiry_month: "12",
      expiry_year: String(new Date().getUTCFullYear() + 3),
      card_label: "SafiPay Platinum Visa",
      status: providerStatus === "UNKNOWN" ? "ACTIVE" : providerStatus,
      provider_status: providerStatus,
      three_ds_method: "webhook",
      accepted_60day_policy: true,
      issuance_idempotency_key: orderKey,
      card_balance_usd: "0.0000",
      issued_at: ktapCard.created_at || new Date().toISOString(),
      last_activity_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (insertErr || !insertedCard) {
    throw new Error(`Failed saving issued card locally: ${insertErr?.message}`);
  }

  await recordKtapLedgerEntry({
    userId: params.userId,
    cardId: insertedCard.id,
    ktapCardId: ktapCard.id,
    accountCode: "REVENUE_CARD_ISSUANCE",
    entryType: "CREDIT",
    kind: "card_issuance",
    amountUsd: formatScaledDecimal(issuanceFeeScaled, 4),
    ktapReference: orderKey,
    idempotencyKey: `issue_fee_${orderKey}`,
    description: `Card issuance for •••• ${ktapCard.last4}`,
  });

  let topupResult = null;
  if (initialLoadNum > 0) {
    topupResult = await topupCardSafely(
      {
        cardIdOrKtapId: String(insertedCard.id),
        userId: params.userId,
        amountUsd: initialLoadNum,
        idempotencyKey:
          params.topupIdempotencyKey || generateIdempotencyKey(`topup_${ktapCard.id.slice(0, 8)}`),
      },
      { type: "ADMIN" },
      client
    );
  }

  return { card: insertedCard, topup: topupResult, replayed: false };
}

export async function syncCardFromProvider(
  cardIdOrKtapId: string,
  actor: CardActor,
  client?: KtapPartnerClient
) {
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const owned = await resolveOwnedCard(cardIdOrKtapId, actor);
  if (!owned) {
    throw new KtapApiError(404, "NOT_FOUND", "Card not found.");
  }

  const supabase = getSupabaseAdmin();
  const detail = await client.getCard(owned.ktapCardId);
  const providerStatus = normalizeKtapStatus(detail.card.status);

  // IMPORTANT: balance_usd === null means read failed/unknown; NEVER coerce null to 0!
  const balanceKnown = detail.balance_usd !== null && detail.balance_usd !== undefined;
  const localStatus =
    owned.table === "cards" && providerStatus === "DELETED"
      ? "CLOSED"
      : providerStatus === "UNKNOWN"
        ? String(owned.row.status || "ACTIVE")
        : providerStatus;

  const updates: Record<string, unknown> = {
    provider_status: providerStatus,
    status: localStatus,
    updated_at: new Date().toISOString(),
  };
  if (balanceKnown) {
    updates.card_balance_usd = formatScaledDecimal(parseDecimalScaled(detail.balance_usd), 4);
    updates.ktap_balance_as_of = new Date().toISOString();
  }

  const { data: updated } = await supabase
    .from(owned.table)
    .update(updates)
    .eq("id", owned.row.id)
    .select()
    .single();

  // Reconcile any direct crypto deposit ledger entries or positive provider balance jumps into `card_transactions`
  if (owned.table === "virtual_cards" && owned.row.user_id) {
    const { data: directLedgerRows } = await supabase
      .from("ktap_ledger_entries")
      .select("*")
      .eq("ktap_card_id", owned.ktapCardId)
      .eq("account_code", "CARD_DIRECT_DEPOSIT")
      .eq("kind", "funding");

    for (const row of directLedgerRows || []) {
      const ref = String(row.ktap_reference || row.idempotency_key || row.id);
      const depTxId = ref.startsWith("dep_") ? ref : `dep_${ref}`;
      const meta = (row.metadata as Record<string, unknown>) || {};
      const token = String(meta.token || meta.asset || meta.currency || "USDC").toUpperCase();
      const network = String(meta.network || meta.chain || "CRYPTO").toUpperCase();
      await supabase.from("card_transactions").upsert(
        {
          card_id: owned.row.id,
          ktap_card_id: owned.ktapCardId,
          user_id: owned.row.user_id,
          partner_ref: String(owned.row.user_id),
          ktap_tx_id: depTxId,
          tx_type: "DEPOSIT",
          merchant_name: `Direct Crypto Deposit (${token} • ${network})`,
          mcc: "0000",
          billing_amount_usd: String(row.amount_usd || 0),
          original_amount: String(row.amount_usd || 0),
          original_currency: token,
          provider_fee_usd: "0.000000",
          client_fee_usd: "0.000000",
          safipay_fee_usd: "0.000000",
          status: "SETTLED",
          is_pending: false,
          occurred_at: String(row.provider_created_at || row.created_at || new Date().toISOString()),
        },
        { onConflict: "ktap_tx_id", ignoreDuplicates: true }
      );
      const { data: existingPub } = await supabase
        .from("transactions")
        .select("id")
        .eq("user_id", owned.row.user_id)
        .eq("reference_id", depTxId)
        .limit(1);
      if (!existingPub || existingPub.length === 0) {
        await supabase.from("transactions").insert({
          user_id: owned.row.user_id,
          title: `Direct Crypto Deposit (${token} • ${network})`,
          category: "CARD_DEPOSIT",
          amount_usd: Number(row.amount_usd || 0),
          fee_usd: 0,
          is_credit: true,
          status: "COMPLETED",
          reference_id: depTxId,
        });
      }
    }

    const nextScaled = balanceKnown ? parseDecimalScaled(detail.balance_usd) : BigInt(0);
    if (balanceKnown && nextScaled > BigInt(0)) {
      const prevScaled = parseDecimalScaled(owned.row.card_balance_usd ?? 0);
      const hasJump = nextScaled > prevScaled;
      const { data: allCardDeposits } = await supabase
        .from("card_transactions")
        .select("id")
        .eq("card_id", owned.row.id)
        .eq("tx_type", "DEPOSIT")
        .limit(1);
      const { data: allConfirmedTopups } = await supabase
        .from("card_topup_operations")
        .select("id")
        .eq("card_id", owned.row.id)
        .eq("direction", "TOPUP")
        .eq("operation_status", "CONFIRMED")
        .limit(1);

      const missingInitialHistory =
        (!allCardDeposits || allCardDeposits.length === 0) &&
        (!allConfirmedTopups || allConfirmedTopups.length === 0);

      if (hasJump || missingInitialHistory) {
        const deltaScaled = hasJump ? nextScaled - prevScaled : nextScaled;
        const deltaStr = formatScaledDecimal(deltaScaled, 4);
        const sinceIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();
        const { data: recentTxs } = await supabase
          .from("card_transactions")
          .select("id")
          .eq("card_id", owned.row.id)
          .eq("tx_type", "DEPOSIT")
          .gte("created_at", sinceIso)
          .limit(1);
        const { data: recentTopups } = await supabase
          .from("card_topup_operations")
          .select("id")
          .eq("card_id", owned.row.id)
          .eq("direction", "TOPUP")
          .eq("operation_status", "CONFIRMED")
          .gte("created_at", sinceIso)
          .limit(1);

        if (missingInitialHistory || ((!recentTxs || recentTxs.length === 0) && (!recentTopups || recentTopups.length === 0))) {
          const syncTxId = missingInitialHistory
            ? `sync_dep_${owned.ktapCardId}_init`
            : `sync_dep_${owned.ktapCardId}_${nextScaled.toString()}`;
          await supabase.from("card_transactions").upsert(
            {
              card_id: owned.row.id,
              ktap_card_id: owned.ktapCardId,
              user_id: owned.row.user_id,
              partner_ref: String(owned.row.user_id),
              ktap_tx_id: syncTxId,
              tx_type: "DEPOSIT",
              merchant_name: "Direct Crypto Deposit to Card",
              mcc: "0000",
              billing_amount_usd: deltaStr,
              original_amount: deltaStr,
              original_currency: "USD",
              provider_fee_usd: "0.000000",
              client_fee_usd: "0.000000",
              safipay_fee_usd: "0.000000",
              status: "SETTLED",
              is_pending: false,
              occurred_at: new Date().toISOString(),
            },
            { onConflict: "ktap_tx_id", ignoreDuplicates: true }
          );
          const { data: existingPub } = await supabase
            .from("transactions")
            .select("id")
            .eq("user_id", owned.row.user_id)
            .eq("reference_id", syncTxId)
            .limit(1);
          if (!existingPub || existingPub.length === 0) {
            await supabase.from("transactions").insert({
              user_id: owned.row.user_id,
              title: "Direct Crypto Deposit to Card",
              category: "CARD_DEPOSIT",
              amount_usd: Number(formatScaledDecimal(deltaScaled, 2)),
              fee_usd: 0,
              is_credit: true,
              status: "COMPLETED",
              reference_id: syncTxId,
            });
          }
        }
      }
    }
  }

  return {
    card: updated || owned.row,
    providerCard: detail.card,
    balanceUsd: balanceKnown ? detail.balance_usd : null,
    balanceUnknown: !balanceKnown,
  };
}

export async function topupCardSafely(
  params: {
    cardIdOrKtapId: string;
    userId: string;
    amountUsd: unknown;
    idempotencyKey: string;
  },
  actor: CardActor,
  client?: KtapPartnerClient
) {
  if (!(await isKycApproved(params.userId))) {
    throw new KtapApiError(403, "FORBIDDEN", "Account is restricted or verification is required.");
  }
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  if (!validateIdempotencyKey(params.idempotencyKey)) {
    throw new KtapApiError(
      400,
      "BAD_REQUEST",
      "Idempotency-Key must match ^[A-Za-z0-9_-]{1,128}$."
    );
  }

  const amountNum = validateUsdAmountMax2Dp(params.amountUsd);
  const owned = await resolveOwnedCard(params.cardIdOrKtapId, actor);
  if (!owned) {
    throw new KtapApiError(404, "NOT_FOUND", "Card not found.");
  }

  const supabase = getSupabaseAdmin();

  // Replay check in local card_topup_operations
  const { data: existingOp } = await supabase
    .from("card_topup_operations")
    .select("*")
    .eq("idempotency_key", params.idempotencyKey)
    .maybeSingle();

  if (existingOp && existingOp.operation_status === "CONFIRMED") {
    return {
      operation: existingOp,
      result: existingOp.provider_result,
      replayed: true,
    };
  }

  // Always check authoritative provider available_usd from GET /me (never stale cache)
  const me = await client.getMe();
  const availScaled = parseDecimalScaled(me.float.available_usd);
  const reqScaled = parseDecimalScaled(amountNum);
  if (reqScaled > availScaled) {
    throw new KtapApiError(
      402,
      "INSUFFICIENT_FUNDS",
      `Top-up amount ($${amountNum.toFixed(2)}) exceeds KTAP float.available_usd ($${formatScaledDecimal(availScaled, 2)}).`
    );
  }

  if (!existingOp) {
    await supabase.from("card_topup_operations").insert({
      user_id: String(owned.row.user_id || params.userId),
      card_id: String(owned.row.id),
      ktap_card_id: owned.ktapCardId,
      direction: "TOPUP",
      amount_requested_usd: amountNum.toFixed(2),
      idempotency_key: params.idempotencyKey,
      operation_status: "PENDING",
    });
  }

  try {
    const res = await client.topupCard(owned.ktapCardId, amountNum, params.idempotencyKey);
    const creditedStr = formatScaledDecimal(parseDecimalScaled(res.credited_usd), 4);

    await supabase
      .from("card_topup_operations")
      .update({
        operation_status: "CONFIRMED",
        credited_usd: creditedStr,
        provider_fee_usd: formatScaledDecimal(parseDecimalScaled(res.fee_usd ?? 0), 4),
        provider_result: res,
        confirmed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("idempotency_key", params.idempotencyKey);

    const nextCardBal = parseDecimalScaled(owned.row.card_balance_usd ?? 0) + parseDecimalScaled(res.credited_usd);
    await supabase
      .from(owned.table)
      .update({
        card_balance_usd: formatScaledDecimal(nextCardBal, 4),
        updated_at: new Date().toISOString(),
      })
      .eq("id", owned.row.id);

    await recordKtapLedgerEntry({
      userId: String(owned.row.user_id || params.userId),
      cardId: String(owned.row.id),
      ktapCardId: owned.ktapCardId,
      accountCode: "MASTER_KTAP_FLOAT",
      entryType: "DEBIT",
      kind: "card_topup",
      amountUsd: `-${creditedStr}`,
      balanceAfterUsd: res.partner_balance_usd,
      ktapReference: `topup:${params.idempotencyKey}`,
      idempotencyKey: `topup_${params.idempotencyKey}`,
      description: `Topped up card ${owned.ktapCardId} ($${amountNum.toFixed(2)})`,
      metadata: res as unknown as Record<string, unknown>,
    });

    return { operationStatus: "CONFIRMED", result: res, replayed: false };
  } catch (err) {
    if (err instanceof KtapApiError) {
      const nextStatus =
        err.isAmbiguous
          ? "AMBIGUOUS"
          : err.conflictCase === "REVERSED"
            ? "REVERSED"
            : "FAILED";

      await supabase
        .from("card_topup_operations")
        .update({
          operation_status: nextStatus,
          provider_error_code: err.code,
          provider_result: { error: err.message, conflictCase: err.conflictCase ?? null },
          updated_at: new Date().toISOString(),
        })
        .eq("idempotency_key", params.idempotencyKey);
    }
    throw err;
  }
}

export async function unloadCardSafely(
  params: {
    cardIdOrKtapId: string;
    userId: string;
    amountUsd: unknown;
    idempotencyKey: string;
  },
  actor: CardActor,
  client?: KtapPartnerClient
) {
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  if (!validateIdempotencyKey(params.idempotencyKey)) {
    throw new KtapApiError(400, "BAD_REQUEST", "Invalid Idempotency-Key format.");
  }
  const amountNum = validateUsdAmountMax2Dp(params.amountUsd);
  const owned = await resolveOwnedCard(params.cardIdOrKtapId, actor);
  if (!owned) throw new KtapApiError(404, "NOT_FOUND", "Card not found.");

  const supabase = getSupabaseAdmin();
  const { data: existingOp } = await supabase
    .from("card_topup_operations")
    .select("*")
    .eq("idempotency_key", params.idempotencyKey)
    .maybeSingle();

  if (existingOp && existingOp.operation_status === "CONFIRMED") {
    return { operationStatus: "CONFIRMED", result: existingOp.provider_result, replayed: true };
  }

  if (!existingOp) {
    await supabase.from("card_topup_operations").insert({
      user_id: String(owned.row.user_id || params.userId),
      card_id: String(owned.row.id),
      ktap_card_id: owned.ktapCardId,
      direction: "UNLOAD",
      amount_requested_usd: amountNum.toFixed(2),
      idempotency_key: params.idempotencyKey,
      operation_status: "PENDING",
    });
  }

  try {
    const res = await client.unloadCard(owned.ktapCardId, amountNum, params.idempotencyKey);
    const unloadedScaled = parseDecimalScaled(res.unloaded_usd);
    const curBal = parseDecimalScaled(owned.row.card_balance_usd ?? 0);
    const nextBal = curBal > unloadedScaled ? curBal - unloadedScaled : BigInt(0);

    await supabase
      .from("card_topup_operations")
      .update({
        operation_status: "CONFIRMED",
        credited_usd: formatScaledDecimal(unloadedScaled, 4),
        provider_result: res,
        confirmed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("idempotency_key", params.idempotencyKey);

    await supabase
      .from(owned.table)
      .update({
        card_balance_usd: formatScaledDecimal(nextBal, 4),
        updated_at: new Date().toISOString(),
      })
      .eq("id", owned.row.id);

    await recordKtapLedgerEntry({
      userId: String(owned.row.user_id || params.userId),
      cardId: String(owned.row.id),
      ktapCardId: owned.ktapCardId,
      accountCode: "MASTER_KTAP_FLOAT",
      entryType: "CREDIT",
      kind: "unload",
      amountUsd: formatScaledDecimal(unloadedScaled, 4),
      balanceAfterUsd: res.partner_balance_usd,
      ktapReference: `unload:${params.idempotencyKey}`,
      idempotencyKey: `unload_${params.idempotencyKey}`,
      description: `Unloaded $${amountNum.toFixed(2)} from card ${owned.ktapCardId}`,
      metadata: res as unknown as Record<string, unknown>,
    });

    return { operationStatus: "CONFIRMED", result: res, replayed: false };
  } catch (err) {
    if (err instanceof KtapApiError) {
      await supabase
        .from("card_topup_operations")
        .update({
          operation_status: err.isAmbiguous ? "AMBIGUOUS" : "FAILED",
          provider_error_code: err.code,
          updated_at: new Date().toISOString(),
        })
        .eq("idempotency_key", params.idempotencyKey);
    }
    throw err;
  }
}

export async function setCardFrozenState(
  cardIdOrKtapId: string,
  frozen: boolean,
  actor: CardActor,
  client?: KtapPartnerClient
) {
  if (!frozen && actor.type === "USER" && (!actor.userId || !(await isKycApproved(actor.userId)))) {
    throw new KtapApiError(403, "FORBIDDEN", "Account access is restricted.");
  }
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const owned = await resolveOwnedCard(cardIdOrKtapId, actor);
  if (!owned) throw new KtapApiError(404, "NOT_FOUND", "Card not found.");

  const res = await client.freezeCard(owned.ktapCardId, frozen);
  // Read back authoritative card status from provider
  const confirmed = await client.getCard(owned.ktapCardId);
  const confirmedStatus = normalizeKtapStatus(confirmed.card.status);

  const supabase = getSupabaseAdmin();
  await supabase
    .from(owned.table)
    .update({
      status: confirmedStatus === "UNKNOWN" ? (frozen ? "FROZEN" : "ACTIVE") : confirmedStatus,
      provider_status: confirmedStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", owned.row.id);

  return {
    cardId: owned.row.id,
    ktapCardId: owned.ktapCardId,
    frozen: res.frozen,
    confirmedStatus,
  };
}

export async function closeCardPermanently(
  cardIdOrKtapId: string,
  actor: CardActor,
  client?: KtapPartnerClient
) {
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const owned = await resolveOwnedCard(cardIdOrKtapId, actor);
  if (!owned) throw new KtapApiError(404, "NOT_FOUND", "Card not found.");

  const res = await client.closeCard(owned.ktapCardId);
  const supabase = getSupabaseAdmin();

  const localClosedStatus = owned.table === "virtual_cards" ? "DELETED" : "CLOSED";
  await supabase
    .from(owned.table)
    .update({
      status: localClosedStatus,
      provider_status: "DELETED",
      card_balance_usd: "0.0000",
      ...(owned.table === "virtual_cards" ? { closed_at: new Date().toISOString() } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", owned.row.id);

  await recordKtapLedgerEntry({
    userId: String(owned.row.user_id || ""),
    cardId: String(owned.row.id),
    ktapCardId: owned.ktapCardId,
    accountCode: "MASTER_KTAP_FLOAT",
    entryType: "CREDIT",
    kind: "refund",
    amountUsd: res.returned_usd,
    balanceAfterUsd: res.partner_balance_usd,
    ktapReference: `close:${owned.ktapCardId}`,
    idempotencyKey: `close_${owned.ktapCardId}`,
    description: `Closed card ${owned.ktapCardId} and swept $${res.returned_usd} to float`,
  });

  return res;
}

/**
 * Generates short-lived card details display credentials without fetching/storing PAN or CVV on SafiPay servers.
 * mode === "iframe" -> GET /cards/{cardId}/pan (details_url valid 600s)
 * mode === "token"  -> POST /cards/{cardId}/pan-token (single-use URL valid 60s fetched directly by client device)
 */
export async function mintCardDetailsAccess(
  cardIdOrKtapId: string,
  mode: "iframe" | "token",
  actor: CardActor,
  client?: KtapPartnerClient
) {
  if (actor.type === "USER" && (!actor.userId || !(await isKycApproved(actor.userId)))) {
    throw new KtapApiError(403, "FORBIDDEN", "Account access is restricted.");
  }
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const owned = await resolveOwnedCard(cardIdOrKtapId, actor);
  if (!owned) throw new KtapApiError(404, "NOT_FOUND", "Card not found.");

  if (mode === "iframe") {
    const iframe = await client.getCardPanIframe(owned.ktapCardId);
    return {
      mode: "iframe" as const,
      card_id: iframe.card_id,
      details_url: iframe.details_url,
      expiration_month: iframe.expiration_month,
      expiration_year: iframe.expiration_year,
    };
  }

  const token = await client.mintCardPanToken(owned.ktapCardId);
  return {
    mode: "token" as const,
    card_id: owned.ktapCardId,
    url: token.url,
    expires_in: token.expires_in,
    single_use: token.single_use,
  };
}

export async function respondToThreeDsChallenge(
  params: {
    cardIdOrKtapId: string;
    challengeCode: string;
    approve: boolean;
  },
  actor: CardActor,
  client?: KtapPartnerClient
) {
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const owned = await resolveOwnedCard(params.cardIdOrKtapId, actor);
  if (!owned) throw new KtapApiError(404, "NOT_FOUND", "Card not found.");

  const supabase = getSupabaseAdmin();
  const { data: challenge } = await supabase
    .from("card_3ds_challenges")
    .select("*")
    .eq("ktap_card_id", owned.ktapCardId)
    .eq("challenge_code", params.challengeCode)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (challenge) {
    if (actor.type === "USER" && challenge.user_id && String(challenge.user_id) !== actor.userId) {
      throw new KtapApiError(403, "FORBIDDEN", "3DS challenge belongs to another cardholder.");
    }
    if (challenge.auto_approved || challenge.decision === "AUTO_APPROVED") {
      throw new KtapApiError(409, "ALREADY_PROCESSED", "This 3DS challenge was already auto-approved.");
    }
    if (challenge.decision === "APPROVED" || challenge.decision === "DECLINED") {
      throw new KtapApiError(409, "ALREADY_PROCESSED", `Challenge already ${challenge.decision.toLowerCase()}.`);
    }
    if (challenge.expires_at && new Date(String(challenge.expires_at)).getTime() < Date.now()) {
      await supabase
        .from("card_3ds_challenges")
        .update({ decision: "EXPIRED" })
        .eq("id", challenge.id);
      throw new KtapApiError(410, "EXPIRED", "This 3D Secure challenge has expired.");
    }
  }

  const providerResult = await client.respondThreeDsChallenge(
    owned.ktapCardId,
    params.challengeCode,
    params.approve
  );

  const nextDecision = params.approve ? "APPROVED" : "DECLINED";
  if (challenge) {
    await supabase
      .from("card_3ds_challenges")
      .update({
        decision: nextDecision,
        provider_response: providerResult,
        responded_at: new Date().toISOString(),
      })
      .eq("id", challenge.id);
  }

  return {
    ok: true,
    decision: nextDecision,
    providerResponse: providerResult,
  };
}

export async function getCardDirectDepositAddresses(
  cardIdOrKtapId: string,
  actor: CardActor,
  client?: KtapPartnerClient
) {
  if (actor.type === "USER" && (!actor.userId || !(await isKycApproved(actor.userId)))) {
    throw new KtapApiError(403, "FORBIDDEN", "Account access is restricted.");
  }
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const owned = await resolveOwnedCard(cardIdOrKtapId, actor);
  if (!owned) throw new KtapApiError(404, "NOT_FOUND", "Card not found.");
  return client.getCardDepositAddresses(owned.ktapCardId);
}
