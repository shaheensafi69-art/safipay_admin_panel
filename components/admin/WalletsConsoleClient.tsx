"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Building2,
  Coins,
  CreditCard,
  Eye,
  Globe,
  Landmark,
  Lock,
  RefreshCw,
  Search,
  Smartphone,
  Snowflake,
  Unlock,
  Wallet,
  X,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

type AnyRow = Record<string, unknown>;

interface WalletItem {
  id: string;
  sourceTable: "wallets" | "user_wallets" | "wallet_assets";
  userId: string;
  currency: string;
  availableBalance: number;
  withholdBalance: number;
  usdtBalance: number;
  usdcBalance: number;
  tatumUsdtBalance?: number;
  tatumUsdcBalance?: number;
  tatumTotalUsd?: number;
  ktapCardBalanceUsd?: number;
  combinedTotalUsd?: number;
  accountNumber: string;
  iban: string;
  bicSwift: string;
  bankName: string;
  status: string;
  isPrimary: boolean;
  updatedAt: string;
  owner: {
    fullName: string;
    safiTag: string;
    email: string;
    phone: string;
    countryCode: string;
    kycStatus: string;
    isAccountFrozen: boolean;
    cardsCount: number;
    txCount: number;
    txVolumeUsd: number;
    depositsVolumeUsd: number;
    latestIp: string;
    latestDevice: string;
    latestCity: string;
    recentTransactions: AnyRow[];
  };
}

interface SystemAccountItem {
  code: string;
  description: string;
  balance: number;
  currency: string;
}

interface WalletsResponse {
  wallets: WalletItem[];
  systemAccounts: SystemAccountItem[];
  recentLedgerEntries: AnyRow[];
  summary: {
    totalUsdCustody: number;
    totalUsdtCustody: number;
    totalUsdcCustody: number;
    totalTatumCustodyUsd?: number;
    totalKtapCardBalanceUsd?: number;
    totalCombinedCustodyUsd: number;
    totalPendingWithheldUsd: number;
    totalWalletsCount: number;
    frozenWalletsCount: number;
    masterFloatUsd: number;
    totalDepositsUsd: number;
    totalTransactionsCount: number;
  };
}

function s(v: unknown, fallback = "—"): string {
  return typeof v === "string" && v ? v : v != null ? String(v) : fallback;
}

function n(v: unknown): number {
  const num = Number(v);
  return Number.isFinite(num) ? num : 0;
}

export function WalletsConsoleClient() {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<WalletsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<WalletItem | null>(null);
  const [adjDirection, setAdjDirection] = useState<"CREDIT" | "DEBIT">("CREDIT");
  const [adjAmount, setAdjAmount] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadWallets = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/wallets?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load wallets");
    return json as WalletsResponse;
  }, [statusFilter, query]);

  const refreshWallets = useCallback(async () => {
    setLoading(true);
    try {
      const json = await loadWallets();
      setData(json);
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to load wallets",
      });
    } finally {
      setLoading(false);
    }
  }, [loadWallets]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadWallets()
        .then((json) => setData(json))
        .catch((e) =>
          setToast({
            ok: false,
            msg: e instanceof Error ? e.message : "Failed to load wallets",
          })
        )
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadWallets]);

  const handleToggleFreeze = async () => {
    if (!selected) return;
    setSubmitting(true);
    setToast(null);
    try {
      const action =
        selected.status === "FROZEN" ? "UNFREEZE_WALLET" : "FREEZE_WALLET";
      const res = await fetch("/api/admin/wallets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          walletId: selected.id,
          userId: selected.userId,
          sourceTable: selected.sourceTable,
          action,
          reason: adjReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Wallet status update failed");

      setToast({
        ok: true,
        msg: `Wallet ${selected.currency} (${selected.owner.fullName}) updated to ${json.status}`,
      });
      setSelected(null);
      await refreshWallets();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Update failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdjustBalance = async () => {
    if (!selected) return;
    const amt = Number(adjAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setToast({ ok: false, msg: "Enter a valid USD adjustment amount > 0." });
      return;
    }

    setSubmitting(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/wallets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          walletId: selected.id,
          userId: selected.userId,
          sourceTable: selected.sourceTable,
          action: "ADJUST_BALANCE",
          direction: adjDirection,
          amountUsd: amt,
          reason: adjReason.trim() || `Admin ${adjDirection} Treasury Adjustment`,
          notifyEmail,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Balance adjustment failed");

      setToast({
        ok: true,
        msg: `Wallet adjusted (${adjDirection} ${formatUsd(amt)}). New balance: ${formatUsd(
          json.availableBalance
        )}${json.emailSent ? " • Customer emailed" : ""}`,
      });
      setAdjAmount("");
      setAdjReason("");
      setSelected(null);
      await refreshWallets();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to adjust balance",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Top 5 Executive Treasury KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Total Combined Custody
            </span>
            <Wallet className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data
              ? "..."
              : formatUsd(data?.summary.totalCombinedCustodyUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-white/80">
            Tatum {formatUsd(data?.summary.totalTatumCustodyUsd ?? 0)} • KTAP{" "}
            {formatUsd(data?.summary.totalKtapCardBalanceUsd ?? 0)}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
            USD Fiat Wallets
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : formatUsd(data?.summary.totalUsdCustody ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Pending Held: {formatUsd(data?.summary.totalPendingWithheldUsd ?? 0)}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
              USDT Custody
            </span>
            <Coins className="h-4 w-4 text-[#1c8559]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : formatUsd(data?.summary.totalUsdtCustody ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">TRC20 / BEP20 / ERC20</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
            USDC Custody
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : formatUsd(data?.summary.totalUsdcCustody ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Total Deposits: {formatUsd(data?.summary.totalDepositsUsd ?? 0)}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
              Master Ktap Float
            </span>
            <Landmark className="h-4 w-4 text-[#c7851c]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : formatUsd(data?.summary.masterFloatUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Frozen Wallets: {data?.summary.frozenWalletsCount ?? 0}
          </p>
        </div>
      </section>

      {/* System Chart of Accounts (Double-Entry Treasury Pools) */}
      {data && data.systemAccounts.length > 0 && (
        <section className="clay-surface rounded-[24px] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#173c37]">
              <Building2 className="h-4 w-4 text-[#278b78]" />
              System Treasury &amp; Revenue Ledger Accounts
            </h2>
            <span className="text-xs font-semibold text-[#879a93]">
              Double-Entry Chart of Accounts
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {data.systemAccounts.map((acc) => (
              <div key={acc.code} className="clay-inset rounded-2xl p-3.5 text-xs">
                <p className="truncate font-mono text-[10.5px] font-extrabold text-[#278b78]">
                  {acc.code}
                </p>
                <p className="mt-1.5 font-mono text-lg font-extrabold text-[#172b28]">
                  {formatUsd(acc.balance)}
                </p>
                <p className="mt-1 line-clamp-2 text-[10.5px] text-[#5c706a]">
                  {acc.description}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Search & Filter Toolbar */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search owner name, @SafiTag, email, currency (USD/USDT/USDC), IBAN, account no., or IP..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {["ALL", "ACTIVE", "FROZEN"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-xl px-3.5 py-2 text-[11px] font-extrabold transition ${
                statusFilter === st
                  ? "clay-primary-pill text-white"
                  : "clay-badge text-[#5c706a] hover:text-[#172b28]"
              }`}
            >
              {st}
            </button>
          ))}

          <button
            type="button"
            onClick={refreshWallets}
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
          className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-bold sm:text-sm ${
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

      {/* Full Customer Wallets Directory */}
      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.wallets.length > 0 ? (
          <>
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.wallets.map((w) => (
                <div
                  key={`${w.sourceTable}_${w.id}_mob`}
                  onClick={() => setSelected(w)}
                  className="cursor-pointer space-y-2 p-4 active:bg-[#f6fbf9]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-[#172b28]">
                        {countryFlagEmoji(w.owner.countryCode)} {w.owner.fullName}
                      </p>
                      <p className="truncate text-[11px] text-[#5c706a]">
                        {w.owner.safiTag ? `@${w.owner.safiTag} • ` : ""}
                        {w.owner.email || "—"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(w.combinedTotalUsd ?? w.availableBalance)}
                      </p>
                      <p className="font-mono text-[10px] text-[#278b78]">
                        Tatum {formatUsd(w.tatumTotalUsd ?? 0)} • KTAP {formatUsd(w.ktapCardBalanceUsd ?? 0)}
                      </p>
                      <span className="rounded bg-[#eaf3f0] px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-[#173c37]">
                        {w.currency}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#5c706a]">
                    <span>
                      {w.owner.cardsCount} cards • {w.owner.txCount} txs
                    </span>
                    <span className="font-extrabold text-[#173c37]">
                      Manage →
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1120px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Owner &amp; Contact Details</th>
                  <th className="px-4 py-3.5">Currency / Account / IBAN</th>
                  <th className="px-4 py-3.5 text-right">Available Balance</th>
                  <th className="px-4 py-3.5 text-right">Held / Pending</th>
                  <th className="px-4 py-3.5">Activity (Txs &amp; Cards)</th>
                  <th className="px-4 py-3.5">IP &amp; Device</th>
                  <th className="px-4 py-3.5">KYC / Wallet State</th>
                  <th className="px-5 py-3.5 text-right">Treasury</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.wallets.map((w) => (
                  <tr
                    key={`${w.sourceTable}_${w.id}`}
                    onClick={() => setSelected(w)}
                    className="cursor-pointer transition hover:bg-[#f6fbf9]"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-extrabold text-[#172b28]">
                        {countryFlagEmoji(w.owner.countryCode)} {w.owner.fullName}{" "}
                        {w.owner.safiTag && (
                          <span className="font-mono text-[11px] font-bold text-[#278b78]">
                            @{w.owner.safiTag}
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-[#5c706a]">
                        {w.owner.email || "—"} • {w.owner.phone || "No phone"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 font-mono text-[10.5px] font-extrabold text-[#173c37]">
                          {w.currency}
                        </span>
                        {w.isPrimary && (
                          <span className="rounded bg-[#f3f8f6] px-1.5 py-0.5 text-[9.5px] font-bold text-[#5c706a]">
                            PRIMARY
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-[#5c706a]">
                        Acc: {w.accountNumber || w.id.slice(0, 10)}
                      </p>
                      {w.iban && (
                        <p className="font-mono text-[10px] text-[#879a93]">
                          IBAN: {w.iban}
                        </p>
                      )}
                    </td>

                    <td className="px-4 py-3.5 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(w.combinedTotalUsd ?? w.availableBalance)}
                      </p>
                      <p className="font-mono text-[10px] text-[#278b78]">
                        Tatum {formatUsd(w.tatumTotalUsd ?? 0)} • KTAP {formatUsd(w.ktapCardBalanceUsd ?? 0)}
                      </p>
                    </td>

                    <td className="px-4 py-3.5 text-right font-mono font-semibold text-[#5c706a]">
                      {formatUsd(w.withholdBalance)}
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="font-semibold text-[#172b28]">
                        {w.owner.txCount} txs ({formatUsd(w.owner.txVolumeUsd)})
                      </p>
                      <p className="flex items-center gap-1 text-[11px] text-[#5c706a]">
                        <CreditCard className="h-3 w-3 text-[#278b78]" />
                        {w.owner.cardsCount} Cards • Deposits:{" "}
                        {formatUsd(w.owner.depositsVolumeUsd)}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="flex items-center gap-1 font-mono text-[11px] font-bold text-[#172b28]">
                        <Globe className="h-3 w-3 text-[#879a93]" />
                        {w.owner.latestIp || "No IP log"}
                      </p>
                      <p className="flex max-w-[160px] items-center gap-1 truncate text-[11px] text-[#5c706a]">
                        <Smartphone className="h-3 w-3 shrink-0 text-[#879a93]" />
                        {w.owner.latestDevice || "—"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                            w.status
                          )}`}
                        >
                          Wallet: {w.status}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                            w.owner.kycStatus
                          )}`}
                        >
                          KYC: {w.owner.kycStatus}
                        </span>
                      </div>
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(w);
                        }}
                        className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Manage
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
            <Wallet className="mx-auto h-10 w-10 text-[#879a93]" />
            <p className="mt-3 text-sm font-bold text-[#172b28]">
              {loading ? "Loading customer wallets & treasury ledger..." : "No wallets match filter"}
            </p>
          </div>
        )}
      </section>

      {/* Deep Wallet Treasury Inspector Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close wallet inspector"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />

          <aside className="relative z-10 flex h-full w-full max-w-3xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-[#172b28]">
                  {selected.currency} Wallet • {selected.owner.fullName}
                </h2>
                <p className="text-xs text-[#5c706a]">
                  @{selected.owner.safiTag || "member"} • {selected.owner.email} •{" "}
                  {selected.owner.phone}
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

            <div className="safi-scroll flex-1 space-y-5 overflow-y-auto p-6">
              {/* Balance & Bank Coordinates */}
              <div className="clay-primary-pill rounded-[26px] p-6 text-white">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-white/75">
                      Available {selected.currency} Balance
                    </p>
                    <p className="mt-1 font-mono text-3xl font-extrabold">
                      {formatUsd(selected.availableBalance)}
                    </p>
                    <p className="mt-1 text-xs text-white/80">
                      Held/Pending: {formatUsd(selected.withholdBalance)} • USDT:{" "}
                      {formatUsd(selected.usdtBalance)} • USDC:{" "}
                      {formatUsd(selected.usdcBalance)}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleToggleFreeze}
                    className="flex items-center gap-1.5 rounded-2xl bg-white/18 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-white/25"
                  >
                    {selected.status === "FROZEN" ? (
                      <>
                        <Unlock className="h-4 w-4" /> Unfreeze Wallet
                      </>
                    ) : (
                      <>
                        <Snowflake className="h-4 w-4" /> Freeze Wallet
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Complete Customer & Account Metadata */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="clay-surface rounded-[24px] p-5 text-xs">
                  <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-[#173c37]">
                    <Landmark className="h-4 w-4 text-[#278b78]" />
                    Banking &amp; Ledger Coordinates
                  </h3>
                  <div className="mt-3 divide-y divide-[#eef3f1]">
                    {[
                      ["Wallet ID", selected.id.slice(0, 14) + "..."],
                      ["Source Table", selected.sourceTable],
                      ["Account Number", selected.accountNumber || "—"],
                      ["IBAN", selected.iban || "—"],
                      ["BIC / SWIFT", selected.bicSwift || "—"],
                      ["Bank / Treasury", selected.bankName],
                      ["Last Updated", formatDateTime(selected.updatedAt)],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2 py-2">
                        <span className="font-semibold text-[#879a93]">{k}</span>
                        <span className="font-mono font-bold text-[#172b28]">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="clay-surface rounded-[24px] p-5 text-xs">
                  <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-[#173c37]">
                    <Lock className="h-4 w-4 text-[#278b78]" />
                    Owner Identity, Devices &amp; Risk
                  </h3>
                  <div className="mt-3 divide-y divide-[#eef3f1]">
                    {[
                      ["Owner Name", selected.owner.fullName],
                      ["Country", `${countryFlagEmoji(selected.owner.countryCode)} ${selected.owner.countryCode}`],
                      ["KYC Status", selected.owner.kycStatus],
                      ["Account Frozen", selected.owner.isAccountFrozen ? "YES" : "NO"],
                      ["Cards Owned", String(selected.owner.cardsCount)],
                      ["Latest IP", selected.owner.latestIp || "—"],
                      ["Latest Device", selected.owner.latestDevice || "—"],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2 py-2">
                        <span className="font-semibold text-[#879a93]">{k}</span>
                        <span className="text-right font-bold text-[#172b28]">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Admin Treasury Credit / Debit Adjustment Form */}
              <div className="clay-surface space-y-3 rounded-[24px] p-5">
                <h3 className="text-sm font-extrabold text-[#173c37]">
                  Admin Treasury Balance Adjustment (Logged &amp; Audited)
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setAdjDirection("CREDIT")}
                    className={`flex items-center justify-center gap-1.5 rounded-2xl py-2.5 text-xs font-extrabold ${
                      adjDirection === "CREDIT"
                        ? "clay-primary-pill text-white"
                        : "clay-badge text-[#5c706a]"
                    }`}
                  >
                    <ArrowDownCircle className="h-4 w-4" /> Credit (+ Add Funds)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjDirection("DEBIT")}
                    className={`flex items-center justify-center gap-1.5 rounded-2xl py-2.5 text-xs font-extrabold ${
                      adjDirection === "DEBIT"
                        ? "bg-[#dc5656] text-white shadow-md"
                        : "clay-badge text-[#5c706a]"
                    }`}
                  >
                    <ArrowUpCircle className="h-4 w-4" /> Debit (- Deduct)
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={adjAmount}
                    onChange={(e) => setAdjAmount(e.target.value)}
                    placeholder="Amount in USD (e.g. 50.00)"
                    className="clay-inset rounded-2xl px-4 py-2.5 font-mono text-xs font-bold text-[#172b28] placeholder-[#879a93] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="Audit reason (required for compliance)"
                    className="clay-inset rounded-2xl px-4 py-2.5 text-xs font-medium text-[#172b28] placeholder-[#879a93] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#5c706a]">
                    <input
                      type="checkbox"
                      checked={notifyEmail}
                      onChange={(e) => setNotifyEmail(e.target.checked)}
                      className="h-4 w-4 accent-[#278b78]"
                    />
                    Send automatic SMTP email notice to {selected.owner.email || "user"}
                  </label>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleAdjustBalance}
                    className="clay-primary-pill rounded-2xl px-5 py-2.5 text-xs font-extrabold text-white disabled:opacity-60"
                  >
                    Apply {adjDirection} Adjustment
                  </button>
                </div>
              </div>

              {/* Recent Owner Transactions */}
              <div className="clay-surface overflow-hidden rounded-[24px]">
                <div className="border-b border-[#eef3f1] px-5 py-3.5">
                  <h3 className="text-sm font-extrabold text-[#173c37]">
                    Recent Owner Transactions ({selected.owner.recentTransactions.length})
                  </h3>
                </div>
                {selected.owner.recentTransactions.length === 0 ? (
                  <p className="p-5 text-xs text-[#879a93]">
                    No transactions recorded for this wallet owner yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[#eef3f1]">
                    {selected.owner.recentTransactions.map((tx, idx) => (
                      <div
                        key={s(tx.id, String(idx))}
                        className="flex items-center justify-between px-5 py-3 text-xs"
                      >
                        <div>
                          <p className="font-bold text-[#172b28]">
                            {s(tx.title, s(tx.transaction_type))}
                          </p>
                          <p className="font-mono text-[10.5px] text-[#879a93]">
                            {s(tx.transaction_type)} • {formatDateTime(s(tx.created_at, ""))}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-mono font-extrabold text-[#172b28]">
                            {formatUsd(n(tx.source_amount || tx.destination_amount))}
                          </p>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                              s(tx.status, "COMPLETED")
                            )}`}
                          >
                            {s(tx.status, "COMPLETED")}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
