import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCommerceAdmin } from "@/lib/digital-commerce/supabase-commerce";

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    if (!rawBody || rawBody.length > 256 * 1024) {
      return NextResponse.json({ error: "Invalid payload size" }, { status: 400 });
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const bodyHash = createHash("sha256").update(rawBody).digest("hex");
    const db = getCommerceAdmin();

    // Persist minimal sanitized summary (never store raw PINs or unverified balance mutations)
    const externalInvoiceId =
      typeof parsed.id === "string"
        ? parsed.id
        : typeof parsed.invoiceId === "string"
        ? parsed.invoiceId
        : null;
    const eventType =
      typeof parsed.status === "string" ? parsed.status : "invoice_update";

    await db.from("digital_webhook_inbox").upsert(
      {
        provider_slug: "bitrefill",
        body_hash: bodyHash,
        event_type: eventType,
        external_invoice_id: externalInvoiceId,
        processing_state: "PENDING",
        sanitized_summary: {
          eventType,
          hasInvoiceId: Boolean(externalInvoiceId),
        },
      },
      { onConflict: "provider_slug,body_hash" },
    );

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook persistence failed" },
      { status: 500 },
    );
  }
}
