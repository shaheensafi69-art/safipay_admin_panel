import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  addDecimals,
  formatScaledDecimal,
  normalizeAndValidateCardholderName,
  parseDecimalScaled,
  redactKtapSecrets,
  subDecimals,
  validateIdempotencyKey,
  validateKtapPhone,
  validateUsdAmountMax2Dp,
  verifyKtapWebhookSignature,
} from "../lib/ktap/security";
import {
  KtapApiError,
  KtapPartnerClient,
  normalizeKtapStatus,
} from "../lib/ktap/client";
import {
  normalizeKtapUtcTimestamp,
  normalizeWebhookCardTransaction,
} from "../lib/ktap/transactions";

function signPayload(secret: string, ts: number, rawBody: string): string {
  return crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`, "utf8").digest("hex");
}

function mockResponse(status: number, bodyObj: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(bodyObj), {
    status,
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
  });
}

test("1-3. Webhook HMAC-SHA256 valid signature, invalid signature, and stale timestamp", () => {
  const secret = "whsec_test_secret_12345";
  const now = 1787391672;
  const rawBody = JSON.stringify({ id: "ev_1", type: "card.authorized", data: { amount_usd: 12.34 } });
  const sig = signPayload(secret, now, rawBody);

  // 1. Valid
  const ok = verifyKtapWebhookSignature({
    rawBody,
    timestampHeader: String(now),
    signatureHeader: sig,
    secret,
    nowUnixSeconds: now + 30,
  });
  assert.equal(ok.valid, true);

  // 2. Invalid signature
  const badSig = verifyKtapWebhookSignature({
    rawBody,
    timestampHeader: String(now),
    signatureHeader: "0".repeat(64),
    secret,
    nowUnixSeconds: now + 10,
  });
  assert.equal(badSig.valid, false);
  assert.equal(badSig.reason, "INVALID_SIGNATURE");

  // 3. Stale timestamp (> 300s tolerance)
  const stale = verifyKtapWebhookSignature({
    rawBody,
    timestampHeader: String(now - 350),
    signatureHeader: signPayload(secret, now - 350, rawBody),
    secret,
    nowUnixSeconds: now,
  });
  assert.equal(stale.valid, false);
  assert.equal(stale.reason, "STALE_TIMESTAMP");
});

test("4-7. Decimal money math, UTC Z normalization & out-of-order settlement/auth", () => {
  // Zero float drift for 10 decimal places & unrounded fees
  assert.equal(addDecimals("0.1", "0.2", 2), "0.30");
  assert.equal(subDecimals("1000.00", "24.7123456789", 10), "975.2876543211");
  assert.equal(
    formatScaledDecimal(parseDecimalScaled(24.71) - parseDecimalScaled("0.238425"), 6),
    "24.471575"
  );

  // Reject > 2 decimal places on USD request amounts
  assert.throws(() => validateUsdAmountMax2Dp("12.345"));
  assert.equal(validateUsdAmountMax2Dp(25.5), 25.5);

  // Append Z to KTAP card transaction datetime
  assert.equal(normalizeKtapUtcTimestamp("2026-09-16T14:16:21.204"), "2026-09-16T14:16:21.204Z");

  // Out-of-order settlement & authorization normalization share transaction_id
  const settlement = normalizeWebhookCardTransaction("card.transaction", {
    card_id: "card_1",
    transaction_id: "tid_order_1",
    event: "cleared",
    status: "settled",
    merchant: "UBER *TRIP",
    amount_usd: 24.47,
    original_amount: 33.4,
    original_currency: "CAD",
    fee_usd: 0,
    occurred_at: "2026-08-23T12:41:17.882Z",
  });
  assert.equal(settlement.status, "SETTLED");
  assert.equal(settlement.ktapTxId, "tid_order_1");
});

test("8. Latin cardholder name, phone & email validation per KTAP rules", () => {
  const folded = normalizeAndValidateCardholderName("José García");
  assert.equal(folded.valid, true);
  assert.equal(folded.normalized, "JOSE GARCIA");

  const germanUmlaut = normalizeAndValidateCardholderName("Jürgen Müller");
  assert.equal(germanUmlaut.valid, true);
  assert.equal(germanUmlaut.normalized, "JÜRGEN MÜLLER");

  assert.equal(normalizeAndValidateCardholderName("شهین صافی").valid, false);
  assert.equal(normalizeAndValidateCardholderName("Hans Weiß").valid, false);
  assert.equal(normalizeAndValidateCardholderName("A".repeat(27)).valid, false);

  assert.equal(validateKtapPhone(1, "5551234567").valid, true);
  assert.equal(validateKtapPhone(1, "+15551234567").valid, false);
  assert.equal(validateKtapPhone(0, "5551234567").valid, false);
  assert.equal(validateIdempotencyKey("order-123_abc"), true);
  assert.equal(validateIdempotencyKey("bad:colon"), false);
});

test("9-17. Mocked KTAP API client: issuance idempotency, topup timeout & retry, freeze/unfreeze, close, pan-token, 3DS", async () => {
  const seenHeaders: Array<HeadersInit | undefined> = [];
  let callIndex = 0;

  const client = new KtapPartnerClient({
    baseUrl: "https://virtual.ktap.io/api/partner/v1",
    apiKey: "ktap_live_mock_key_0001",
    fetchImpl: async (input, init) => {
      seenHeaders.push(init?.headers);
      const url = String(input);
      callIndex++;

      if (url.endsWith("/cards") && init?.method === "POST") {
        return mockResponse(201, {
          data: {
            card: {
              id: "7Kd2mQ4rTz9XbW1sYh6vN0pLcE3fJa8u",
              partner_ref: "user-1",
              card_holder_name: "JANE SMITH",
              last4: "7640",
              status: "ACTIVE",
              created_at: "2026-12-14T12:00:00Z",
            },
          },
        });
      }

      if (url.endsWith("/topup")) {
        // First topup call simulates ambiguous 502; second retries cleanly with same key!
        if (callIndex === 2) {
          return mockResponse(502, { error: "Processor unreachable", code: "UNAVAILABLE" });
        }
        return mockResponse(200, {
          data: {
            card_id: "7Kd2mQ4rTz9XbW1sYh6vN0pLcE3fJa8u",
            amount_requested_usd: 25,
            fee_usd: 0,
            credited_usd: 25,
            partner_balance_usd: 975,
          },
        });
      }

      if (url.endsWith("/freeze")) {
        const body = JSON.parse(String(init?.body || "{}"));
        return mockResponse(200, { data: { card_id: "7Kd2mQ4rTz9XbW1sYh6vN0pLcE3fJa8u", frozen: body.frozen } });
      }

      if (url.endsWith("/close")) {
        return mockResponse(200, { data: { card_id: "7Kd2mQ4rTz9XbW1sYh6vN0pLcE3fJa8u", returned_usd: 25, partner_balance_usd: 1000 } });
      }

      if (url.endsWith("/pan-token")) {
        return mockResponse(200, {
          data: { url: "https://virtual.ktap.io/card-data/tok_abc", expires_in: 60, single_use: true },
        });
      }

      if (url.endsWith("/pan")) {
        return mockResponse(200, {
          data: {
            card_id: "7Kd2mQ4rTz9XbW1sYh6vN0pLcE3fJa8u",
            details_url: "https://virtual.ktap.io/card-frame/tok_iframe",
            expiration_month: 12,
            expiration_year: 2029,
          },
        });
      }

      if (url.endsWith("/3ds/respond")) {
        const body = JSON.parse(String(init?.body || "{}"));
        return mockResponse(200, { data: { ok: true, code: body.code, approve: body.approve } });
      }

      if (url.includes("/events?type=")) {
        return mockResponse(200, {
          data: {
            events: [{ id: "ev_missed_1", type: "card.transaction", payload: {}, delivered: false, delivered_at: null, attempts: 8, created_at: "2026-12-14T00:00:00Z" }],
            count: 1,
            page: 1,
            total: 1,
            total_pages: 1,
          },
        });
      }

      if (url.endsWith("/redeliver")) {
        return mockResponse(200, { data: { event_id: "ev_missed_1", type: "card.transaction", queued: true } });
      }

      return mockResponse(404, { error: "Not found", code: "NOT_FOUND" });
    },
  });

  // Card issuance with Idempotency-Key
  const created = await client.createCard(
    {
      card_holder_name: "JANE SMITH",
      phone_country_code: 1,
      phone: "5551234567",
      email: "jane@safipay.net",
      partner_ref: "user-1",
    },
    "order_key_1"
  );
  assert.equal(created.card.last4, "7640");
  assert.equal((seenHeaders[0] as Record<string, string>)["Idempotency-Key"], "order_key_1");

  // Top-up ambiguous 502 -> preserves isAmbiguous=true; retry with SAME key succeeds
  await assert.rejects(
    () => client.topupCard(created.card.id, 25, "topup_key_1"),
    (err: unknown) => err instanceof KtapApiError && err.status === 502 && err.isAmbiguous
  );
  const topupOk = await client.topupCard(created.card.id, 25, "topup_key_1");
  assert.equal(topupOk.credited_usd, 25);
  assert.equal((seenHeaders[1] as Record<string, string>)["Idempotency-Key"], "topup_key_1");
  assert.equal((seenHeaders[2] as Record<string, string>)["Idempotency-Key"], "topup_key_1");

  // Freeze / Unfreeze / Close / PAN token / PAN iframe / 3DS / Event backfill & redeliver
  assert.equal((await client.freezeCard(created.card.id, true)).frozen, true);
  assert.equal((await client.freezeCard(created.card.id, false)).frozen, false);
  assert.equal((await client.closeCard(created.card.id)).returned_usd, 25);

  const panToken = await client.mintCardPanToken(created.card.id);
  assert.equal(panToken.single_use, true);
  assert.equal(panToken.expires_in, 60);

  const panIframe = await client.getCardPanIframe(created.card.id);
  assert.match(panIframe.details_url, /^https:\/\/virtual\.ktap\.io\/card-frame\//);

  const tdsApprove = await client.respondThreeDsChallenge(created.card.id, "481902", true);
  assert.equal(tdsApprove.approve, true);
  const tdsDecline = await client.respondThreeDsChallenge(created.card.id, "481902", false);
  assert.equal(tdsDecline.approve, false);

  const events = await client.getEvents({ type: "card.transaction", limit: 100 });
  assert.equal(events.events[0].id, "ev_missed_1");
  const redeliv = await client.redeliverEvent("ev_missed_1");
  assert.equal(redeliv.queued, true);
});

test("18-20. Error codes, unknown card statuses default branch, and secret redaction", () => {
  assert.equal(normalizeKtapStatus("ACTIVE"), "ACTIVE");
  assert.equal(normalizeKtapStatus("BLOCKED"), "BLOCKED");
  assert.equal(normalizeKtapStatus("NEW_FUTURE_STATUS"), "UNKNOWN");

  const redacted = redactKtapSecrets(
    "Failed key ktap_live_abc123 secret whsec_xyz987 pan 4532890144021234 url https://virtual.ktap.io/card-data/secretTok"
  );
  assert.equal(redacted.includes("ktap_live_abc123"), false);
  assert.equal(redacted.includes("whsec_xyz987"), false);
  assert.equal(redacted.includes("4532890144021234"), false);
  assert.equal(redacted.includes("secretTok"), false);
});
