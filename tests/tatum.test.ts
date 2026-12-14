import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  BLOCKED_POLYGON_BRIDGED_USDC_E,
  STABLECOIN_REGISTRY,
  formatUnits6,
  isOfficialTokenContract,
  isValidPolygonAddress,
  isValidTronAddress,
  parseUnits6,
} from "../lib/tatum/registry";
import {
  decryptServerSecret,
  encryptServerSecret,
  redactTatumSecrets,
  verifyTatumWebhookSignature,
} from "../lib/tatum/security";
import { TatumGatewayClient } from "../lib/tatum/client";

function signTatumHmac(secret: string, body: string): string {
  return crypto.createHmac("sha512", secret).update(body, "utf8").digest("base64");
}

function mockJsonResponse(status: number, bodyObj: unknown): Response {
  return new Response(JSON.stringify(bodyObj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("1. Fixed two-network stablecoin registry & contract enforcement (including USDC.e block)", () => {
  assert.equal(STABLECOIN_REGISTRY.mainnet.USDT.networkKey, "TRON");
  assert.equal(
    STABLECOIN_REGISTRY.mainnet.USDT.contractAddress,
    "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
  );
  assert.equal(STABLECOIN_REGISTRY.mainnet.USDC.networkKey, "POLYGON");
  assert.equal(STABLECOIN_REGISTRY.mainnet.USDC.evmChainId, 137);
  assert.equal(
    STABLECOIN_REGISTRY.mainnet.USDC.contractAddress,
    "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"
  );

  // Bridged USDC.e must be explicitly rejected on Polygon
  const bridged = isOfficialTokenContract(
    "POLYGON",
    BLOCKED_POLYGON_BRIDGED_USDC_E,
    "mainnet"
  );
  assert.equal(bridged.valid, false);
  assert.match(bridged.reason || "", /USDC\.e/i);

  // Native Polygon USDC accepted case-insensitively
  assert.equal(
    isOfficialTokenContract(
      "POLYGON",
      "0x3C499C542CEF5E3811E1192CE70D8CC03D5C3359",
      "mainnet"
    ).valid,
    true
  );

  // TRON accepts contract or Tatum USDT_TRON notification alias (paired with on-chain verification)
  assert.equal(
    isOfficialTokenContract("TRON", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", "mainnet").valid,
    true
  );
  assert.equal(
    isOfficialTokenContract("TRON", "USDT_TRON", "mainnet").valid,
    true
  );

  // Unknown token on TRON rejected
  assert.equal(
    isOfficialTokenContract("TRON", "TFakeContractAddress1234567890123", "mainnet").valid,
    false
  );
});

test("2. Exact 6-decimal micro-unit integer math with zero floating point drift", () => {
  const deposit = parseUnits6("100.123456");
  const fee = parseUnits6("0.800000");
  const net = deposit - fee;
  assert.equal(deposit, BigInt(100_123_456));
  assert.equal(formatUnits6(net), "99.323456");

  // Guard against > 6 decimals or negative inputs
  assert.throws(() => parseUnits6("10.1234567"));
  assert.throws(() => parseUnits6("-5.00"));
});

test("3. TRON Base58Check double-SHA256 & Polygon 0x address validation", () => {
  // Valid TRON addresses
  assert.equal(isValidTronAddress("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"), true);
  assert.equal(isValidTronAddress("TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf"), true);

  // Tampered checksum on TRON must fail even with T prefix and length 34
  assert.equal(isValidTronAddress("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u"), false);
  assert.equal(isValidTronAddress("0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"), false);

  // Polygon EVM checks
  assert.equal(isValidPolygonAddress("0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"), true);
  assert.equal(isValidPolygonAddress("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"), false);
});

test("4. Tatum HMAC SHA-512 webhook verification & pending secret guard", () => {
  const secret = "tatum_wh_secret_sample_99123";
  const body = JSON.stringify({
    address: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf",
    amount: "25.5",
    txId: "0xabc123",
    contractAddress: "USDT_TRON",
  });
  const sig = signTatumHmac(secret, body);

  assert.equal(
    verifyTatumWebhookSignature({
      rawBody: body,
      payloadHashHeader: sig,
      hmacSecret: secret,
    }).valid,
    true
  );

  // Tampered payload rejected
  assert.equal(
    verifyTatumWebhookSignature({
      rawBody: body.replace("25.5", "2500.5"),
      payloadHashHeader: sig,
      hmacSecret: secret,
    }).valid,
    false
  );

  // Pending secret must fail closed
  const pending = verifyTatumWebhookSignature({
    rawBody: body,
    payloadHashHeader: sig,
    hmacSecret: "PENDING_TATUM_HMAC_SECRET",
  });
  assert.equal(pending.valid, false);
  assert.equal(pending.reason, "MISSING_HMAC_SECRET");
});

test("5. AES-256-GCM MPC share encryption & secret redaction", () => {
  const share = '{"k1":"secret-mpc-share-fragment"}';
  const encrypted = encryptServerSecret(share);
  assert.notEqual(encrypted, share);
  assert.match(encrypted, /^v1:/);
  assert.equal(decryptServerSecret(encrypted), share);

  const rawErr = `Upstream failed with key t-000000000000000000000000-mocksecret9999999999 and ${encrypted}`;
  const redacted = redactTatumSecrets(rawErr);
  assert.equal(redacted.includes("mocksecret9999999999"), false);
  assert.equal(redacted.includes("secret-mpc-share-fragment"), false);
  assert.match(redacted, /t-\[REDACTED\]/);
  assert.match(redacted, /\[MPC_SHARE_REDACTED\]/);
});

test("6. TatumGatewayClient authoritative on-chain TRON & Polygon verification (mocked fetch)", async () => {
  const client = new TatumGatewayClient({
    env: "mainnet",
    apiKey: "t-mock-test-key",
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("/v3/tron/transaction/")) {
        return mockJsonResponse(200, {
          txID: "tron_tx_1",
          blockNumber: 65000010,
          ret: [{ contractRet: "SUCCESS" }],
          contractType: "TriggerSmartContract",
          rawData: {
            contract: [
              {
                parameter: {
                  value: {
                    contractAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
                    toAddress: "TCustomerPermanentAddress11111111111",
                    ownerAddress: "TSenderAddress1111111111111111111111",
                    amount: "15000000",
                  },
                },
              },
            ],
          },
        });
      }
      if (url.includes("/v3/tron/info")) {
        return mockJsonResponse(200, { blockNumber: 65000035 });
      }
      if (url.includes("/v3/polygon/transaction/")) {
        return mockJsonResponse(200, {
          hash: "0xpoly_tx_1",
          blockNumber: 71000000,
          status: true,
          logs: [
            {
              address: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
              topics: [
                "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
                "0x0000000000000000000000001111111111111111111111111111111111111111",
                "0x0000000000000000000000002222222222222222222222222222222222222222",
              ],
              data: "0x0000000000000000000000000000000000000000000000000000000000989680",
            },
          ],
        });
      }
      if (url.includes("/v3/polygon/block/current")) {
        return mockJsonResponse(200, 71000070);
      }
      return mockJsonResponse(404, { message: "Not found" });
    },
  });

  const tronVerify = await client.verifyTransactionOnChain("TRON", "tron_tx_1");
  assert.equal(tronVerify.found, true);
  assert.equal(tronVerify.succeeded, true);
  assert.equal(tronVerify.confirmations, 26);
  assert.equal(tronVerify.contractAddress, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
  assert.equal(tronVerify.amountRawBaseUnits, "15000000");

  const polyVerify = await client.verifyTransactionOnChain("POLYGON", "0xpoly_tx_1");
  assert.equal(polyVerify.found, true);
  assert.equal(polyVerify.succeeded, true);
  assert.equal(polyVerify.confirmations, 71);
  assert.equal(
    polyVerify.contractAddress?.toLowerCase(),
    "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"
  );
  assert.equal(polyVerify.toAddress?.toLowerCase(), "0x2222222222222222222222222222222222222222");
  assert.equal(polyVerify.amountRawBaseUnits, "10000000");
});
