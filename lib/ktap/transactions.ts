import { parseDecimalScaled, formatScaledDecimal } from "./security";

/**
 * KTAP card transaction datetimes from GET /cards/{id}/transactions omit Z.
 * Appends Z when no timezone offset is present so UTC parsing stays exact.
 */
export function normalizeKtapUtcTimestamp(raw: unknown): string {
  const s = String(raw || "").trim();
  if (!s) return new Date().toISOString();
  if (/[zZ]$/.test(s) || /[+-]\d{2}:?\d{2}$/.test(s)) {
    return new Date(s).toISOString();
  }
  return new Date(`${s}Z`).toISOString();
}

export type MappedTxStatus = "PENDING" | "SETTLED" | "DECLINED" | "REVERSED" | "REFUNDED";

export function mapKtapTxStatus(rawStatus: unknown, rawEvent?: unknown): MappedTxStatus {
  const st = String(rawStatus || "").trim().toLowerCase();
  const ev = String(rawEvent || "").trim().toLowerCase();
  if (st === "declined" || ev === "declined") return "DECLINED";
  if (ev === "reversal" || ev === "reversed" || st === "reversed") return "REVERSED";
  if (ev === "refund" || st === "refunded") return "REFUNDED";
  if (st === "pending" || ev === "authorized") return "PENDING";
  if (st === "settled" || ev === "cleared" || ev === "settled") return "SETTLED";
  return "PENDING";
}

export interface NormalizedCardTransaction {
  ktapTxId: string;
  ktapCardId: string;
  partnerRef: string | null;
  txType: "AUTHORIZATION" | "SETTLEMENT" | "CLEARED" | "REFUND" | "REVERSAL" | "DECLINED";
  status: MappedTxStatus;
  isPending: boolean;
  merchantName: string;
  mcc: string;
  mccCategory: string | null;
  merchantCountry: string | null;
  billingAmountUsd: string;
  originalAmount: string;
  originalCurrency: string;
  feeBasisUsd: string | null;
  exchangeRate: string | null;
  providerFeeUsd: string;
  clientFeeUsd: string;
  feeBreakdown: Record<string, unknown>;
  declineReasonJson: Record<string, unknown> | null;
  declineReasonText: string | null;
  deliveryStatus: string | null;
  occurredAt: string;
}

export function normalizeWebhookCardTransaction(
  eventType: string,
  data: Record<string, unknown>
): NormalizedCardTransaction {
  const eventStr = String(data.event || "").toLowerCase();
  const statusStr = String(data.status || "").toLowerCase();

  let txType: NormalizedCardTransaction["txType"] = "SETTLEMENT";
  if (eventType === "card.declined" || statusStr === "declined" || eventStr === "declined") {
    txType = "DECLINED";
  } else if (eventType === "card.authorized" || eventStr === "authorized") {
    txType = "AUTHORIZATION";
  } else if (eventStr === "refund") {
    txType = "REFUND";
  } else if (eventStr === "reversal" || statusStr === "reversed") {
    txType = "REVERSAL";
  } else if (eventStr === "cleared") {
    txType = "CLEARED";
  }

  const amountScaled = parseDecimalScaled(data.amount_usd ?? data.amount ?? 0);
  const origScaled = parseDecimalScaled(data.original_amount ?? data.amount_usd ?? 0);

  const feeBreakdown =
    typeof data.fee_breakdown === "object" && data.fee_breakdown !== null
      ? (data.fee_breakdown as Record<string, unknown>)
      : {};

  // On declined rows every fee is strictly 0
  const feeUsdRaw = txType === "DECLINED" ? 0 : data.provider_fee_usd ?? data.fee_usd ?? 0;
  const clientFeeRaw = txType === "DECLINED" ? 0 : data.client_fee_usd ?? 0;
  const providerFeeScaled = parseDecimalScaled(feeUsdRaw);
  const clientFeeScaled = parseDecimalScaled(clientFeeRaw);

  const declineObj =
    typeof data.decline_reason === "object" && data.decline_reason !== null
      ? (data.decline_reason as Record<string, unknown>)
      : null;

  const declineText = declineObj
    ? String(declineObj.message || declineObj.code || "Transaction declined")
    : typeof data.decline_reason === "string"
      ? data.decline_reason
      : null;

  return {
    ktapTxId: String(data.transaction_id || data.id || ""),
    ktapCardId: String(data.card_id || ""),
    partnerRef: data.partner_ref ? String(data.partner_ref) : null,
    txType,
    status: mapKtapTxStatus(data.status, data.event),
    isPending: Boolean(data.is_pending ?? (txType === "AUTHORIZATION")),
    merchantName: String(data.merchant || data.merchant_name || "Online Merchant"),
    mcc: String(data.mcc_code || data.mcc || "0000"),
    mccCategory: data.mcc_category ? String(data.mcc_category) : null,
    merchantCountry: data.merchant_country ? String(data.merchant_country) : null,
    billingAmountUsd: formatScaledDecimal(amountScaled, 4),
    originalAmount: formatScaledDecimal(origScaled, 4),
    originalCurrency: String(data.original_currency || "USD"),
    feeBasisUsd:
      data.fee_basis_usd != null
        ? formatScaledDecimal(parseDecimalScaled(data.fee_basis_usd), 6)
        : null,
    exchangeRate:
      data.exchange_rate != null ? String(data.exchange_rate) : null,
    providerFeeUsd: formatScaledDecimal(providerFeeScaled, 6),
    clientFeeUsd: formatScaledDecimal(clientFeeScaled, 6),
    feeBreakdown,
    declineReasonJson: declineObj,
    declineReasonText: declineText,
    deliveryStatus: data.delivery_status ? String(data.delivery_status) : null,
    occurredAt: normalizeKtapUtcTimestamp(data.occurred_at || data.datetime),
  };
}
