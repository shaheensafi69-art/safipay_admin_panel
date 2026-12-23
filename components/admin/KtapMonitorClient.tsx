"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Webhook,
} from "lucide-react";
import { formatDateTime, formatUsd, statusPillClasses } from "@/lib/formatters";

type AnyRow = Record<string, unknown>;

interface KtapDashboardData {
  config: {
    baseUrl: string;
    isApiKeyConfigured: boolean;
    keyPrefix: string;
    hasWebhookSecret: boolean;
    configuredWebhookUrl: string | null;
    autoApprove3ds?: boolean;
    source?: string;
  };
  provider: {
    connected: boolean;
    error: string | null;
    me: {
      cards?: { total?: number; active?: number; limit?: number };
      float?: {
        funded_usd?: number;
        spent_usd?: number;
        balance_usd?: number;
        limit_usd?: number | null;
        available_usd?: number;
      };
      key?: { prefix?: string; scopes?: string[]; rate_limit_per_minute?: number };
    } | null;
    webhook: { url?: string; active?: boolean; updated_at?: string } | null;
  };
  cardsSummary: {
    totalIssued: number;
    active: number;
    frozen: number;
    blocked: number;
    closed: number;
    expired: number;
  };
  webhookHealth: {
    lastReceivedAt: string | null;
    totalCount: number;
    processedCount: number;
    failedCount: number;
    unprocessedCount: number;
  };
  topupSummary: {
    total: number;
    pending: number;
    ambiguous: number;
    confirmed: number;
  };
  webhooks: AnyRow[];
  challenges3ds: AnyRow[];
  topupOperations: AnyRow[];
  discrepancies: AnyRow[];
  reconciliationRuns: AnyRow[];
}

export function KtapMonitorClient() {
  const [data, setData] = useState<KtapDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [ktapApiKeyInput, setKtapApiKeyInput] = useState("");
  const [ktapWebhookSecretInput, setKtapWebhookSecretInput] = useState("");
  const [ktapWebhookUrlInput, setKtapWebhookUrlInput] = useState(
    "https://adminpanelmanage.safipay.net/api/ktap/webhook"
  );

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/ktap", { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load KTAP monitor");
    return json as KtapDashboardData;
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await load());
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to load monitor",
      });
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    let active = true;
    void load()
      .then((next) => {
        if (!active) return;
        setData(next);
      })
      .catch((error: unknown) => {
        if (active) setToast({
          ok: false,
          msg: error instanceof Error ? error.message : "Load error",
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [load]);

  const runAction = async (label: string, body: Record<string, unknown>) => {
    setBusyAction(label);
    setToast(null);
    try {
      const res = await fetch("/api/admin/ktap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed");
      setToast({ ok: json.activation !== "webhook_required", msg: json.activation === "webhook_required" ? "Key saved. Register the webhook and store its signing secret before issuing cards." : json.activation === "active" ? "Key verified and webhook activated." : `${label} completed cleanly.` });
      await refresh();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Operation failed",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const meFloat = data?.provider.me?.float;
  const meCards = data?.provider.me?.cards;
  const lastRecon = data?.reconciliationRuns?.[0];

  return (
    <div className="space-y-6 pb-12">
      {toast && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-sm font-semibold ${
            toast.ok
              ? "border-[#249b69]/30 bg-[#eaf8f1] text-[#173c37]"
              : "border-[#dc5656]/30 bg-[#fdf2f2] text-[#9f2c2c]"
          }`}
        >
          <span>{toast.msg}</span>
          <button
            onClick={() => setToast(null)}
            className="text-xs font-bold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Top Action Bar */}
      <div className="clay-surface flex flex-wrap items-center justify-between gap-3 rounded-[24px] p-5">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex h-2.5 w-2.5 rounded-full ${
                data?.provider.connected ? "bg-[#249b69]" : "bg-[#e6a23c]"
              }`}
            />
            <h2 className="text-base font-extrabold text-[#172b28]">
              KTAP Partner v1 Integration Health
            </h2>
          </div>
          <p className="mt-1 text-xs text-[#5c706a]">
            Base: <code>{data?.config.baseUrl ?? "https://virtual.ktap.io/api/partner/v1"}</code>{" "}
            &bull; Key:{" "}
            <code>{data?.config.keyPrefix ?? "NOT_CONFIGURED"}</code>{" "}
            &bull; Webhook Secret:{" "}
            <strong>{data?.config.hasWebhookSecret ? "Configured" : "Pending"}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busyAction !== null}
            onClick={() => setShowKeyForm((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl border border-[#278b78]/40 bg-[#eaf8f1] px-4 py-2 text-xs font-bold text-[#173c37]"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#278b78]" />
            Plug-and-Play API Keys
          </button>
          <button
            disabled={busyAction !== null}
            onClick={() =>
              runAction("Register KTAP Webhook", {
                action: "register_webhook",
                url: ktapWebhookUrlInput,
              })
            }
            className="inline-flex items-center gap-2 rounded-xl border border-[#e8eeeb] bg-white px-4 py-2 text-xs font-bold text-[#173c37] hover:bg-[#f7f9f8] disabled:opacity-50"
          >
            <Webhook className="h-3.5 w-3.5 text-[#278b78]" />
            Register Webhook
          </button>
          <button
            disabled={busyAction !== null}
            onClick={() => runAction("Reconciliation", { action: "reconcile" })}
            className="clay-primary-pill inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            <Activity className="h-3.5 w-3.5" />
            {busyAction === "Reconciliation" ? "Reconciling..." : "Run Reconciliation"}
          </button>
          <button
            disabled={busyAction !== null}
            onClick={() => runAction("Event Backfill", { action: "backfill_events" })}
            className="inline-flex items-center gap-2 rounded-xl border border-[#e8eeeb] bg-white px-4 py-2 text-xs font-bold text-[#173c37] hover:bg-[#f7f9f8] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {busyAction === "Event Backfill" ? "Syncing..." : "Backfill Events"}
          </button>
          <button
            disabled={loading}
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8eeeb] bg-white px-3 py-2 text-xs font-bold text-[#5c706a]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {showKeyForm && (
        <div className="clay-surface rounded-[24px] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#172b28]">
                KTAP Partner v1 Plug-and-Play Key Vault ({data?.config.source ?? "unconfigured"})
              </h3>
              <p className="text-xs text-[#5c706a]">
                Paste your live KTAP API Key when received from KTAP and click Register Webhook to go live immediately without code edits.
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="password"
              autoComplete="off"
              placeholder="Live KTAP API Key"
              value={ktapApiKeyInput}
              onChange={(e) => setKtapApiKeyInput(e.target.value)}
              className="rounded-xl border border-[#d6e2de] bg-white px-3 py-2 text-xs"
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Webhook Signing Secret (whsec_... optional)"
              value={ktapWebhookSecretInput}
              onChange={(e) => setKtapWebhookSecretInput(e.target.value)}
              className="rounded-xl border border-[#d6e2de] bg-white px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Public Webhook URL"
              value={ktapWebhookUrlInput}
              onChange={(e) => setKtapWebhookUrlInput(e.target.value)}
              className="rounded-xl border border-[#d6e2de] bg-white px-3 py-2 text-xs"
            />
            <button
              disabled={busyAction !== null}
              onClick={async () => {
                await runAction("Save KTAP Keys", {
                  action: "save_credentials",
                  ktapApiKey: ktapApiKeyInput,
                  ktapWebhookSecret: ktapWebhookSecretInput,
                  ktapWebhookUrl: ktapWebhookUrlInput,
                });
                setKtapApiKeyInput("");
                setKtapWebhookSecretInput("");
              }}
              className="clay-primary-pill rounded-xl px-4 py-2 text-xs font-bold text-white"
            >
              {busyAction === "Save KTAP Keys" ? "Saving..." : "Save Encrypted KTAP Keys"}
            </button>
          </div>
        </div>
      )}

      {/* KPI Row */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Provider Available Float
            </span>
            <CreditCard className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {meFloat ? formatUsd(Number(meFloat.available_usd ?? 0)) : "—"}
          </p>
          <p className="mt-1 text-xs text-white/80">
            Balance: {meFloat ? formatUsd(Number(meFloat.balance_usd ?? 0)) : "Pending live key"}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
              Webhook Health
            </span>
            <Webhook className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {data?.webhookHealth.processedCount ?? 0} / {data?.webhookHealth.totalCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Failed: {data?.webhookHealth.failedCount ?? 0} &bull; Pending:{" "}
            {data?.webhookHealth.unprocessedCount ?? 0}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              Cards &amp; Allowance
            </span>
            <ShieldCheck className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {data?.cardsSummary.active ?? 0} Active
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Frozen: {data?.cardsSummary.frozen ?? 0} &bull; Blocked:{" "}
            {data?.cardsSummary.blocked ?? 0} &bull; Closed: {data?.cardsSummary.closed ?? 0}
            {meCards?.limit ? ` • Quota ${meCards.total}/${meCards.limit}` : ""}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#dc5656]">
              3DS &amp; Ambiguous Queue
            </span>
            <ShieldAlert className="h-4 w-4 text-[#dc5656]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {data?.challenges3ds.filter((c) => String(c.decision) === "PENDING").length ?? 0} 3DS
            {" • "}
            {data?.topupSummary.ambiguous ?? 0} Amb
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Last Recon:{" "}
            {lastRecon?.created_at
              ? formatDateTime(String(lastRecon.created_at))
              : "Not run yet"}
          </p>
        </div>
      </section>

      {/* Open Discrepancies & Ambiguous Topups */}
      {((data?.discrepancies?.length ?? 0) > 0 || (data?.topupSummary.ambiguous ?? 0) > 0) && (
        <section className="clay-surface rounded-[24px] p-5">
          <div className="mb-3 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#e6a23c]" />
            <h3 className="text-sm font-extrabold text-[#172b28]">
              Reconciliation Flags &amp; Ambiguous Top-Ups
            </h3>
          </div>
          <div className="space-y-2">
            {(data?.topupOperations ?? [])
              .filter((t) => String(t.operation_status) === "AMBIGUOUS")
              .map((op) => (
                <div
                  key={String(op.id)}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e6a23c]/40 bg-[#fff9ee] p-3 text-xs"
                >
                  <div>
                    <p className="font-bold text-[#172b28]">
                      Ambiguous {String(op.direction)} • ${String(op.amount_requested_usd)} • Key:{" "}
                      <code>{String(op.idempotency_key)}</code>
                    </p>
                    <p className="text-[#5c706a]">Card: {String(op.ktap_card_id)}</p>
                  </div>
                  <button
                    onClick={() =>
                      runAction("Retry Ambiguous Top-up", {
                        action: "retry_ambiguous_topup",
                        idempotencyKey: String(op.idempotency_key),
                      })
                    }
                    className="rounded-lg bg-[#173c37] px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Retry Same Key
                  </button>
                </div>
              ))}
            {(data?.discrepancies ?? []).slice(0, 10).map((d) => (
              <div
                key={String(d.id)}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#e8eeeb] bg-white p-3 text-xs"
              >
                <div>
                  <span className="font-bold text-[#173c37]">
                    [{String(d.severity)}] {String(d.discrepancy_type)}
                  </span>
                  <p className="mt-0.5 text-[#5c706a]">{String(d.description)}</p>
                </div>
                <span className={statusPillClasses(d.resolved ? "APPROVED" : "PENDING")}>
                  {d.resolved ? "RESOLVED" : "OPEN"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3D Secure Challenges Queue */}
      <section className="clay-surface rounded-[24px] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#172b28]">
            3-D Secure Challenge Stream
          </h3>
          <span className="text-xs text-[#5c706a]">
            Latest {data?.challenges3ds.length ?? 0} challenges
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e8eeeb] text-[#879a93]">
                <th className="py-2 pr-3">Merchant</th>
                <th className="py-2 pr-3">Amount</th>
                <th className="py-2 pr-3">Card</th>
                <th className="py-2 pr-3">Auto</th>
                <th className="py-2 pr-3">Decision</th>
                <th className="py-2">Time</th>
              </tr>
            </thead>
            <tbody>
              {(data?.challenges3ds ?? []).slice(0, 20).map((c) => (
                <tr key={String(c.id)} className="border-b border-[#f0f4f2]">
                  <td className="py-2.5 pr-3 font-bold text-[#172b28]">
                    {String(c.merchant || "Merchant")}{" "}
                    {c.merchant_country ? `(${String(c.merchant_country)})` : ""}
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-bold">
                    {String(c.amount)} {String(c.currency)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[#5c706a]">
                    {String(c.ktap_card_id).slice(0, 12)}...
                  </td>
                  <td className="py-2.5 pr-3">
                    {c.auto_approved ? "Auto" : "Manual"}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={statusPillClasses(String(c.decision))}>
                      {String(c.decision)}
                    </span>
                  </td>
                  <td className="py-2.5 text-[#5c706a]">
                    {formatDateTime(String(c.occurred_at || c.created_at))}
                  </td>
                </tr>
              ))}
              {(data?.challenges3ds?.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#879a93]">
                    No 3-D Secure challenges recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Durable Webhook Inbox */}
      <section className="clay-surface rounded-[24px] p-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-[#172b28]">
              KTAP Webhook Inbox (HMAC Verified &amp; Deduplicated)
            </h3>
            <p className="text-xs text-[#5c706a]">
              Registered URL:{" "}
              <code>{data?.provider.webhook?.url ?? data?.config.configuredWebhookUrl ?? "Not set"}</code>
            </p>
          </div>
          <CheckCircle2 className="h-4 w-4 text-[#278b78]" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e8eeeb] text-[#879a93]">
                <th className="py-2 pr-3">Event Type</th>
                <th className="py-2 pr-3">Event ID</th>
                <th className="py-2 pr-3">Verification</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Received</th>
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(data?.webhooks ?? []).slice(0, 30).map((w) => (
                <tr key={String(w.id)} className="border-b border-[#f0f4f2]">
                  <td className="py-2.5 pr-3 font-bold text-[#173c37]">
                    {String(w.event_type)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[#5c706a]">
                    {String(w.external_event_id || w.id).slice(0, 18)}
                  </td>
                  <td className="py-2.5 pr-3">
                    {String(w.verification_status || "VERIFIED")}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={statusPillClasses(String(w.processing_status || w.status))}>
                      {String(w.processing_status || w.status)}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-[#5c706a]">
                    {formatDateTime(String(w.received_at || w.created_at))}
                  </td>
                  <td className="py-2.5">
                    <div className="flex gap-1.5">
                      <button
                        onClick={() =>
                          runAction("Reprocess Event", {
                            action: "reprocess_local_event",
                            eventId: String(w.external_event_id),
                          })
                        }
                        className="rounded-lg border border-[#e8eeeb] bg-white px-2 py-1 font-bold text-[#173c37]"
                      >
                        Replay Local
                      </button>
                      {data?.provider.connected && (
                        <button
                          onClick={() =>
                            runAction("KTAP Redeliver", {
                              action: "redeliver_event",
                              eventId: String(w.external_event_id),
                            })
                          }
                          className="rounded-lg border border-[#e8eeeb] bg-white px-2 py-1 font-bold text-[#278b78]"
                        >
                          Redeliver
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {(data?.webhooks?.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#879a93]">
                    No KTAP webhook events received yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
