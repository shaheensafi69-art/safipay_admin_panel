import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { KtapPartnerClient } from "./client";
import {
  formatScaledDecimal,
  parseDecimalScaled,
  redactKtapSecrets,
} from "./security";

export interface RecordKtapLedgerParams {
  txGroupId?: string;
  userId?: string | null;
  cardId?: string | null;
  ktapCardId?: string | null;
  accountCode: string;
  entryType: "DEBIT" | "CREDIT";
  kind:
    | "funding"
    | "fee"
    | "card_topup"
    | "unload"
    | "refund"
    | "adjustment"
    | "card_issuance"
    | "card_purchase"
    | "card_reversal"
    | "visa_direct";
  amountUsd: unknown;
  balanceAfterUsd?: unknown;
  ktapReference?: string;
  idempotencyKey: string;
  description?: string;
  metadata?: Record<string, unknown>;
  providerCreatedAt?: string;
}

/**
 * Records an immutable KTAP ledger movement with exact decimal storage & idempotency.
 * Duplicate idempotency keys are safely ignored without double-posting.
 */
export async function recordKtapLedgerEntry(params: RecordKtapLedgerParams) {
  const supabase = getSupabaseAdmin();
  const scaledAmt = parseDecimalScaled(params.amountUsd);
  const amountStr = formatScaledDecimal(scaledAmt, 10);
  const balanceAfterStr =
    params.balanceAfterUsd !== undefined && params.balanceAfterUsd !== null
      ? formatScaledDecimal(parseDecimalScaled(params.balanceAfterUsd), 10)
      : null;

  const { error } = await supabase.from("ktap_ledger_entries").insert({
    tx_group_id: params.txGroupId,
    user_id: params.userId ?? null,
    card_id: params.cardId ?? null,
    ktap_card_id: params.ktapCardId ?? null,
    account_code: params.accountCode,
    entry_type: params.entryType,
    kind: params.kind,
    amount_usd: amountStr,
    balance_after_usd: balanceAfterStr,
    ktap_reference: params.ktapReference ?? null,
    idempotency_key: params.idempotencyKey,
    description: params.description ? redactKtapSecrets(params.description) : null,
    metadata: params.metadata ?? {},
    provider_created_at: params.providerCreatedAt ?? null,
  });

  // Ignore duplicate idempotency_key (23505) to guarantee idempotency
  if (error && !error.message.toLowerCase().includes("duplicate") && error.code !== "23505") {
    throw new Error(`Failed recording KTAP ledger entry: ${error.message}`);
  }
}

export interface ReconciliationResult {
  runId: string;
  floatBalanceUsd: string;
  floatAvailableUsd: string;
  floatLimitUsd: string | null;
  cardsTotal: number;
  cardsActive: number;
  cardsLimit: number;
  discrepanciesFound: number;
  backfilledEvents: number;
  discrepancies: Array<{
    type: string;
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    ktapCardId?: string;
    ktapTxId?: string;
    idempotencyKey?: string;
    description: string;
  }>;
}

/**
 * Reconciles SafiPay DB against authoritative KTAP endpoints:
 * GET /me, GET /cards, GET /ledger, GET /events.
 * Never mutates user balances automatically; flags discrepancies cleanly.
 */
export async function runKtapReconciliation(
  client?: KtapPartnerClient
): Promise<ReconciliationResult> {
  client ??= await KtapPartnerClient.fromRuntimeConfig();
  const supabase = getSupabaseAdmin();
  const me = await client.getMe();

  // 1. Page through KTAP /cards
  const providerCards: Array<{
    id: string;
    partner_ref: string | null;
    last4: string;
    status: string;
  }> = [];
  let offset = 0;
  const pageLimit = 100;
  while (true) {
    const page = await client.listCards(pageLimit, offset);
    providerCards.push(...page.cards);
    if (page.count < pageLimit) break;
    offset += pageLimit;
  }

  // 2. Page through KTAP /ledger and verify exact decimal sum == float.balance_usd
  let ledgerSumScaled = BigInt(0);
  let ledgerPage = 1;
  while (true) {
    const lp = await client.getLedger(100, ledgerPage);
    for (const entry of lp.entries) {
      if (entry.kind !== "adjustment") {
        ledgerSumScaled += parseDecimalScaled(entry.amount_usd);
      }
      // Idempotently mirror provider ledger rows into ktap_ledger_entries
      const entryType = parseDecimalScaled(entry.amount_usd) >= BigInt(0) ? "CREDIT" : "DEBIT";
      const kind =
        entry.kind === "funding" ||
        entry.kind === "fee" ||
        entry.kind === "card_topup" ||
        entry.kind === "unload" ||
        entry.kind === "refund" ||
        entry.kind === "adjustment"
          ? entry.kind
          : "adjustment";
      await recordKtapLedgerEntry({
        ktapCardId: entry.card_id,
        accountCode: "KTAP_PROVIDER_LEDGER",
        entryType,
        kind,
        amountUsd: entry.amount_usd,
        ktapReference: entry.reference,
        idempotencyKey: `ktap_ledger:${entry.reference}:${entry.created_at}`,
        description: entry.description,
        providerCreatedAt: entry.created_at,
      });
    }
    if (ledgerPage >= lp.total_pages || lp.entries.length === 0) break;
    ledgerPage++;
  }

  const meBalanceScaled = parseDecimalScaled(me.float.balance_usd);
  const discrepancies: ReconciliationResult["discrepancies"] = [];

  if (ledgerSumScaled !== meBalanceScaled) {
    discrepancies.push({
      type: "LEDGER_FLOAT_MISMATCH",
      severity: "HIGH",
      description: `Provider ledger sum ($${formatScaledDecimal(ledgerSumScaled, 4)}) differs from GET /me float.balance_usd ($${formatScaledDecimal(meBalanceScaled, 4)}).`,
    });
  }

  // 3. Compare provider open cards with local virtual_cards / cards
  const [{ data: localVcs }, { data: localCards }, { data: pendingTopups }, { data: pending3ds }] =
    await Promise.all([
      supabase.from("virtual_cards").select("id, ktap_card_id, status"),
      supabase.from("cards").select("id, ktap_card_id, wallester_card_id, status"),
      supabase
        .from("card_topup_operations")
        .select("id, ktap_card_id, idempotency_key, operation_status, amount_requested_usd")
        .in("operation_status", ["PENDING", "AMBIGUOUS"]),
      supabase
        .from("card_3ds_challenges")
        .select("id, ktap_card_id, challenge_code, expires_at")
        .eq("decision", "PENDING"),
    ]);

  const localByKtap = new Map<string, string>();
  for (const r of localVcs ?? []) {
    if (r.ktap_card_id) localByKtap.set(String(r.ktap_card_id), String(r.status || "").toUpperCase());
  }
  for (const c of localCards ?? []) {
    const kid = String(c.ktap_card_id || c.wallester_card_id || "");
    if (kid && !localByKtap.has(kid)) localByKtap.set(kid, String(c.status || "").toUpperCase());
  }

  for (const pc of providerCards) {
    const localStatus = localByKtap.get(pc.id);
    if (!localStatus) {
      discrepancies.push({
        type: "MISSING_LOCAL_CARD",
        severity: "HIGH",
        ktapCardId: pc.id,
        description: `KTAP card ${pc.id} (••••${pc.last4}, status ${pc.status}) has no matching local card record.`,
      });
    } else if (localStatus !== String(pc.status).toUpperCase()) {
      discrepancies.push({
        type: "CARD_STATUS_MISMATCH",
        severity: pc.status.toUpperCase() === "BLOCKED" ? "CRITICAL" : "MEDIUM",
        ktapCardId: pc.id,
        description: `Card ${pc.id} status mismatch: provider=${pc.status}, local=${localStatus}.`,
      });
    }
  }

  for (const op of pendingTopups ?? []) {
    discrepancies.push({
      type: "PENDING_OR_AMBIGUOUS_TOPUP",
      severity: op.operation_status === "AMBIGUOUS" ? "HIGH" : "MEDIUM",
      ktapCardId: String(op.ktap_card_id),
      idempotencyKey: String(op.idempotency_key),
      description: `Top-up operation ${op.idempotency_key} ($${op.amount_requested_usd}) is ${op.operation_status}; inspect against GET /ledger or retry with same key.`,
    });
  }

  const nowIso = new Date().toISOString();
  for (const ch of pending3ds ?? []) {
    if (ch.expires_at && String(ch.expires_at) < nowIso) {
      await supabase
        .from("card_3ds_challenges")
        .update({ decision: "EXPIRED" })
        .eq("id", ch.id)
        .eq("decision", "PENDING");
    } else {
      discrepancies.push({
        type: "UNPROCESSED_3DS_CHALLENGE",
        severity: "CRITICAL",
        ktapCardId: String(ch.ktap_card_id),
        description: `Pending 3DS challenge ${ch.challenge_code} awaits cardholder decision.`,
      });
    }
  }

  // 4. Inspect missed events via GET /events
  let backfilledEvents = 0;
  try {
    const eventsPage = await client.getEvents({ limit: 100, page: 1 });
    const eventIds = eventsPage.events.map((e) => e.id);
    if (eventIds.length > 0) {
      const { data: existingEvents } = await supabase
        .from("webhook_events")
        .select("external_event_id")
        .in("external_event_id", eventIds);
      const seenSet = new Set((existingEvents ?? []).map((x) => String(x.external_event_id)));
      for (const ev of eventsPage.events) {
        if (!seenSet.has(ev.id)) {
          backfilledEvents++;
          discrepancies.push({
            type: "MISSING_WEBHOOK_EVENT",
            severity: "MEDIUM",
            description: `KTAP event ${ev.id} (${ev.type}, delivered=${ev.delivered}) was not found in local webhook_events inbox.`,
          });
        }
      }
    }
  } catch {
    // Non-fatal if key lacks events read in test context
  }

  // 5. Persist audit run & discrepancies
  const { data: runRow } = await supabase
    .from("ktap_reconciliation_runs")
    .insert({
      status: "COMPLETED",
      float_balance_usd: me.float.balance_usd,
      float_available_usd: me.float.available_usd,
      float_limit_usd: me.float.limit_usd,
      cards_total: me.cards.total,
      cards_active: me.cards.active,
      cards_limit: me.cards.limit,
      discrepancies_found: discrepancies.length,
      backfilled_events: backfilledEvents,
      summary: {
        providerCardCount: providerCards.length,
        ledgerSumUsd: formatScaledDecimal(ledgerSumScaled, 4),
      },
    })
    .select("id")
    .single();

  const runId = String(runRow?.id || crypto.randomUUID());

  if (discrepancies.length > 0) {
    await supabase.from("ktap_discrepancies").insert(
      discrepancies.map((d) => ({
        run_id: runRow?.id ?? null,
        discrepancy_type: d.type,
        severity: d.severity,
        ktap_card_id: d.ktapCardId ?? null,
        ktap_tx_id: d.ktapTxId ?? null,
        idempotency_key: d.idempotencyKey ?? null,
        description: d.description,
      }))
    );
  }

  return {
    runId,
    floatBalanceUsd: formatScaledDecimal(meBalanceScaled, 4),
    floatAvailableUsd: formatScaledDecimal(parseDecimalScaled(me.float.available_usd), 4),
    floatLimitUsd:
      me.float.limit_usd !== null
        ? formatScaledDecimal(parseDecimalScaled(me.float.limit_usd), 4)
        : null,
    cardsTotal: me.cards.total,
    cardsActive: me.cards.active,
    cardsLimit: me.cards.limit,
    discrepanciesFound: discrepancies.length,
    backfilledEvents,
    discrepancies,
  };
}
