import assert from "node:assert/strict";
import test from "node:test";
import {
  computeOfferSalePrice,
  resolveBestPricingRule,
  type PricingRuleRow,
} from "../lib/digital-commerce/pricing/quote";
import { sanitizeNextCursor } from "../lib/digital-commerce/providers/bitrefill/client";
import {
  decryptPinPayload,
  encryptPinPayload,
} from "../lib/digital-commerce/security/pin-vault";

test("Pricing rule precedence picks offer > product > category > global", () => {
  const rules: PricingRuleRow[] = [
    {
      id: "g",
      scope: "global",
      scope_id: null,
      display_currency: "USD",
      markup_bps: 300,
      fixed_fee_minor: 0,
      min_margin_minor: 10,
      max_price_minor: null,
      priority: 10,
      version: 1,
      enabled: true,
    },
    {
      id: "c",
      scope: "category",
      scope_id: "cat_1",
      display_currency: "USD",
      markup_bps: 500,
      fixed_fee_minor: 25,
      min_margin_minor: 10,
      max_price_minor: null,
      priority: 10,
      version: 1,
      enabled: true,
    },
  ];
  const chosen = resolveBestPricingRule(rules, {
    offerId: "off_1",
    productId: "prod_1",
    categoryId: "cat_1",
  });
  assert.equal(chosen.id, "c");

  const calc = computeOfferSalePrice({
    unitWholesaleUsd: 9.5,
    quantity: 1,
    rule: chosen,
  });
  // 950 * 5% = 48 + 25 = 73 cents margin => 1023 cents ($10.23)
  assert.equal(calc.feeMinor, 73);
  assert.equal(calc.totalMinor, 1023);
});

test("AES-256-GCM PIN vault round-trips encrypted deliverables", () => {
  process.env.DIGITAL_PIN_ENCRYPTION_KEY =
    "8f2d4b9c1a7e6305d4c2b8a91e5f7034a6c8d9e0f123456789abcdef01234567";
  const payload = { code: "ABCD-1234-EFGH", pin: "9988" };
  const enc = encryptPinPayload(payload);
  assert.ok(!enc.encryptedPayload.includes("ABCD-1234-EFGH"));
  const dec = decryptPinPayload({
    encrypted_payload: enc.encryptedPayload,
    nonce: enc.nonce,
    auth_tag: enc.authTag,
  });
  assert.deepEqual(dec, payload);
});

test("Bitrefill cursor sanitizer blocks untrusted hosts (SSRF protection)", () => {
  assert.equal(
    sanitizeNextCursor("https://api.bitrefill.com/v2/products?after=abc"),
    "/products?after=abc",
  );
  assert.equal(
    sanitizeNextCursor("https://evil.example.com/v2/products?after=abc"),
    null,
  );
});
