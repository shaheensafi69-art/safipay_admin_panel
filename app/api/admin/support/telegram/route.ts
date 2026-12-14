import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as {
      chatId: string;
      adminName: string;
      role?: string;
    };
    const chatId = (body.chatId || "").trim();
    const adminName = (body.adminName || "").trim();
    if (!chatId || !adminName) {
      return NextResponse.json(
        { error: "Telegram Chat ID and Admin Name are required." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("telegram_admin_recipients")
      .upsert(
        {
          chat_id: chatId,
          admin_name: adminName,
          role: body.role || "ADMIN",
          is_active: true,
        },
        { onConflict: "chat_id" }
      )
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true, recipient: data });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to add Telegram recipient";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as { id: string; isActive: boolean };
    const supabase = getSupabaseAdmin();
    await supabase
      .from("telegram_admin_recipients")
      .update({ is_active: body.isActive })
      .eq("id", body.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to toggle recipient";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const id = request.nextUrl.searchParams.get("id") || "";
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
    const supabase = getSupabaseAdmin();
    await supabase.from("telegram_admin_recipients").delete().eq("id", id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to delete recipient";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
