import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { createR2PresignedPutUrl } from "@/lib/r2-signer";

export async function POST(request: NextRequest) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file upload" }, { status: 400 });
    }

    const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "attachment";
    const mime = file.type || "application/octet-stream";
    const key = `support/admin/${admin.id}/${Date.now()}_${cleanName}`;
    const putUrl = createR2PresignedPutUrl(key, 900);

    const bytes = await file.arrayBuffer();
    const upstream = await fetch(putUrl, {
      method: "PUT",
      headers: { "Content-Type": mime },
      body: bytes,
    });

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `R2 upload failed (HTTP ${upstream.status})` },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      key,
      name: file.name,
      mime,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
