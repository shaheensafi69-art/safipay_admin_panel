import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";
import { hashPassword, mapAdminRow, requireAdminSession } from "@/lib/admin-auth";

export async function GET() {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const [admins, telegramRecipients] = await Promise.all([
      safeSelect("admin_staff_accounts", { orderBy: "created_at", ascending: true }),
      safeSelect("telegram_admin_recipients", { orderBy: "created_at", ascending: true }),
    ]);

    return NextResponse.json(
      {
        admins: admins.map((a) => mapAdminRow(a, false)),
        telegramRecipients,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load admin roles";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as {
      fullName: string;
      email: string;
      password: string;
      role: string;
      department?: string;
      permissions?: Record<string, boolean>;
      telegramChatId?: string;
      isActive?: boolean;
    };

    const fullName = (body.fullName || "").trim();
    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";

    if (!fullName || !email || password.length < 8) {
      return NextResponse.json(
        { error: "Full name, valid email, and password (min 8 chars) are required." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const allowedRoles = [
      "SUPER_ADMIN",
      "COMPLIANCE_OFFICER",
      "FINANCE_OPS",
      "SUPPORT_AGENT",
      "AUDITOR",
      "ADMIN",
    ];
    const role = allowedRoles.includes(body.role) ? body.role : "ADMIN";

    const { data, error } = await supabase
      .from("admin_staff_accounts")
      .insert({
        full_name: fullName,
        email,
        password_hash: hashPassword(password),
        role,
        department: (body.department || "Operations").trim(),
        permissions: body.permissions || {},
        telegram_chat_id: body.telegramChatId?.trim() || null,
        is_active: body.isActive ?? true,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    if (body.telegramChatId?.trim()) {
      await supabase.from("telegram_admin_recipients").upsert(
        {
          chat_id: body.telegramChatId.trim(),
          admin_name: fullName,
          role,
          is_active: body.isActive ?? true,
        },
        { onConflict: "chat_id" }
      );
    }

    await supabase.from("audit_logs").insert({
      actor_role: "SUPER_ADMIN",
      action: "ADMIN_STAFF_CREATED",
      resource_type: "admin_staff_accounts",
      resource_id: String(data.id),
      details: { email, role, fullName },
    });

    return NextResponse.json({ ok: true, admin: mapAdminRow(data, false) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create admin account";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as {
      id: string;
      fullName?: string;
      role?: string;
      department?: string;
      permissions?: Record<string, boolean>;
      telegramChatId?: string;
      isActive?: boolean;
      resetPassword?: string;
    };

    if (!body.id) {
      return NextResponse.json({ error: "Missing admin account id" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (body.fullName !== undefined) updates.full_name = body.fullName.trim();
    if (body.role !== undefined) updates.role = body.role;
    if (body.department !== undefined) updates.department = body.department.trim();
    if (body.permissions !== undefined) updates.permissions = body.permissions;
    if (body.telegramChatId !== undefined) {
      updates.telegram_chat_id = body.telegramChatId.trim() || null;
    }
    if (body.isActive !== undefined) updates.is_active = body.isActive;
    if (body.resetPassword && body.resetPassword.length >= 8) {
      updates.password_hash = hashPassword(body.resetPassword);
    }

    const { data, error } = await supabase
      .from("admin_staff_accounts")
      .update(updates)
      .eq("id", body.id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    if (body.telegramChatId?.trim()) {
      await supabase.from("telegram_admin_recipients").upsert(
        {
          chat_id: body.telegramChatId.trim(),
          admin_name: String(data.full_name),
          role: String(data.role),
          is_active: Boolean(data.is_active),
        },
        { onConflict: "chat_id" }
      );
    }

    await supabase.from("audit_logs").insert({
      actor_role: "SUPER_ADMIN",
      action: "ADMIN_STAFF_UPDATED",
      resource_type: "admin_staff_accounts",
      resource_id: body.id,
      details: { role: data.role, isActive: data.is_active },
    });

    return NextResponse.json({ ok: true, admin: mapAdminRow(data, false) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update admin";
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
    if (!id) {
      return NextResponse.json({ error: "Missing id" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: target } = await supabase
      .from("admin_staff_accounts")
      .select("role,email")
      .eq("id", id)
      .maybeSingle();

    if (target?.role === "SUPER_ADMIN") {
      const { count } = await supabase
        .from("admin_staff_accounts")
        .select("*", { count: "exact", head: true })
        .eq("role", "SUPER_ADMIN")
        .eq("is_active", true);
      if ((count ?? 0) <= 1) {
        return NextResponse.json(
          { error: "Cannot delete the last active SUPER_ADMIN account." },
          { status: 400 }
        );
      }
    }

    await supabase.from("admin_staff_accounts").delete().eq("id", id);

    await supabase.from("audit_logs").insert({
      actor_role: "SUPER_ADMIN",
      action: "ADMIN_STAFF_DELETED",
      resource_type: "admin_staff_accounts",
      resource_id: id,
      details: { email: target?.email },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to delete admin";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
