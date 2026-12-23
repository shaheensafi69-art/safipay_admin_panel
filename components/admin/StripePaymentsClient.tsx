"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Coins,
  CreditCard,
  Eye,
  RefreshCw,
  Search,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

interface StripePaymentItem {
  id: string;
  userId: string;
  intent: string;
  charge: string;
  customerId: string;
  live: boolean;
  destination: "TATUM_VAULT" | "KTAP_CARD";
  destinationLabel: string;
  cardId: string;
  providerCard: string;
  grossUsd: number;
  netUsd: number;
  stripeFeeUsd: number;
  safipayCommissionUsd: number;
  actualFee: number;
  feeCurrency: string;
  state: string;
  createdAt: string;
  updatedAt: string;
  owner: {
    fullName: string;
    safiTag: string;
    email: string;
    countryCode: string;
    latestIp: string;
  };
  raw: Record<string, unknown>;
}

interface StripeResponse {
  payments: StripePaymentItem[];
  summary: {
    totalCount: number;
    settledCount: number;
    pendingCount: number;
    reviewCount: number;
    totalGrossUsd: number;
    totalNetUsd: number;
    totalStripeFeeUsd: number;
    totalCommissionUsd: number;
    tatumCount: number;
    ktapCount: number;
  };
}

export function StripePaymentsClient() {
  const [stateFilter, setStateFilter] = useState("ALL");
  const [destFilter, setDestFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<StripeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StripePaymentItem | null>(null);

  const loadPayments = useCallback(async () => {
    const params = new URLSearchParams();
    if (stateFilter !== "ALL") params.set("state", stateFilter);
    if (destFilter !== "ALL") params.set("destination", destFilter);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/stripe?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load Stripe payments");
    return json as StripeResponse;
  }, [stateFilter, destFilter, query]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadPayments());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [loadPayments]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadPayments()
        .then((j) => {
          setData(j);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Load error"))
        .finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [loadPayments]);

  return (
    <div className="space-y-5 pb-10">
      {/* Top 4 Stripe Revenue & Volume KPIs */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Gross Stripe Volume
            </span>
            <CreditCard className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : formatUsd(data?.summary.totalGrossUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-white/80">
            {data?.summary.settledCount ?? 0} settled • {data?.summary.totalCount ?? 0} total intents
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
              Net Credited to Users
            </span>
            <CheckCircle2 className="h-4 w-4 text-[#1c8559]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.totalNetUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Tatum: {data?.summary.tatumCount ?? 0} • KTAP: {data?.summary.ktapCount ?? 0}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              SafiPay 3% Commission
            </span>
            <Sparkles className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : formatUsd(data?.summary.totalCommissionUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Stripe 3% Fees: {formatUsd(data?.summary.totalStripeFeeUsd ?? 0)}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
              Pending &amp; Review Queue
            </span>
            <Wallet className="h-4 w-4 text-[#c7851c]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : (data?.summary.pendingCount ?? 0) + (data?.summary.reviewCount ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Pending: {data?.summary.pendingCount ?? 0} • Review: {data?.summary.reviewCount ?? 0}
          </p>
        </div>
      </section>

      {/* Filters Toolbar */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search PaymentIntent (pi_...), customer, @SafiTag, email, or destination..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: "ALL", label: "All Destinations" },
            { id: "TATUM_VAULT", label: "Tatum Vault" },
            { id: "KTAP_CARD", label: "KTAP Card" },
          ].map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDestFilter(d.id)}
              className={`rounded-xl px-3 py-2 text-[11px] font-extrabold transition ${
                destFilter === d.id
                  ? "clay-primary-pill text-white"
                  : "clay-badge text-[#5c706a]"
              }`}
            >
              {d.label}
            </button>
          ))}

          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            aria-label="Filter Stripe payments by state"
            className="clay-badge rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#172b28] focus:outline-none"
          >
            <option value="ALL">All States</option>
            <option value="CREDITED">CREDITED</option>
            <option value="TEST_PAID">TEST_PAID</option>
            <option value="PENDING">PENDING</option>
            <option value="REVIEW">REVIEW</option>
            <option value="CANCELLED">CANCELLED</option>
            <option value="FAILED">FAILED</option>
          </select>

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
        <div className="rounded-2xl border border-[#f5c2c2] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#c93e3e]">
          {error}
        </div>
      )}

      {/* Responsive Payments List */}
      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.payments.length > 0 ? (
          <>
            {/* Mobile Cards */}
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.payments.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setSelected(p)}
                  className="cursor-pointer space-y-2.5 p-4 transition active:bg-[#f6fbf9]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                            p.destination === "TATUM_VAULT"
                              ? "bg-[#e7f7ef] text-[#1c8559]"
                              : "bg-[#eaf3f0] text-[#173c37]"
                          }`}
                        >
                          {p.destination === "TATUM_VAULT" ? "TATUM VAULT" : "KTAP CARD"}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(p.state)}`}
                        >
                          {p.state}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-extrabold text-[#172b28]">
                        {countryFlagEmoji(p.owner.countryCode)} {p.owner.fullName}
                      </p>
                      <p className="truncate font-mono text-[11px] text-[#5c706a]">
                        {p.destinationLabel}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(p.grossUsd)}
                      </p>
                      <p className="font-mono text-[10.5px] font-bold text-[#1c8559]">
                        Net {formatUsd(p.netUsd)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] text-[#5c706a]">
                    <span className="truncate font-mono">{p.intent || p.id.slice(0, 14)}</span>
                    <span>{formatDateTime(p.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[1060px] text-left text-xs">
                <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                  <tr>
                    <th className="px-5 py-3.5">PaymentIntent &amp; Rail</th>
                    <th className="px-4 py-3.5">Customer &amp; @SafiTag</th>
                    <th className="px-4 py-3.5">Destination (Tatum / KTAP)</th>
                    <th className="px-4 py-3.5 text-right">Gross USD</th>
                    <th className="px-4 py-3.5 text-right">Net Credited</th>
                    <th className="px-4 py-3.5 text-right">Fees (Stripe + 3%)</th>
                    <th className="px-4 py-3.5">State</th>
                    <th className="px-4 py-3.5">Timestamp</th>
                    <th className="px-5 py-3.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f1]">
                  {data.payments.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => setSelected(p)}
                      className="cursor-pointer transition hover:bg-[#f6fbf9]"
                    >
                      <td className="px-5 py-3.5">
                        <p className="font-mono text-[11px] font-extrabold text-[#172b28]">
                          {p.intent || p.id.slice(0, 18)}
                        </p>
                        <p className="text-[10.5px] text-[#5c706a]">
                          {p.live ? "LIVE" : "TEST"} • Apple Pay / Google Pay / PayPal / Card
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-extrabold text-[#172b28]">
                          {countryFlagEmoji(p.owner.countryCode)} {p.owner.fullName}
                        </p>
                        <p className="text-[11px] text-[#5c706a]">
                          {p.owner.safiTag ? `@${p.owner.safiTag} • ` : ""}
                          {p.owner.email || "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-extrabold ${
                            p.destination === "TATUM_VAULT"
                              ? "bg-[#e7f7ef] text-[#1c8559]"
                              : "bg-[#eaf3f0] text-[#173c37]"
                          }`}
                        >
                          {p.destination === "TATUM_VAULT" ? (
                            <Coins className="h-3 w-3" />
                          ) : (
                            <CreditCard className="h-3 w-3" />
                          )}
                          {p.destinationLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-extrabold text-[#172b28]">
                        {formatUsd(p.grossUsd)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-extrabold text-[#1c8559]">
                        {formatUsd(p.netUsd)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-[11px] text-[#5c706a]">
                        {formatUsd(p.stripeFeeUsd)} + {formatUsd(p.safipayCommissionUsd)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(p.state)}`}
                        >
                          {p.state}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-[11px] text-[#5c706a]">
                        {formatDateTime(p.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(p);
                          }}
                          className="clay-badge inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold text-[#173c37]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="p-10 text-center text-sm text-[#879a93]">
            {loading ? "Loading Stripe payments..." : "No Stripe funding records found."}
          </div>
        )}
      </section>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102e29]/45 p-4 backdrop-blur-sm">
          <div className="clay-surface w-full max-w-xl rounded-[28px] p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#278b78]">
                  Stripe Funding Record
                </p>
                <h3 className="text-lg font-extrabold text-[#172b28]">
                  {selected.destinationLabel}
                </h3>
                <p className="font-mono text-xs text-[#5c706a]">
                  {selected.intent || selected.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close Stripe payment inspector"
                className="clay-badge flex h-9 w-9 items-center justify-center rounded-xl text-[#173c37]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div className="clay-inset rounded-2xl p-3">
                <p className="text-[10.5px] font-bold uppercase text-[#879a93]">Gross Charged</p>
                <p className="mt-1 font-mono text-lg font-extrabold text-[#172b28]">
                  {formatUsd(selected.grossUsd)}
                </p>
              </div>
              <div className="clay-inset rounded-2xl p-3">
                <p className="text-[10.5px] font-bold uppercase text-[#1c8559]">Net Credited</p>
                <p className="mt-1 font-mono text-lg font-extrabold text-[#1c8559]">
                  {formatUsd(selected.netUsd)}
                </p>
              </div>
            </div>

            <pre className="mt-4 max-h-72 overflow-auto rounded-2xl bg-[#102e29] p-4 font-mono text-[11px] text-[#e7f7ef]">
              {JSON.stringify(selected.raw, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
