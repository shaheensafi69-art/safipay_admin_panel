import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createR2PresignedGetUrl } from "@/lib/r2-signer";

export async function GET(request: NextRequest) {
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const userId = request.nextUrl.searchParams.get("userId");
  if (!userId) return NextResponse.json({ error: "Missing user" }, { status: 400 });
  const { data, error } = await getSupabaseAdmin().from("account_proof_requests").select("*")
    .eq("user_id", userId).order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ requests: (data || []).map((r) => ({
    ...r, viewUrl: r.object_key ? createR2PresignedGetUrl(r.object_key, 300) : null,
  })) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json() as { userId?: string; reference?: string; instructions?: string };
  const reference = body.reference?.trim();
  const instructions = body.instructions?.trim();
  if (!body.userId || !reference || !instructions || reference.length > 200 || instructions.length > 2000)
    return NextResponse.json({ error: "A transaction reference and instructions are required." }, { status: 400 });
  const { data, error } = await getSupabaseAdmin().from("account_proof_requests").insert({
    user_id: body.userId, transaction_reference: reference, instructions,
  }).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ request: data });
}

export async function PATCH(request: NextRequest) {
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json() as { id?: string; status?: string };
  if (!body.id || !["APPROVED", "REJECTED"].includes(body.status || ""))
    return NextResponse.json({ error: "Invalid review" }, { status: 400 });
  const { data, error } = await getSupabaseAdmin().from("account_proof_requests")
    .update({ status: body.status, reviewed_at: new Date().toISOString() })
    .eq("id", body.id).eq("status", "SUBMITTED").select("id").maybeSingle();
  if (error || !data) return NextResponse.json({ error: error?.message || "Request is not awaiting review" }, { status: 400 });
  return NextResponse.json({ ok: true });
}
