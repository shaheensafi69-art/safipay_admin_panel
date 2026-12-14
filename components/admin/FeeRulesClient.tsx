"use client";

import React, { useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  CreditCard,
  RefreshCw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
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

export function FeeRulesClient() {
  const [settings, setSettings] = useState<PlatformSettingsData | null>(null);
  const [currencies, setCurrencies] = useState<Array<Record<string, unknown>>>([]);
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
        msg: "Live business rules & fee schedule saved to Supabase platform_settings.",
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

  return (
    <div className="space-y-5 pb-10">
      <div className="clay-surface flex flex-wrap items-center justify-between gap-4 rounded-[26px] p-5">
        <div>
          <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#278b78]">
            Live Mobile App + Backend Rule Engine
          </span>
          <h2 className="mt-1 text-lg font-extrabold text-[#172b28]">
            Fees, Card 60-Day Policy, Decline Guard &amp; Ktap Economics
          </h2>
          <p className="text-xs text-[#5c706a]">
            Changes saved here immediately synchronize with the Flutter mobile app
            pricing previews and backend Edge Functions.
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

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Column 1: SafiPay User-Facing Fee Schedule */}
        <div className="clay-surface space-y-4 rounded-[26px] p-6">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
            <SlidersHorizontal className="h-4 w-4 text-[#278b78]" />
            SafiPay Customer Fee Schedule
          </h3>

          {[
            {
              key: "card_issuance_fee_usd",
              label: "Virtual Visa Issuance Fee (USD)",
              hint: "Default $8.00 one-time issuance",
            },
            {
              key: "min_initial_card_load_usd",
              label: "Minimum Initial Card Load (USD)",
              hint: "Default $10.00 minimum top-up",
            },
            {
              key: "crypto_topup_fee_percent",
              label: "Crypto Deposit Fee (%)",
              hint: "Applied on USDT/USDC deposits (3.25%)",
            },
            {
              key: "visa_direct_deposit_fee_percent",
              label: "Visa Direct Fee (%)",
              hint: "Push-to-card deposit/payout margin (3.50%)",
            },
            {
              key: "fx_markup_percent",
              label: "Non-USD FX Markup (%)",
              hint: "Conversion spread above base rate (0.75%)",
            },
            {
              key: "p2p_transfer_fee_percent",
              label: "Internal P2P Transfer Fee (%)",
              hint: "0% = Free instant SafiTag P2P",
            },
            {
              key: "card_monthly_fee_usd",
              label: "Monthly Card Maintenance Fee (USD)",
              hint: "Default $2.99/mo per card (Ktap cost $2.00)",
            },
            {
              key: "card_topup_fee_percent",
              label: "Card Top-Up Fee (%)",
              hint: "Fee when loading card from wallet (default 1.50%)",
            },
            {
              key: "card_unload_fee_percent",
              label: "Card Unload Fee (%)",
              hint: "Fee when unloading card to wallet (default 1.00%)",
            },
            {
              key: "crypto_withdrawal_fee_fixed_usd",
              label: "Crypto Withdrawal Fixed Fee (USD)",
              hint: "Default $2.00 + percentage below",
            },
            {
              key: "crypto_withdrawal_fee_percent",
              label: "Crypto Withdrawal Fee (%)",
              hint: "Percentage commission on outbound send (default 1.00%)",
            },
          ].map((f) => (
            <div key={f.key}>
              <label className="block text-xs font-bold text-[#172b28]">
                {f.label}
              </label>
              <p className="mb-1.5 text-[10.5px] text-[#879a93]">{f.hint}</p>
              <input
                type="number"
                step="0.01"
                value={Number(settings[f.key as keyof PlatformSettingsData] ?? 0)}
                onChange={(e) =>
                  updateNum(f.key as keyof PlatformSettingsData, e.target.value)
                }
                className="clay-inset w-full rounded-2xl px-4 py-2.5 font-mono text-sm font-bold text-[#172b28] focus:outline-none"
              />
            </div>
          ))}
        </div>

        {/* Column 2: 60-Day Activity & Decline Guard */}
        <div className="clay-surface space-y-4 rounded-[26px] p-6">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
            <ShieldAlert className="h-4 w-4 text-[#c7851c]" />
            60-Day Dormancy &amp; Decline Rules
          </h3>

          {[
            {
              key: "inactivity_max_days",
              label: "Card Activity Evaluation Window (Days)",
              hint: "Mandatory consecutive days window (60)",
            },
            {
              key: "inactivity_min_volume_usd",
              label: "Minimum Qualifying Volume (USD)",
              hint: "Cards below this threshold auto-close on Day 60 ($200)",
            },
            {
              key: "free_declines_per_month",
              label: "Free Declines Allowed / Month",
              hint: "Grace declines before fee/freeze guard (3)",
            },
            {
              key: "decline_penalty_usd",
              label: "Excessive Decline Penalty (USD)",
              hint: "Applied per excessive decline if contractually enabled ($0.30)",
            },
            {
              key: "max_decline_rate_percent",
              label: "Issuer Decline Rate Ceiling (%)",
              hint: "Ktap hard compliance threshold (20.0%)",
            },
          ].map((f) => (
            <div key={f.key}>
              <label className="block text-xs font-bold text-[#172b28]">
                {f.label}
              </label>
              <p className="mb-1.5 text-[10.5px] text-[#879a93]">{f.hint}</p>
              <input
                type="number"
                step="0.01"
                value={Number(settings[f.key as keyof PlatformSettingsData] ?? 0)}
                onChange={(e) =>
                  updateNum(f.key as keyof PlatformSettingsData, e.target.value)
                }
                className="clay-inset w-full rounded-2xl px-4 py-2.5 font-mono text-sm font-bold text-[#172b28] focus:outline-none"
              />
            </div>
          ))}

          <div className="clay-inset flex items-center justify-between rounded-2xl p-4">
            <div>
              <p className="text-xs font-extrabold text-[#172b28]">
                Emergency Maintenance Mode
              </p>
              <p className="text-[10.5px] text-[#879a93]">
                Pause new card issuance &amp; funding during upgrades
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.maintenance_mode}
              onChange={(e) =>
                setSettings({ ...settings, maintenance_mode: e.target.checked })
              }
              className="h-5 w-5 accent-[#278b78]"
            />
          </div>
        </div>

        {/* Column 3: Ktap Commercial Terms & Supported Currencies */}
        <div className="space-y-5">
          <div className="clay-surface space-y-4 rounded-[26px] p-6">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
              <Building2 className="h-4 w-4 text-[#278b78]" />
              Ktap B2B Cost Model (P&amp;L Engine)
            </h3>

            {[
              {
                key: "ktap_monthly_per_card_usd",
                label: "Ktap Monthly Fee Per Open Card (USD)",
                hint: "Default $2.00 / month / card",
              },
              {
                key: "ktap_funding_fee_percent",
                label: "Ktap Card Funding Fee (%)",
                hint: "Default 2.00% commercial proposal rate",
              },
              {
                key: "ktap_usd_tx_percent",
                label: "Ktap USD Spend Fee (%)",
                hint: "Default 1.50%",
              },
              {
                key: "ktap_fx_tx_percent",
                label: "Ktap Non-USD FX Spend Fee (%)",
                hint: "Default 3.00%",
              },
              {
                key: "ktap_monthly_minimum_usd",
                label: "Ktap Monthly Minimum Commitment (USD)",
                hint: "Default $2,000.00",
              },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-xs font-bold text-[#172b28]">
                  {f.label}
                </label>
                <p className="mb-1 text-[10.5px] text-[#879a93]">{f.hint}</p>
                <input
                  type="number"
                  step="0.01"
                  value={Number(settings[f.key as keyof PlatformSettingsData] ?? 0)}
                  onChange={(e) =>
                    updateNum(f.key as keyof PlatformSettingsData, e.target.value)
                  }
                  className="clay-inset w-full rounded-2xl px-4 py-2 font-mono text-sm font-bold text-[#172b28] focus:outline-none"
                />
              </div>
            ))}
          </div>

          {currencies.length > 0 && (
            <div className="clay-surface rounded-[26px] p-5">
              <h3 className="mb-3 flex items-center gap-1.5 text-xs font-extrabold uppercase text-[#173c37]">
                <CreditCard className="h-3.5 w-3.5 text-[#278b78]" />
                Configured Assets ({currencies.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                {currencies.map((c) => (
                  <span
                    key={String(c.code)}
                    className="clay-badge rounded-xl px-3 py-1.5 font-mono text-xs font-bold text-[#172b28]"
                  >
                    {String(c.code)} • {String(c.name)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
