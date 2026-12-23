"use client";

import React, { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import {
  Activity,
  Ban,
  CreditCard,
  Eye,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  Snowflake,
  Unlock,
  Wifi,
  X,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

type AnyRow = Record<string, unknown>;

interface CardItem {
  id: string;
  sourceTable: "virtual_cards" | "cards" | "wallester_cards";
  userId: string;
  providerCardId: string;
  last4: string;
  maskedPan: string;
  expiryMonth: string;
  expiryYear: string;
  label: string;
  cardType: string;
  status: string;
  cumulative60dVolume: number;
  dailyLimit: number;
  monthlyLimit: number;
  cardBalanceUsd?: number;
  accepted60DayPolicy: boolean;
  daysSinceActivity: number;
  atDormancyRisk: boolean;
  alert45dSent: boolean;
  alert55dSent: boolean;
  issuedAt: string;
  lastActivityAt: string;
  closedAt: string;
  recentTransactions: AnyRow[];
  owner: {
    fullName: string;
    safiTag: string;
    email: string;
    phone: string;
    countryCode: string;
    kycStatus: string;
    walletBalanceUsd: number;
    tatumBalanceUsd?: number;
    ktapBalanceUsd?: number;
    latestIp: string;
    latestDevice: string;
  };
}

interface CardsResponse {
  cards: CardItem[];
  summary: {
    totalCards: number;
    activeCount: number;
    frozenCount: number;
    closedCount: number;
    openCount: number;
    atRiskCount: number;
    ktapMonthlyMaintenanceUsd: number;
    declineRatePercent: number;
    totalCardTxCount: number;
  };
}

function s(v: unknown, fallback = "—"): string {
  return typeof v === "string" && v ? v : v != null ? String(v) : fallback;
}

function n(v: unknown): number {
  const num = Number(v);
  return Number.isFinite(num) ? num : 0;
}

export function CardsConsoleClient() {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<CardsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<CardItem | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadCards = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/cards?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load cards");
    return json as CardsResponse;
  }, [statusFilter, query]);

  const refreshCards = useCallback(async () => {
    setLoading(true);
    try {
      const json = await loadCards();
      setData(json);
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to load cards",
      });
    } finally {
      setLoading(false);
    }
  }, [loadCards]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadCards()
        .then((json) => setData(json))
        .catch((e) =>
          setToast({
            ok: false,
            msg: e instanceof Error ? e.message : "Failed to load cards",
          })
        )
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadCards]);

  const runCardAction = async (action: "FREEZE" | "UNFREEZE" | "CLOSE") => {
    if (!selected) return;
    setSubmitting(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/cards", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cardId: selected.id,
          userId: selected.userId,
          sourceTable: selected.sourceTable,
          action,
          reason: actionReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Card update failed");

      setToast({
        ok: true,
        msg: `Card •••• ${selected.last4} marked ${json.nextStatus}${
          json.emailSent ? " (Customer emailed)" : ""
        }`,
      });
      setSelected(null);
      setActionReason("");
      await refreshCards();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to update card",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      {/* KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Total Cards
            </span>
            <CreditCard className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : data?.summary.totalCards ?? 0}
          </p>
          <p className="mt-1 text-xs text-white/80">
            {data?.summary.activeCount ?? 0} Active • {data?.summary.frozenCount ?? 0} Frozen
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
            Open Billable Cards
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.openCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Active + Frozen combined
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
            60d / $200 Risk
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.atRiskCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Below $200 qualifying volume
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
            Ktap Card Fee/Mo
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : formatUsd(data?.summary.ktapMonthlyMaintenanceUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">$2.00 per open card</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
            Decline Rate Watch
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {(data?.summary.declineRatePercent ?? 0).toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Target strictly &lt; 20.0%
          </p>
        </div>
      </section>

      {/* Toolbar */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search cardholder name, @SafiTag, email, last 4 digits, or Ktap Card ID..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {["ALL", "ACTIVE", "FROZEN", "AT_RISK", "CLOSED"].map((st) => (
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
              {st.replace("_", " ")}
            </button>
          ))}

          <button
            type="button"
            onClick={refreshCards}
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

      {/* Cards Inventory Table */}
      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.cards.length > 0 ? (
          <>
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.cards.map((card) => {
                const pct = Math.min(100, (card.cumulative60dVolume / 200) * 100);
                return (
                  <div
                    key={`${card.sourceTable}_${card.id}_mob`}
                    onClick={() => setSelected(card)}
                    className="cursor-pointer space-y-2.5 p-4 active:bg-[#f6fbf9]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-sm font-extrabold text-[#172b28]">
                          •••• {card.last4}{" "}
                          <span className="text-[11px] font-semibold text-[#5c706a]">
                            Exp {card.expiryMonth}/{card.expiryYear.slice(-2)}
                          </span>
                        </p>
                        <p className="truncate text-xs font-bold text-[#173c37]">
                          {countryFlagEmoji(card.owner.countryCode)}{" "}
                          {card.owner.fullName}
                        </p>
                        <p className="truncate text-[11px] text-[#5c706a]">
                          {card.owner.email}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(card.status)}`}
                      >
                        {card.status}
                      </span>
                    </div>
                    <div>
                      <div className="flex justify-between font-mono text-[11px] font-bold">
                        <span>60d: {formatUsd(card.cumulative60dVolume)} / $200</span>
                        <span className="text-[#173c37]">
                          Wallet: {formatUsd(card.owner.walletBalanceUsd)}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#e6eeeb]">
                        <div
                          className={`h-full rounded-full ${
                            pct >= 100 ? "bg-[#249b69]" : "bg-[#278b78]"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Virtual Card &amp; Provider ID</th>
                  <th className="px-4 py-3.5">Cardholder &amp; Owner Info</th>
                  <th className="px-4 py-3.5">60-Day ($200) Compliance</th>
                  <th className="px-4 py-3.5 text-right">Owner Wallet</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Issued Date</th>
                  <th className="px-5 py-3.5 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.cards.map((card) => {
                  const pct = Math.min(100, (card.cumulative60dVolume / 200) * 100);
                  return (
                    <tr
                      key={`${card.sourceTable}_${card.id}`}
                      onClick={() => setSelected(card)}
                      className="cursor-pointer transition hover:bg-[#f6fbf9]"
                    >
                      <td className="px-5 py-3.5">
                        <p className="font-mono text-sm font-extrabold text-[#172b28]">
                          •••• •••• •••• {card.last4}
                        </p>
                        <p className="text-[11px] font-semibold text-[#5c706a]">
                          Exp {card.expiryMonth}/{card.expiryYear.slice(-2)} •{" "}
                          <span className="font-mono">{card.providerCardId.slice(0, 14)}</span>
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <p className="font-extrabold text-[#172b28]">
                          {countryFlagEmoji(card.owner.countryCode)} {card.owner.fullName}
                        </p>
                        <p className="text-[11px] text-[#5c706a]">
                          {card.owner.safiTag ? `@${card.owner.safiTag} • ` : ""}
                          {card.owner.email}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="w-44">
                          <div className="flex justify-between font-mono text-[11px] font-bold">
                            <span>{formatUsd(card.cumulative60dVolume)}</span>
                            <span className="text-[#879a93]">/ $200</span>
                          </div>
                          <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[#e6eeeb]">
                            <div
                              className={`h-full rounded-full ${
                                pct >= 100 ? "bg-[#249b69]" : "bg-[#278b78]"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <p className="mt-0.5 text-[10px] text-[#879a93]">
                            {card.daysSinceActivity}d since activity
                            {card.alert55dSent
                              ? " • 55d Alert Sent"
                              : card.alert45dSent
                              ? " • 45d Alert Sent"
                              : ""}
                          </p>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <p className="font-mono font-extrabold text-[#172b28]">
                          {formatUsd(card.cardBalanceUsd ?? 0)}
                        </p>
                        <p className="font-mono text-[10px] text-[#278b78]">
                          Tatum {formatUsd(card.owner.tatumBalanceUsd ?? 0)} • All {formatUsd(card.owner.walletBalanceUsd)}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                            card.status
                          )}`}
                        >
                          {card.status}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 text-[11px] text-[#5c706a]">
                        {formatDateTime(card.issuedAt)}
                      </td>

                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(card);
                          }}
                          className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </>
        ) : (
          <div className="p-12 text-center">
            <CreditCard className="mx-auto h-10 w-10 text-[#879a93]" />
            <p className="mt-3 text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading issued SafiPay Virtual Visa cards..."
                : "No virtual Visa cards issued yet"}
            </p>
            <p className="mt-1 text-xs text-[#879a93]">
              Once KYC-approved users pay the $8.00 issuance fee and activate
              their virtual Visa via Ktap, cards and 60-day lifecycle gauges
              appear here live.
            </p>
          </div>
        )}
      </section>

      {/* Card 360 Inspector Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close card inspector"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />

          <aside className="relative z-10 flex h-full w-full max-w-3xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-[#172b28]">
                  Virtual Card •••• {selected.last4}
                </h2>
                <p className="text-xs text-[#5c706a]">
                  Holder: {selected.owner.fullName} • {selected.owner.email}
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
              {/* Signature Matte Obsidian & Half-Watermark Visual Card Preview */}
              <div className="relative mx-auto h-52 w-full max-w-md overflow-hidden rounded-[26px] border border-[#d8be7a]/30 bg-gradient-to-br from-[#1f2726] via-[#121817] to-[#0a0f0f] p-6 text-white shadow-2xl">
                <div className="pointer-events-none absolute -top-6 -right-20 h-64 w-64 opacity-20">
                  <Image
                    src="/bgr_logo.png"
                    alt="SafiPay Watermark"
                    width={256}
                    height={256}
                    className="h-full w-full object-contain"
                  />
                </div>

                <div className="relative flex h-full flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-extrabold">SafiPay</p>
                      <p className="text-[9px] font-bold tracking-[0.16em] text-[#e5c97b]">
                        VIRTUAL PLATINUM
                      </p>
                    </div>
                    <span className="rounded-full bg-white/15 px-3 py-0.5 text-[10px] font-extrabold">
                      {selected.status}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="h-7 w-10 rounded-md border border-[#fff0c2]/50 bg-gradient-to-br from-[#f3de9c] via-[#d0ae5b] to-[#9f7e34]" />
                    <Wifi className="h-4 w-4 rotate-90 text-white/65" />
                  </div>

                  <p className="font-mono text-lg font-bold tracking-[0.16em]">
                    {selected.maskedPan}
                  </p>

                  <div className="flex items-end justify-between">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">
                        {selected.owner.fullName}
                      </p>
                      <p className="font-mono text-xs font-bold">
                        EXP {selected.expiryMonth}/{selected.expiryYear.slice(-2)}
                      </p>
                    </div>
                    <span className="text-xl font-black italic">VISA</span>
                  </div>
                </div>
              </div>

              {/* Card Details & Owner Metadata */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="clay-surface rounded-[24px] p-5 text-xs">
                  <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-[#173c37]">
                    <Activity className="h-4 w-4 text-[#278b78]" />
                    60-Day Lifecycle &amp; Limits
                  </h3>
                  <div className="mt-3 divide-y divide-[#eef3f1]">
                    {[
                      ["Provider Card ID", selected.providerCardId],
                      ["Source Table", selected.sourceTable],
                      ["60-Day Qualifying Spend", formatUsd(selected.cumulative60dVolume)],
                      ["Daily / Monthly Limit", `${formatUsd(selected.dailyLimit)} / ${formatUsd(selected.monthlyLimit)}`],
                      ["Days Since Activity", `${selected.daysSinceActivity} days`],
                      ["Accepted 60d Policy", selected.accepted60DayPolicy ? "Yes" : "No"],
                      ["Issued At", formatDateTime(selected.issuedAt)],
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
                    Cardholder Account &amp; Risk
                  </h3>
                  <div className="mt-3 divide-y divide-[#eef3f1]">
                    {[
                      ["Owner Name", selected.owner.fullName],
                      ["@SafiTag", selected.owner.safiTag ? `@${selected.owner.safiTag}` : "—"],
                      ["Email", selected.owner.email || "—"],
                      ["Phone", selected.owner.phone || "—"],
                      ["KYC Status", selected.owner.kycStatus],
                      ["Wallet Balance", formatUsd(selected.owner.walletBalanceUsd)],
                      ["Latest IP / Device", `${selected.owner.latestIp || "—"} • ${selected.owner.latestDevice || "—"}`],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2 py-2">
                        <span className="font-semibold text-[#879a93]">{k}</span>
                        <span className="text-right font-bold text-[#172b28]">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Admin Card Actions */}
              <div className="clay-surface space-y-3 rounded-[24px] p-5">
                <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                  <ShieldAlert className="h-4 w-4 text-[#278b78]" />
                  Card Control Actions (Live DB + Auto-Email)
                </h3>
                <input
                  type="text"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="Optional compliance reason for freeze/closure notice..."
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 text-xs font-medium text-[#172b28] placeholder-[#879a93] focus:outline-none"
                />
                <div className="flex flex-wrap gap-3">
                  {selected.status !== "FROZEN" && selected.status !== "CLOSED" && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => runCardAction("FREEZE")}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#fef6e7] py-3 text-xs font-extrabold text-[#c7851c]"
                    >
                      <Snowflake className="h-4 w-4" /> Freeze Card
                    </button>
                  )}
                  {selected.status === "FROZEN" && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => runCardAction("UNFREEZE")}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#e7f7ef] py-3 text-xs font-extrabold text-[#1c8559]"
                    >
                      <Unlock className="h-4 w-4" /> Unfreeze Card
                    </button>
                  )}
                  {selected.status !== "CLOSED" && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => runCardAction("CLOSE")}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#fdecec] py-3 text-xs font-extrabold text-[#c93e3e]"
                    >
                      <Ban className="h-4 w-4" /> Close Card Permanently
                    </button>
                  )}
                </div>
              </div>

              {/* Recent Card Transactions */}
              <div className="clay-surface overflow-hidden rounded-[24px]">
                <div className="border-b border-[#eef3f1] px-5 py-3.5">
                  <h3 className="text-sm font-extrabold text-[#173c37]">
                    Card Transactions ({selected.recentTransactions.length})
                  </h3>
                </div>
                {selected.recentTransactions.length === 0 ? (
                  <p className="p-5 text-xs text-[#879a93]">
                    No authorizations or settlements recorded on this card yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[#eef3f1]">
                    {selected.recentTransactions.map((tx, idx) => (
                      <div
                        key={s(tx.id, String(idx))}
                        className="flex items-center justify-between px-5 py-3 text-xs"
                      >
                        <div>
                          <p className="font-bold text-[#172b28]">
                            {s(tx.merchant_name, s(tx.tx_type))}
                          </p>
                          <p className="text-[11px] text-[#879a93]">
                            {s(tx.tx_type)} • {formatDateTime(s(tx.created_at, ""))}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-mono font-extrabold text-[#172b28]">
                            {formatUsd(n(tx.billing_amount_usd))}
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
