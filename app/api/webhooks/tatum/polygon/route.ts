import { NextRequest, NextResponse } from "next/server";
import { ingestTatumWebhook } from "@/lib/tatum/webhooks";

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const payloadHashHeader = request.headers.get("x-payload-hash");

  const result = await ingestTatumWebhook({
    routeNetwork: "POLYGON",
    rawBody,
    payloadHashHeader,
  });

  if (!result.accepted) {
    return NextResponse.json(
      { error: result.error || "Webhook rejected" },
      { status: result.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { received: true, duplicate: result.duplicate, dedupId: result.dedupId },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
