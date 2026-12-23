import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { config } from "@/lib/funding/server";
import {
  recordFailedStripePaymentIntent,
  settleStripePaymentIntent,
} from "@/lib/funding/settle";

const ok = () => new Response(null, { status: 200 });

export async function POST(req: Request) {
  try {
    const { stripe, live } = config();
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) return new Response(null, { status: 503 });

    let event;
    try {
      event = stripe.webhooks.constructEvent(
        await req.text(),
        req.headers.get("stripe-signature") || "",
        secret,
      );
    } catch {
      return new Response(null, { status: 400 });
    }
    if (event.livemode !== live || event.account) {
      return new Response(null, { status: 400 });
    }

    const db = getSupabaseAdmin();
    if (
      event.type === "charge.refunded" ||
      event.type === "charge.dispute.created"
    ) {
      const pi = event.data.object.payment_intent;
      if (typeof pi === "string") {
        await db
          .from("stripe_funding")
          .update({ state: "review", updated_at: new Date().toISOString() })
          .match({ intent: pi, live })
          .throwOnError();
      }
      return ok();
    }

    if (
      event.type === "payment_intent.payment_failed" ||
      event.type === "payment_intent.canceled"
    ) {
      const piObj = event.data.object as {
        id: string;
        last_payment_error?: { message?: string };
        metadata?: Record<string, string>;
      };
      if (!piObj.metadata?.safi_order) return ok();
      await recordFailedStripePaymentIntent({
        live,
        intentId: piObj.id,
        cancelled: event.type === "payment_intent.canceled",
        reason:
          piObj.last_payment_error?.message ||
          (event.type === "payment_intent.canceled"
            ? "Payment was cancelled."
            : "Payment failed."),
      });
      return ok();
    }

    if (
      event.type !== "payment_intent.succeeded" ||
      !event.data.object.metadata.safi_order
    ) {
      return ok();
    }

    await settleStripePaymentIntent({
      stripe,
      live,
      intentId: event.data.object.id,
    });
    return ok();
  } catch (err) {
    console.error(
      "stripe-webhook error:",
      err instanceof Error ? err.message : String(err),
    );
    return new Response(null, { status: 503 });
  }
}
