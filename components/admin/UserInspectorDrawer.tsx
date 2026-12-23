"use client";

import { WalletAdjustment } from "./WalletAdjustment";
import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  CreditCard,
  FileCheck2,
  Fingerprint,
  Globe,
  KeyRound,
  Laptop,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Snowflake,
  Unlock,
  UserCheck,
  Users,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

interface UniqueDeviceItem {
  key: string;
  deviceName: string;
  deviceModel: string;
  osVersion: string;
  deviceId: string;
  userAgent: string;
  ipAddresses: string[];
  countries: string[];
  cities: string[];
  lastEventType: string;
  lastSeenAt: string;
  eventsCount: number;
}

interface UniqueIpItem {
  ipAddress: string;
  countryCode: string;
  countryName: string;
  city: string;
  lastDevice: string;
  lastSeenAt: string;
  hits: number;
}

type AnyRow = Record<string, unknown>;
const restrictionTopics = [
  ["TRANSACTION", "Transaction review"], ["IDENTITY", "Identity verification"],
  ["SECURITY", "Account security"], ["SOURCE_OF_FUNDS", "Source of funds"],
  ["COMPLIANCE", "Compliance review"], ["OTHER", "Other concern"],
] as const;
type TopicDraft = { topic: string; target: string };

interface User360Detail {
  id: string;
  auth: {
    id: string;
    email?: string;
    phone?: string;
    created_at?: string;
    last_sign_in_at?: string | null;
    email_confirmed_at?: string | null;
    phone_confirmed_at?: string | null;
    providers?: string[];
  } | null;
  profile: AnyRow;
  wallets: AnyRow[];
  walletBalances: AnyRow[];
  walletAssets?: AnyRow[];
  stripeFunding?: AnyRow[];
  cards: AnyRow[];
  transactions: AnyRow[];
  cardTransactions: AnyRow[];
  deposits: AnyRow[];
  remittances: AnyRow[];
  paymentRequests: AnyRow[];
  kycVerifications: AnyRow[];
  addressAppeals: AnyRow[];
  securityState: {
    is_pin_enabled: boolean;
    is_biometric_enabled: boolean;
    failed_pin_attempts: number;
    locked_until: string | null;
    require_pin_for_transfers: boolean;
    updated_at: string | null;
  } | null;
  securityAuditLogs: AnyRow[];
  uniqueDevices: UniqueDeviceItem[];
  uniqueIps: UniqueIpItem[];
  recipients: AnyRow[];
  supportTickets: AnyRow[];
  supportThreads: AnyRow[];
  notificationPreferences: AnyRow | null;
  privacySettings: AnyRow | null;
}

interface Props {
  userId: string | null;
  onClose: () => void;
  onMutated: () => void;
}

type TabKey = "identity" | "devices" | "finance" | "cards_kyc" | "contacts_support";

function s(v: unknown, fallback = "—"): string {
  if (typeof v === "string" && v.trim() !== "") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return fallback;
}

function n(v: unknown): number {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function UserInspectorDrawer({ userId, onClose, onMutated }: Props) {
  const [detail, setDetail] = useState<User360Detail | null>(null);
  const [loading, setLoading] = useState(Boolean(userId));
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("identity");
  const [acting, setActing] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"freeze" | "proof" | null>(null);
  const [reason, setReason] = useState("");
  const [instructions, setInstructions] = useState("");
  const [reference, setReference] = useState("");
  const [topics, setTopics] = useState<TopicDraft[]>([{ topic: "COMPLIANCE", target: "" }]);
  const [proofs, setProofs] = useState<Array<{ id: string; transaction_reference: string; instructions: string; status: string; viewUrl: string | null }>>([]);

  const reloadDetail = useCallback(async (uid: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/users/${uid}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load user 360 profile");
      setDetail(json as User360Detail);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetch(`/api/admin/proof-requests?userId=${encodeURIComponent(userId)}`, { cache: "no-store" })
      .then(async (res) => { if (!res.ok) throw new Error("Unable to load document requests"); return res.json(); })
      .then((data) => { if (active) setProofs(data.requests || []); })
      .catch(() => { if (active) setProofs([]); });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetch(`/api/admin/users/${userId}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load user 360 profile");
        return json as User360Detail;
      })
      .then((json) => {
        if (!active) return;
        setDetail(json);
        setError(null);
      })
      .catch((e) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : "Network error");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  if (!userId) return null;

  const copyVal = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(null), 1600);
  };

  const runAction = async (
    action: "FREEZE" | "UNFREEZE" | "APPROVE_KYC" | "REJECT_KYC",
    reason?: string,
    instructions?: string
  ) => {
    setActing(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason, instructions,
          topics: action === "FREEZE" ? topics.map(({ topic, target }) => {
            const [source, transactionId] = target.split(":");
            return { topic, source: source || null, transactionId: transactionId || null };
          }) : undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed");
      await reloadDetail(userId);
      if (json.warning) setError(json.warning);
      onMutated();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
      return false;
    } finally {
      setActing(false);
    }
  };

  const submitNotice = async () => {
    if (!instructions.trim() || (dialog === "freeze" && !reason.trim()) || (dialog === "proof" && !reference.trim())) return;
    if (dialog === "freeze") {
      if (await runAction("FREEZE", reason, instructions)) {
        setDialog(null); setReason(""); setInstructions("");
      }
      return;
    }
    setActing(true);
    try {
      const res = await fetch("/api/admin/proof-requests", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, reference, instructions }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to request document");
      setProofs((old) => [{ ...data.request, viewUrl: null }, ...old]);
      setDialog(null); setReference(""); setReason(""); setInstructions("");
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
    finally { setActing(false); }
  };

  const reviewProof = async (id: string, status: string) => {
    const res = await fetch("/api/admin/proof-requests", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
    const data = await res.json();
    if (!res.ok) { setError(data.error || "Review failed"); return; }
    setProofs((old) => old.map((p) => p.id === id ? { ...p, status } : p));
  };

  const p = detail?.profile ?? {};
  const fullName =
    s(p.full_name, "") ||
    `${s(p.first_name, "")} ${s(p.last_name, "")}`.trim() ||
    detail?.auth?.email?.split("@")[0] ||
    "User Profile";
  const safiTag = s(p.safi_tag || p.safipay_tag, "");
  const isFrozen = Boolean(p.is_blacklisted || p.is_account_frozen);
  const kycStatus = s(p.kyc_status, "UNVERIFIED").toUpperCase();
  const countryCode = s(p.country_residence || p.country_code, "AF").toUpperCase();
  const legacyBalance = (detail?.wallets ?? []).reduce(
    (sum, w) => sum + n(w.available_balance),
    0
  );
  const tatumBalance = (detail?.walletAssets ?? []).reduce(
    (sum, wa) => sum + n(wa.available_balance),
    0
  );
  const ktapBalance = (detail?.cards ?? []).reduce(
    (sum, c) => sum + n(c.card_balance_usd),
    0
  );
  const totalBalance = legacyBalance + tatumBalance + ktapBalance;
  const transactionChoices = [
    ...(detail?.transactions ?? []).map(t => ({ key: `transactions:${s(t.id, "")}`, label: `${s(t.title || t.transaction_type, "Transaction")} · ${s(t.id, "")}` })),
    ...(detail?.cardTransactions ?? []).map(t => ({ key: `card_transactions:${s(t.id, "")}`, label: `${s(t.merchant_name || t.tx_type, "Card transaction")} · ${s(t.id, "")}` })),
  ].filter(t => !t.key.endsWith(":"));
  const validTopics = topics.length > 0 && topics.every(t => t.topic !== "TRANSACTION" || Boolean(t.target)) &&
    new Set(topics.map(t => `${t.topic}:${t.target}`)).size === topics.length;
  const updateTopic = (index: number, patch: Partial<TopicDraft>) =>
    setTopics(old => old.map((t, i) => i === index ? { ...t, ...patch } : t));

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {dialog && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#102e29]/55 p-4 backdrop-blur-sm">
          <form role="dialog" aria-modal="true" aria-labelledby="restriction-dialog-title"
            onSubmit={(e) => { e.preventDefault(); void submitNotice(); }}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-[28px] border border-white/70 bg-[#f7f9f8] shadow-2xl">
            <div className="border-b border-[#e7d8d4] bg-gradient-to-br from-[#fff0eb] to-white p-6">
              <div className="mb-4 flex items-start justify-between">
                <span className="rounded-2xl bg-[#f9ded7] p-3 text-[#a4362c]">
                  {dialog === "freeze" ? <ShieldAlert size={25} /> : <FileCheck2 size={25} />}
                </span>
                <button type="button" aria-label="Close dialog" onClick={() => setDialog(null)}
                  className="rounded-xl bg-white p-2 text-[#5c706a]"><X size={18}/></button>
              </div>
              <p className="text-xs font-bold uppercase tracking-widest text-[#a4362c]">Compliance action</p>
              <h2 id="restriction-dialog-title" className="mt-1 text-2xl font-extrabold text-[#173c37]">
                {dialog === "freeze" ? "Freeze account" : "Request transaction document"}
              </h2>
              <p className="mt-2 text-sm text-[#5c706a]">
                {dialog === "freeze" ? "Access will be restricted and eligible cards will be frozen. The customer can submit an appeal." : "Request supporting documentation from the customer."}
              </p>
            </div>
            <div className="space-y-4 p-6">
              {error && <p role="alert" className="rounded-xl bg-[#fdecec] p-3 text-sm text-[#a4362c]">{error}</p>}
              {dialog === "freeze" && <div className="space-y-3 rounded-2xl border border-[#efd9d4] bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <div><h3 className="font-bold text-[#592b26]">Restriction topics</h3>
                    <p className="text-xs text-[#5c706a]">Add concerns and link relevant transactions.</p></div>
                  <button type="button" disabled={topics.length >= 8}
                    onClick={() => setTopics(old => [...old, { topic: "OTHER", target: "" }])}
                    className="rounded-lg bg-[#fbe6e1] px-3 py-2 text-xs font-bold text-[#a4362c] disabled:opacity-50">+ Add topic</button>
                </div>
                {topics.map((item, index) => <div key={index} className="space-y-2 rounded-xl bg-[#f7f9f8] p-3">
                  <div className="flex gap-2">
                    <select aria-label={`Topic ${index + 1}`} value={item.topic}
                      onChange={e => updateTopic(index, { topic: e.target.value })}
                      className="min-w-0 flex-1 rounded-lg border border-[#d6e2de] bg-white p-2 text-sm">
                      {restrictionTopics.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                    <button type="button" disabled={topics.length === 1} onClick={() => setTopics(old => old.filter((_, i) => i !== index))}
                      className="px-2 text-xs font-bold text-[#a4362c] disabled:opacity-40">Remove</button>
                  </div>
                  <select aria-label={`Linked transaction ${index + 1}`} value={item.target}
                    onChange={e => updateTopic(index, { target: e.target.value })}
                    className="w-full rounded-lg border border-[#d6e2de] bg-white p-2 text-sm">
                    <option value="">{item.topic === "TRANSACTION" ? "Select required transaction" : "No linked transaction"}</option>
                    {transactionChoices.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
                  </select>
                </div>)}
              </div>}
              {dialog === "proof" ?
                <label className="block text-sm font-bold text-[#173c37]">Transaction reference
                  <input required maxLength={200} value={reference} onChange={(e) => setReference(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-[#d6e2de] bg-white p-3 font-normal" />
                </label> :
                <label className="block text-sm font-bold text-[#173c37]">Reason for restriction
                  <textarea required maxLength={2000} rows={3} value={reason} onChange={(e) => setReason(e.target.value)}
                    placeholder="Explain why access is restricted" className="mt-2 w-full rounded-xl border border-[#d6e2de] bg-white p-3 font-normal" />
                </label>}
              <label className="block text-sm font-bold text-[#173c37]">Customer instructions
                <textarea required maxLength={2000} rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Explain what the customer should do next" className="mt-2 w-full rounded-xl border border-[#d6e2de] bg-white p-3 font-normal" />
              </label>
              <p className="text-xs text-[#5c706a]">The customer can see these details in SafiPay and by email.</p>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => { setDialog(null); setReason(""); setInstructions(""); setReference(""); setError(null); }}
                  className="rounded-xl border border-[#d6e2de] px-4 py-2 font-bold text-[#36534d]">Cancel</button>
                <button disabled={acting || !instructions.trim() || (dialog === "freeze" ? !reason.trim() || !validTopics : !reference.trim())}
                  className="rounded-xl bg-[#a4362c] px-4 py-2 font-bold text-white disabled:opacity-50">
                  {acting ? "Saving…" : dialog === "freeze" ? "Confirm freeze" : "Send request"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
      <button
        type="button"
        aria-label="Close inspector"
        onClick={onClose}
        className="fixed inset-0 bg-[#173c37]/35 backdrop-blur-[2px]"
      />

      <aside className="relative z-10 flex h-full w-full max-w-4xl flex-col bg-[#f7f9f8] shadow-2xl">
        {/* Top Inspector Bar */}
        <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-5 py-4 sm:px-7">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#2ea08a] to-[#173c37] text-base font-extrabold text-white shadow-md">
              {fullName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-extrabold text-[#172b28]">
                  {fullName}
                </h2>
                {safiTag && (
                  <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 font-mono text-xs font-bold text-[#173c37]">
                    @{safiTag}
                  </span>
                )}
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(kycStatus)}`}
                >
                  KYC: {kycStatus}
                </span>
                {isFrozen && (
                  <span className="rounded-full border border-[#f5c2c2] bg-[#fdecec] px-2.5 py-0.5 text-[10px] font-extrabold text-[#c93e3e]">
                    FROZEN
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#5c706a]">
                <span>{countryFlagEmoji(countryCode)} {countryCode}</span>
                <span>•</span>
                <button
                  type="button"
                  onClick={() => copyVal(userId)}
                  className="inline-flex items-center gap-1 font-mono text-[11px] hover:text-[#278b78]"
                >
                  ID: {userId.slice(0, 12)}...
                  <Copy className="h-3 w-3" />
                  {copiedText === userId && (
                    <span className="text-[#1c8559] font-bold">Copied</span>
                  )}
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="clay-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#5c706a] hover:text-[#172b28]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="safi-scroll flex-1 overflow-y-auto p-5 sm:p-6">
          {loading && !detail ? (
            <div className="clay-surface rounded-3xl p-10 text-center text-sm font-semibold text-[#5c706a]">
              Loading complete 360° customer dossier from Supabase...
            </div>
          ) : detail ? (
            <div className="space-y-5">
              {error && (
                <div role="alert" className="rounded-2xl border border-[#f5c2c2] bg-[#fdecec] p-4 text-sm font-semibold text-[#c93e3e]">
                  {error}
                </div>
              )}
              {/* Quick KPI & Admin Controls Row */}
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="clay-surface rounded-2xl p-3.5">
                  <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                    Wallet Balance
                  </p>
                  <p className="mt-1 font-mono text-lg font-extrabold text-[#172b28]">
                    {formatUsd(totalBalance)}
                  </p>
                </div>
                <div className="clay-surface rounded-2xl p-3.5">
                  <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                    Unique Devices / IPs
                  </p>
                  <p className="mt-1 font-mono text-lg font-extrabold text-[#173c37]">
                    {detail.uniqueDevices.length} Dev / {detail.uniqueIps.length} IP
                  </p>
                </div>
                <div className="clay-surface rounded-2xl p-3.5">
                  <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                    Cards &amp; Appeals
                  </p>
                  <p className="mt-1 font-mono text-lg font-extrabold text-[#172b28]">
                    {detail.cards.length} Cards • {detail.addressAppeals.length} Appeals
                  </p>
                </div>
                <div className="clay-surface flex flex-col justify-center gap-1.5 rounded-2xl p-3">
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => {
                      setError(null);
                      if (isFrozen) void runAction("UNFREEZE");
                      else { setTopics([{ topic: "COMPLIANCE", target: "" }]); setDialog("freeze"); }
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold transition disabled:opacity-60 ${
                      isFrozen
                        ? "bg-[#e7f7ef] text-[#1c8559]"
                        : "bg-[#fdecec] text-[#c93e3e]"
                    }`}
                  >
                    {isFrozen ? (
                      <>
                        <Unlock className="h-3.5 w-3.5" /> Unfreeze Account
                      </>
                    ) : (
                      <>
                        <Snowflake className="h-3.5 w-3.5" /> Freeze Account
                      </>
                    )}
                  </button>
                  <button type="button" disabled={acting} onClick={() => setDialog("proof")}
                    className="rounded-xl bg-[#e7f2ef] px-3 py-1.5 text-xs font-bold text-[#173c37]">
                    Request transaction document
                  </button>
                  {kycStatus !== "APPROVED" && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => runAction("APPROVE_KYC")}
                      className="flex items-center justify-center gap-1.5 rounded-xl bg-[#173c37] px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#278b78] disabled:opacity-60"
                    >
                      <UserCheck className="h-3.5 w-3.5" /> Approve KYC
                    </button>
                  )}
                </div>
              </div>

              {proofs.length > 0 && <section className="space-y-3 rounded-2xl bg-white p-4">
                <h3 className="font-bold text-[#173c37]">Transaction documents</h3>
                {proofs.map((proof) => <div key={proof.id} className="space-y-2 border-t border-[#e4ece8] pt-3 text-sm">
                  <p className="font-semibold">{proof.transaction_reference} · {proof.status}</p>
                  <p>{proof.instructions}</p>
                  {proof.viewUrl && <a className="text-[#278b78] underline" href={proof.viewUrl} target="_blank" rel="noreferrer">Open document</a>}
                  {proof.status === "SUBMITTED" && <div className="flex gap-3">
                    <button onClick={() => void reviewProof(proof.id, "APPROVED")} className="text-[#1c8559] font-bold">Approve</button>
                    <button onClick={() => void reviewProof(proof.id, "REJECTED")} className="text-[#c93e3e] font-bold">Reject</button>
                  </div>}
                </div>)}
              </section>}
              {/* Tab Switcher */}
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "identity", label: "Identity & Security", icon: ShieldCheck },
                    {
                      id: "devices",
                      label: `Devices & IPs (${detail.securityAuditLogs.length})`,
                      icon: Smartphone,
                    },
                    {
                      id: "finance",
                      label: `Wallets & Txs (${detail.transactions.length})`,
                      icon: Wallet,
                    },
                    {
                      id: "cards_kyc",
                      label: `Cards, KYC & Appeals`,
                      icon: CreditCard,
                    },
                    {
                      id: "contacts_support",
                      label: `Contacts & Support`,
                      icon: MessageSquare,
                    },
                  ] as Array<{ id: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }>
                ).map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                        active
                          ? "clay-primary-pill text-white"
                          : "clay-badge text-[#172b28] hover:text-[#278b78]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {/* TAB 1: IDENTITY & SECURITY */}
              {tab === "identity" && (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="clay-surface rounded-[24px] p-5 space-y-3">
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <UserCheck className="h-4 w-4 text-[#278b78]" />
                      Complete Legal &amp; Profile Record
                    </h3>
                    <div className="divide-y divide-[#eef3f1] text-xs">
                      {[
                        ["Legal Full Name", fullName],
                        ["First / Last Name", `${s(p.first_name)} / ${s(p.last_name)}`],
                        ["Unique @SafiTag", safiTag ? `@${safiTag}` : "—"],
                        ["Primary Email", s(p.email || detail.auth?.email)],
                        ["Phone Number", s(p.phone_number || p.phone || detail.auth?.phone)],
                        ["Date of Birth", s(p.date_of_birth)],
                        ["Nationality", s(p.nationality)],
                        ["Country of Residence", `${countryFlagEmoji(countryCode)} ${countryCode}`],
                        ["Residential Address", s(p.residential_address)],
                        ["Billing Address", s(p.billing_address)],
                        ["City / Postal", `${s(p.city)} / ${s(p.postal_code)}`],
                        ["ID / Document Type", s(p.id_type)],
                        ["Passport / ID No.", s(p.passport_or_id_number)],
                        ["ID Issue / Expiry", `${s(p.id_issue_date)} → ${s(p.id_expiry_date)}`],
                        ["Occupation / Income", `${s(p.occupation)} • ${s(p.income_range)}`],
                        ["Referral Code", s(p.referral_code)],
                        ["Preferred Lang", s(p.preferred_language || p.preferred_lang, "en").toUpperCase()],
                      ].map(([k, v]) => (
                        <div key={k} className="flex items-start justify-between gap-3 py-2">
                          <span className="font-semibold text-[#879a93]">{k}</span>
                          <span className="text-right font-bold text-[#172b28] break-all">
                            {v}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="clay-surface rounded-[24px] p-5 space-y-3">
                      <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                        <Lock className="h-4 w-4 text-[#278b78]" />
                        Authentication &amp; App Security State
                      </h3>
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        {[
                          {
                            label: "Email Verified",
                            ok: Boolean(p.email_verified || detail.auth?.email_confirmed_at),
                            icon: Mail,
                          },
                          {
                            label: "Phone Verified",
                            ok: Boolean(p.phone_verified || detail.auth?.phone_confirmed_at),
                            icon: Phone,
                          },
                          {
                            label: "6-Digit PIN Set",
                            ok: Boolean(detail.securityState?.is_pin_enabled),
                            icon: KeyRound,
                          },
                          {
                            label: "Biometrics Active",
                            ok: Boolean(p.bio_login_enabled || detail.securityState?.is_biometric_enabled),
                            icon: Fingerprint,
                          },
                        ].map((item) => {
                          const Icon = item.icon;
                          return (
                            <div
                              key={item.label}
                              className="clay-inset flex items-center gap-2 rounded-xl px-3 py-2.5"
                            >
                              <Icon
                                className={`h-4 w-4 ${
                                  item.ok ? "text-[#1c8559]" : "text-[#879a93]"
                                }`}
                              />
                              <div>
                                <p className="font-bold text-[#172b28]">{item.label}</p>
                                <p
                                  className={`text-[10.5px] font-extrabold ${
                                    item.ok ? "text-[#1c8559]" : "text-[#c7851c]"
                                  }`}
                                >
                                  {item.ok ? "ENABLED" : "NOT SET"}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="divide-y divide-[#eef3f1] pt-2 text-xs">
                        {[
                          ["Failed PIN Attempts", s(detail.securityState?.failed_pin_attempts ?? 0)],
                          ["PIN Required on Transfer", detail.securityState?.require_pin_for_transfers ? "Yes" : "No"],
                          ["2FA Enabled", p.two_factor_enabled ? "Yes" : "No"],
                          ["Auth Providers", (detail.auth?.providers ?? []).join(", ") || "email"],
                          ["Account Created", formatDateTime(detail.auth?.created_at || s(p.created_at, ""))],
                          ["Last Auth Sign-In", formatDateTime(detail.auth?.last_sign_in_at)],
                          ["Freeze Reason", s(p.blacklist_reason || p.kyc_rejection_reason)],
                        ].map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2 py-2">
                            <span className="font-semibold text-[#879a93]">{k}</span>
                            <span className="text-right font-mono font-bold text-[#172b28]">
                              {v}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="clay-surface rounded-[24px] p-5 space-y-2 text-xs">
                      <h3 className="text-sm font-extrabold text-[#173c37]">
                        Notification &amp; Privacy Preferences
                      </h3>
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        {[
                          ["Searchable @Tag", detail.privacySettings?.searchable_by_tag ?? true],
                          ["Searchable Email", detail.privacySettings?.searchable_by_email ?? true],
                          ["TX Alerts", detail.notificationPreferences?.tx_alerts ?? true],
                          ["Security Alerts", detail.notificationPreferences?.security_alerts ?? true],
                        ].map(([lbl, val]) => (
                          <div key={String(lbl)} className="clay-inset flex items-center justify-between rounded-xl px-3 py-2">
                            <span className="font-semibold text-[#5c706a]">{String(lbl)}</span>
                            <span className={`font-extrabold ${val ? "text-[#1c8559]" : "text-[#c93e3e]"}`}>
                              {val ? "ON" : "OFF"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: DEVICES, IPS & SECURITY AUDIT LOGS */}
              {tab === "devices" && (
                <div className="space-y-4">
                  {/* Hardware Devices Matrix */}
                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <Laptop className="h-4 w-4 text-[#278b78]" />
                      Detected Hardware Devices ({detail.uniqueDevices.length})
                    </h3>
                    {detail.uniqueDevices.length === 0 ? (
                      <p className="mt-3 text-xs text-[#879a93]">
                        No hardware device telemetry recorded yet for this user.
                      </p>
                    ) : (
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {detail.uniqueDevices.map((dev) => (
                          <div key={dev.key} className="clay-inset rounded-2xl p-4 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-[#173c37] shadow-xs">
                                  <Smartphone className="h-4 w-4" />
                                </span>
                                <div>
                                  <p className="font-extrabold text-[#172b28]">
                                    {dev.deviceName}
                                  </p>
                                  <p className="text-[11px] font-semibold text-[#278b78]">
                                    {dev.deviceModel}
                                    {dev.osVersion ? ` • ${dev.osVersion}` : ""}
                                  </p>
                                </div>
                              </div>
                              <span className="rounded-lg bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#5c706a]">
                                {dev.eventsCount} logs
                              </span>
                            </div>

                            <div className="mt-3 space-y-1 text-[11px] text-[#5c706a]">
                              <p>
                                <strong>IPs:</strong>{" "}
                                <span className="font-mono text-[#172b28]">
                                  {dev.ipAddresses.join(", ") || "—"}
                                </span>
                              </p>
                              <p>
                                <strong>Locations:</strong>{" "}
                                {dev.countries.map((c) => `${countryFlagEmoji(c)} ${c}`).join(", ") || "—"}{" "}
                                {dev.cities.length ? `(${dev.cities.join(", ")})` : ""}
                              </p>
                              {dev.userAgent && (
                                <p className="truncate">
                                  <strong>User-Agent:</strong> {dev.userAgent}
                                </p>
                              )}
                              <p>
                                <strong>Last Activity:</strong> {dev.lastEventType} •{" "}
                                {formatDateTime(dev.lastSeenAt)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Observed IP Addresses Table */}
                  <div className="clay-surface overflow-hidden rounded-[24px]">
                    <div className="border-b border-[#ebf1ee] px-5 py-3.5">
                      <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                        <Globe className="h-4 w-4 text-[#278b78]" />
                        Observed IP Addresses &amp; Geolocation ({detail.uniqueIps.length})
                      </h3>
                    </div>
                    {detail.uniqueIps.length === 0 ? (
                      <p className="p-5 text-xs text-[#879a93]">
                        No IP addresses recorded yet.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-[#f3f8f6] text-[10px] font-extrabold uppercase text-[#879a93]">
                            <tr>
                              <th className="px-5 py-2.5">IP Address</th>
                              <th className="px-4 py-2.5">Country / City</th>
                              <th className="px-4 py-2.5">Last Device</th>
                              <th className="px-4 py-2.5 text-right">Events</th>
                              <th className="px-5 py-2.5">Last Seen</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#eef3f1]">
                            {detail.uniqueIps.map((ip) => (
                              <tr key={ip.ipAddress}>
                                <td className="px-5 py-2.5 font-mono font-bold text-[#172b28]">
                                  {ip.ipAddress}
                                </td>
                                <td className="px-4 py-2.5 font-semibold">
                                  {countryFlagEmoji(ip.countryCode)}{" "}
                                  {ip.city ? `${ip.city}, ` : ""}
                                  {ip.countryName || ip.countryCode || "Unknown"}
                                </td>
                                <td className="px-4 py-2.5 text-[#5c706a]">
                                  {ip.lastDevice}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono font-bold">
                                  {ip.hits}
                                </td>
                                <td className="px-5 py-2.5 text-[#5c706a]">
                                  {formatDateTime(ip.lastSeenAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Full Chronological Security Audit Timeline */}
                  <div className="clay-surface overflow-hidden rounded-[24px]">
                    <div className="border-b border-[#ebf1ee] px-5 py-3.5">
                      <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                        <ShieldAlert className="h-4 w-4 text-[#278b78]" />
                        Full Login &amp; Security Audit Timeline ({detail.securityAuditLogs.length})
                      </h3>
                    </div>
                    {detail.securityAuditLogs.length === 0 ? (
                      <p className="p-5 text-xs text-[#879a93]">
                        No login or security events found yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#eef3f1]">
                        {detail.securityAuditLogs.map((log) => {
                          const meta =
                            typeof log.metadata === "object" && log.metadata !== null
                              ? (log.metadata as AnyRow)
                              : {};
                          const cc = s(meta.country_code, "");
                          return (
                            <div
                              key={s(log.id)}
                              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
                            >
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 font-mono text-[10.5px] font-extrabold text-[#173c37]">
                                    {s(log.event_type)}
                                  </span>
                                  <span className="font-bold text-[#172b28]">
                                    {s(log.device_name || meta.device_model)}
                                  </span>
                                </div>
                                <p className="text-[11px] text-[#5c706a]">
                                  {cc ? `${countryFlagEmoji(cc)} ${s(meta.city, "")} ${s(meta.country_name, cc)} • ` : ""}
                                  IP:{" "}
                                  <span className="font-mono font-bold text-[#172b28]">
                                    {s(log.ip_address)}
                                  </span>
                                  {meta.os_version ? ` • ${s(meta.os_version)}` : ""}
                                </p>
                              </div>
                              <div className="text-right">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                                    s(log.severity, "INFO")
                                  )}`}
                                >
                                  {s(log.severity, "INFO")}
                                </span>
                                <p className="mt-1 text-[11px] text-[#879a93]">
                                  {formatDateTime(s(log.created_at, ""))}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: WALLETS & TRANSACTIONS */}
              {tab === "finance" && (
                <div className="space-y-4">
                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="text-sm font-extrabold text-[#173c37]">
                      Tatum Crypto Vault &amp; KTAP Card Balances
                    </h3>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {(detail.walletAssets ?? []).map((wa, idx) => (
                        <div key={s(wa.id, `wa_${idx}`)} className="clay-inset rounded-2xl p-4 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-extrabold text-[#173c37]">
                              Tatum {s(wa.asset_symbol, "USDC")} ({s(wa.network_key, "POLYGON")})
                            </span>
                            <span className="rounded-full bg-[#e7f7ef] px-2 py-0.5 text-[10px] font-extrabold text-[#1c8559]">
                              {s(wa.environment, "mainnet").toUpperCase()}
                            </span>
                          </div>
                          <p className="mt-2 font-mono text-xl font-extrabold text-[#172b28]">
                            {formatUsd(n(wa.available_balance))}
                          </p>
                          <p className="mt-1 text-[11px] text-[#5c706a]">
                            Pending: {formatUsd(n(wa.pending_balance))} • Reserved: {formatUsd(n(wa.reserved_balance))}
                          </p>
                        </div>
                      ))}
                      {(detail.cards ?? []).map((c, idx) => (
                        <div key={s(c.id, `vc_${idx}`)} className="clay-inset rounded-2xl p-4 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-extrabold text-[#173c37]">
                              KTAP Card •••• {s(c.last4 || c.last_four || s(c.id).slice(-4))}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(s(c.status, "ACTIVE"))}`}>
                              {s(c.status, "ACTIVE")}
                            </span>
                          </div>
                          <p className="mt-2 font-mono text-xl font-extrabold text-[#172b28]">
                            {formatUsd(n(c.card_balance_usd))}
                          </p>
                          <p className="mt-1 text-[11px] text-[#5c706a]">
                            KTAP Virtual Card Available Balance
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {(detail.stripeFunding ?? []).length > 0 && (
                    <div className="clay-surface overflow-hidden rounded-[24px]">
                      <div className="border-b border-[#ebf1ee] px-5 py-3.5">
                        <h3 className="text-sm font-extrabold text-[#173c37]">
                          Stripe Payments ({(detail.stripeFunding ?? []).length})
                        </h3>
                      </div>
                      <div className="divide-y divide-[#eef3f1]">
                        {(detail.stripeFunding ?? []).slice(0, 20).map((sf, idx) => (
                          <div key={s(sf.id, `sf_${idx}`)} className="flex items-center justify-between px-5 py-3 text-xs">
                            <div>
                              <p className="font-extrabold text-[#172b28]">
                                {s(sf.card_id) === "CRYPTO_VAULT"
                                  ? `Stripe → Tatum ${s(sf.provider_card, "USDC")} Vault`
                                  : `Stripe → KTAP Card`}
                              </p>
                              <p className="font-mono text-[10.5px] text-[#5c706a]">
                                {s(sf.intent)} • {formatDateTime(s(sf.created_at, ""))}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-mono font-extrabold text-[#172b28]">
                                {formatUsd(n(sf.gross) / 100)}
                              </p>
                              <p className="font-mono text-[10.5px] text-[#1c8559]">
                                Net {formatUsd(n(sf.net) / 100)} • {s(sf.state, "pending").toUpperCase()}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="text-sm font-extrabold text-[#173c37]">
                      Wallets &amp; Balances ({detail.wallets.length})
                    </h3>
                    {detail.wallets.length === 0 ? (
                      <p className="mt-2 text-xs text-[#879a93]">
                        No wallet rows created yet.
                      </p>
                    ) : (
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {detail.wallets.map((w, idx) => (
                          <div key={s(w.id, String(idx))} className="clay-inset rounded-2xl p-4 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-extrabold text-[#173c37]">
                                {s(w.currency_code || w.currency, "USD")} Wallet
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                                  s(w.status, "ACTIVE")
                                )}`}
                              >
                                {s(w.status, "ACTIVE")}
                              </span>
                            </div>
                            <p className="mt-2 font-mono text-xl font-extrabold text-[#172b28]">
                              {formatUsd(n(w.available_balance))}
                            </p>
                            <p className="mt-1 text-[11px] text-[#5c706a]">
                              Held/Pending: {formatUsd(n(w.withhold_balance))} • Acc:{" "}
                              <span className="font-mono">{s(w.account_number)}</span>
                            </p>
                            {Boolean(w.adjustment_supported) && String(w.currency_code || w.currency || "").toUpperCase() === "USD" && (
                              <WalletAdjustment userId={String(userId)} walletId={String(w.id)} onDone={() => { void reloadDetail(String(userId)); onMutated?.(); }} />
                            )}
                            {Boolean(w.iban) && (
                              <p className="mt-0.5 font-mono text-[11px] text-[#879a93]">
                                IBAN: {s(w.iban)}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="clay-surface overflow-hidden rounded-[24px]">
                    <div className="border-b border-[#ebf1ee] px-5 py-3.5">
                      <h3 className="text-sm font-extrabold text-[#173c37]">
                        User Transactions &amp; Deposits ({detail.transactions.length + detail.deposits.length})
                      </h3>
                    </div>
                    {detail.transactions.length + detail.deposits.length === 0 ? (
                      <p className="p-5 text-xs text-[#879a93]">
                        No transactions or deposits recorded yet for this customer.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#eef3f1]">
                        {detail.transactions.map((tx) => (
                          <div
                            key={s(tx.id)}
                            className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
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
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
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
              )}

              {/* TAB 4: CARDS, KYC & ADDRESS APPEALS */}
              {tab === "cards_kyc" && (
                <div className="space-y-4">
                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="text-sm font-extrabold text-[#173c37]">
                      Issued Visa Cards ({detail.cards.length})
                    </h3>
                    {detail.cards.length === 0 ? (
                      <p className="mt-2 text-xs text-[#879a93]">
                        No virtual Visa cards issued to this user yet.
                      </p>
                    ) : (
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {detail.cards.map((c, idx) => (
                          <div key={s(c.id, String(idx))} className="clay-inset rounded-2xl p-4 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-mono font-extrabold text-[#172b28]">
                                {s(c.masked_pan, `•••• •••• •••• ${s(c.card_last4 || c.last_four, "0000")}`)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                                  c.is_frozen ? "FROZEN" : s(c.status, "ACTIVE")
                                )}`}
                              >
                                {c.is_frozen ? "FROZEN" : s(c.status, "ACTIVE")}
                              </span>
                            </div>
                            <p className="mt-2 text-[#5c706a]">
                              Holder: <strong>{s(c.cardholder_name || c.card_holder_name || c.card_label)}</strong>
                            </p>
                            <p className="mt-0.5 text-[#5c706a]">
                              60d Volume:{" "}
                              <strong className="font-mono text-[#173c37]">
                                {formatUsd(n(c.cumulative_60d_volume))}
                              </strong>{" "}
                              / $200.00
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="clay-surface rounded-[24px] p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                        <FileCheck2 className="h-4 w-4 text-[#278b78]" />
                        KYC Verification Submissions ({detail.kycVerifications.length})
                      </h3>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={acting}
                          onClick={() => runAction("APPROVE_KYC")}
                          className="flex items-center gap-1 rounded-xl bg-[#e7f7ef] px-3 py-1.5 text-xs font-extrabold text-[#1c8559]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          type="button"
                          disabled={acting}
                          onClick={() =>
                            runAction("REJECT_KYC", "Document clarity or identity mismatch")
                          }
                          className="flex items-center gap-1 rounded-xl bg-[#fdecec] px-3 py-1.5 text-xs font-extrabold text-[#c93e3e]"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    </div>

                    {detail.kycVerifications.length === 0 ? (
                      <p className="text-xs text-[#879a93]">
                        User has not submitted KYC documents yet.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {detail.kycVerifications.map((k, idx) => (
                          <div key={s(k.id, String(idx))} className="clay-inset rounded-2xl p-4 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-extrabold text-[#172b28]">
                                {s(k.document_type)} • No. {s(k.document_number)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                                  s(k.status, "PENDING")
                                )}`}
                              >
                                {s(k.status, "PENDING")}
                              </span>
                            </div>
                            <p className="mt-1.5 text-[11px] text-[#5c706a]">
                              Front R2 Key:{" "}
                              <span className="font-mono">{s(k.front_image_url || k.front_r2_key)}</span>
                            </p>
                            <p className="mt-0.5 text-[11px] text-[#5c706a]">
                              Selfie R2 Key:{" "}
                              <span className="font-mono">{s(k.selfie_image_url || k.selfie_r2_key)}</span>
                            </p>
                            <p className="mt-1 text-[11px] text-[#879a93]">
                              Submitted: {formatDateTime(s(k.submitted_at || k.created_at, ""))}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <MapPin className="h-4 w-4 text-[#278b78]" />
                      Address Change Appeals ({detail.addressAppeals.length})
                    </h3>
                    {detail.addressAppeals.length === 0 ? (
                      <p className="mt-2 text-xs text-[#879a93]">
                        No address change appeals submitted by this customer.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {detail.addressAppeals.map((a) => (
                          <div key={s(a.id)} className="clay-inset rounded-2xl p-3.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-[#172b28]">
                                {s(a.requested_street)}, {s(a.requested_city)},{" "}
                                {s(a.requested_country)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                                  s(a.status, "PENDING")
                                )}`}
                              >
                                {s(a.status, "PENDING")}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-[#5c706a]">
                              Reason: {s(a.reason)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 5: CONTACTS & SUPPORT */}
              {tab === "contacts_support" && (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <Users className="h-4 w-4 text-[#278b78]" />
                      Saved Family &amp; Friends Contacts ({detail.recipients.length})
                    </h3>
                    {detail.recipients.length === 0 ? (
                      <p className="mt-3 text-xs text-[#879a93]">
                        No saved recipients yet.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {detail.recipients.map((r) => (
                          <div key={s(r.id)} className="clay-inset rounded-2xl p-3 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-extrabold text-[#172b28]">
                                {s(r.name)}
                              </span>
                              <span className="rounded-lg bg-white px-2 py-0.5 text-[10px] font-extrabold text-[#278b78]">
                                {s(r.type)}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-[#5c706a]">
                              {r.safi_tag ? `@${s(r.safi_tag)} • ` : ""}
                              {s(r.email, "")} {s(r.phone, "")}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <MessageSquare className="h-4 w-4 text-[#278b78]" />
                      Support Threads &amp; Tickets (
                      {detail.supportThreads.length + detail.supportTickets.length})
                    </h3>
                    {detail.supportThreads.length + detail.supportTickets.length === 0 ? (
                      <p className="mt-3 text-xs text-[#879a93]">
                        No support tickets or live chats from this user.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {detail.supportThreads.map((t) => (
                          <div key={s(t.id)} className="clay-inset rounded-2xl p-3 text-xs">
                            <div className="flex justify-between">
                              <span className="font-extrabold text-[#172b28]">
                                Live Chat: {s(t.subject)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                                  s(t.status, "OPEN")
                                )}`}
                              >
                                {s(t.status, "OPEN")}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-[#5c706a]">
                              {s(t.last_message_preview)}
                            </p>
                          </div>
                        ))}
                        {detail.supportTickets.map((t) => (
                          <div key={s(t.id)} className="clay-inset rounded-2xl p-3 text-xs">
                            <div className="flex justify-between">
                              <span className="font-extrabold text-[#172b28]">
                                Ticket: {s(t.subject)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                                  s(t.status, "OPEN")
                                )}`}
                              >
                                {s(t.status, "OPEN")}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-[#5c706a]">
                              {s(t.category)} • {s(t.ticket_ref)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : error ? (
            <div role="alert" className="rounded-2xl border border-[#f5c2c2] bg-[#fdecec] p-4 text-sm font-semibold text-[#c93e3e]">
              {error}
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
