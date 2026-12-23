"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Eye,
  Landmark,
  RefreshCw,
  Search,
  Send,
  X,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

interface TransferParty {
  userId: string;
  fullName: string;
  safiTag: string;
  email: string;
  phone: string;
  countryCode: string;
  latestIp: string;
  latestDevice: string;
}

interface TransferItem {
  id: string;
  rail:
    | "P2P"
    | "CRYPTO_WITHDRAWAL"
    | "VISA_DIRECT"
    | "REMITTANCES"
    | "PAYMENT_REQUESTS";
  reference: string;
  direction: string;
  amountUsd: number;
  feeUsd: number;
  currency: string;
  status: string;
  note: string;
  createdAt: string;
  sender: TransferParty;
  recipient: TransferParty;
  extra?: Record<string, unknown>;
}

interface TransfersResponse {
  items: TransferItem[];
  summary: {
    totalCount: number;
    totalVolumeUsd: number;
    totalFeesUsd: number;
    p2pVolumeUsd: number;
    visaDirectVolumeUsd: number;
    remittanceVolumeUsd: number;
  };
}

export function TransfersClient() {
  const [rail, setRail] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<TransfersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<TransferItem | null>(null);
  const [txHashInput, setTxHashInput] = useState("");
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTransfers = useCallback(async () => {
    const params = new URLSearchParams();
    if (rail !== "ALL") params.set("rail", rail);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/transfers?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load transfers");
    return json as TransfersResponse;
  }, [rail, query]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadTransfers());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [loadTransfers]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadTransfers()
        .then((j) => {
          setData(j);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"))
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadTransfers]);

  const handleResolveCrypto = async (
    decision: "COMPLETED" | "FAILED" | "CANCELLED"
  ) => {
    const withdrawalId = String(selected?.extra?.withdrawalId || "");
    if (!withdrawalId) return;
    setResolving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/transfers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          withdrawalId,
          decision,
          txHash: txHashInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Update failed");
      setTxHashInput("");
      setSelected(null);
      await refreshNow();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Resolution failed");
    } finally {
      setResolving(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Total Transfer Volume
            </span>
            <ArrowLeftRight className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : formatUsd(data?.summary.totalVolumeUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-white/80">
            {data?.summary.totalCount ?? 0} total transfer records
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              Internal P2P Volume
            </span>
            <Send className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.p2pVolumeUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Instant SafiTag transfers</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
              Visa Direct Volume
            </span>
            <Landmark className="h-4 w-4 text-[#1c8559]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.visaDirectVolumeUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Fees: {formatUsd(data?.summary.totalFeesUsd ?? 0)}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
            Remittances &amp; Payouts
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.remittanceVolumeUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Cross-border payouts</p>
        </div>
      </section>

      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sender, recipient, @SafiTag, email, reference code, or note..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[
            "ALL",
            "P2P",
            "CRYPTO_WITHDRAWAL",
            "VISA_DIRECT",
            "REMITTANCES",
            "PAYMENT_REQUESTS",
          ].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRail(r)}
              className={`rounded-xl px-3 py-2 text-[11px] font-extrabold transition ${
                rail === r
                  ? "clay-primary-pill text-white"
                  : "clay-badge text-[#5c706a] hover:text-[#172b28]"
              }`}
            >
              {r.replace("_", " ")}
            </button>
          ))}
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
              {data.items.map((item) => (
                <div
                  key={`${item.id}_mob`}
                  onClick={() => setSelected(item)}
                  className="cursor-pointer space-y-2 p-4 active:bg-[#f6fbf9]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="rounded bg-[#eaf3f0] px-2 py-0.5 text-[10px] font-extrabold text-[#173c37]">
                        {item.rail}
                      </span>
                      <p className="mt-1 truncate text-xs font-extrabold text-[#172b28]">
                        {countryFlagEmoji(item.sender.countryCode)}{" "}
                        {item.sender.fullName} →{" "}
                        {countryFlagEmoji(item.recipient.countryCode)}{" "}
                        {item.recipient.fullName}
                      </p>
                      <p className="truncate font-mono text-[10.5px] text-[#879a93]">
                        {item.reference}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(item.amountUsd)}
                      </p>
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(item.status)}`}
                      >
                        {item.status}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] text-[#5c706a]">
                    <span>Fee: {formatUsd(item.feeUsd)}</span>
                    <span>{formatDateTime(item.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1060px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Rail &amp; Reference</th>
                  <th className="px-4 py-3.5">Sender (From)</th>
                  <th className="px-4 py-3.5">Recipient (To)</th>
                  <th className="px-4 py-3.5 text-right">Amount / Fee</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Date</th>
                  <th className="px-5 py-3.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setSelected(item)}
                    className="cursor-pointer transition hover:bg-[#f6fbf9]"
                  >
                    <td className="px-5 py-3.5">
                      <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 text-[10px] font-extrabold text-[#173c37]">
                        {item.rail}
                      </span>
                      <p className="mt-1 font-mono text-[11px] font-bold text-[#172b28]">
                        {item.reference}
                      </p>
                      <p className="max-w-[180px] truncate text-[10.5px] text-[#879a93]">
                        {item.note || item.direction}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="font-extrabold text-[#172b28]">
                        {countryFlagEmoji(item.sender.countryCode)} {item.sender.fullName}
                      </p>
                      <p className="text-[11px] text-[#5c706a]">
                        {item.sender.safiTag ? `@${item.sender.safiTag} • ` : ""}
                        {item.sender.email}
                      </p>
                      <p className="font-mono text-[10px] text-[#879a93]">
                        IP: {item.sender.latestIp || "—"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="font-extrabold text-[#172b28]">
                        {countryFlagEmoji(item.recipient.countryCode)}{" "}
                        {item.recipient.fullName}
                      </p>
                      <p className="text-[11px] text-[#5c706a]">
                        {item.recipient.safiTag ? `@${item.recipient.safiTag} • ` : ""}
                        {item.recipient.email || item.recipient.phone || "External"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5 text-right font-mono">
                      <p className="font-extrabold text-[#172b28]">
                        {formatUsd(item.amountUsd)}
                      </p>
                      <p className="text-[10.5px] text-[#5c706a]">
                        Fee: {formatUsd(item.feeUsd)}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                          item.status
                        )}`}
                      >
                        {item.status}
                      </span>
                    </td>

                    <td className="px-4 py-3.5 text-[11px] text-[#5c706a]">
                      {formatDateTime(item.createdAt)}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(item);
                        }}
                        className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37]"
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
          <div className="p-12 text-center">
            <ArrowLeftRight className="mx-auto h-10 w-10 text-[#879a93]" />
            <p className="mt-3 text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading P2P, Visa Direct, Remittance & Request transfers..."
                : "No transfers recorded yet"}
            </p>
          </div>
        )}
      </section>

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close transfer drawer"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-[#172b28]">
                  {selected.rail} Transfer • {formatUsd(selected.amountUsd)}
                </h2>
                <p className="font-mono text-xs text-[#5c706a]">
                  Ref: {selected.reference}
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
              <div className="clay-surface grid gap-3 rounded-[24px] p-5 sm:grid-cols-2">
                <div className="clay-inset rounded-2xl p-4">
                  <p className="text-[10px] font-extrabold uppercase text-[#879a93]">
                    Sender Profile
                  </p>
                  <p className="mt-1 text-sm font-extrabold text-[#172b28]">
                    {selected.sender.fullName}
                  </p>
                  <p className="text-[#278b78] font-mono font-bold">
                    {selected.sender.safiTag ? `@${selected.sender.safiTag}` : "—"}
                  </p>
                  <p className="mt-1 text-[#5c706a]">{selected.sender.email || "—"}</p>
                  <p className="font-mono text-[10.5px] text-[#879a93]">
                    IP: {selected.sender.latestIp || "—"} •{" "}
                    {selected.sender.latestDevice || "—"}
                  </p>
                </div>

                <div className="clay-inset rounded-2xl p-4">
                  <p className="flex items-center gap-1 text-[10px] font-extrabold uppercase text-[#1c8559]">
                    <ArrowRight className="h-3 w-3" /> Recipient Profile
                  </p>
                  <p className="mt-1 text-sm font-extrabold text-[#172b28]">
                    {selected.recipient.fullName}
                  </p>
                  <p className="text-[#278b78] font-mono font-bold">
                    {selected.recipient.safiTag
                      ? `@${selected.recipient.safiTag}`
                      : "External / Payout"}
                  </p>
                  <p className="mt-1 text-[#5c706a]">
                    {selected.recipient.email || selected.recipient.phone || "—"}
                  </p>
                  <p className="font-mono text-[10.5px] text-[#879a93]">
                    IP: {selected.recipient.latestIp || "—"}
                  </p>
                </div>
              </div>

              <div className="clay-surface rounded-[24px] p-5 divide-y divide-[#eef3f1]">
                {[
                  ["Rail", selected.rail],
                  ["Direction", selected.direction],
                  ["Amount", formatUsd(selected.amountUsd)],
                  ["SafiPay Fee", formatUsd(selected.feeUsd)],
                  ["Status", selected.status],
                  ["Note / Memo", selected.note || "—"],
                  ["Timestamp", formatDateTime(selected.createdAt)],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 py-2.5">
                    <span className="font-semibold text-[#879a93]">{k}</span>
                    <span className="font-mono font-bold text-[#172b28]">{v}</span>
                  </div>
                ))}
              </div>

              {selected.rail === "CRYPTO_WITHDRAWAL" &&
                (selected.status === "PENDING" ||
                  selected.status === "PROCESSING") && (
                  <div className="clay-surface space-y-3 rounded-[24px] p-5">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#173c37]">
                      On-Chain Crypto Payout Controls
                    </p>
                    <input
                      type="text"
                      value={txHashInput}
                      onChange={(e) => setTxHashInput(e.target.value)}
                      placeholder="Optional broadcast TxHash (TRON / BSC / ETH)..."
                      className="clay-inset w-full rounded-xl px-3.5 py-2.5 font-mono text-xs font-semibold text-[#172b28] focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={resolving}
                        onClick={() => handleResolveCrypto("COMPLETED")}
                        className="clay-primary-pill flex-1 rounded-xl px-4 py-2.5 text-xs font-extrabold text-white"
                      >
                        {resolving ? "Updating..." : "Mark Sent (Completed)"}
                      </button>
                      <button
                        type="button"
                        disabled={resolving}
                        onClick={() => handleResolveCrypto("FAILED")}
                        className="rounded-xl bg-[#fdecec] px-4 py-2.5 text-xs font-extrabold text-[#c93e3e]"
                      >
                        Reject &amp; Refund USD
                      </button>
                    </div>
                  </div>
                )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
