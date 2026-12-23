"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Download,
  Eye,
  ReceiptText,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

interface TxItem {
  id: string;
  sourceTable: string;
  referenceId: string;
  category: string;
  rawType: string;
  title: string;
  amountUsd: number;
  feeUsd: number;
  currency: string;
  status: string;
  createdAt: string;
  metadata: unknown;
  owner: {
    userId: string;
    fullName: string;
    safiTag: string;
    email: string;
    countryCode: string;
    latestIp: string;
    latestDevice: string;
  };
}

interface TransactionsResponse {
  items: TxItem[];
  doubleEntryCount: number;
  summary: {
    totalCount: number;
    totalVolumeUsd: number;
    totalFeesUsd: number;
    completedCount: number;
    declinedOrFailedCount: number;
  };
}

export function TransactionsClient() {
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<TransactionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<TxItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTxs = useCallback(async () => {
    const params = new URLSearchParams();
    if (categoryFilter !== "ALL") params.set("category", categoryFilter);
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/transactions?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load transactions");
    return json as TransactionsResponse;
  }, [categoryFilter, statusFilter, query]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadTxs());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [loadTxs]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadTxs()
        .then((j) => {
          setData(j);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed"))
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadTxs]);

  const exportCsv = () => {
    if (!data?.items.length) return;
    const headers = [
      "Reference",
      "Category",
      "Type",
      "Customer",
      "Email",
      "IP",
      "Amount_USD",
      "Fee_USD",
      "Status",
      "Timestamp",
    ];
    const rows = data.items.map((tx) =>
      [
        tx.referenceId,
        tx.category,
        tx.rawType,
        tx.owner.fullName,
        tx.owner.email,
        tx.owner.latestIp,
        tx.amountUsd.toFixed(2),
        tx.feeUsd.toFixed(2),
        tx.status,
        tx.createdAt,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `safipay_transactions_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 pb-10">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Master Ledger Volume
            </span>
            <ReceiptText className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : formatUsd(data?.summary.totalVolumeUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-white/80">
            {data?.summary.totalCount ?? 0} platform records
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
            Collected Fees
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.totalFeesUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Double-entry rows: {data?.doubleEntryCount ?? 0}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
            Completed Settled
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.completedCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Verified across rails</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c93e3e]">
            Declined / Failed
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.declinedOrFailedCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Risk &amp; retry audit</p>
        </div>
      </section>

      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search reference ID, title, customer, @SafiTag, email, or IP..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {["ALL", "STRIPE", "CARD", "DEPOSIT", "P2P", "VISA_DIRECT", "WITHDRAWAL", "FEE"].map(
            (cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`rounded-xl px-3 py-2 text-[11px] font-extrabold transition ${
                  categoryFilter === cat
                    ? "clay-primary-pill text-white"
                    : "clay-badge text-[#5c706a]"
                }`}
              >
                {cat.replace("_", " ")}
              </button>
            )
          )}

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter transactions by status"
            className="clay-badge rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#172b28] focus:outline-none"
          >
            <option value="ALL">All Status</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="PENDING">PENDING</option>
            <option value="DECLINED">DECLINED</option>
            <option value="FAILED">FAILED</option>
          </select>

          <button
            type="button"
            onClick={exportCsv}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37]"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>

          <button
            type="button"
            onClick={refreshNow}
            disabled={loading}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </section>

      {error && (
        <div className="rounded-2xl border border-[#f5c2c2] bg-[#fdecec] px-4 py-3 text-xs font-bold text-[#c93e3e]">
          {error}
        </div>
      )}

      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.items.length > 0 ? (
          <>
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.items.map((tx) => (
                <div
                  key={`${tx.id}_mob`}
                  onClick={() => setSelected(tx)}
                  className="cursor-pointer space-y-2 p-4 active:bg-[#f6fbf9]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-[#172b28]">
                        {tx.title}
                      </p>
                      <p className="truncate text-[11px] text-[#5c706a]">
                        {countryFlagEmoji(tx.owner.countryCode)}{" "}
                        {tx.owner.fullName} • {tx.category}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(tx.amountUsd)}
                      </p>
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(tx.status)}`}
                      >
                        {tx.status}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10.5px] text-[#879a93]">
                    <span className="truncate">{tx.referenceId}</span>
                    <span>{formatDateTime(tx.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1060px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Description &amp; Reference</th>
                  <th className="px-4 py-3.5">Customer &amp; Telemetry</th>
                  <th className="px-4 py-3.5">Category</th>
                  <th className="px-4 py-3.5 text-right">Amount</th>
                  <th className="px-4 py-3.5 text-right">Fee</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Timestamp</th>
                  <th className="px-5 py-3.5 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.items.map((tx) => (
                  <tr
                    key={tx.id}
                    onClick={() => setSelected(tx)}
                    className="cursor-pointer transition hover:bg-[#f6fbf9]"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-extrabold text-[#172b28]">{tx.title}</p>
                      <p className="font-mono text-[10.5px] text-[#879a93]">
                        {tx.referenceId} • {tx.sourceTable}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-bold text-[#172b28]">
                        {countryFlagEmoji(tx.owner.countryCode)} {tx.owner.fullName}
                      </p>
                      <p className="text-[10.5px] text-[#5c706a]">
                        {tx.owner.email} • IP {tx.owner.latestIp || "—"}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 text-[10px] font-extrabold text-[#173c37]">
                        {tx.category}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-extrabold text-[#172b28]">
                      {formatUsd(tx.amountUsd)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-[#5c706a]">
                      {formatUsd(tx.feeUsd)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                          tx.status
                        )}`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-[11px] text-[#5c706a]">
                      {formatDateTime(tx.createdAt)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(tx);
                        }}
                        className="clay-badge inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-extrabold text-[#173c37]"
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
            <ReceiptText className="mx-auto h-10 w-10 text-[#879a93]" />
            <p className="mt-3 text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading unified platform ledger..."
                : "No transactions matching filter"}
            </p>
          </div>
        )}
      </section>

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close transaction receipt"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 flex h-full w-full max-w-xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-[#172b28]">
                  Ledger Receipt • {formatUsd(selected.amountUsd)}
                </h2>
                <p className="font-mono text-xs text-[#5c706a]">
                  {selected.referenceId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="clay-badge flex h-10 w-10 items-center justify-center rounded-xl text-[#5c706a]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="safi-scroll flex-1 space-y-4 overflow-y-auto p-6 text-xs">
              <div className="clay-surface rounded-[24px] p-5 divide-y divide-[#eef3f1]">
                {[
                  ["Title", selected.title],
                  ["Category / Raw Type", `${selected.category} (${selected.rawType})`],
                  ["Source Table", selected.sourceTable],
                  ["Customer", `${selected.owner.fullName} (${selected.owner.email})`],
                  ["IP & Device", `${selected.owner.latestIp || "—"} • ${selected.owner.latestDevice || "—"}`],
                  ["Amount", formatUsd(selected.amountUsd)],
                  ["Fee", formatUsd(selected.feeUsd)],
                  ["Status", selected.status],
                  ["Timestamp", formatDateTime(selected.createdAt)],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 py-2.5">
                    <span className="font-semibold text-[#879a93]">{k}</span>
                    <span className="text-right font-mono font-bold text-[#172b28] break-all">
                      {v}
                    </span>
                  </div>
                ))}
              </div>

              <div className="clay-surface rounded-[24px] p-5">
                <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-[#173c37]">
                  Raw Metadata Payload
                </h3>
                <pre className="clay-inset overflow-x-auto rounded-2xl p-4 font-mono text-[11px] text-[#172b28]">
                  {JSON.stringify(selected.metadata ?? {}, null, 2)}
                </pre>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
