"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Coins,
  CreditCard,
  DollarSign,
  Landmark,
  RefreshCw,
  Send,
  ShieldAlert,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import type { OverviewAnalytics } from "@/lib/finance-metrics";
import { formatDateTime, formatUsd, statusPillClasses } from "@/lib/formatters";

export function OverviewDashboardClient() {
  const [range, setRange] = useState<"all" | "30d" | "7d">("all");
  const [data, setData] = useState<OverviewAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAnalytics = useCallback(async (selectedRange: "all" | "30d" | "7d") => {
    const res = await fetch(`/api/admin/overview?range=${selectedRange}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error || "Failed to load analytics");
    }
    return json as OverviewAnalytics;
  }, []);

  const refreshNow = useCallback(
    async (targetRange: "all" | "30d" | "7d") => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchAnalytics(targetRange);
        setData(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Network error");
      } finally {
        setLoading(false);
      }
    },
    [fetchAnalytics]
  );

  useEffect(() => {
    let active = true;
    fetchAnalytics(range)
      .then((result) => {
        if (!active) return;
        setData(result);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Network error");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range, fetchAnalytics]);

  const ktapMinTarget = data?.revenue.ktapContractMinimumMonthlyUsd ?? 2000;
  const ktapCurrent = data?.revenue.ktapEstimatedTotalCostUsd ?? 0;
  const ktapMinPct = Math.min(100, (ktapCurrent / ktapMinTarget) * 100);

  const totalSend = data?.totals.totalOutboundSendUsd ?? 0;
  const totalReceive = data?.totals.totalInboundReceiveUsd ?? 0;
  const combinedSendReceive = totalSend + totalReceive;
  const receivePct =
    combinedSendReceive > 0 ? (totalReceive / combinedSendReceive) * 100 : 50;

  return (
    <div className="space-y-5 pb-10">
      {/* Control Header Strip */}
      <div className="clay-surface flex flex-wrap items-center justify-between gap-3 rounded-[24px] px-5 py-3.5">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-wider text-[#278b78]">
            Live Financial Telemetry
          </p>
          <p className="text-xs text-[#5c706a]">
            Aggregated across Supabase transactions, cards, deposits,
            remittances, Visa Direct, P2P &amp; Ktap billing rules
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "all", label: "All Time" },
              { id: "30d", label: "Last 30 Days" },
              { id: "7d", label: "Last 7 Days" },
            ] as const
          ).map((opt) => {
            const active = range === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setRange(opt.id);
                  setLoading(true);
                }}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  active
                    ? "clay-primary-pill text-white"
                    : "clay-badge text-[#172b28] hover:text-[#278b78]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => refreshNow(range)}
            disabled={loading}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-[#173c37] transition hover:text-[#278b78] disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-[#f5c2c2] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#c93e3e]">
          {error}
        </div>
      )}

      {/* Top 4 Executive Hero Cards */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[26px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Total Money Volume
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/18">
              <DollarSign className="h-4 w-4 text-white" />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl font-extrabold tracking-tight sm:text-[26px]">
            {loading && !data ? "..." : formatUsd(data?.totals.totalVolumeUsd ?? 0)}
          </p>
          <p className="mt-1.5 text-xs font-medium text-white/80">
            {data?.totals.totalTransactionsCount ?? 0} settled / tracked
            operations
          </p>
        </div>

        <div className="clay-surface rounded-[26px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
              SafiPay Net Profit
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eaf3f0] text-[#173c37]">
              <TrendingUp className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl font-extrabold tracking-tight text-[#172b28] sm:text-[26px]">
            {loading && !data
              ? "..."
              : formatUsd(data?.revenue.netSafiPayProfitUsd ?? 0)}
          </p>
          <p className="mt-1.5 text-xs font-semibold text-[#5c706a]">
            Gross Fees:{" "}
            <span className="text-[#173c37]">
              {formatUsd(data?.revenue.safipayGrossProfitUsd ?? 0)}
            </span>
          </p>
        </div>

        <div className="clay-surface rounded-[26px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
              Ktap Issuer Share / Cost
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fef6e7] text-[#c7851c]">
              <Building2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl font-extrabold tracking-tight text-[#172b28] sm:text-[26px]">
            {loading && !data
              ? "..."
              : formatUsd(data?.revenue.ktapEstimatedTotalCostUsd ?? 0)}
          </p>
          <p className="mt-1.5 text-xs font-semibold text-[#5c706a]">
            Contract Floor:{" "}
            <span className="font-mono text-[#172b28]">
              {formatUsd(ktapMinTarget)}/mo
            </span>
          </p>
        </div>

        <div className="clay-surface rounded-[26px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              User Wallet Custody
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eaf3f0] text-[#173c37]">
              <Wallet className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl font-extrabold tracking-tight text-[#172b28] sm:text-[26px]">
            {loading && !data
              ? "..."
              : formatUsd(data?.totals.totalWalletBalanceUsd ?? 0)}
          </p>
          <p className="mt-1.5 text-xs font-semibold text-[#5c706a]">
            Tatum {formatUsd(data?.totals.totalTatumBalanceUsd ?? 0)} • KTAP{" "}
            {formatUsd(data?.totals.totalKtapCardBalanceUsd ?? 0)}
          </p>
        </div>
      </section>

      {/* Complete 8-Channel Money Flow Breakdown */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#173c37]">
            Complete Money Flow by Channel (Send · Receive · Cards · Deposits · Withdrawals)
          </h2>
          <span className="text-xs font-semibold text-[#879a93]">
            All figures in USD
          </span>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              flow: data?.flows.cardPayments,
              title: "Card Payments",
              subtitle: "Visa merchant purchases",
              icon: CreditCard,
              tone: "bg-[#eaf3f0] text-[#173c37]",
              badge: "CARD SPEND",
            },
            {
              flow: data?.flows.p2pSend,
              title: "P2P Send",
              subtitle: "Internal transfers sent",
              icon: Send,
              tone: "bg-[#fdecec] text-[#c93e3e]",
              badge: "OUTBOUND",
            },
            {
              flow: data?.flows.p2pReceive,
              title: "P2P Receive",
              subtitle: "Transfers & payment requests in",
              icon: ArrowDownLeft,
              tone: "bg-[#e7f7ef] text-[#1c8559]",
              badge: "INBOUND",
            },
            {
              flow: data?.flows.deposits,
              title: "Crypto Deposits",
              subtitle: "USDT / USDC wallet funding",
              icon: Coins,
              tone: "bg-[#e7f7ef] text-[#1c8559]",
              badge: "DEPOSIT",
            },
            {
              flow: data?.flows.withdrawals,
              title: "Withdrawals",
              subtitle: "Payouts, remittances & unloads",
              icon: ArrowUpRight,
              tone: "bg-[#fef6e7] text-[#c7851c]",
              badge: "WITHDRAWAL",
            },
            {
              flow: data?.flows.visaDirectReceive,
              title: "Visa Direct Receive",
              subtitle: "Push-to-card deposits",
              icon: Landmark,
              tone: "bg-[#e7f7ef] text-[#1c8559]",
              badge: "VD RECEIVE",
            },
            {
              flow: data?.flows.visaDirectSend,
              title: "Visa Direct Send",
              subtitle: "Push-to-card payouts out",
              icon: ArrowUpRight,
              tone: "bg-[#eaf3f0] text-[#173c37]",
              badge: "VD SEND",
            },
            {
              flow: data?.flows.cardIssuanceAndFees,
              title: "Card Issuance & Fees",
              subtitle: "$8 issuance & service charges",
              icon: DollarSign,
              tone: "bg-[#eaf3f0] text-[#278b78]",
              badge: "REVENUE",
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <div key={card.title} className="clay-surface rounded-[22px] p-4">
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`flex h-10 w-10 items-center justify-center rounded-xl ${card.tone}`}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  <span className="rounded-full bg-[#f1f6f4] px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider text-[#5c706a]">
                    {card.badge}
                  </span>
                </div>

                <h3 className="mt-3 text-sm font-extrabold text-[#172b28]">
                  {card.title}
                </h3>
                <p className="text-[11px] font-medium text-[#879a93]">
                  {card.subtitle}
                </p>

                <p className="mt-3 font-mono text-xl font-extrabold text-[#172b28]">
                  {loading && !data
                    ? "..."
                    : formatUsd(card.flow?.volumeUsd ?? 0)}
                </p>

                <div className="mt-2 flex items-center justify-between border-t border-[#ebf1ee] pt-2 text-[11px] font-semibold text-[#5c706a]">
                  <span>{card.flow?.count ?? 0} txns</span>
                  <span>Fee: {formatUsd(card.flow?.feeUsd ?? 0)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Send vs Receive Net Flow + Operational Queues */}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="clay-surface rounded-[26px] p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-extrabold text-[#172b28]">
                Send vs Receive Cashflow Ratio
              </h3>
              <p className="text-xs text-[#879a93]">
                Comparison of total inbound funding/receives vs outbound spends
                and payouts
              </p>
            </div>
            <span className="rounded-full bg-[#eaf3f0] px-3 py-1 font-mono text-xs font-extrabold text-[#173c37]">
              Total: {formatUsd(combinedSendReceive)}
            </span>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="clay-inset rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs font-bold text-[#1c8559]">
                <span>TOTAL RECEIVE / INBOUND</span>
                <ArrowDownLeft className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
                {formatUsd(totalReceive)}
              </p>
              <p className="mt-1 text-[11px] text-[#5c706a]">
                Crypto Deposits + P2P Receive + Visa Direct In
              </p>
            </div>

            <div className="clay-inset rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs font-bold text-[#c93e3e]">
                <span>TOTAL SEND / OUTBOUND</span>
                <ArrowUpRight className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
                {formatUsd(totalSend)}
              </p>
              <p className="mt-1 text-[11px] text-[#5c706a]">
                Card Payments + P2P Send + Withdrawals + Visa Direct Out
              </p>
            </div>
          </div>

          <div className="mt-4">
            <div className="mb-1.5 flex justify-between text-[11px] font-bold text-[#5c706a]">
              <span>Inbound ({receivePct.toFixed(1)}%)</span>
              <span>Outbound ({(100 - receivePct).toFixed(1)}%)</span>
            </div>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#fdecec]">
              <div
                className="h-full bg-gradient-to-r from-[#2ea08a] to-[#173c37] transition-all duration-500"
                style={{ width: `${receivePct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Live Action Queues */}
        <div className="clay-surface flex flex-col justify-between rounded-[26px] p-5">
          <div>
            <h3 className="text-base font-extrabold text-[#172b28]">
              Live Operational Queues
            </h3>
            <p className="text-xs text-[#879a93]">
              Direct items waiting for founder review
            </p>
          </div>

          <div className="mt-4 space-y-2.5">
            {[
              {
                label: "Users Registered",
                sub: `${data?.totals.verifiedUsersCount ?? 0} KYC Approved`,
                value: data?.totals.activeUsersCount ?? 0,
                href: "/users",
                tone: "text-[#173c37] bg-[#eaf3f0]",
              },
              {
                label: "Pending KYC Reviews",
                sub: "Passport & selfie queue",
                value: data?.totals.pendingKycCount ?? 0,
                href: "/kyc",
                tone: "text-[#c7851c] bg-[#fef6e7]",
              },
              {
                label: "Address Change Appeals",
                sub: "Residence proof queue",
                value: data?.totals.pendingAppealsCount ?? 0,
                href: "/appeals",
                tone: "text-[#c7851c] bg-[#fef6e7]",
              },
              {
                label: "Open Support Threads & Tickets",
                sub: "Synced with @safipay_bot",
                value: data?.totals.openSupportCount ?? 0,
                href: "/support",
                tone: "text-[#1c8559] bg-[#e7f7ef]",
              },
            ].map((q) => (
              <Link
                key={q.label}
                href={q.href}
                className="clay-inset flex items-center justify-between rounded-2xl px-3.5 py-2.5 transition hover:bg-[#e5efec]"
              >
                <div>
                  <p className="text-xs font-extrabold text-[#172b28]">
                    {q.label}
                  </p>
                  <p className="text-[11px] text-[#879a93]">{q.sub}</p>
                </div>
                <span
                  className={`rounded-xl px-2.5 py-1 font-mono text-xs font-extrabold ${q.tone}`}
                >
                  {q.value}
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* SafiPay Profit vs Ktap Issuer Cost Split */}
      <section className="grid gap-4 lg:grid-cols-2">
        {/* SafiPay Revenue */}
        <div className="clay-surface rounded-[26px] p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <div>
              <span className="rounded-full bg-[#e7f7ef] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#1c8559]">
                SafiPay P&amp;L
              </span>
              <h3 className="mt-1.5 text-lg font-extrabold text-[#172b28]">
                SafiPay Gross Revenue &amp; Net Margin
              </h3>
            </div>
            <p className="font-mono text-xl font-extrabold text-[#1c8559]">
              {formatUsd(data?.revenue.safipayGrossProfitUsd ?? 0)}
            </p>
          </div>

          <div className="mt-4 divide-y divide-[#ebf1ee] rounded-2xl border border-[#ebf1ee] bg-white/80 px-4">
            {[
              {
                label: `Card Issuance Fees ($${data?.rates.cardIssuanceFeeUsd.toFixed(2) ?? "8.00"} / card)`,
                val: data?.revenue.safipayCardIssuanceFeesUsd ?? 0,
              },
              {
                label: `Crypto Deposit Top-up Margin (${data?.rates.cryptoTopupFeePercent ?? 3.25}%)`,
                val: data?.revenue.safipayDepositFeesUsd ?? 0,
              },
              {
                label: `Visa Direct Deposit / Payout Fees (${data?.rates.visaDirectFeePercent ?? 3.5}%)`,
                val: data?.revenue.safipayVisaDirectFeesUsd ?? 0,
              },
              {
                label: `Transfers & FX Markup (${data?.rates.fxMarkupPercent ?? 0.75}%)`,
                val: data?.revenue.safipayTransferAndFxFeesUsd ?? 0,
              },
              {
                label: "Excessive Decline Penalty Fees ($0.30)",
                val: data?.revenue.safipayDeclinePenaltyUsd ?? 0,
              },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between py-3 text-xs sm:text-sm"
              >
                <span className="font-medium text-[#5c706a]">{row.label}</span>
                <span className="font-mono font-bold text-[#172b28]">
                  {formatUsd(row.val)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-center justify-between rounded-2xl bg-[#eaf3f0] px-4 py-3">
            <span className="text-xs font-extrabold uppercase tracking-wide text-[#173c37]">
              Net Profit (After Ktap Issuer Cost)
            </span>
            <span className="font-mono text-lg font-extrabold text-[#173c37]">
              {formatUsd(data?.revenue.netSafiPayProfitUsd ?? 0)}
            </span>
          </div>
        </div>

        {/* Ktap Commercial Costs */}
        <div className="clay-surface rounded-[26px] p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <div>
              <span className="rounded-full bg-[#fef6e7] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#c7851c]">
                Ktap B2B Billing
              </span>
              <h3 className="mt-1.5 text-lg font-extrabold text-[#172b28]">
                Ktap Issuer Share &amp; Monthly Minimum
              </h3>
            </div>
            <p className="font-mono text-xl font-extrabold text-[#c7851c]">
              {formatUsd(ktapCurrent)}
            </p>
          </div>

          <div className="mt-4 divide-y divide-[#ebf1ee] rounded-2xl border border-[#ebf1ee] bg-white/80 px-4">
            {[
              {
                label: `Monthly Open Card Fee ($2.00 × ${data?.totals.openCardsCount ?? 0} cards)`,
                val: data?.revenue.ktapCardMonthlyMaintenanceUsd ?? 0,
              },
              {
                label: `Ktap Card Funding Fee (${data?.rates.ktapFundingFeePercent ?? 2.0}%)`,
                val: data?.revenue.ktapCardFundingCostUsd ?? 0,
              },
              {
                label: `Ktap USD Transaction Fee (${data?.rates.ktapUsdTxPercent ?? 1.5}%)`,
                val: data?.revenue.ktapUsdTxCostUsd ?? 0,
              },
              {
                label: `Ktap Non-USD FX Transaction Fee (${data?.rates.ktapFxTxPercent ?? 3.0}%)`,
                val: data?.revenue.ktapFxTxCostUsd ?? 0,
              },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between py-3 text-xs sm:text-sm"
              >
                <span className="font-medium text-[#5c706a]">{row.label}</span>
                <span className="font-mono font-bold text-[#172b28]">
                  {formatUsd(row.val)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-2xl bg-[#f3f8f6] p-3.5">
            <div className="flex items-center justify-between text-xs font-bold text-[#172b28]">
              <span className="flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-[#c7851c]" />
                Ktap $2,000 Monthly Minimum Coverage
              </span>
              <span className="font-mono">{ktapMinPct.toFixed(1)}%</span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-[#e4ece9]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#e6a23c] to-[#278b78] transition-all duration-500"
                style={{ width: `${ktapMinPct}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-[#879a93]">
              Accrued Ktap variable + per-card share vs Ktap contractual
              $2,000/month minimum commitment.
            </p>
          </div>
        </div>
      </section>

      {/* Unified Live Financial Ledger Stream */}
      <section className="clay-surface overflow-hidden rounded-[26px]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ebf1ee] px-6 py-4">
          <div>
            <h3 className="text-base font-extrabold text-[#172b28]">
              Recent Platform Money Movements
            </h3>
            <p className="text-xs text-[#879a93]">
              Combined real-time ledger across Card Spend, P2P, Deposits, Visa
              Direct &amp; Remittances
            </p>
          </div>
          <Link
            href="/users"
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-[#173c37] hover:text-[#278b78]"
          >
            <Users className="h-3.5 w-3.5" />
            Inspect Users (360°)
          </Link>
        </div>

        {data && data.recentTransactions.length > 0 ? (
          <>
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.recentTransactions.map((tx) => (
                <div key={tx.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-[#172b28]">
                        {tx.title}
                      </p>
                      <p className="truncate font-mono text-[10.5px] text-[#879a93]">
                        {tx.userLabel} • {tx.type}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-xs font-extrabold text-[#172b28]">
                        {formatUsd(tx.amountUsd)}
                      </p>
                      <span
                        className={`mt-0.5 inline-flex rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(tx.status)}`}
                      >
                        {tx.status}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] text-[#5c706a]">
                    <span className="rounded-md bg-[#eaf3f0] px-2 py-0.5 font-bold text-[#173c37]">
                      {tx.direction} • Fee {formatUsd(tx.feeUsd)}
                    </span>
                    <span>{formatDateTime(tx.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3">Transaction / Channel</th>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Direction</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Fee</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.recentTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#f7fbf9]">
                    <td className="px-5 py-3.5">
                      <p className="font-bold text-[#172b28]">{tx.title}</p>
                      <p className="font-mono text-[10.5px] text-[#879a93]">
                        {tx.type} • {tx.sourceTable}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-[#173c37]">
                      {tx.userLabel}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 text-[10.5px] font-extrabold text-[#173c37]">
                        {tx.direction}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-bold text-[#172b28]">
                      {formatUsd(tx.amountUsd)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-[#5c706a]">
                      {formatUsd(tx.feeUsd)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(tx.status)}`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-[#5c706a]">
                      {formatDateTime(tx.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </>
        ) : (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading live platform financial records..."
                : "No settled financial transactions recorded yet"}
            </p>
            <p className="mt-1 text-xs text-[#879a93]">
              As soon as users fund wallets, make card payments, send P2P
              transfers, or receive Visa Direct payouts, every cent and fee
              breakdown appears here live.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
