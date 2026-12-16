import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";
import { KtapPartnerClient, KTAP_OFFICIAL_BASE_URL, resolveRuntimeKtapConfig } from "@/lib/ktap/client";
import { encryptVaultCredential } from "@/lib/tatum/security";
import { ktapErrorToNextResponse, topupCardSafely } from "@/lib/ktap/cards";
import { runKtapReconciliation } from "@/lib/ktap/ledger";
import { backfillAndRecoverEvents, processVerifiedKtapEvent } from "@/lib/ktap/webhooks";

export async function GET() {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const env = await resolveRuntimeKtapConfig();
    const client = new KtapPartnerClient({ baseUrl: env.baseUrl, apiKey: env.apiKey });
    const supabase = getSupabaseAdmin();

    const [
      virtualCards,
      cards,
      webhooks,
      challenges,
      topups,
      discrepancies,
      reconRuns,
      registrations,
    ] = await Promise.all([
      safeSelect("virtual_cards", { orderBy: "issued_at" }),
      safeSelect("cards", { orderBy: "created_at" }),
      safeSelect("webhook_events", { orderBy: "received_at", limit: 250 }),
      safeSelect("card_3ds_challenges", { orderBy: "created_at", limit: 100 }),
      safeSelect("card_topup_operations", { orderBy: "created_at", limit: 150 }),
      safeSelect("ktap_discrepancies", { orderBy: "created_at", limit: 100 }),
      safeSelect("ktap_reconciliation_runs", { orderBy: "created_at", limit: 20 }),
      safeSelect("ktap_webhook_registrations", { orderBy: "last_registered_at", limit: 5 }),
    ]);

    let providerMe = null;
    let providerWebhook = null;
    let providerFees = null;
    let providerStatusError: string | null = null;

    if (client.isConfigured()) {
      const [meRes, whRes, feesRes] = await Promise.allSettled([
        client.getMe(),
        client.getWebhookRegistration(),
        client.getFees(),
      ]);
      if (meRes.status === "fulfilled") providerMe = meRes.value;
      else providerStatusError = meRes.reason instanceof Error ? meRes.reason.message : "Failed GET /me";

      if (whRes.status === "fulfilled") providerWebhook = whRes.value.webhook;
      if (feesRes.status === "fulfilled") providerFees = feesRes.value;
    }

    const mergedCards = [...virtualCards, ...cards];
    const countByStatus = (target: string) =>
      mergedCards.filter((c) => String(c.status || "").toUpperCase() === target).length;

    const ktapWebhooks = webhooks.filter(
      (w) => String(w.provider || "").toUpperCase() === "KTAP"
    );

    const lastWebhookAt =
      ktapWebhooks[0]?.received_at ||
      ktapWebhooks[0]?.created_at ||
      registrations[0]?.last_event_received_at ||
      null;

    // Mask webhook secret presence without ever returning secret string
    const configSummary = {
      baseUrl: env.baseUrl,
      isApiKeyConfigured: env.isConfigured,
      keyPrefix: env.keyPrefix,
      hasWebhookSecret: Boolean(env.webhookSecret && !env.webhookSecret.startsWith("PENDING_")),
      configuredWebhookUrl: env.webhookUrl || null,
      autoApprove3ds: env.autoApprove3ds,
      source: env.source,
    };

    const { data: legacyAuditErrors } = await supabase
      .from("compliance_events")
      .select("*")
      .in("event_type", ["KTAP_CARD_BLOCKED", "KTAP_FLOAT_LOW"])
      .order("created_at", { ascending: false })
      .limit(20);

    return NextResponse.json(
      {
        config: configSummary,
        provider: {
          connected: Boolean(providerMe),
          error: providerStatusError,
          me: providerMe,
          webhook: providerWebhook,
          fees: providerFees,
        },
        cardsSummary: {
          totalIssued: mergedCards.length,
          active: countByStatus("ACTIVE"),
          frozen: countByStatus("FROZEN"),
          blocked: countByStatus("BLOCKED"),
          closed: countByStatus("CLOSED") + countByStatus("DELETED"),
          expired: countByStatus("EXPIRED"),
        },
        webhookHealth: {
          lastReceivedAt: lastWebhookAt,
          totalCount: ktapWebhooks.length,
          processedCount: ktapWebhooks.filter(
            (w) => String(w.processing_status || w.status).toUpperCase() === "PROCESSED"
          ).length,
          failedCount: ktapWebhooks.filter(
            (w) => String(w.processing_status || w.status).toUpperCase() === "FAILED"
          ).length,
          unprocessedCount: ktapWebhooks.filter(
            (w) => String(w.processing_status || w.status).toUpperCase() === "PENDING"
          ).length,
        },
        topupSummary: {
          total: topups.length,
          pending: topups.filter((t) => String(t.operation_status) === "PENDING").length,
          ambiguous: topups.filter((t) => String(t.operation_status) === "AMBIGUOUS").length,
          confirmed: topups.filter((t) => String(t.operation_status) === "CONFIRMED").length,
        },
        webhooks: ktapWebhooks.slice(0, 100),
        challenges3ds: challenges,
        topupOperations: topups,
        discrepancies,
        reconciliationRuns: reconRuns,
        complianceAlerts: legacyAuditErrors ?? [],
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const activeAdmin = await requireAdminSession();
    if (!activeAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || "");
    const envCfg = await resolveRuntimeKtapConfig();
    const client = new KtapPartnerClient({ baseUrl: envCfg.baseUrl, apiKey: envCfg.apiKey });
    const supabase = getSupabaseAdmin();

    if (action === "save_credentials") {
      const updatePayload: Record<string, unknown> = {
        id: "tatum_default",
        updated_by: activeAdmin.email,
        updated_at: new Date().toISOString(),
      };
      const newKey = typeof body.ktapApiKey === "string" ? body.ktapApiKey.trim() : "";
      if (typeof body.ktapBaseUrl === "string" && body.ktapBaseUrl.trim() &&
          body.ktapBaseUrl.trim().replace(/\/+$/, "") !== KTAP_OFFICIAL_BASE_URL) {
        return NextResponse.json({ error: "Unsupported KTAP API base URL." }, { status: 400 });
      }
      if (newKey) {
        if (newKey.startsWith("PENDING_") || newKey.startsWith("REPLACE_")) {
          return NextResponse.json({ error: "A real KTAP API key is required." }, { status: 400 });
        }
        const candidate = new KtapPartnerClient({ baseUrl: KTAP_OFFICIAL_BASE_URL, apiKey: newKey });
        await candidate.getMe();
        updatePayload.encrypted_ktap_api_key = encryptVaultCredential(newKey);
        updatePayload.ktap_base_url = KTAP_OFFICIAL_BASE_URL;
        if (!(typeof body.ktapWebhookSecret === "string" && body.ktapWebhookSecret.trim())) {
          updatePayload.encrypted_ktap_webhook_secret = null;
        }
      }
      if (typeof body.ktapWebhookSecret === "string" && body.ktapWebhookSecret.trim()) {
        updatePayload.encrypted_ktap_webhook_secret = encryptVaultCredential(
          body.ktapWebhookSecret.trim()
        );
      }
      if (typeof body.ktapBaseUrl === "string" && body.ktapBaseUrl.trim()) {
        updatePayload.ktap_base_url = body.ktapBaseUrl.trim().replace(/\/+$/, "");
      }
      if (typeof body.ktapWebhookUrl === "string" && body.ktapWebhookUrl.trim()) {
        updatePayload.ktap_webhook_url = body.ktapWebhookUrl.trim();
      }
      if (typeof body.autoApprove3ds === "boolean") {
        updatePayload.ktap_auto_approve_3ds = body.autoApprove3ds;
      }

      const { error: credErr } = await supabase
        .from("wallet_provider_credentials")
        .upsert(updatePayload, { onConflict: "id" });
      if (credErr) throw new Error(credErr.message);

      let activation: "unchanged" | "active" | "webhook_required" = "unchanged";
      if (newKey && !updatePayload.encrypted_ktap_webhook_secret) {
        const candidate = new KtapPartnerClient({ baseUrl: KTAP_OFFICIAL_BASE_URL, apiKey: newKey });
        const target = "https://adminpanelmanage.safipay.net/api/ktap/webhook";
        try {
          const existing = await candidate.getWebhookRegistration();
          if (!existing.webhook?.url || existing.webhook.url === target) {
            const registered = await candidate.registerWebhook(target, Boolean(existing.webhook?.url));
            if (registered.secret) {
              const { error } = await supabase.from("wallet_provider_credentials").update({
                encrypted_ktap_webhook_secret: encryptVaultCredential(registered.secret),
                ktap_webhook_url: target,
              }).eq("id", "tatum_default");
              if (error) throw new Error("Could not store webhook signing secret.");
              activation = "active";
            } else activation = "webhook_required";
          } else activation = "webhook_required";
        } catch {
          activation = "webhook_required";
        }
      }
      return NextResponse.json(
        { ok: true, saved: true, activation },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (action === "reconcile") {
      const result = await runKtapReconciliation(client);
      return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "backfill_events") {
      const res = await backfillAndRecoverEvents(client, {
        type: body.type ? String(body.type) : undefined,
        since: body.since ? String(body.since) : undefined,
      });
      return NextResponse.json(res, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "redeliver_event") {
      const eventId = String(body.eventId || "").trim();
      if (!eventId) {
        return NextResponse.json({ error: "eventId is required" }, { status: 400 });
      }
      const res = await client.redeliverEvent(eventId);
      return NextResponse.json(res, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "reprocess_local_event") {
      const eventId = String(body.eventId || "").trim();
      if (!eventId) {
        return NextResponse.json({ error: "eventId is required" }, { status: 400 });
      }
      const { data: ev } = await supabase
        .from("webhook_events")
        .select("*")
        .eq("external_event_id", eventId)
        .maybeSingle();
      if (!ev) {
        return NextResponse.json({ error: "Event not found" }, { status: 404 });
      }
      await processVerifiedKtapEvent(ev.payload);
      await supabase
        .from("webhook_events")
        .update({
          status: "PROCESSED",
          processing_status: "PROCESSED",
          processed_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", ev.id);
      return NextResponse.json({ ok: true, eventId });
    }

    if (action === "register_webhook") {
      const url = String(body.url || envCfg.webhookUrl || "").trim();
      const rotate = Boolean(body.rotate);
      if (!url.startsWith("https://")) {
        return NextResponse.json({ error: "Absolute HTTPS URL is required" }, { status: 400 });
      }
      const registered = await client.registerWebhook(url, rotate);
      await supabase.from("ktap_webhook_registrations").insert({
        webhook_url: registered.webhook.url,
        active: true,
        last_registered_at: new Date().toISOString(),
      });
      // Automatically persist rotated/new signing secret into encrypted vault
      if (registered.secret) {
        await supabase.from("wallet_provider_credentials").upsert(
          {
            id: "tatum_default",
            encrypted_ktap_webhook_secret: encryptVaultCredential(registered.secret),
            ktap_webhook_url: registered.webhook.url,
            updated_by: activeAdmin.email,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" }
        );
      }
      // Never return secret in response logs; only report whether a new secret was stored
      return NextResponse.json(
        {
          webhookUrl: registered.webhook.url,
          secretIssued: Boolean(registered.secret),
          note: registered.secret
            ? "Webhook registered and signing secret securely stored in encrypted vault."
            : registered.note || "Webhook verified cleanly.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (action === "retry_ambiguous_topup") {
      const idempotencyKey = String(body.idempotencyKey || "").trim();
      if (!idempotencyKey) {
        return NextResponse.json({ error: "idempotencyKey is required" }, { status: 400 });
      }
      const { data: op } = await supabase
        .from("card_topup_operations")
        .select("*")
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (!op) {
        return NextResponse.json({ error: "Top-up operation not found" }, { status: 404 });
      }
      const res = await topupCardSafely(
        {
          cardIdOrKtapId: String(op.ktap_card_id),
          userId: String(op.user_id),
          amountUsd: Number(op.amount_requested_usd),
          idempotencyKey,
        },
        { type: "ADMIN", admin: activeAdmin },
        client
      );
      return NextResponse.json(res, { headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return ktapErrorToNextResponse(err);
  }
}
