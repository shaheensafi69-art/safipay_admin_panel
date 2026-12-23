"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Layers,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
} from "lucide-react";
import { formatDateTime, formatUsd, statusPillClasses } from "@/lib/formatters";

type AnyRow = Record<string, unknown>;

interface DigitalAdminResponse {
  digitalCommerceEnabled: boolean;
  salesEnabled?: boolean;
  environment: string;
  providerConfigured: boolean;
  authMode?: string;
  maskedCredential?: string;
  providers: AnyRow[];
  accounts: AnyRow[];
  categories: AnyRow[];
  offers: AnyRow[];
  pricingRules: AnyRow[];
  orders: AnyRow[];
  attempts: AnyRow[];
  syncRuns: AnyRow[];
  auditEvents: AnyRow[];
  summary: {
    totalOrders: number;
    completedCount: number;
    unknownCount: number;
    grossSalesUsd: number;
    confirmedCostUsd: number;
    netMarginUsd: number;
    activeOffersCount: number;
  };
}

function s(v: unknown, fallback = "—"): string {
  return typeof v === "string" && v ? v : v != null ? String(v) : fallback;
}

function n(v: unknown): number {
  const num = Number(v);
  return Number.isFinite(num) ? num : 0;
}

function computeRetailPreview(
  wholesaleUsd: number,
  rules: AnyRow[],
  offer?: AnyRow,
): { retailUsd: number; originalUsd: number; discountPct: number; marginUsd: number; markupPct: number } {
  const prod = (offer?.digital_products as AnyRow) ?? {};
  const enabledRules = rules.filter((r) => Boolean(r.enabled));
  const rank = (sc: string) =>
    sc === "offer" ? 5 : sc === "product" ? 4 : sc === "brand" ? 3 : sc === "category" ? 2 : 1;
  const matched = enabledRules
    .filter((r) => {
      const sc = String(r.scope || "global");
      if (sc === "global") return true;
      if (!offer) return false;
      if (sc === "offer") return r.scope_id === offer.id;
      if (sc === "product") return r.scope_id === offer.product_id;
      if (sc === "category") return r.scope_id === prod.category_id;
      return false;
    })
    .sort((a, b) => {
      const d = rank(String(b.scope)) - rank(String(a.scope));
      return d !== 0 ? d : n(b.priority) - n(a.priority);
    });

  const best = matched[0];
  const markupBps = best ? n(best.markup_bps) : 300;
  const discountBps = best ? Math.min(5000, Math.max(0, n(best.discount_bps))) : 0;
  const fixedMinor = best ? n(best.fixed_fee_minor) : 0;
  const minMarginMinor = best ? n(best.min_margin_minor) : 10;

  const wholesaleMinor = Math.ceil(wholesaleUsd * 100);
  const pctMinor = Math.ceil((wholesaleMinor * markupBps) / 10000);
  const preDiscountFeeMinor = Math.max(pctMinor + fixedMinor, minMarginMinor);
  const originalMinor = wholesaleMinor + preDiscountFeeMinor;
  const rawDisc = discountBps > 0 ? Math.floor((originalMinor * discountBps) / 10000) : 0;
  const maxDisc = Math.max(0, originalMinor - (wholesaleMinor + minMarginMinor));
  const totalMinor = Math.max(wholesaleMinor + minMarginMinor, originalMinor - Math.min(rawDisc, maxDisc));
  const feeMinor = Math.max(0, totalMinor - wholesaleMinor);
  return {
    retailUsd: totalMinor / 100,
    originalUsd: originalMinor / 100,
    discountPct: discountBps / 100,
    marginUsd: feeMinor / 100,
    markupPct: markupBps / 100,
  };
}

export function DigitalCommerceClient() {
  const [data, setData] = useState<DigitalAdminResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [tab, setTab] = useState<"overview" | "catalog" | "pricing" | "orders" | "logs">("catalog");
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  // Catalog Filters
  const [catSearch, setCatSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [selectedRegion, setSelectedRegion] = useState("ALL");

  // Commission Engine State
  const [ruleScope, setRuleScope] = useState<"global" | "category" | "product" | "offer">("global");
  const [ruleScopeId, setRuleScopeId] = useState("");
  const [markupPct, setMarkupPct] = useState("3.0");
  const [discountPct, setDiscountPct] = useState("0.0");
  const [fixedFeeUsd, setFixedFeeUsd] = useState("0.00");
  const [minMarginUsd, setMinMarginUsd] = useState("0.10");
  const [simCostUsd, setSimCostUsd] = useState("25.00");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/digital", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load Digital Commerce");
      setData(json as DigitalAdminResponse);
    } catch (e) {
      setToast({ ok: false, msg: e instanceof Error ? e.message : "Load error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (payload: Record<string, unknown>, successMsg: string) => {
    setActing(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/digital", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed");
      setToast({ ok: true, msg: successMsg });
      await load();
    } catch (e) {
      setToast({ ok: false, msg: e instanceof Error ? e.message : "Action error" });
    } finally {
      setActing(false);
    }
  };

  const categoryBuckets = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of data?.offers ?? []) {
      const cat = s(o.raw_category, "Uncategorized");
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [data?.offers]);

  const regions = useMemo(() => {
    const set = new Set<string>();
    for (const o of data?.offers ?? []) {
      const r = s(o.raw_region, "").toUpperCase();
      if (r && r !== "—") set.add(r);
    }
    return Array.from(set).sort();
  }, [data?.offers]);

  const filteredOffers = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return (data?.offers ?? []).filter((o) => {
      const cat = s(o.raw_category, "Uncategorized");
      const reg = s(o.raw_region, "GLOBAL").toUpperCase();
      if (selectedCategory !== "ALL" && cat !== selectedCategory) return false;
      if (selectedRegion !== "ALL" && reg !== selectedRegion) return false;
      if (q) {
        const hay = `${s(o.raw_name)} ${s(o.external_product_id)} ${cat} ${reg}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.offers, selectedCategory, selectedRegion, catSearch]);

  const simResult = useMemo(() => {
    const cost = Math.max(0, Number(simCostUsd) || 0);
    const bps = Math.max(0, Math.round((Number(markupPct) || 0) * 100));
    const fixedMinor = Math.max(0, Math.round((Number(fixedFeeUsd) || 0) * 100));
    const minMinor = Math.max(0, Math.round((Number(minMarginUsd) || 0) * 100));
    const costMinor = Math.ceil(cost * 100);
    const feeMinor = Math.max(Math.ceil((costMinor * bps) / 10000) + fixedMinor, minMinor);
    const totalMinor = costMinor + feeMinor;
    return {
      retailUsd: totalMinor / 100,
      profitUsd: feeMinor / 100,
      effectivePct: cost > 0 ? (feeMinor / 100 / cost) * 100 : 0,
    };
  }, [simCostUsd, markupPct, fixedFeeUsd, minMarginUsd]);

  return (
    <div className="space-y-5 pb-10">
      {/* Status & Kill Switch Banner */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
              data?.digitalCommerceEnabled && data?.providerConfigured
                ? "bg-[#e7f7ef] text-[#1c8559]"
                : "bg-[#fef6e7] text-[#c7851c]"
            }`}
          >
            {data?.digitalCommerceEnabled && data?.providerConfigured ? (
              <ShieldCheck className="h-5 w-5" />
            ) : (
              <AlertTriangle className="h-5 w-5" />
            )}
          </span>
          <div>
            <p className="text-sm font-extrabold text-[#172b28]">
              SafiPay × Bitrefill v2 Multi-Provider Engine ({data?.environment?.toUpperCase() || "TEST"})
            </p>
            <p className="text-xs text-[#5c706a]">
              Sales Flag:{" "}
              <strong>{data?.salesEnabled ? "ENABLED" : "DISABLED (Safe Mode)"}</strong> • Auth:{" "}
              <strong>{data?.authMode || "unconfigured"}</strong> ({data?.maskedCredential || "—"})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={acting}
            onClick={() => runAction({ action: "PING_PROVIDER" }, "Bitrefill API pinged.")}
            className="clay-badge rounded-xl px-3 py-2 text-xs font-extrabold text-[#173c37]"
          >
            Test Ping
          </button>
          <button
            type="button"
            disabled={acting}
            onClick={() => runAction({ action: "SYNC_ACCOUNTS" }, "Bitrefill balance synced.")}
            className="clay-badge rounded-xl px-3 py-2 text-xs font-extrabold text-[#173c37]"
          >
            Sync Balance
          </button>
          <button
            type="button"
            disabled={acting}
            onClick={() => runAction({ action: "SYNC_CATALOG" }, "Bitrefill catalog synced.")}
            className="clay-primary-pill rounded-xl px-3.5 py-2 text-xs font-extrabold text-white"
          >
            Sync Catalog Now
          </button>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold text-[#173c37]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </section>

      {toast && (
        <div
          className={`rounded-2xl border px-4 py-3 text-xs font-bold ${
            toast.ok
              ? "border-[#b9e6d0] bg-[#e7f7ef] text-[#1c8559]"
              : "border-[#f5c2c2] bg-[#fdecec] text-[#c93e3e]"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* KPIs */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <p className="text-xs font-bold uppercase tracking-wider text-white/75">
            Gross Digital Sales
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {formatUsd(data?.summary.grossSalesUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-white/80">
            {data?.summary.completedCount ?? 0} completed • {data?.summary.unknownCount ?? 0} pending/unknown
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
            Net Digital Margin
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {formatUsd(data?.summary.netMarginUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Cost: {formatUsd(data?.summary.confirmedCostUsd ?? 0)}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
            Products &amp; Categories
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {data?.offers.length ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            {data?.summary.activeOffersCount ?? 0} active • {categoryBuckets.length} categories
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
            Commercial Accounts
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {data?.accounts.length ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Observed Balance:{" "}
            {formatUsd((data?.accounts ?? []).reduce((acc, a) => acc + n(a.reported_balance), 0))}
          </p>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "catalog", label: `All Products & Categories (${data?.offers.length ?? 0})` },
            { id: "pricing", label: `Commissions & Pricing (${data?.pricingRules.length ?? 0})` },
            { id: "overview", label: "Providers & Accounts" },
            { id: "orders", label: `Orders & Recovery (${data?.orders.length ?? 0})` },
            { id: "logs", label: "Sync & Audit Logs" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              tab === t.id ? "clay-primary-pill text-white" : "clay-badge text-[#173c37]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB: ALL PRODUCTS & CATEGORIES */}
      {tab === "catalog" && (
        <div className="space-y-4">
          {/* Search + Region + Category Chips */}
          <section className="clay-surface space-y-3 rounded-[24px] p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="clay-inset flex flex-1 items-center gap-2 rounded-2xl px-3.5 py-2.5">
                <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
                <input
                  type="text"
                  value={catSearch}
                  onChange={(e) => setCatSearch(e.target.value)}
                  placeholder="Search product name, external ID, category, or region..."
                  className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none"
                />
              </div>

              <select
                value={selectedRegion}
                onChange={(e) => setSelectedRegion(e.target.value)}
                aria-label="Filter by region"
                className="clay-badge rounded-xl px-3 py-2 text-xs font-extrabold text-[#172b28]"
              >
                <option value="ALL">All Regions ({regions.length})</option>
                {regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategory("ALL")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-extrabold ${
                  selectedCategory === "ALL"
                    ? "clay-primary-pill text-white"
                    : "clay-badge text-[#173c37]"
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                All Categories ({data?.offers.length ?? 0})
              </button>
              {categoryBuckets.map(([cat, count]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`rounded-xl px-3 py-1.5 text-[11px] font-extrabold ${
                    selectedCategory === cat
                      ? "clay-primary-pill text-white"
                      : "clay-badge text-[#5c706a]"
                  }`}
                >
                  {cat} ({count})
                </button>
              ))}
            </div>
          </section>

          <section className="clay-surface overflow-hidden rounded-[24px]">
            {filteredOffers.length === 0 ? (
              <div className="p-10 text-center">
                <p className="text-sm font-extrabold text-[#172b28]">
                  No synced products yet
                </p>
                <p className="mt-1 text-xs text-[#5c706a]">
                  Once Bitrefill Business credentials are verified and you click &quot;Sync Catalog Now&quot;, all live
                  categories, wholesale costs, retail prices, and stock levels will appear here.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="divide-y divide-[#eef3f1] md:hidden">
                  {filteredOffers.map((o) => {
                    const price = computeRetailPreview(
                      n(o.wholesale_price),
                      data?.pricingRules ?? [],
                      o,
                    );
                    return (
                      <div key={s(o.id)} className="space-y-2 p-4 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-extrabold text-[#172b28]">{s(o.raw_name)}</p>
                            <p className="text-[11px] text-[#5c706a]">
                              {s(o.raw_category, "Gift Cards")} • {s(o.raw_region, "GLOBAL")}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono font-extrabold text-[#172b28]">
                              {formatUsd(price.retailUsd)}
                            </p>
                            <p className="font-mono text-[10.5px] text-[#1c8559]">
                              +{formatUsd(price.marginUsd)} ({price.markupPct}%)
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono text-[#5c706a]">
                            Cost {formatUsd(n(o.wholesale_price))} • Stock {n(o.provider_stock)}
                          </span>
                          <button
                            type="button"
                            disabled={acting}
                            onClick={() =>
                              runAction(
                                { action: "TOGGLE_OFFER", offerId: o.id, enabled: !o.enabled },
                                `Offer ${o.enabled ? "disabled" : "enabled"}.`,
                              )
                            }
                            className={`rounded-lg px-2.5 py-1 font-extrabold ${
                              o.enabled ? "bg-[#e7f7ef] text-[#1c8559]" : "bg-[#fdecec] text-[#c93e3e]"
                            }`}
                          >
                            {o.enabled ? "ACTIVE" : "HIDDEN"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[920px] text-left text-xs">
                    <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase text-[#879a93]">
                      <tr>
                        <th className="px-5 py-3.5">Product &amp; ID</th>
                        <th className="px-4 py-3.5">Category</th>
                        <th className="px-4 py-3.5">Region</th>
                        <th className="px-4 py-3.5 text-right">Wholesale Cost</th>
                        <th className="px-4 py-3.5 text-right">Customer Price</th>
                        <th className="px-4 py-3.5 text-right">SafiPay Profit</th>
                        <th className="px-4 py-3.5 text-right">Stock</th>
                        <th className="px-5 py-3.5 text-right">Visibility</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef3f1]">
                      {filteredOffers.map((o) => {
                        const prod = (o.digital_products as AnyRow | undefined) ?? {};
                        const price = computeRetailPreview(
                          n(o.wholesale_price),
                          data?.pricingRules ?? [],
                          o,
                        );
                        return (
                          <tr key={s(o.id)} className="transition hover:bg-[#f6fbf9]">
                            <td className="px-5 py-3.5">
                              <div className="flex items-center gap-3">
                                {prod?.image_ref ? (
                                  <img
                                    src={s(prod.image_ref)}
                                    alt={s(o.raw_name)}
                                    className="h-10 w-14 shrink-0 rounded-lg border border-[#e3ece9] bg-white object-contain p-0.5"
                                  />
                                ) : (
                                  <div className="flex h-10 w-14 shrink-0 items-center justify-center rounded-lg bg-[#eaf3f0] text-[10px] font-extrabold text-[#173c37]">
                                    CARD
                                  </div>
                                )}
                                <div className="min-w-0 max-w-[260px]">
                                  <p className="truncate font-extrabold text-[#172b28]">{s(o.raw_name)}</p>
                                  <p className="truncate text-[10.5px] text-[#5c706a]">
                                    {s((prod?.localized_description as AnyRow | undefined)?.en, `Bitrefill #${s(o.external_product_id)}`)}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 text-[10.5px] font-bold text-[#173c37]">
                                {s(o.raw_category, "Gift Cards")}
                              </span>
                            </td>
                            <td className="px-4 py-3.5 font-mono font-bold text-[#5c706a]">
                              {s(o.raw_region, "GLOBAL")}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono font-semibold text-[#5c706a]">
                              {formatUsd(n(o.wholesale_price))}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono text-sm font-extrabold text-[#172b28]">
                              {formatUsd(price.retailUsd)}
                              {price.discountPct > 0 && (
                                <span className="ml-1.5 rounded bg-[#fdecec] px-1.5 py-0.5 text-[10px] font-extrabold text-[#c93e3e]">
                                  -{price.discountPct}%
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono font-bold text-[#1c8559]">
                              +{formatUsd(price.marginUsd)} ({price.markupPct}%)
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono font-bold">
                              {n(o.provider_stock)}
                            </td>
                            <td className="px-5 py-3.5 text-right">
                              <button
                                type="button"
                                disabled={acting}
                                onClick={() =>
                                  runAction(
                                    { action: "TOGGLE_OFFER", offerId: o.id, enabled: !o.enabled },
                                    `Offer ${o.enabled ? "disabled" : "enabled"}.`,
                                  )
                                }
                                className={`rounded-xl px-3 py-1 text-[10.5px] font-extrabold ${
                                  o.enabled
                                    ? "bg-[#e7f7ef] text-[#1c8559]"
                                    : "bg-[#fdecec] text-[#c93e3e]"
                                }`}
                              >
                                {o.enabled ? "ACTIVE" : "HIDDEN"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB: COMMISSIONS & PRICING ENGINE */}
      {tab === "pricing" && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-3">
            {/* Rule Builder */}
            <section className="clay-surface space-y-4 rounded-[24px] p-5 lg:col-span-2">
              <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                <Tag className="h-4 w-4 text-[#278b78]" />
                Commission &amp; Margin Rule Builder
              </h2>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-[#5c706a]">Rule Scope</label>
                  <select
                    value={ruleScope}
                    onChange={(e) => {
                      setRuleScope(e.target.value as typeof ruleScope);
                      setRuleScopeId("");
                    }}
                    className="clay-inset mt-1 w-full rounded-xl px-3 py-2 text-xs font-bold text-[#172b28]"
                  >
                    <option value="global">Global (All Digital Products)</option>
                    <option value="category">By Category</option>
                    <option value="product">By Product</option>
                    <option value="offer">By Specific Offer</option>
                  </select>
                </div>

                {ruleScope !== "global" && (
                  <div>
                    <label className="block text-[11px] font-bold text-[#5c706a]">
                      Target {ruleScope.toUpperCase()}
                    </label>
                    <select
                      value={ruleScopeId}
                      onChange={(e) => setRuleScopeId(e.target.value)}
                      className="clay-inset mt-1 w-full rounded-xl px-3 py-2 text-xs font-bold text-[#172b28]"
                    >
                      <option value="">Select target...</option>
                      {ruleScope === "category" &&
                        (data?.categories ?? []).map((c) => (
                          <option key={s(c.id)} value={s(c.id)}>
                            {s(c.name)}
                          </option>
                        ))}
                      {(ruleScope === "product" || ruleScope === "offer") &&
                        (data?.offers ?? []).map((o) => (
                          <option
                            key={s(o.id)}
                            value={ruleScope === "offer" ? s(o.id) : s(o.product_id)}
                          >
                            {s(o.raw_name)} ({s(o.raw_region)})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-[#5c706a]">
                    Commission % (e.g. 3.0 = 3%)
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    value={markupPct}
                    onChange={(e) => setMarkupPct(e.target.value)}
                    className="clay-inset mt-1 w-full rounded-xl px-3 py-2 font-mono text-xs font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#5c706a]">
                    Discount % (e.g. 1.0 = 1% off)
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    max="50"
                    value={discountPct}
                    onChange={(e) => setDiscountPct(e.target.value)}
                    className="clay-inset mt-1 w-full rounded-xl px-3 py-2 font-mono text-xs font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#5c706a]">
                    Fixed Fee (USD)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={fixedFeeUsd}
                    onChange={(e) => setFixedFeeUsd(e.target.value)}
                    className="clay-inset mt-1 w-full rounded-xl px-3 py-2 font-mono text-xs font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#5c706a]">
                    Minimum Margin Floor (USD)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={minMarginUsd}
                    onChange={(e) => setMinMarginUsd(e.target.value)}
                    className="clay-inset mt-1 w-full rounded-xl px-3 py-2 font-mono text-xs font-bold"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={acting || (ruleScope !== "global" && !ruleScopeId)}
                onClick={() =>
                  runAction(
                    {
                      action: "CREATE_PRICING_RULE",
                      scope: ruleScope,
                      scopeId: ruleScope === "global" ? null : ruleScopeId,
                      markupBps: Math.max(0, Math.round((Number(markupPct) || 0) * 100)),
                      discountBps: Math.max(0, Math.min(5000, Math.round((Number(discountPct) || 0) * 100))),
                      fixedFeeMinor: Math.max(0, Math.round((Number(fixedFeeUsd) || 0) * 100)),
                      minMarginMinor: Math.max(0, Math.round((Number(minMarginUsd) || 0) * 100)),
                    },
                    "New commission rule published.",
                  )
                }
                className="clay-primary-pill rounded-xl px-5 py-2.5 text-xs font-extrabold text-white disabled:opacity-50"
              >
                Publish Commission Rule
              </button>
            </section>

            {/* Live Commission Simulator */}
            <section className="clay-surface space-y-3 rounded-[24px] p-5">
              <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                <Calculator className="h-4 w-4 text-[#278b78]" />
                Live Profit Preview
              </h2>
              <div>
                <label className="block text-[11px] font-bold text-[#5c706a]">
                  Sample Wholesale Cost (USD)
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={simCostUsd}
                  onChange={(e) => setSimCostUsd(e.target.value)}
                  className="clay-inset mt-1 w-full rounded-xl px-3 py-2 font-mono text-sm font-extrabold"
                />
              </div>
              <div className="clay-inset space-y-2 rounded-2xl p-4 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#5c706a]">Customer Pays</span>
                  <span className="font-mono text-sm font-extrabold text-[#172b28]">
                    {formatUsd(simResult.retailUsd)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5c706a]">SafiPay Commission</span>
                  <span className="font-mono font-extrabold text-[#1c8559]">
                    +{formatUsd(simResult.profitUsd)} ({simResult.effectivePct.toFixed(2)}%)
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* Active Rules List with 1-Click Increase / Decrease */}
          <section className="clay-surface space-y-3 rounded-[24px] p-5">
            <h3 className="text-sm font-extrabold text-[#173c37]">
              Active &amp; Historical Commission Rules ({data?.pricingRules.length ?? 0})
            </h3>
            <div className="space-y-2.5">
              {(data?.pricingRules ?? []).map((r) => {
                const bps = n(r.markup_bps);
                return (
                  <div
                    key={s(r.id)}
                    className="clay-inset flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-[#173c37] px-2 py-0.5 text-[10px] font-extrabold uppercase text-white">
                          {s(r.scope)}
                        </span>
                        <span className="font-mono text-sm font-extrabold text-[#172b28]">
                          {(bps / 100).toFixed(2)}%
                        </span>
                        <span className="text-[#5c706a]">
                          + {formatUsd(n(r.fixed_fee_minor) / 100)} fixed • min{" "}
                          {formatUsd(n(r.min_margin_minor) / 100)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#879a93]">
                        v{n(r.version)} • Updated by {s(r.audit_actor)}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={acting || bps < 50}
                        onClick={() =>
                          runAction(
                            {
                              action: "UPDATE_PRICING_RULE",
                              ruleId: r.id,
                              markupBps: Math.max(0, bps - 50),
                            },
                            `Commission decreased to ${((bps - 50) / 100).toFixed(2)}%.`,
                          )
                        }
                        className="clay-badge inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-mono text-[11px] font-extrabold text-[#c93e3e] disabled:opacity-40"
                      >
                        <Minus className="h-3 w-3" />
                        0.5%
                      </button>
                      <button
                        type="button"
                        disabled={acting}
                        onClick={() =>
                          runAction(
                            {
                              action: "UPDATE_PRICING_RULE",
                              ruleId: r.id,
                              markupBps: bps + 50,
                            },
                            `Commission increased to ${((bps + 50) / 100).toFixed(2)}%.`,
                          )
                        }
                        className="clay-badge inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-mono text-[11px] font-extrabold text-[#1c8559]"
                      >
                        <Plus className="h-3 w-3" />
                        0.5%
                      </button>
                      <button
                        type="button"
                        disabled={acting}
                        onClick={() =>
                          runAction(
                            {
                              action: "UPDATE_PRICING_RULE",
                              ruleId: r.id,
                              enabled: !r.enabled,
                            },
                            `Rule ${r.enabled ? "paused" : "enabled"}.`,
                          )
                        }
                        className={`rounded-xl px-3 py-1.5 text-[11px] font-extrabold ${
                          r.enabled
                            ? "bg-[#e7f7ef] text-[#1c8559]"
                            : "bg-[#fdecec] text-[#c93e3e]"
                        }`}
                      >
                        {r.enabled ? "ACTIVE" : "PAUSED"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB: PROVIDERS & ACCOUNTS */}
      {tab === "overview" && (
        <section className="grid gap-4 lg:grid-cols-2">
          <div className="clay-surface space-y-3 rounded-[24px] p-5">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
              <Sparkles className="h-4 w-4 text-[#278b78]" />
              Registered Providers
            </h2>
            {(data?.providers ?? []).map((p) => (
              <div
                key={s(p.id)}
                className="clay-inset flex items-center justify-between rounded-2xl p-4 text-xs"
              >
                <div>
                  <p className="font-extrabold text-[#172b28]">{s(p.name)}</p>
                  <p className="font-mono text-[11px] text-[#5c706a]">
                    slug: {s(p.slug)} • ref: {s(p.config_ref)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={acting}
                  onClick={() =>
                    runAction(
                      { action: "TOGGLE_PROVIDER", providerId: p.id, enabled: !p.enabled },
                      `Provider ${p.enabled ? "paused" : "enabled"}.`,
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-extrabold ${
                    p.enabled ? "bg-[#e7f7ef] text-[#1c8559]" : "bg-[#fdecec] text-[#c93e3e]"
                  }`}
                >
                  {p.enabled ? (
                    <PauseCircle className="h-3.5 w-3.5" />
                  ) : (
                    <PlayCircle className="h-3.5 w-3.5" />
                  )}
                  {p.enabled ? "ACTIVE (Pause)" : "PAUSED (Enable)"}
                </button>
              </div>
            ))}
          </div>

          <div className="clay-surface space-y-3 rounded-[24px] p-5">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
              <CheckCircle2 className="h-4 w-4 text-[#278b78]" />
              Provider Commercial Accounts
            </h2>
            {(data?.accounts ?? []).length === 0 ? (
              <p className="text-xs text-[#879a93]">
                No Bitrefill balance synced yet. Click &quot;Sync Balance&quot;.
              </p>
            ) : (
              (data?.accounts ?? []).map((a) => (
                <div
                  key={s(a.id)}
                  className="clay-inset flex items-center justify-between rounded-2xl p-4 text-xs"
                >
                  <div>
                    <p className="font-mono font-extrabold text-[#172b28]">
                      Account #{s(a.external_account_id)} ({s(a.currency)})
                    </p>
                    <p className="text-[11px] text-[#5c706a]">
                      {s(a.environment)} • Observed: {formatDateTime(s(a.observed_at, ""))}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-sm font-extrabold text-[#172b28]">
                      {formatUsd(n(a.reported_balance))}
                    </p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                        s(a.provider_status),
                      )}`}
                    >
                      {s(a.provider_status)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* TAB: ORDERS & RECOVERY */}
      {tab === "orders" && (
        <section className="clay-surface overflow-hidden rounded-[24px]">
          {(data?.orders ?? []).length === 0 ? (
            <div className="p-8 text-center text-xs text-[#879a93]">
              No digital orders recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-[#eef3f1]">
              {(data?.orders ?? []).map((o) => {
                const attempt = (data?.attempts ?? []).find((a) => a.order_id === o.id);
                return (
                  <div
                    key={s(o.id)}
                    className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs"
                  >
                    <div>
                      <p className="font-mono font-extrabold text-[#172b28]">
                        Order {s(o.id).slice(0, 12)} • {n(o.quantity)}x
                      </p>
                      <p className="text-[11px] text-[#5c706a]">
                        Ref: {s(attempt?.reference_id)} • {formatDateTime(s(o.created_at, ""))}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-extrabold">
                        {formatUsd(n(o.sale_total_minor) / 100)}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                          s(o.state),
                        )}`}
                      >
                        {s(o.state)}
                      </span>
                      {attempt?.reference_id ? (
                        <button
                          type="button"
                          disabled={acting}
                          onClick={() =>
                            runAction(
                              { action: "CHECK_ORDER_STATUS", referenceId: attempt.reference_id },
                              "Checked provider status via GET /get-order.",
                            )
                          }
                          className="clay-badge rounded-lg px-2.5 py-1 text-[10.5px] font-extrabold text-[#173c37]"
                        >
                          Lookup Status
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB: SYNC & AUDIT LOGS */}
      {tab === "logs" && (
        <section className="grid gap-4 lg:grid-cols-2">
          <div className="clay-surface space-y-2 rounded-[24px] p-5">
            <h3 className="text-sm font-extrabold text-[#173c37]">Sync Runs</h3>
            {(data?.syncRuns ?? []).map((r) => (
              <div key={s(r.id)} className="clay-inset rounded-xl p-3 text-xs">
                <div className="flex justify-between font-bold">
                  <span>
                    {s(r.sync_type)} ({s(r.environment)})
                  </span>
                  <span className={r.status === "SUCCEEDED" ? "text-[#1c8559]" : "text-[#c93e3e]"}>
                    {s(r.status)}
                  </span>
                </div>
                <p className="text-[11px] text-[#5c706a]">
                  {s(r.error_message, `${n(r.items_processed)} items`)}
                </p>
              </div>
            ))}
          </div>
          <div className="clay-surface space-y-2 rounded-[24px] p-5">
            <h3 className="text-sm font-extrabold text-[#173c37]">Audit Events</h3>
            {(data?.auditEvents ?? []).map((ev) => (
              <div key={s(ev.id)} className="clay-inset rounded-xl p-3 text-xs">
                <div className="flex justify-between font-bold">
                  <span>{s(ev.action)}</span>
                  <span className="text-[10.5px] text-[#5c706a]">{s(ev.actor)}</span>
                </div>
                <p className="text-[11px] text-[#879a93]">
                  {formatDateTime(s(ev.created_at, ""))}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
