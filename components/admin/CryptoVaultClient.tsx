"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Coins,
  Flame,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  UserPlus,
  Webhook,
} from "lucide-react";
import { formatDateTime, statusPillClasses } from "@/lib/formatters";

type AnyRow = Record<string, unknown>;

interface CryptoOpsData {
  environment: string;
  tatum: {
    configured: boolean;
    keyPrefix: string;
    source?: string;
    hasTestnetKey?: boolean;
    hasMainnetKey?: boolean;
    hasHmacSecret?: boolean;
    webhookBaseUrl?: string;
  };
  liabilities: {
    usdtAvailable: string;
    usdtPending: string;
    usdcAvailable: string;
    usdcPending: string;
  };
  counts: {
    permanentAddresses: number;
    pendingDeposits: number;
    confirmedDeposits: number;
    pendingWithdrawals: number;
    completedWithdrawals: number;
    failedWebhooks: number;
  };
  addresses: AnyRow[];
  deposits: AnyRow[];
  withdrawals: AnyRow[];
  webhooks: AnyRow[];
  sweeps: AnyRow[];
  gasOps: AnyRow[];
  reconRuns: AnyRow[];
  riskReviews: AnyRow[];
  cardLinks: AnyRow[];
}

export function CryptoVaultClient() {
  const [data, setData] = useState<CryptoOpsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [showCreds, setShowCreds] = useState(false);
  const [credEnv, setCredEnv] = useState<"testnet" | "mainnet">("testnet");
  const [testnetKeyInput, setTestnetKeyInput] = useState("");
  const [mainnetKeyInput, setMainnetKeyInput] = useState("");
  const [hmacInput, setHmacInput] = useState("");
  const [webhookBaseInput, setWebhookBaseInput] = useState(
    "https://adminpanelmanage.safipay.net"
  );

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/crypto-wallets", { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load crypto operations");
    return json as CryptoOpsData;
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await load();
      setData(next);
      setCredEnv(next.environment === "mainnet" ? "mainnet" : "testnet");
      if (next.tatum.webhookBaseUrl) setWebhookBaseInput(next.tatum.webhookBaseUrl);
    } catch (e) {
      setToast({ ok: false, msg: e instanceof Error ? e.message : "Load error" });
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    let active = true;
    void load()
      .then((next) => {
        if (!active) return;
        setData(next);
        setCredEnv(next.environment === "mainnet" ? "mainnet" : "testnet");
        if (next.tatum.webhookBaseUrl) setWebhookBaseInput(next.tatum.webhookBaseUrl);
      })
      .catch((error: unknown) => {
        if (active) setToast({
          ok: false,
          msg: error instanceof Error ? error.message : "Load error",
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [load]);

  const runAction = async (label: string, payload: Record<string, unknown>) => {
    setBusy(label);
    setToast(null);
    try {
      const res = await fetch("/api/admin/crypto-wallets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed");
      setToast({ ok: true, msg: `${label} succeeded.` });
      await refresh();
    } catch (e) {
      setToast({ ok: false, msg: e instanceof Error ? e.message : "Operation failed" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {toast && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-bold ${
            toast.ok
              ? "border-[#249b69]/30 bg-[#eaf8f1] text-[#173c37]"
              : "border-[#dc5656]/30 bg-[#fdf2f2] text-[#9f2c2c]"
          }`}
        >
          <span>{toast.msg}</span>
          <button onClick={() => setToast(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Control Header */}
      <div className="clay-surface flex flex-wrap items-center justify-between gap-3 rounded-[24px] p-5">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                data?.tatum.configured ? "bg-[#249b69]" : "bg-[#e6a23c]"
              }`}
            />
            <h2 className="text-base font-extrabold text-[#172b28]">
              Tatum MPC Stablecoin Vault ({data?.environment?.toUpperCase() ?? "TESTNET"})
            </h2>
          </div>
          <p className="mt-1 text-xs text-[#5c706a]">
            Assets: <strong>USDT (TRON TRC-20)</strong> &amp;{" "}
            <strong>Native USDC (Polygon PoS)</strong> &bull; Key:{" "}
            <code>{data?.tatum.keyPrefix ?? "PENDING"}</code> &bull; Permanent Addresses:{" "}
            <strong>{data?.counts.permanentAddresses ?? 0}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy !== null}
            onClick={() => runAction("Provision Wallets", { action: "provision_all" })}
            className="clay-primary-pill inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white"
          >
            <UserPlus className="h-3.5 w-3.5" />
            {busy === "Provision Wallets" ? "Provisioning..." : "Provision Missing Wallets"}
          </button>
          <button
            disabled={busy !== null}
            onClick={() => setShowCreds((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8eeeb] bg-white px-4 py-2 text-xs font-bold text-[#173c37]"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#278b78]" />
            Tatum Keys &amp; Env
          </button>
          <button
            disabled={busy !== null}
            onClick={() => runAction("Reconciliation", { action: "reconcile" })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8eeeb] bg-white px-4 py-2 text-xs font-bold text-[#173c37]"
          >
            <Activity className="h-3.5 w-3.5 text-[#278b78]" />
            {busy === "Reconciliation" ? "Running..." : "Reconcile Ledgers"}
          </button>
          <button
            disabled={busy !== null}
            onClick={() => runAction("Gas Check", { action: "check_gas" })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8eeeb] bg-white px-4 py-2 text-xs font-bold text-[#173c37]"
          >
            <Flame className="h-3.5 w-3.5 text-[#e6a23c]" />
            Check TRX / POL Gas
          </button>
          <button
            disabled={loading}
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8eeeb] bg-white px-3 py-2 text-xs font-bold text-[#5c706a]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {showCreds && (
        <div className="clay-surface rounded-[24px] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#172b28]">
                Encrypted Server-Only Tatum Credentials ({data?.tatum.source ?? "vault"})
              </h3>
              <p className="text-xs text-[#5c706a]">
                Keys are AES-256-GCM encrypted server-side and never sent back to browsers or mobile APKs.
              </p>
            </div>
            <span className="rounded-lg bg-[#eaf3f0] px-2.5 py-1 font-mono text-[11px] font-bold text-[#173c37]">
              Testnet: {data?.tatum.hasTestnetKey ? "Configured" : "Missing"} &bull; Mainnet:{" "}
              {data?.tatum.hasMainnetKey ? "Configured" : "Missing"} &bull; HMAC:{" "}
              {data?.tatum.hasHmacSecret ? "Configured" : "Pending"}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <select
              value={credEnv}
              onChange={(e) => setCredEnv(e.target.value === "mainnet" ? "mainnet" : "testnet")}
              className="rounded-xl border border-[#d6e2de] bg-white px-3 py-2 text-xs font-bold text-[#172b28]"
            >
              <option value="testnet">Testnet (Nile + Amoy)</option>
              <option value="mainnet">Mainnet (Production)</option>
            </select>
            <input
              type="password"
              autoComplete="off"
              placeholder="New Testnet Key (optional)"
              value={testnetKeyInput}
              onChange={(e) => setTestnetKeyInput(e.target.value)}
              className="rounded-xl border border-[#d6e2de] bg-white px-3 py-2 text-xs"
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="New Mainnet Key (optional)"
              value={mainnetKeyInput}
              onChange={(e) => setMainnetKeyInput(e.target.value)}
              className="rounded-xl border border-[#d6e2de] bg-white px-3 py-2 text-xs"
            />
            <input
              type="password"
              autoComplete="off"
              placeholder="Webhook HMAC Secret (optional)"
              value={hmacInput}
              onChange={(e) => setHmacInput(e.target.value)}
              className="rounded-xl border border-[#d6e2de] bg-white px-3 py-2 text-xs"
            />
            <button
              disabled={busy !== null}
              onClick={async () => {
                await runAction("Save Credentials", {
                  action: "save_credentials",
                  environment: credEnv,
                  testnetApiKey: testnetKeyInput,
                  mainnetApiKey: mainnetKeyInput,
                  webhookHmacSecret: hmacInput,
                  publicWebhookBaseUrl: webhookBaseInput,
                });
                setTestnetKeyInput("");
                setMainnetKeyInput("");
                setHmacInput("");
              }}
              className="clay-primary-pill rounded-xl px-4 py-2 text-xs font-bold text-white"
            >
              {busy === "Save Credentials" ? "Saving..." : "Save Encrypted Keys"}
            </button>
          </div>
        </div>
      )}

      {/* Liability & Health KPIs */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              USDT Liability (TRON)
            </span>
            <Coins className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {data?.liabilities.usdtAvailable ?? "0.000000"}
          </p>
          <p className="mt-1 text-xs text-white/80">
            Pending: {data?.liabilities.usdtPending ?? "0.000000"} USDT
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
              USDC Liability (Polygon)
            </span>
            <Coins className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {data?.liabilities.usdcAvailable ?? "0.000000"}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Pending: {data?.liabilities.usdcPending ?? "0.000000"} USDC
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              Deposits &amp; Withdrawals
            </span>
            <ArrowDownToLine className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-xl font-extrabold text-[#172b28]">
            {data?.counts.confirmedDeposits ?? 0} Dep &bull; {data?.counts.pendingWithdrawals ?? 0} WD Queue
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Pending Dep: {data?.counts.pendingDeposits ?? 0} &bull; Done WD: {data?.counts.completedWithdrawals ?? 0}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#dc5656]">
              Tatum Webhooks &amp; Risks
            </span>
            <Webhook className="h-4 w-4 text-[#dc5656]" />
          </div>
          <p className="mt-2 font-mono text-xl font-extrabold text-[#172b28]">
            {data?.counts.failedWebhooks ?? 0} Failed Hooks
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Open Risk Reviews: {data?.riskReviews.filter((r) => r.resolution === "OPEN").length ?? 0}
          </p>
        </div>
      </section>

      {/* Withdrawals Review & MPC Broadcast Queue */}
      <section className="clay-surface rounded-[24px] p-5">
        <div className="mb-3 flex items-center gap-2">
          <ArrowUpFromLine className="h-4 w-4 text-[#173c37]" />
          <h3 className="text-sm font-extrabold text-[#172b28]">
            Stablecoin Withdrawals &amp; MPC Signing Queue
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e8eeeb] text-[#879a93]">
                <th className="py-2 pr-3">Asset / Net</th>
                <th className="py-2 pr-3">Amount (+Fee)</th>
                <th className="py-2 pr-3">Destination</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Created</th>
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(data?.withdrawals ?? []).slice(0, 20).map((w) => {
                const st = String(w.status);
                const actionable = ["REQUESTED", "UNDER_REVIEW", "APPROVED", "RESERVED"].includes(st);
                return (
                  <tr key={String(w.id)} className="border-b border-[#f0f4f2]">
                    <td className="py-2.5 pr-3 font-bold text-[#173c37]">
                      {String(w.asset_symbol)} ({String(w.network_key)})
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-bold">
                      {String(w.requested_amount)} (+{String(w.customer_fee)})
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[#5c706a]">
                      {String(w.destination_address).slice(0, 18)}...
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={statusPillClasses(st)}>{st}</span>
                    </td>
                    <td className="py-2.5 pr-3 text-[#5c706a]">
                      {formatDateTime(String(w.created_at))}
                    </td>
                    <td className="py-2.5">
                      {actionable && (
                        <div className="flex gap-1.5">
                          <button
                            onClick={() =>
                              runAction("Approve & Broadcast", {
                                action: "approve_withdrawal",
                                withdrawalId: String(w.id),
                              })
                            }
                            className="rounded-lg bg-[#173c37] px-2.5 py-1 font-bold text-white"
                          >
                            Sign &amp; Send
                          </button>
                          <button
                            onClick={() =>
                              runAction("Reject & Refund", {
                                action: "reject_withdrawal",
                                withdrawalId: String(w.id),
                              })
                            }
                            className="rounded-lg bg-[#fdecec] px-2.5 py-1 font-bold text-[#c93e3e]"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {(data?.withdrawals?.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-5 text-center text-[#879a93]">
                    No blockchain withdrawals yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Deposits & Treasury Sweep Queue */}
      <section className="clay-surface rounded-[24px] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#172b28]">
            Verified Blockchain Deposits &amp; Treasury Sweeps
          </h3>
          <CheckCircle2 className="h-4 w-4 text-[#278b78]" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e8eeeb] text-[#879a93]">
                <th className="py-2 pr-3">Asset</th>
                <th className="py-2 pr-3">Amount</th>
                <th className="py-2 pr-3">Confirmations</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Sweep</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.deposits ?? []).slice(0, 20).map((d) => (
                <tr key={String(d.id)} className="border-b border-[#f0f4f2]">
                  <td className="py-2.5 pr-3 font-bold text-[#173c37]">
                    {String(d.asset_symbol)} ({String(d.network_key)})
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-bold">{String(d.amount)}</td>
                  <td className="py-2.5 pr-3 font-mono">
                    {String(d.confirmations)} / {String(d.required_confirmations)}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={statusPillClasses(String(d.status))}>{String(d.status)}</span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={statusPillClasses(String(d.sweep_status))}>
                      {String(d.sweep_status)}
                    </span>
                  </td>
                  <td className="py-2.5">
                    {d.status === "CREDITED" && d.sweep_status === "UNSWEPT" && (
                      <button
                        onClick={() =>
                          runAction("Sweep to Treasury", {
                            action: "sweep_deposit",
                            depositId: String(d.id),
                          })
                        }
                        className="rounded-lg border border-[#278b78]/40 bg-[#eaf8f1] px-2.5 py-1 font-bold text-[#173c37]"
                      >
                        Sweep
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {(data?.deposits?.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-5 text-center text-[#879a93]">
                    No verified blockchain deposits recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Tatum Webhook Inbox */}
      <section className="clay-surface rounded-[24px] p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#278b78]" />
            <h3 className="text-sm font-extrabold text-[#172b28]">
              Tatum HMAC-SHA512 Webhook Inbox
            </h3>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e8eeeb] text-[#879a93]">
                <th className="py-2 pr-3">Route</th>
                <th className="py-2 pr-3">Tx Hash</th>
                <th className="py-2 pr-3">Amount / Contract</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.webhooks ?? []).slice(0, 20).map((wh) => (
                <tr key={String(wh.id)} className="border-b border-[#f0f4f2]">
                  <td className="py-2.5 pr-3 font-bold text-[#173c37]">
                    {String(wh.route_network)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[#5c706a]">
                    {String(wh.tx_hash || "—").slice(0, 18)}...
                  </td>
                  <td className="py-2.5 pr-3 font-mono">
                    {String(wh.amount_raw || "0")} ({String(wh.token_contract || "—").slice(0, 12)})
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={statusPillClasses(String(wh.processing_status))}>
                      {String(wh.processing_status)}
                    </span>
                  </td>
                  <td className="py-2.5">
                    <button
                      onClick={() =>
                        runAction("Replay Webhook", {
                          action: "replay_webhook",
                          inboxId: String(wh.id),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#e8eeeb] bg-white px-2.5 py-1 font-bold text-[#173c37]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Replay
                    </button>
                  </td>
                </tr>
              ))}
              {(data?.webhooks?.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={5} className="py-5 text-center text-[#879a93]">
                    No Tatum webhooks ingested yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
