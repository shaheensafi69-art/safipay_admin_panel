"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  FileSearch,
  RefreshCw,
  Search,
  Webhook,
  X,
} from "lucide-react";
import { formatDateTime, statusPillClasses } from "@/lib/formatters";

type AnyRow = Record<string, unknown>;

interface AuditResponse {
  webhooks: AnyRow[];
  auditLogs: AnyRow[];
  summary: {
    totalWebhooks: number;
    processedWebhooks: number;
    failedWebhooks: number;
    totalAuditLogs: number;
  };
}

function s(v: unknown, fallback = "—"): string {
  return typeof v === "string" && v ? v : v != null ? String(v) : fallback;
}

export function WebhooksAuditClient() {
  const [tab, setTab] = useState<"webhooks" | "audit">("webhooks");
  const [provider, setProvider] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPayload, setSelectedPayload] = useState<{
    title: string;
    json: unknown;
  } | null>(null);

  const loadData = useCallback(async () => {
    const params = new URLSearchParams();
    if (provider !== "ALL") params.set("provider", provider);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/audit?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load webhooks");
    return json as AuditResponse;
  }, [provider, query]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadData());
    } finally {
      setLoading(false);
    }
  }, [loadData]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData()
        .then((j) => setData(j))
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadData]);

  const markProcessed = async (webhookId: string) => {
    await fetch("/api/admin/audit", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ webhookId, status: "PROCESSED" }),
    });
    await refreshNow();
  };

  return (
    <div className="space-y-5 pb-10">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Total Webhooks
            </span>
            <Webhook className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : data?.summary.totalWebhooks ?? 0}
          </p>
          <p className="mt-1 text-xs text-white/80">Ktap, Crypto &amp; KYC events</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
            Processed Cleanly
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.processedWebhooks ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">HMAC verified &amp; settled</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c93e3e]">
            Failed / Retry Queue
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.failedWebhooks ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Requires inspection</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              Admin Audit Trail
            </span>
            <FileSearch className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.totalAuditLogs ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Immutable operator logs</p>
        </div>
      </section>

      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab("webhooks")}
            className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              tab === "webhooks"
                ? "clay-primary-pill text-white"
                : "clay-badge text-[#5c706a]"
            }`}
          >
            Provider Webhooks ({data?.webhooks.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTab("audit")}
            className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              tab === "audit"
                ? "clay-primary-pill text-white"
                : "clay-badge text-[#5c706a]"
            }`}
          >
            Admin Audit Logs ({data?.auditLogs.length ?? 0})
          </button>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          <div className="clay-inset flex min-w-[220px] flex-1 items-center gap-2 rounded-2xl px-3.5 py-2 lg:max-w-sm">
            <Search className="h-4 w-4 text-[#879a93]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search event type, action, payload, ID..."
              className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none"
            />
          </div>

          {tab === "webhooks" && (
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              aria-label="Filter webhook provider"
              className="clay-badge rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#172b28]"
            >
              <option value="ALL">All Providers</option>
              <option value="KTAP">KTAP</option>
              <option value="CRYPTO">CRYPTO</option>
              <option value="KYC">KYC</option>
            </select>
          )}

          <button
            type="button"
            onClick={refreshNow}
            disabled={loading}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[11px] font-extrabold text-[#173c37]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </section>

      {tab === "webhooks" ? (
        <section className="clay-surface overflow-hidden rounded-[26px]">
          {data && data.webhooks.length > 0 ? (
            <>
              <div className="divide-y divide-[#eef3f1] md:hidden">
                {data.webhooks.map((w) => (
                  <div
                    key={`${s(w.id)}_mob`}
                    onClick={() =>
                      setSelectedPayload({
                        title: `${s(w.provider)} • ${s(w.event_type)}`,
                        json: w.payload,
                      })
                    }
                    className="cursor-pointer space-y-2 p-4 active:bg-[#f6fbf9]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="rounded bg-[#eaf3f0] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#173c37]">
                          {s(w.provider, "KTAP")}
                        </span>
                        <p className="mt-1 truncate font-mono text-xs font-bold text-[#172b28]">
                          {s(w.event_type)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(s(w.status, "PROCESSED"))}`}
                      >
                        {s(w.status, "PROCESSED")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-[#5c706a]">
                      <span className="max-w-[180px] truncate font-mono">
                        {s(w.external_event_id)}
                      </span>
                      <span>{formatDateTime(s(w.created_at, ""))}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                  <tr>
                    <th className="px-5 py-3.5">Provider</th>
                    <th className="px-4 py-3.5">Event Type</th>
                    <th className="px-4 py-3.5">External Event ID</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-4 py-3.5">Received At</th>
                    <th className="px-5 py-3.5 text-right">Payload</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f1]">
                  {data.webhooks.map((w) => (
                    <tr key={s(w.id)} className="hover:bg-[#f6fbf9]">
                      <td className="px-5 py-3.5">
                        <span className="rounded-lg bg-[#eaf3f0] px-2.5 py-1 font-mono text-[11px] font-extrabold text-[#173c37]">
                          {s(w.provider, "KTAP")}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono font-bold text-[#172b28]">
                        {s(w.event_type)}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[#5c706a]">
                        {s(w.external_event_id)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                            s(w.status, "PROCESSED")
                          )}`}
                        >
                          {s(w.status, "PROCESSED")}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-[#5c706a]">
                        {formatDateTime(s(w.created_at, ""))}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-2">
                        {s(w.status) === "FAILED" && (
                          <button
                            type="button"
                            onClick={() => markProcessed(s(w.id))}
                            className="clay-badge inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-bold text-[#1c8559]"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedPayload({
                              title: `${s(w.provider)} • ${s(w.event_type)}`,
                              json: w.payload,
                            })
                          }
                          className="clay-badge inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-bold text-[#173c37]"
                        >
                          <Eye className="h-3.5 w-3.5" /> JSON
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          ) : (
            <div className="p-12 text-center">
              <Webhook className="mx-auto h-10 w-10 text-[#879a93]" />
              <p className="mt-3 text-sm font-bold text-[#172b28]">
                {loading
                  ? "Loading webhook stream..."
                  : "No webhook events received yet"}
              </p>
              <p className="mt-1 text-xs text-[#879a93]">
                Real-time Ktap authorizations, settlements, declines, and crypto
                confirmations will appear here as soon as events arrive.
              </p>
            </div>
          )}
        </section>
      ) : (
        <section className="clay-surface overflow-hidden rounded-[26px]">
          {data && data.auditLogs.length > 0 ? (
            <>
              <div className="divide-y divide-[#eef3f1] md:hidden">
                {data.auditLogs.map((a) => (
                  <div
                    key={`${s(a.id)}_mob`}
                    onClick={() =>
                      setSelectedPayload({
                        title: `Audit • ${s(a.action)}`,
                        json: a.details,
                      })
                    }
                    className="cursor-pointer space-y-1.5 p-4 active:bg-[#f6fbf9]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate font-mono text-xs font-extrabold text-[#173c37]">
                        {s(a.action)}
                      </p>
                      <span className="shrink-0 rounded bg-[#eaf3f0] px-2 py-0.5 text-[9.5px] font-extrabold text-[#278b78]">
                        {s(a.actor_role, "ADMIN")}
                      </span>
                    </div>
                    <p className="truncate text-[11px] font-semibold text-[#172b28]">
                      {s(a.resource_type)} • {s(a.targetUserLabel)}
                    </p>
                    <p className="text-[10px] text-[#879a93]">
                      {formatDateTime(s(a.created_at, ""))}
                    </p>
                  </div>
                ))}
              </div>

              <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                  <tr>
                    <th className="px-5 py-3.5">Action</th>
                    <th className="px-4 py-3.5">Actor Role</th>
                    <th className="px-4 py-3.5">Resource</th>
                    <th className="px-4 py-3.5">Target User</th>
                    <th className="px-4 py-3.5">Timestamp</th>
                    <th className="px-5 py-3.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f1]">
                  {data.auditLogs.map((a) => (
                    <tr key={s(a.id)} className="hover:bg-[#f6fbf9]">
                      <td className="px-5 py-3.5 font-mono font-extrabold text-[#173c37]">
                        {s(a.action)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 text-[10px] font-extrabold text-[#278b78]">
                          {s(a.actor_role, "ADMIN")}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[#5c706a]">
                        {s(a.resource_type)}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-[#172b28]">
                        {s(a.targetUserLabel)}
                      </td>
                      <td className="px-4 py-3.5 text-[#5c706a]">
                        {formatDateTime(s(a.created_at, ""))}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedPayload({
                              title: `Audit • ${s(a.action)}`,
                              json: a.details,
                            })
                          }
                          className="clay-badge inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-bold text-[#173c37]"
                        >
                          <Eye className="h-3.5 w-3.5" /> Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          ) : (
            <div className="p-12 text-center text-sm font-bold text-[#5c706a]">
              {loading ? "Loading audit trail..." : "No admin audit logs recorded yet"}
            </div>
          )}
        </section>
      )}

      {selectedPayload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            onClick={() => setSelectedPayload(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />
          <div className="clay-surface relative z-10 max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-[28px] p-6">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#172b28]">
                {selectedPayload.title}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedPayload(null)}
                className="clay-badge flex h-9 w-9 items-center justify-center rounded-xl"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="clay-inset overflow-x-auto rounded-2xl p-4 font-mono text-xs text-[#172b28]">
              {JSON.stringify(selectedPayload.json ?? {}, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
