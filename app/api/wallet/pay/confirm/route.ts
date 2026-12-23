import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { config } from "@/lib/funding/server";
import {
  recordFailedStripePaymentIntent,
  settleStripePaymentIntent,
} from "@/lib/funding/settle";

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });

export async function POST(req: Request) {
  try {
    const { stripe, live } = config();
    const db = getSupabaseAdmin();
    const bearer = req.headers.get("authorization") || "";
    if (!bearer.startsWith("Bearer ")) {
      return json({ error: "Sign in again" }, 401);
    }
    const {
      data: { user },
      error,
    } = await db.auth.getUser(bearer.slice(7));
    if (error || !user) {
      return json({ error: "Sign in again" }, 401);
    }

    const body = await req.json();
    const intentId =
      typeof body.paymentIntentId === "string" ? body.paymentIntentId.trim() : "";
    if (!intentId.startsWith("pi_")) {
      return json({ error: "Invalid payment intent" }, 400);
    }

    const outcome = String(body.outcome || "succeeded");
    if (outcome === "failed" || outcome === "cancelled") {
      await recordFailedStripePaymentIntent({
        live,
        intentId,
        cancelled: outcome === "cancelled",
        reason:
          typeof body.reason === "string" && body.reason.trim()
            ? body.reason.trim()
            : outcome === "cancelled"
              ? "Payment was cancelled."
              : "Payment failed.",
        expectedUserId: user.id,
      });
      return json({ ok: true, state: "cancelled", credited: false });
    }

    const result = await settleStripePaymentIntent({
      stripe,
      live,
      intentId,
      expectedUserId: user.id,
    });
    return json({ ok: true, ...result });
  } catch (err) {
    console.error(
      "wallet/pay/confirm error:",
      err instanceof Error ? err.message : String(err),
    );
    return json({ error: "Unable to confirm payment." }, 503);
  }
}
