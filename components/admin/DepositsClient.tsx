"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  Coins,
  Eye,
  RefreshCw,
  Search,
  X,
  XCircle,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

interface DepositItem {
  id: string;
  sourceTable: "deposits" | "transactions";
  userId: string;
  assetCode: string;
  network: string;
  txHash: string;
  depositAddress: string;
  grossAmount: number;
  networkFee: number;
  safipayFee: number;
  netCreditedUsd: number;
  confirmations: number;
  requiredConfirmations: number;
  status: string;
  createdAt: string;
  completedAt: string;
  owner: {
    fullName: string;
    safiTag: string;
    email: string;
    phone: string;
    countryCode: string;
    kycStatus: string;
    walletBalanceUsd: number;
    latestIp: string;
    latestDevice: string;
    latestCity: string;
  };
}

interface DepositsResponse {
  items: DepositItem[];
  summary: {
    totalCount: number;
    totalGrossUsd: number;
    totalNetCreditedUsd: number;
    totalSafipayFeesUsd: number;
    pendingCount: number;
    completedCount: number;
  };
}

export function DepositsClient() {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [networkFilter, setNetworkFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<DepositsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<DepositItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadDeposits = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (networkFilter !== "ALL") params.set("network", networkFilter);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/deposits?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load deposits");
    return json as DepositsResponse;
  }, [statusFilter, networkFilter, query]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadDeposits());
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to refresh deposits",
      });
    } finally {
      setLoading(false);
    }
  }, [loadDeposits]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadDeposits()
        .then((j) => setData(j))
        .catch((e) =>
          setToast({
            ok: false,
            msg: e instanceof Error ? e.message : "Failed to load deposits",
          })
        )
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadDeposits]);

  const actOnDeposit = async (action: "COMPLETE" | "FAIL") => {
    if (!selected || selected.sourceTable !== "deposits") return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/deposits", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          depositId: selected.id,
          userId: selected.userId,
          action,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Deposit update failed");
      setToast({ ok: true, msg: `Deposit marked ${json.status}` });
      setSelected(null);
      await refreshNow();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Update failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Gross Deposit Volume
            </span>
            <ArrowDownToLine className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : formatUsd(data?.summary.totalGrossUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-white/80">
            {data?.summary.totalCount ?? 0} total deposit records
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
            Net Credited to Users
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.totalNetCreditedUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Completed: {data?.summary.completedCount ?? 0}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
              SafiPay Deposit Fees
            </span>
            <Coins className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.totalSafipayFeesUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">3.25% crypto funding revenue</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
            Pending / Confirming
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.pendingCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Awaiting confirmations</p>
        </div>
      </section>

      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search user name, @SafiTag, email, tx hash, deposit address, or asset..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {["ALL", "TRC20", "BEP20", "ERC20"].map((net) => (
            <button
              key={net}
              type="button"
              onClick={() => setNetworkFilter(net)}
              className={`rounded-xl px-3 py-2 text-[11px] font-extrabold transition ${
                networkFilter === net
                  ? "clay-primary-pill text-white"
                  : "clay-badge text-[#5c706a]"
              }`}
            >
              {net}
            </button>
          ))}

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter deposits by status"
            className="clay-badge rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#172b28] focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">PENDING</option>
            <option value="CONFIRMING">CONFIRMING</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="FAILED">FAILED</option>
          </select>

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

      {toast && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-bold ${
            toast.ok
              ? "border-[#bde6d3] bg-[#e7f7ef] text-[#1c8559]"
              : "border-[#f5c2c2] bg-[#fdecec] text-[#c93e3e]"
          }`}
        >
          <span>{toast.msg}</span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.items.length > 0 ? (
          <>
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.items.map((item) => (
                <div
                  key={`${item.sourceTable}_${item.id}_mob`}
                  onClick={() => setSelected(item)}
                  className="cursor-pointer space-y-2 p-4 active:bg-[#f6fbf9]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-[#172b28]">
                        {countryFlagEmoji(item.owner.countryCode)}{" "}
                        {item.owner.fullName}
                      </p>
                      <p className="truncate font-mono text-[11px] text-[#278b78]">
                        {item.assetCode} • {item.network}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(item.netCreditedUsd)}
                      </p>
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(item.status)}`}
                      >
                        {item.status}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10.5px] text-[#5c706a]">
                    <span className="max-w-[200px] truncate">
                      {item.txHash || item.depositAddress || "Treasury Pool"}
                    </span>
                    <span>
                      {item.confirmations}/{item.requiredConfirmations} conf
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Customer &amp; Identity</th>
                  <th className="px-4 py-3.5">Asset &amp; Network</th>
                  <th className="px-4 py-3.5">TX Hash / Deposit Address</th>
                  <th className="px-4 py-3.5 text-right">Gross → Net Credited</th>
                  <th className="px-4 py-3.5">Confirmations</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.items.map((item) => (
                  <tr
                    key={`${item.sourceTable}_${item.id}`}
                    onClick={() => setSelected(item)}
                    className="cursor-pointer transition hover:bg-[#f6fbf9]"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-extrabold text-[#172b28]">
                        {countryFlagEmoji(item.owner.countryCode)} {item.owner.fullName}
                      </p>
                      <p className="text-[11px] text-[#5c706a]">
                        {item.owner.safiTag ? `@${item.owner.safiTag} • ` : ""}
                        {item.owner.email}
                      </p>
                      <p className="font-mono text-[10px] text-[#879a93]">
                        IP: {item.owner.latestIp || "—"} • {item.owner.latestDevice || "—"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 font-mono text-[11px] font-extrabold text-[#173c37]">
                        {item.assetCode}
                      </span>
                      <p className="mt-1 font-mono text-[11px] font-bold text-[#278b78]">
                        {item.network}
                      </p>
                    </td>

                    <td className="px-4 py-3.5 font-mono text-[11px]">
                      <p className="max-w-[200px] truncate font-bold text-[#172b28]">
                        {item.txHash || "—"}
                      </p>
                      <p className="max-w-[200px] truncate text-[#879a93]">
                        {item.depositAddress || "Treasury Pool"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5 text-right font-mono">
                      <p className="font-extrabold text-[#172b28]">
                        {formatUsd(item.netCreditedUsd)}
                      </p>
                      <p className="text-[10.5px] text-[#5c706a]">
                        Gross: {formatUsd(item.grossAmount)} (Fee:{" "}
                        {formatUsd(item.safipayFee)})
                      </p>
                    </td>

                    <td className="px-4 py-3.5 font-mono font-bold text-[#173c37]">
                      {item.confirmations} / {item.requiredConfirmations}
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
            <ArrowDownToLine className="mx-auto h-10 w-10 text-[#879a93]" />
            <p className="mt-3 text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading blockchain & wallet deposits..."
                : "No deposits recorded yet"}
            </p>
          </div>
        )}
      </section>

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close deposit drawer"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-[#172b28]">
                  Deposit • {selected.assetCode} ({selected.network})
                </h2>
                <p className="text-xs text-[#5c706a]">
                  {selected.owner.fullName} • {selected.owner.email}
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
                  ["Customer Name", selected.owner.fullName],
                  ["@SafiTag", selected.owner.safiTag ? `@${selected.owner.safiTag}` : "—"],
                  ["Email / Phone", `${selected.owner.email} • ${selected.owner.phone || "—"}`],
                  ["KYC Status", selected.owner.kycStatus],
                  ["Current Wallet Balance", formatUsd(selected.owner.walletBalanceUsd)],
                  ["Latest IP & Device", `${selected.owner.latestIp || "—"} • ${selected.owner.latestDevice || "—"}`],
                  ["Asset / Network", `${selected.assetCode} • ${selected.network}`],
                  ["TX Hash", selected.txHash || "—"],
                  ["Deposit Address", selected.depositAddress || "—"],
                  ["Gross Amount", formatUsd(selected.grossAmount)],
                  ["SafiPay Fee", formatUsd(selected.safipayFee)],
                  ["Net Credited USD", formatUsd(selected.netCreditedUsd)],
                  ["Confirmations", `${selected.confirmations} / ${selected.requiredConfirmations}`],
                  ["Timestamp", formatDateTime(selected.createdAt)],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 py-2.5">
                    <span className="font-semibold text-[#879a93]">{k}</span>
                    <span className="text-right font-mono font-bold text-[#172b28] break-all">
                      {v}
                    </span>
                  </div>
                ))}
              </div>

              {selected.sourceTable === "deposits" &&
                selected.status !== "COMPLETED" && (
                  <div className="clay-surface grid grid-cols-2 gap-3 rounded-[24px] p-5">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => actOnDeposit("FAIL")}
                      className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#fdecec] py-3 font-extrabold text-[#c93e3e]"
                    >
                      <XCircle className="h-4 w-4" /> Mark Failed
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => actOnDeposit("COMPLETE")}
                      className="clay-primary-pill flex items-center justify-center gap-1.5 rounded-2xl py-3 font-extrabold text-white"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Confirm &amp; Credit
                    </button>
                  </div>
                )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
