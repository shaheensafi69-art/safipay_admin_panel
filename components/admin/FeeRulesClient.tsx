"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Coins,
  CreditCard,
  RefreshCw,
  Save,
  ShieldAlert,
  Wallet,
} from "lucide-react";

interface PlatformSettingsData {
  card_issuance_fee_usd: number;
  min_initial_card_load_usd: number;
  crypto_topup_fee_percent: number;
  visa_direct_deposit_fee_percent: number;
  fx_markup_percent: number;
  inactivity_max_days: number;
  inactivity_min_volume_usd: number;
  free_declines_per_month: number;
  decline_penalty_usd: number;
  ktap_monthly_per_card_usd: number;
  ktap_funding_fee_percent: number;
  ktap_usd_tx_percent: number;
  ktap_fx_tx_percent: number;
  ktap_monthly_minimum_usd: number;
  max_decline_rate_percent: number;
  p2p_transfer_fee_percent: number;
  deposit_fee_fixed_usd?: number;
  card_monthly_fee_usd?: number;
  card_topup_fee_percent?: number;
  card_unload_fee_percent?: number;
  p2p_transfer_fee_flat_usd?: number;
  crypto_withdrawal_fee_fixed_usd?: number;
  crypto_withdrawal_fee_percent?: number;
  maintenance_mode: boolean;
}

type FeeCategory = "all" | "ktap" | "tatum" | "stripe" | "p2p";

export function FeeRulesClient() {
  const [settings, setSettings] = useState<PlatformSettingsData | null>(null);
  const [currencies, setCurrencies] = useState<Array<Record<string, unknown>>>([]);
  const [activeTab, setActiveTab] = useState<FeeCategory>("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/fees", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        setSettings(json.settings);
        setCurrencies(json.currencies ?? []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const updateNum = (field: keyof PlatformSettingsData, val: string) => {
    if (!settings) return;
    setSettings({ ...settings, [field]: Number(val) || 0 });
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/fees", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update fee rules");
      setSettings(json.settings);
      setToast({
        ok: true,
        msg: "Live business rules & categorized fee schedule saved to Supabase platform_settings.",
      });
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading || !settings) {
    return (
      <div className="clay-surface rounded-[26px] p-10 text-center text-sm font-bold text-[#5c706a]">
        Loading live business rules from Supabase platform_settings...
      </div>
    );
  }

  const renderField = (f: {
    key: keyof PlatformSettingsData;
    label: string;
    hint: string;
  }) => (
    <div key={String(f.key)}>
      <label className="block text-xs font-bold text-[#172b28]">{f.label}</label>
      <p className="mb-1.5 text-[10.5px] text-[#879a93]">{f.hint}</p>
      <input
        type="number"
        step="0.01"
        value={Number(settings[f.key] ?? 0)}
        onChange={(e) => updateNum(f.key, e.target.value)}
        className="clay-inset w-full rounded-2xl px-4 py-2.5 font-mono text-sm font-bold text-[#172b28] focus:outline-none"
      />
    </div>
  );

  const show = (cat: Exclude<FeeCategory, "all">) =>
    activeTab === "all" || activeTab === cat;

  return (
    <div className="space-y-5 pb-10">
      {/* Header + Save */}
      <div className="clay-surface flex flex-wrap items-center justify-between gap-4 rounded-[26px] p-5">
        <div>
          <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#278b78]">
            Categorized Rule Engine • KTAP · Tatum · Stripe · P2P
          </span>
          <h2 className="mt-1 text-lg font-extrabold text-[#172b28]">
            Fee &amp; Rule Engine by Rail
          </h2>
          <p className="text-xs text-[#5c706a]">
            Changes saved here immediately synchronize with the Flutter mobile app
            and backend settlement engines.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="clay-primary-pill flex items-center gap-2 rounded-2xl px-6 py-3 text-xs font-extrabold text-white disabled:opacity-60"
        >
          {saving ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          Save All Business Rules
        </button>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: "all", label: "All Systems" },
          { id: "ktap", label: "KTAP Virtual Cards" },
          { id: "tatum", label: "Tatum Crypto Vault" },
          { id: "stripe", label: "Stripe & Wallets" },
          { id: "p2p", label: "P2P, Visa Direct & FX" },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as FeeCategory)}
            className={`rounded-2xl px-4 py-2 text-xs font-extrabold transition ${
              activeTab === tab.id
                ? "clay-primary-pill text-white"
                : "clay-badge text-[#173c37]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {toast && (
        <div
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-bold sm:text-sm ${
            toast.ok
              ? "border-[#bde6d3] bg-[#e7f7ef] text-[#1c8559]"
              : "border-[#f5c2c2] bg-[#fdecec] text-[#c93e3e]"
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {toast.msg}
        </div>
      )}

      {/* Categorized Sections */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* 1. KTAP Virtual Cards */}
        {show("ktap") && (
          <div className="clay-surface space-y-4 rounded-[26px] p-6">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                <CreditCard className="h-4 w-4 text-[#278b78]" />
                1. KTAP Virtual Cards &amp; Issuance
              </h3>
              <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold text-[#1d7463]">
                KTAP
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                {
                  key: "card_issuance_fee_usd",
                  label: "Card Issuance Fee (USD)",
                  hint: "Default $8.00 one-time issuance",
                },
                {
                  key: "min_initial_card_load_usd",
                  label: "Minimum Initial Load (USD)",
                  hint: "Default $10.00 minimum",
                },
                {
                  key: "card_monthly_fee_usd",
                  label: "Monthly Card Fee (USD)",
                  hint: "Default $2.99/mo (KTAP cost $2.00)",
                },
                {
                  key: "card_topup_fee_percent",
                  label: "Wallet -> Card Top-Up (%)",
                  hint: "Default 1.50%",
                },
                {
                  key: "card_unload_fee_percent",
                  label: "Card -> Wallet Unload (%)",
                  hint: "Default 1.00%",
                },
                {
                  key: "inactivity_max_days",
                  label: "60-Day Activity Window (Days)",
                  hint: "Mandatory evaluation window (60)",
                },
                {
                  key: "inactivity_min_volume_usd",
                  label: "Minimum Qualifying Spend (USD)",
                  hint: "Auto-close below threshold ($200)",
                },
                {
                  key: "free_declines_per_month",
                  label: "Free Declines / Month",
                  hint: "Grace declines before penalty (3)",
                },
                {
                  key: "decline_penalty_usd",
                  label: "Decline Penalty (USD)",
                  hint: "Per excessive decline ($0.30)",
                },
                {
                  key: "max_decline_rate_percent",
                  label: "Decline Rate Ceiling (%)",
                  hint: "KTAP hard compliance limit (20%)",
                },
              ].map((f) =>
                renderField({
                  key: f.key as keyof PlatformSettingsData,
                  label: f.label,
                  hint: f.hint,
                })
              )}
            </div>
          </div>
        )}

        {/* 2. KTAP B2B Provider Economics */}
        {show("ktap") && (
          <div className="clay-surface space-y-4 rounded-[26px] p-6">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                <Building2 className="h-4 w-4 text-[#278b78]" />
                2. KTAP B2B Provider Cost Model (P&amp;L)
              </h3>
              <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold text-[#1d7463]">
                KTAP Cost
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                {
                  key: "ktap_monthly_per_card_usd",
                  label: "KTAP Monthly / Open Card (USD)",
                  hint: "Default $2.00 / month / card",
                },
                {
                  key: "ktap_funding_fee_percent",
                  label: "KTAP Funding Fee (%)",
                  hint: "Default 2.00% commercial rate",
                },
                {
                  key: "ktap_usd_tx_percent",
                  label: "KTAP USD Spend Fee (%)",
                  hint: "Default 1.50%",
                },
                {
                  key: "ktap_fx_tx_percent",
                  label: "KTAP Non-USD FX Spend (%)",
                  hint: "Default 3.00%",
                },
                {
                  key: "ktap_monthly_minimum_usd",
                  label: "KTAP Monthly Minimum (USD)",
                  hint: "Default $2,000.00",
                },
              ].map((f) =>
                renderField({
                  key: f.key as keyof PlatformSettingsData,
                  label: f.label,
                  hint: f.hint,
                })
              )}
            </div>
          </div>
        )}

        {/* 3. Tatum Crypto Vault & On-Chain */}
        {show("tatum") && (
          <div className="clay-surface space-y-4 rounded-[26px] p-6">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                <Coins className="h-4 w-4 text-[#278b78]" />
                3. Tatum Crypto Vault &amp; On-Chain Rails
              </h3>
              <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold text-[#1d7463]">
                Tatum
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                {
                  key: "crypto_topup_fee_percent",
                  label: "USDT / USDC Deposit Fee (%)",
                  hint: "Applied on TRC-20 & Polygon deposits (3.25%)",
                },
                {
                  key: "deposit_fee_fixed_usd",
                  label: "Fixed Deposit Fee (USD)",
                  hint: "Flat on-chain processing fee (default $0.00)",
                },
                {
                  key: "crypto_withdrawal_fee_fixed_usd",
                  label: "Crypto Withdrawal Fixed (USD)",
                  hint: "Network & gas allocation (default $2.00)",
                },
                {
                  key: "crypto_withdrawal_fee_percent",
                  label: "Crypto Withdrawal Fee (%)",
                  hint: "Percentage commission on outbound send (1.00%)",
                },
              ].map((f) =>
                renderField({
                  key: f.key as keyof PlatformSettingsData,
                  label: f.label,
                  hint: f.hint,
                })
              )}
            </div>
          </div>
        )}

        {/* 4. Stripe Card & Express Wallets */}
        {show("stripe") && (
          <div className="clay-surface space-y-4 rounded-[26px] p-6">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                <Wallet className="h-4 w-4 text-[#278b78]" />
                4. Stripe Checkout (Card, Apple Pay, Google Pay, PayPal)
              </h3>
              <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold text-[#1d7463]">
                Stripe
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="clay-inset rounded-2xl p-3.5">
                <div className="text-[11px] font-bold text-[#5c706a]">
                  Stripe Processing
                </div>
                <div className="mt-1 font-mono text-lg font-extrabold text-[#172b28]">
                  3.00%
                </div>
                <div className="text-[10px] text-[#879a93]">
                  STRIPE_PROCESSING_BPS=300
                </div>
              </div>
              <div className="clay-inset rounded-2xl p-3.5">
                <div className="text-[11px] font-bold text-[#5c706a]">
                  SafiPay Commission
                </div>
                <div className="mt-1 font-mono text-lg font-extrabold text-[#172b28]">
                  3.00%
                </div>
                <div className="text-[10px] text-[#879a93]">
                  SAFIPAY_COMMISSION_BPS=300
                </div>
              </div>
              <div className="clay-inset rounded-2xl p-3.5">
                <div className="text-[11px] font-bold text-[#5c706a]">
                  Combined Customer Fee
                </div>
                <div className="mt-1 font-mono text-lg font-extrabold text-[#1d7463]">
                  6.00%
                </div>
                <div className="text-[10px] text-[#879a93]">
                  Min $10.00 • Server Enforced
                </div>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[#5c706a]">
              Apple Pay, Google Pay, PayPal, and Card Checkout use Stripe
              PaymentIntents with{" "}
              <code className="rounded bg-[#edf5f2] px-1.5 py-0.5 font-mono text-[11px]">
                automatic_payment_methods
              </code>{" "}
              and settle atomically to Tatum Crypto Vault or KTAP Visa Card.
            </p>
          </div>
        )}

        {/* 5. P2P Transfers, Visa Direct & FX + System Guard */}
        {show("p2p") && (
          <div className="clay-surface space-y-4 rounded-[26px] p-6 lg:col-span-2">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                <ArrowLeftRight className="h-4 w-4 text-[#278b78]" />
                5. P2P Transfers, Visa Direct, FX &amp; Emergency Controls
              </h3>
              <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold text-[#1d7463]">
                Transfers &amp; FX
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  key: "p2p_transfer_fee_percent",
                  label: "Internal P2P Fee (%)",
                  hint: "0% = Free @SafiTag P2P",
                },
                {
                  key: "p2p_transfer_fee_flat_usd",
                  label: "Internal P2P Flat (USD)",
                  hint: "Default $0.00",
                },
                {
                  key: "visa_direct_deposit_fee_percent",
                  label: "Visa Direct Fee (%)",
                  hint: "Push-to-card payout (3.50%)",
                },
                {
                  key: "fx_markup_percent",
                  label: "Non-USD FX Markup (%)",
                  hint: "Conversion spread (0.75%)",
                },
              ].map((f) =>
                renderField({
                  key: f.key as keyof PlatformSettingsData,
                  label: f.label,
                  hint: f.hint,
                })
              )}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="clay-inset flex items-center justify-between rounded-2xl p-4">
                <div className="flex items-center gap-3">
                  <ShieldAlert className="h-5 w-5 text-[#c7851c]" />
                  <div>
                    <p className="text-xs font-extrabold text-[#172b28]">
                      Emergency Maintenance Mode
                    </p>
                    <p className="text-[10.5px] text-[#879a93]">
                      Pause new card issuance &amp; funding during upgrades
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.maintenance_mode}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      maintenance_mode: e.target.checked,
                    })
                  }
                  className="h-5 w-5 accent-[#278b78]"
                />
              </div>

              {currencies.length > 0 && (
                <div className="clay-inset flex flex-wrap items-center gap-2 rounded-2xl p-4">
                  <span className="mr-1 text-[11px] font-extrabold uppercase text-[#173c37]">
                    Assets ({currencies.length}):
                  </span>
                  {currencies.map((c) => (
                    <span
                      key={String(c.code)}
                      className="rounded-xl bg-white px-2.5 py-1 font-mono text-[11px] font-bold text-[#172b28]"
                    >
                      {String(c.code)} • {String(c.name)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
