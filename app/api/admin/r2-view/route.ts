import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { createR2PresignedGetUrl, extractR2ObjectKey } from "@/lib/r2-signer";

export async function GET(request: NextRequest) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const raw = request.nextUrl.searchParams.get("key") || "";
  if (!raw.trim()) {
    return NextResponse.json({ error: "Missing key parameter" }, { status: 400 });
  }

  try {
    const r2Key = extractR2ObjectKey(raw);
    const targetUrl = r2Key ? createR2PresignedGetUrl(r2Key, 900) : raw;

    const upstream = await fetch(targetUrl, { cache: "no-store" });
    if (!upstream.ok) {
      return NextResponse.json(
        { error: `R2/storage fetch failed (${upstream.status})` },
        { status: upstream.status }
      );
    }

    const contentType =
      upstream.headers.get("content-type") || "application/octet-stream";
    const buffer = await upstream.arrayBuffer();

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=120",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unable to load document";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
