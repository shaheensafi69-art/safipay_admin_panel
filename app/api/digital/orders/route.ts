import { NextRequest, NextResponse } from "next/server";
import { createDigitalOrder } from "@/lib/digital-commerce/orders/service";
import { getCommerceAdmin } from "@/lib/digital-commerce/supabase-commerce";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

async function authenticateBearerUser(request: NextRequest) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data, error } = await getSupabaseAdmin().auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export async function GET(request: NextRequest) {
  try {
    const user = await authenticateBearerUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const db = getCommerceAdmin();
    const { data: orders, error } = await db
      .from("digital_orders")
      .select(
        "id, state, quantity, wallet_currency, sale_total_minor, created_at, updated_at, digital_quotes!inner(offer_id, digital_provider_offers!inner(raw_name, raw_region, digital_products!inner(title, redemption_region)))",
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);

    return NextResponse.json(
      { orders: orders ?? [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load orders" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await authenticateBearerUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const idempotencyKey = (
      request.headers.get("idempotency-key") || ""
    ).trim();
    if (!idempotencyKey || idempotencyKey.length < 8) {
      return NextResponse.json(
        { error: "Idempotency-Key header is required." },
        { status: 400 },
      );
    }

    const body = (await request.json()) as { quoteId?: string };
    if (!body.quoteId) {
      return NextResponse.json(
        { error: "quoteId is required." },
        { status: 400 },
      );
    }

    const order = await createDigitalOrder({
      userId: user.id,
      quoteId: body.quoteId,
      idempotencyKey,
    });

    return NextResponse.json(
      {
        orderId: order.id,
        state: order.state,
        saleTotalUsd: Number(order.sale_total_minor) / 100,
        currency: order.wallet_currency,
        createdAt: order.created_at,
      },
      {
        status: order.state === "COMPLETED" ? 200 : 202,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    const status =
      (err as Error & { statusCode?: number }).statusCode ?? 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Order failed" },
      { status },
    );
  }
}
