import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";

export async function GET(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const q = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const provider = (
      request.nextUrl.searchParams.get("provider") || "ALL"
    ).toUpperCase();

    const [webhooks, auditLogs, profiles] = await Promise.all([
      safeSelect("webhook_events", { orderBy: "created_at", limit: 1000 }),
      safeSelect("audit_logs", { orderBy: "created_at", limit: 1000 }),
      safeSelect("profiles"),
    ]);

    const userEmailMap = new Map<string, string>();
    for (const p of profiles) {
      if (p.id) userEmailMap.set(String(p.id), String(p.email || p.safi_tag || p.id));
    }

    let filteredWebhooks = webhooks;
    if (provider !== "ALL") {
      filteredWebhooks = filteredWebhooks.filter(
        (w) => String(w.provider || "").toUpperCase() === provider
      );
    }
    if (q) {
      filteredWebhooks = filteredWebhooks.filter((w) =>
        JSON.stringify(w).toLowerCase().includes(q)
      );
    }

    let filteredAudits = auditLogs.map((a) => ({
      ...a,
      targetUserLabel: a.user_id ? userEmailMap.get(String(a.user_id)) || String(a.user_id) : "System",
    }));

    if (q) {
      filteredAudits = filteredAudits.filter((a) =>
        JSON.stringify(a).toLowerCase().includes(q)
      );
    }

    return NextResponse.json(
      {
        webhooks: filteredWebhooks,
        auditLogs: filteredAudits,
        summary: {
          totalWebhooks: webhooks.length,
          processedWebhooks: webhooks.filter(
            (w) => String(w.status).toUpperCase() === "PROCESSED"
          ).length,
          failedWebhooks: webhooks.filter(
            (w) => String(w.status).toUpperCase() === "FAILED"
          ).length,
          totalAuditLogs: auditLogs.length,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load webhooks & audit logs";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as { webhookId: string; status: string };
    if (!body.webhookId) {
      return NextResponse.json({ error: "Missing webhookId" }, { status: 400 });
    }
    const supabase = getSupabaseAdmin();
    await supabase
      .from("webhook_events")
      .update({ status: body.status || "PROCESSED" })
      .eq("id", body.webhookId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update webhook";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
