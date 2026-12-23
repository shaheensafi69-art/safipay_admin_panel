import { resolveRuntimeTatumConfig } from "@/lib/tatum/client";
import { KtapPartnerClient } from "@/lib/ktap/client";
import { randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isKycApproved } from "@/lib/ktap/cards";
import { config, customer, digest, activeCard } from "@/lib/funding/server";
import { quote } from "@/lib/funding/rules";
import { paymentPage } from "@/lib/funding/page";
import { getRouteConfig } from "@/lib/tatum/registry";
import { ensureUserWalletAssetRow } from "@/lib/tatum/ledger";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: string, status = 400) => json({ error }, status);
export function GET() {
  return new Response(paymentPage, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      "X-Frame-Options": "DENY",
    },
  });
}
export async function POST(req: Request) {
  try {
    const db = getSupabaseAdmin(),
      body = await req.json(),
      e = process.env;
    const { stripe, live, pk, key } = config();
    if (body.ticket) {
      if (!/^[a-f0-9]{64}$/.test(body.ticket)) return fail("Invalid session");
      const query = db
        .from("stripe_tickets")
        .select("*")
        .match({ digest: digest(body.ticket), live })
        .gt("expires_at", new Date().toISOString());
      const { data: t } = await query.maybeSingle().throwOnError();
      if (!t) return fail("Session expired. Return to SafiPay.", 410);
      if (t.crypto_session) {
        const res = await fetch(
          "https://api.stripe.com/v1/crypto/onramp_sessions/" +
            encodeURIComponent(t.crypto_session),
          { headers: { Authorization: "Bearer " + key }, cache: "no-store" },
        );
        const session = await res.json();
        if (!res.ok || !session.client_secret || session.livemode !== live)
          throw Error();
        return json({ pk, crypto: true, secret: session.client_secret });
      }
      const { data: o } = await db
        .from("stripe_funding")
        .select("*")
        .match({ id: t.funding_id, user_id: t.user_id, live })
        .single()
        .throwOnError();
      if (!o) throw Error();
      if (body.status || o.state !== "pending") return json({ state: o.state });
      const p = await stripe.paymentIntents.retrieve(o.intent);
      return json({
        pk,
        crypto: o.card_id === "CRYPTO_VAULT",
        asset: o.card_id === "CRYPTO_VAULT" ? o.provider_card : "USD",
        secret: p.client_secret,
        gross: o.gross,
        net: o.net,
        commission: o.commission,
        processing: o.processing,
        state: p.status,
      });
    }
    const bearer = req.headers.get("authorization") || "";
    if (!bearer.startsWith("Bearer ")) return fail("Sign in again", 401);
    const {
      data: { user },
      error,
    } = await db.auth.getUser(bearer.slice(7));
    if (error || !user) return fail("Sign in again", 401);
    const user_id = user.id;
    if (!(await isKycApproved(user_id)))
      return fail("Verify your account before adding funds.", 403);
    const id = body.requestId;
    if (
      typeof id !== "string" ||
      !/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i.test(
        id,
      )
    )
      return fail("Invalid request");
    const ticket = randomBytes(32).toString("hex");
    const record = { digest: digest(ticket), user_id, live };
    let paymentIntentId = "";
    let clientSecret = "";
    let grossCents = 0;
    let netCents = 0;
    let feeCents = 0;
    if (body.kind === "crypto") {
      if (
        e.STRIPE_ONRAMP_ENABLED !== "true" ||
        !e.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") ||
        e.STRIPE_PROCESSING_BPS !== "300" ||
        e.SAFIPAY_COMMISSION_BPS !== "300"
      )
        return fail("Crypto purchases are unavailable.", 503);
      const cap = Number(e.STRIPE_MAX_USD_CENTS || 500000);
      if (
        !Number.isSafeInteger(body.cents) ||
        body.cents < 1000 ||
        body.cents > cap
      )
        return fail("Amount outside purchase limits.");
      const targetAsset =
        String(body.asset || "USDC").toUpperCase() === "USDT" ? "USDT" : "USDC";
      const runtime = await resolveRuntimeTatumConfig();
      const env = live ? "mainnet" : runtime.env;
      if ((live && runtime.env !== "mainnet") || !runtime.apiKey)
        return fail("Tatum wallet service unavailable.", 503);
      await ensureUserWalletAssetRow(user_id, targetAsset, env);
      const amounts = quote(body.cents, cap);
      const customer_id = await customer(user_id, stripe, live);
      const order = {
        id,
        user_id,
        live,
        customer_id,
        card_id: "CRYPTO_VAULT",
        provider_card: targetAsset,
        ...amounts,
      };
      await db
        .from("stripe_funding")
        .upsert(order, { onConflict: "id", ignoreDuplicates: true })
        .throwOnError();
      const { data: existing } = await db
        .from("stripe_funding")
        .select("*")
        .match(order)
        .eq("state", "pending")
        .gt("created_at", new Date(Date.now() - 600000).toISOString())
        .maybeSingle()
        .throwOnError();
      if (!existing) return fail("This order has changed or expired.", 409);
      const pi = existing.intent
        ? await stripe.paymentIntents.retrieve(existing.intent)
        : await stripe.paymentIntents.create(
            {
              amount: amounts.gross,
              currency: "usd",
              customer: customer_id,
              automatic_payment_methods: { enabled: true },
              metadata: {
                safi_order: id,
                safi_kind: "crypto",
                safi_asset: targetAsset,
              },
              description: `SafiPay ${targetAsset} Crypto Vault purchase`,
            },
            { idempotencyKey: "safi-" + id },
          );
      const intent = pi.id;
      paymentIntentId = intent;
      clientSecret = pi.client_secret || "";
      grossCents = amounts.gross;
      netCents = amounts.net;
      feeCents = amounts.commission + amounts.processing;
      if (!existing.intent)
        await db
          .from("stripe_funding")
          .update({ intent })
          .eq("id", id)
          .is("intent", null)
          .throwOnError();
      await db
        .from("stripe_tickets")
        .insert({ ...record, funding_id: id })
        .throwOnError();
    } else {
      if (
        body.kind !== "card" ||
        e.STRIPE_CARD_FUNDING_ENABLED !== "true" ||
        !e.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") ||
        e.STRIPE_PROCESSING_BPS !== "300" ||
        e.SAFIPAY_COMMISSION_BPS !== "300" ||
        (live &&
          (e.STRIPE_KTAP_LIVE_ENABLED !== "true" ||
            e.KTAP_ENV !== "production"))
      )
        return fail("Card funding is unavailable.", 503);
      const cap = Number(e.STRIPE_MAX_USD_CENTS);
      if (
        !Number.isSafeInteger(body.cents) ||
        body.cents < 1000 ||
        body.cents > cap
      )
        return fail("Amount outside funding limits.");
      if (live && !(await KtapPartnerClient.fromRuntimeConfig()).isConfigured())
        return fail("Card service unavailable.", 503);
      const amounts = quote(body.cents, cap);
      const card_id = body.cardId;
      if (typeof card_id !== "string" || !card_id)
        return fail("Choose an active card.");
      const provider_card = await activeCard(user_id, card_id);
      const customer_id = await customer(user_id, stripe, live);
      const order = {
        id,
        user_id,
        live,
        customer_id,
        card_id,
        provider_card,
        ...amounts,
      };
      await db
        .from("stripe_funding")
        .upsert(order, { onConflict: "id", ignoreDuplicates: true })
        .throwOnError();
      const { data: existing } = await db
        .from("stripe_funding")
        .select("*")
        .match(order)
        .eq("state", "pending")
        .gt("created_at", new Date(Date.now() - 600000).toISOString())
        .maybeSingle()
        .throwOnError();
      if (!existing) return fail("This order has changed or expired.", 409);
      const pi = existing.intent
        ? await stripe.paymentIntents.retrieve(existing.intent)
        : await stripe.paymentIntents.create(
            {
              amount: amounts.gross,
              currency: "usd",
              customer: customer_id,
              automatic_payment_methods: { enabled: true },
              metadata: { safi_order: id, safi_kind: "card" },
              description: "SafiPay card funding",
            },
            { idempotencyKey: "safi-" + id },
          );
      const intent = pi.id;
      paymentIntentId = intent;
      clientSecret = pi.client_secret || "";
      grossCents = amounts.gross;
      netCents = amounts.net;
      feeCents = amounts.commission + amounts.processing;
      if (!existing.intent)
        await db
          .from("stripe_funding")
          .update({ intent })
          .eq("id", id)
          .is("intent", null)
          .throwOnError();
      await db
        .from("stripe_tickets")
        .insert({ ...record, funding_id: id })
        .throwOnError();
    }
    return json({
      ticket,
      paymentIntentId,
      clientSecret,
      publishableKey: pk,
      testMode: !live,
      grossCents,
      netCents,
      feeCents,
    });
  } catch (err) {
    console.error("wallet/pay error:", err instanceof Error ? err.message : String(err));
    return fail("Payments are unavailable. Please try again later.", 503);
  }
}
