import Stripe from "stripe";
import { createHash } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isKycApproved } from "@/lib/ktap/cards";
export const digest = (key: string) =>
  createHash("sha256").update(key).digest("hex");
export function config() {
  const clean = (v?: string) => (v || "").trim().replace(/^['"]|['"]$/g, "");
  const e = process.env,
    mode = clean(e.STRIPE_MODE).toLowerCase(),
    live = mode === "live",
    key = clean(e.STRIPE_SECRET_KEY),
    pk = clean(e.STRIPE_PUBLISHABLE_KEY);
  const modeOk = ["test", "live"].includes(mode);
  const keyOk = key.startsWith(live ? "sk_live_" : "sk_test_");
  const pkOk = pk.startsWith(live ? "pk_live_" : "pk_test_");
  if (!modeOk || !keyOk || !pkOk) {
    throw Error(`Unavailable (mode=${mode}, keyOk=${keyOk}, pkOk=${pkOk})`);
  }
  return {
    live,
    pk,
    key,
    stripe: new Stripe(key, { timeout: 12000, maxNetworkRetries: 1 }),
  };
}
export async function activeCard(uid: string, id: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("virtual_cards")
    .select("*")
    .eq("user_id", uid)
    .eq("id", id)
    .maybeSingle();
  if (
    error ||
    !data?.ktap_card_id ||
    String(data.provider_status ?? data.status).toUpperCase() !== "ACTIVE" ||
    (data.status && String(data.status).toUpperCase() !== "ACTIVE") ||
    !(await isKycApproved(uid))
  )
    throw Error("Unavailable");
  return String(data.ktap_card_id);
}
export async function customer(uid: string, stripe: Stripe, live: boolean) {
  const db = getSupabaseAdmin();
  async function read() {
    return (
      await db
        .from("stripe_customers")
        .select("customer_id")
        .match({ user_id: uid, live })
        .maybeSingle()
        .throwOnError()
    ).data?.customer_id;
  }
  const saved = await read();
  if (saved) return saved;
  const c = await stripe.customers.create(
    { metadata: { safi_user: uid } },
    { idempotencyKey: "safi-customer-" + uid },
  );
  await db
    .from("stripe_customers")
    .upsert(
      { user_id: uid, live, customer_id: c.id },
      { onConflict: "user_id,live", ignoreDuplicates: true },
    )
    .throwOnError();
  if ((await read()) !== c.id) throw Error("Customer mismatch");
  return c.id;
}
