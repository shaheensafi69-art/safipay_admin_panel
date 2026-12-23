const test = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const Stripe = require("stripe");
const secret = "whsec_local_fixture";
const sdk = new Stripe("sk_test_fixture");
function moduleFrom(
  path,
  deps = {},
  request = () => {
    throw Error("No external requests in fixtures");
  },
) {
  const src = fs.readFileSync(__dirname + "/../" + path + ".ts", "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {};
  new Function("exports", "require", "process", "fetch", js)(
    exports,
    (name) => {
      assert.ok(name in deps);
      return deps[name];
    },
    {
      env: {
        STRIPE_WEBHOOK_SECRET: secret,
        STRIPE_ONRAMP_ENABLED: "true",
        TATUM_ENVIRONMENT: "testnet",
        STRIPE_PROCESSING_BPS: "300",
        SAFIPAY_COMMISSION_BPS: "300",
        STRIPE_MAX_USD_CENTS: "100000",
        KTAP_ENV: "production",
        STRIPE_CARD_FUNDING_ENABLED: "true",
        STRIPE_KTAP_LIVE_ENABLED: "true",
      },
    },
    request,
  );
  return exports;
}
const rules = moduleFrom("lib/funding/rules");
test("cent amounts, cap and conservation", () => {
  for (const bad of [null, "1000", 999, 100001, 1000.001, Infinity, NaN])
    assert.throws(() => rules.quote(bad, 100000));
  for (let i = 1000; i <= 100000; i++) {
    const q = rules.quote(i, 100000);
    assert.equal(q.processing + q.commission + q.net, i);
    assert.equal(q.net, i - Math.round((i * 6) / 100));
  }
});
function fixture({ live = true, wrong = false, timeout = false } = {}) {
  const row = {
    ...rules.quote(10000, 100000),
    state: "pending",
    intent: "pi_a",
    customer_id: "cus_a",
    id: "order",
    provider_card: "card",
    live,
  };
  const calls = [];
  const db = {
    from() {
      let update, filter;
      return {
        select() {
          return this;
        },
        match(f) {
          filter = f;
          return this;
        },
        single() {
          return this;
        },
        maybeSingle() {
          return this;
        },
        update(data) {
          update = data;
          return this;
        },
        async throwOnError() {
          if (Object.keys(filter).some((k) => row[k] !== filter[k]))
            return { data: null };
          if (update) Object.assign(row, update);
          return { data: { ...row } };
        },
      };
    },
  };
  const pi = {
    id: "pi_a",
    status: "succeeded",
    amount: 10000,
    amount_received: 10000,
    currency: "usd",
    customer: "cus_a",
    livemode: live,
    metadata: { safi_order: "order" },
    latest_charge: {
      id: "ch_a",
      paid: true,
      captured: true,
      amount_refunded: 0,
      amount_captured: 10000,
    },
  };
  const stripe = {
    webhooks: sdk.webhooks,
    paymentIntents: { retrieve: async () => pi },
  };
  const ktap = {
    topupCard: async (...args) => {
      calls.push(args);
      if (timeout) throw Error();
      return { card_id: "card", credited_usd: wrong ? 93 : 94 };
    },
  };
  const { POST } = moduleFrom("app/api/stripe-webhook/route", {
    "@/lib/supabase-admin": { getSupabaseAdmin: () => db },
    "@/lib/ktap/client": {
      KtapPartnerClient: { fromRuntimeConfig: async () => ktap },
    },
    "@/lib/funding/server": {
      config: () => ({ stripe, live }),
      activeCard: async () => "card",
    },
    "@/lib/funding/rules": rules,
  });
  async function send(valid = true) {
    const payload = JSON.stringify({
      type: "payment_intent.succeeded",
      livemode: live,
      data: { object: pi },
    });
    const header = sdk.webhooks.generateTestHeaderString({ payload, secret });
    return POST(
      new Request("https://fixture.invalid", {
        method: "POST",
        headers: { "stripe-signature": valid ? header : "bad" },
        body: payload,
      }),
    );
  }
  return { row, calls, send, pi };
}
test("signed repeated events cause exactly one matching card load", async () => {
  const f = fixture();
  assert.equal((await f.send(false)).status, 400);
  assert.equal(f.calls.length, 0);
  const results = await Promise.all(Array.from({ length: 16 }, () => f.send()));
  assert.ok(results.every((r) => r.status === 200));
  assert.deepEqual(f.calls, [["card", 94, "stripe_order"]]);
  assert.equal(f.row.state, "credited");
});
test("test credentials cannot load Ktap", async () => {
  const f = fixture({ live: false });
  await f.send();
  assert.equal(f.calls.length, 0);
  assert.equal(f.row.state, "test_paid");
});
test("amount, customer, charge and currency mismatches block loading", async () => {
  for (const diff of [
    { customer: "wrong" },
    { amount_received: 9999 },
    { currency: "gbp" },
    { latest_charge: null },
    { status: "processing" },
  ]) {
    const f = fixture();
    Object.assign(f.pi, diff);
    await f.send();
    assert.equal(f.calls.length, 0);
    assert.equal(f.row.state, "review");
  }
});
test("provider timeout or short credit goes to review without second load", async () => {
  for (const opts of [{ timeout: true }, { wrong: true }]) {
    const f = fixture(opts);
    await f.send();
    await f.send();
    assert.equal(f.calls.length, 1);
    assert.equal(f.row.state, "review");
  }
});
test("One Stripe customer per user and environment", async () => {
  const saved = [],
    created = [];
  const db = {
    from: () => ({
      select() {
        return this;
      },
      match(f) {
        this.filter = f;
        return this;
      },
      maybeSingle() {
        return this;
      },
      upsert(value) {
        saved.push(value);
        return this;
      },
      async throwOnError() {
        return {
          data: saved.find(
            (o) =>
              o.user_id === this.filter?.user_id && o.live === this.filter.live,
          ),
        };
      },
    }),
  };
  const { customer } = moduleFrom("lib/funding/server", {
    stripe: Stripe,
    "node:crypto": require("node:crypto"),
    "@/lib/supabase-admin": { getSupabaseAdmin: () => db },
    "@/lib/ktap/cards": {},
  });
  const stripe = {
    customers: {
      create: async (a, b) => {
        created.push(b.idempotencyKey);
        return { id: "cus_" + created.length };
      },
    },
  };
  assert.equal(await customer("owner", stripe, false), "cus_1");
  assert.equal(await customer("owner", stripe, false), "cus_1");
  assert.equal(await customer("owner", stripe, true), "cus_2");
  assert.deepEqual(created, ["safi-customer-owner", "safi-customer-owner"]);
});
test("Order ignores client fees, uses verified user and scoped ticket", async () => {
  let order,
    ticket,
    kyc = true;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
    from: (table) => ({
      upsert(o) {
        order = { ...o, state: "pending" };
        return this;
      },
      insert(t) {
        ticket = t;
        return this;
      },
      select() {
        return this;
      },
      match(f) {
        this.f = f;
        return this;
      },
      eq() {
        return this;
      },
      gt() {
        return this;
      },
      is() {
        return this;
      },
      update(data) {
        Object.assign(order, data);
        return this;
      },
      maybeSingle() {
        return this;
      },
      single() {
        return this;
      },
      async throwOnError() {
        return {
          data:
            table === "stripe_tickets"
              ? ticket.digest === this.f?.digest
                ? ticket
                : null
              : order,
        };
      },
    }),
  };
  const stripe = {
    paymentIntents: {
      create: async (params) => {
        assert.equal(params.amount, 10000);
        assert.equal(params.customer, "cus_owner");
        return { id: "pi_a" };
      },
      retrieve: async () => ({
        client_secret: "fixture_secret",
        status: "requires_payment_method",
      }),
    },
  };
  const { POST } = moduleFrom("app/api/wallet/pay/route", {
    "node:crypto": require("node:crypto"),
    "@/lib/ktap/client": {},
    "@/lib/tatum/client": {},
    "@/lib/tatum/registry": {},
    "@/lib/funding/page": {},
    "@/lib/supabase-admin": { getSupabaseAdmin: () => db },
    "@/lib/ktap/cards": { isKycApproved: async () => kyc },
    "@/lib/funding/rules": rules,
    "@/lib/funding/server": {
      config: () => ({ stripe, live: false, pk: "public" }),
      digest: (s) => "hash" + s,
      activeCard: async (uid) => {
        assert.equal(uid, "owner");
        return "card";
      },
      customer: async () => "cus_owner",
    },
  });
  const post = (body, token = "") =>
    POST(
      new Request("https://fixture.invalid", {
        method: "POST",
        headers: { authorization: token },
        body: JSON.stringify(body),
      }),
    );
  const input = {
    requestId: crypto.randomUUID(),
    user_id: "other",
    kind: "card",
    cardId: "a",
    cents: 10000,
    net: 10000,
  };
  assert.equal((await post(input)).status, 401);
  kyc = false;
  assert.equal((await post(input, "Bearer demo")).status, 403);
  kyc = true;
  const res = await post(input, "Bearer demo");
  assert.equal(res.status, 200);
  assert.equal(order.net, 9400);
  assert.equal(order.user_id, "owner");
  const body = await res.json();
  assert.equal((await post({ ticket: "a".repeat(64) })).status, 410);
  assert.equal((await (await post(body)).json()).secret, "fixture_secret");
});
test("Onramp locks the server-selected address and fails without Tatum confirmation", async () => {
  const address = "0x" + "b".repeat(40);
  let webhookSecret = "",
    calls = 0,
    ticket;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
    from: (table) => ({
      select() {
        return this;
      },
      match(f) {
        assert.equal(f.user_id, "owner");
        assert.equal(f.asset_symbol, "USDC");
        assert.equal(f.network_key, "POLYGON");
        return this;
      },
      single() {
        return this;
      },
      insert(t) {
        ticket = t;
        return this;
      },
      async throwOnError() {
        return {
          data: {
            address,
            tatum_subscription_id: "sub",
            contract_address: "native",
          },
        };
      },
    }),
  };
  const { POST } = moduleFrom(
    "app/api/wallet/pay/route",
    {
      "node:crypto": require("node:crypto"),
      "@/lib/ktap/client": {},
      "@/lib/tatum/client": {
        resolveRuntimeTatumConfig: async () => ({
          env: "testnet",
          apiKey: "fixture",
          webhookSecret,
        }),
      },
      "@/lib/tatum/registry": {
        getRouteConfig: () => ({ contractAddress: "native" }),
      },
      "@/lib/funding/page": {},
      "@/lib/supabase-admin": { getSupabaseAdmin: () => db },
      "@/lib/ktap/cards": { isKycApproved: async () => true },
      "@/lib/funding/rules": rules,
      "@/lib/funding/server": {
        config: () => ({ live: false, key: "fixture" }),
        digest: (s) => "hash" + s,
      },
    },
    async (url, { body }) => {
      calls++;
      assert.equal(url, "https://api.stripe.com/v1/crypto/onramp_sessions");
      assert.equal(body.get("wallet_addresses[polygon]"), address);
      assert.equal(body.get("lock_wallet_address"), "true");
      assert.equal(body.get("destination_currencies[]"), "usdc");
      return Response.json({
        id: "cos_test",
        livemode: false,
        lock_wallet_address: true,
      });
    },
  );
  const post = () =>
    POST(
      new Request("https://fixture.invalid", {
        method: "POST",
        headers: { authorization: "Bearer demo" },
        body: JSON.stringify({
          kind: "crypto",
          requestId: crypto.randomUUID(),
          address: "other",
        }),
      }),
    );
  assert.equal((await post()).status, 503);
  assert.equal(calls, 0);
  webhookSecret = "fixture";
  assert.equal((await post()).status, 200);
  assert.equal(calls, 1);
  assert.equal(ticket.crypto_session, "cos_test");
});
