import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  createSessionToken,
  getActiveAdminFromCookie,
  hashPassword,
  mapAdminRow,
  verifyPassword,
} from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET() {
  const account = await getActiveAdminFromCookie();
  return NextResponse.json(
    { account },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action?: "LOGIN" | "LOGOUT" | "SWITCH";
      email?: string;
      password?: string;
      adminId?: string;
    };

    if (body.action === "LOGOUT") {
      const res = NextResponse.json({ ok: true });
      res.cookies.delete(ADMIN_SESSION_COOKIE);
      return res;
    }

    const supabase = getSupabaseAdmin();
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "127.0.0.1";

    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";

    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    const { data: adminRow } = await supabase
      .from("admin_staff_accounts")
      .select("*")
      .ilike("email", email)
      .maybeSingle();

    if (!adminRow || !adminRow.is_active) {
      return NextResponse.json(
        { error: "Invalid credentials or deactivated admin account." },
        { status: 401 }
      );
    }

    if (!verifyPassword(password, String(adminRow.password_hash || ""))) {
      return NextResponse.json(
        { error: "Incorrect admin password." },
        { status: 401 }
      );
    }

    const now = new Date().toISOString();
    await supabase
      .from("admin_staff_accounts")
      .update({ last_login_at: now, last_login_ip: ip, updated_at: now })
      .eq("id", adminRow.id);

    await supabase.from("audit_logs").insert({
      actor_role: String(adminRow.role),
      action: "ADMIN_ACCOUNT_LOGIN",
      resource_type: "admin_staff_accounts",
      resource_id: String(adminRow.id),
      ip_address: ip,
      details: { email: adminRow.email, fullName: adminRow.full_name },
    });

    const token = createSessionToken(String(adminRow.id), String(adminRow.email));
    const res = NextResponse.json({
      ok: true,
      account: mapAdminRow({ ...adminRow, last_login_at: now, last_login_ip: ip }, true),
    });
    res.cookies.set(ADMIN_SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 7 * 24 * 60 * 60,
    });
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Authentication failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const active = await getActiveAdminFromCookie();
    if (!active) {
      return NextResponse.json({ error: "No active admin account found" }, { status: 404 });
    }

    const body = (await request.json()) as {
      fullName?: string;
      department?: string;
      telegramChatId?: string;
      currentPassword?: string;
      newPassword?: string;
    };

    const supabase = getSupabaseAdmin();
    const { data: currentRow } = await supabase
      .from("admin_staff_accounts")
      .select("*")
      .eq("id", active.id)
      .single();

    if (!currentRow) {
      return NextResponse.json({ error: "Admin record missing" }, { status: 404 });
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (body.fullName?.trim()) updates.full_name = body.fullName.trim();
    if (body.department?.trim()) updates.department = body.department.trim();
    if (body.telegramChatId !== undefined) {
      updates.telegram_chat_id = body.telegramChatId.trim() || null;
      if (body.telegramChatId.trim()) {
        await supabase.from("telegram_admin_recipients").upsert(
          {
            chat_id: body.telegramChatId.trim(),
            admin_name: (body.fullName || active.fullName).trim(),
            role: active.role,
            is_active: true,
          },
          { onConflict: "chat_id" }
        );
      }
    }

    if (body.newPassword) {
      if (body.newPassword.length < 8) {
        return NextResponse.json(
          { error: "New password must be at least 8 characters." },
          { status: 400 }
        );
      }
      if (body.currentPassword && !verifyPassword(body.currentPassword, String(currentRow.password_hash || ""))) {
        return NextResponse.json(
          { error: "Current password does not match." },
          { status: 401 }
        );
      }
      updates.password_hash = hashPassword(body.newPassword);
    }

    const { data: updated, error } = await supabase
      .from("admin_staff_accounts")
      .update(updates)
      .eq("id", active.id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    await supabase.from("audit_logs").insert({
      actor_role: active.role,
      action: "ADMIN_SELF_UPDATED",
      resource_type: "admin_staff_accounts",
      resource_id: active.id,
      details: { updatedFields: Object.keys(updates) },
    });

    return NextResponse.json({
      ok: true,
      account: mapAdminRow(updated, active.isSignedInSession),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update admin account";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
