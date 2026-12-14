import { NextRequest, NextResponse } from "next/server";
import { resolveRuntimeKtapConfig } from "@/lib/ktap/client";
import { ingestKtapWebhook } from "@/lib/ktap/webhooks";

export async function POST(request: NextRequest) {
  // Read raw body bytes untouched BEFORE JSON parsing for exact HMAC-SHA256 verification
  const rawBody = await request.text();
  const { webhookSecret } = await resolveRuntimeKtapConfig();

  const result = await ingestKtapWebhook({
    rawBody,
    headers: request.headers,
    webhookSecret,
  });

  if (!result.accepted) {
    return NextResponse.json(
      { error: result.error || "Webhook rejected" },
      { status: result.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      received: true,
      duplicate: result.duplicate,
      eventId: result.eventId,
      eventType: result.eventType,
      processingStatus: result.processingStatus,
    },
    { status: result.status, headers: { "Cache-Control": "no-store" } }
  );
}
