import { NextRequest, NextResponse } from "next/server";
import { createDigitalQuote } from "@/lib/digital-commerce/pricing/quote";
import { isBitrefillSalesEnabled } from "@/lib/digital-commerce/supabase-commerce";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

async function authenticateBearerUser(request: NextRequest) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data, error } = await getSupabaseAdmin().auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export async function POST(request: NextRequest) {
  try {
    if (!isBitrefillSalesEnabled()) {
      return NextResponse.json(
        { error: "Digital products are currently unavailable." },
        { status: 503 },
      );
    }
    const user = await authenticateBearerUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as {
      offerId?: string;
      quantity?: number;
      walletId?: string;
    };
    if (!body.offerId) {
      return NextResponse.json({ error: "offerId is required" }, { status: 400 });
    }
    const quote = await createDigitalQuote({
      userId: user.id,
      offerId: body.offerId,
      quantity: Number(body.quantity ?? 1),
      fundingWalletId: body.walletId || "primary",
    });
    return NextResponse.json(quote, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create quote" },
      { status: 400 },
    );
  }
}
