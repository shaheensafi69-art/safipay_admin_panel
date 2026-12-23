import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { syncRestrictionCards } from "@/lib/account-restrictions";

async function reviewer() {
  const admin = await requireAdminSession();
  return admin && (admin.role === "SUPER_ADMIN" || admin.permissions.can_approve_appeals) ? admin : null;
}

export async function GET(request: NextRequest) {
  if (!(await reviewer())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const db = getSupabaseAdmin();
  const status = request.nextUrl.searchParams.get("status") || "PENDING";
  if (!["PENDING", "APPROVED", "REJECTED", "ALL"].includes(status))
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  let query = db.from("account_restriction_appeals").select("*").order("created_at", { ascending: false }).limit(200);
  if (status !== "ALL") query = query.eq("status", status);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: "Unable to load appeals" }, { status: 500 });
  const ids = [...new Set((data || []).map(r => r.user_id))];
  const profiles = ids.length ? await db.from("profiles").select("id,full_name,blacklist_reason,restriction_instructions").in("id", ids) : { data: [], error: null };
  if (profiles.error) return NextResponse.json({ error: "Unable to load customer details" }, { status: 500 });
  const byId = new Map((profiles.data || []).map(p => [p.id, p]));
  const items = await Promise.all((data || []).map(async r => {
    const signed = r.object_key ? await db.storage.from("account-appeal-evidence").createSignedUrl(r.object_key, 300) : null;
    return { ...r, customer: byId.get(r.user_id) || null, evidenceUrl: signed?.data?.signedUrl || null };
  }));
  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: NextRequest) {
  const admin = await reviewer();
  if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await request.json() as { id?: string; status?: string; note?: string };
  const note = body.note?.trim();
  if (!body.id || !["APPROVED", "REJECTED"].includes(body.status || "") || !note || note.length > 2000)
    return NextResponse.json({ error: "A decision and customer response are required." }, { status: 400 });
  const db = getSupabaseAdmin();
  const { data: userId, error } = await db.rpc("review_restriction_appeal", {
    p_id: body.id, p_status: body.status, p_note: note, p_reviewer: admin.id,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  const synced = body.status !== "APPROVED" || await syncRestrictionCards(userId, false, admin);
  return NextResponse.json({ ok: true, warning: synced ? null : "Account restored. Card synchronization needs a retry in Users Directory." });
}
