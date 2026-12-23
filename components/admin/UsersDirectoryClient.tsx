"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  Fingerprint,
  Globe,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Snowflake,
  Users,
  Wallet,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";
import { UserInspectorDrawer } from "./UserInspectorDrawer";

interface AdminUserRow {
  id: string;
  fullName: string;
  safiTag: string;
  email: string;
  phone: string;
  countryCode: string;
  kycStatus: string;
  isFrozen: boolean;
  emailVerified: boolean;
  pinEnabled: boolean;
  bioLoginEnabled: boolean;
  walletBalanceUsd: number;
  tatumBalanceUsd?: number;
  ktapBalanceUsd?: number;
  legacyWalletUsd?: number;
  cardsCount: number;
  txCount: number;
  txVolumeUsd: number;
  pendingAppealsCount: number;
  latestIp: string;
  latestDevice: string;
  latestCity: string;
  latestCountryCode: string;
  uniqueIpsCount: number;
  uniqueDevicesCount: number;
  securityEventsCount: number;
  lastSignInAt: string | null;
  createdAt: string;
}

interface UsersResponse {
  users: AdminUserRow[];
  summary: {
    totalUsers: number;
    approvedKyc: number;
    pendingKyc: number;
    frozenUsers: number;
    totalCustodyUsd: number;
    totalTatumUsd?: number;
    totalKtapUsd?: number;
  };
}

export function UsersDirectoryClient() {
  const [query, setQuery] = useState("");
  const [kycFilter, setKycFilter] = useState("ALL");
  const [frozenFilter, setFrozenFilter] = useState("ALL");
  const [data, setData] = useState<UsersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (kycFilter !== "ALL") params.set("kyc", kycFilter);
      if (frozenFilter !== "ALL") params.set("frozen", frozenFilter);

      const res = await fetch(`/api/admin/users?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load users");
      setData(json as UsersResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, [query, kycFilter, frozenFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadUsers();
    }, 220);
    return () => clearTimeout(timer);
  }, [loadUsers]);

  return (
    <div className="space-y-5 pb-10">
      {/* Top 4 KPI Summary Cards */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Total Customers
            </span>
            <Users className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : data?.summary.totalUsers ?? 0}
          </p>
          <p className="mt-1 text-xs text-white/80">
            Synced from Auth + Profiles
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
              KYC Approved
            </span>
            <ShieldCheck className="h-4 w-4 text-[#1c8559]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.approvedKyc ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Pending Queue: {data?.summary.pendingKyc ?? 0}
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#c93e3e]">
              Frozen / Restricted
            </span>
            <Snowflake className="h-4 w-4 text-[#c93e3e]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.frozenUsers ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Compliance &amp; risk holds
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              Total Wallet Custody
            </span>
            <Wallet className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : formatUsd(data?.summary.totalCustodyUsd ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">
            Tatum: {formatUsd(data?.summary.totalTatumUsd ?? 0)} • KTAP:{" "}
            {formatUsd(data?.summary.totalKtapUsd ?? 0)}
          </p>
        </div>
      </section>

      {/* Search & Filters Toolbar */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by full name, @SafiTag, email, phone, user ID, IP address, or device model..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {["ALL", "APPROVED", "PENDING", "UNVERIFIED", "REJECTED"].map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKycFilter(k)}
              className={`rounded-xl px-3 py-2 text-[11px] font-extrabold transition ${
                kycFilter === k
                  ? "clay-primary-pill text-white"
                  : "clay-badge text-[#5c706a] hover:text-[#172b28]"
              }`}
            >
              {k}
            </button>
          ))}

          <select
            value={frozenFilter}
            onChange={(e) => setFrozenFilter(e.target.value)}
            aria-label="Filter by account status"
            className="clay-badge rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#172b28] focus:outline-none"
          >
            <option value="ALL">All Accounts</option>
            <option value="ACTIVE">Active Only</option>
            <option value="FROZEN">Frozen Only</option>
          </select>

          <button
            type="button"
            onClick={loadUsers}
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

      {/* Full Users Directory Table */}
      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.users.length > 0 ? (
          <>
            {/* Mobile Card List */}
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.users.map((u) => (
                <div
                  key={u.id}
                  onClick={() => setSelectedUserId(u.id)}
                  className={`cursor-pointer space-y-2.5 p-4 transition ${
                    u.isFrozen ? "bg-[#fff0ed]" : "active:bg-[#f6fbf9]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-xs font-extrabold text-white ${
                          u.isFrozen
                            ? "bg-gradient-to-br from-[#c94a3c] to-[#862b25]"
                            : "bg-gradient-to-br from-[#2ea08a] to-[#173c37]"
                        }`}
                      >
                        {u.fullName.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-extrabold text-[#172b28]">
                            {u.fullName}
                          </span>
                          <span>{countryFlagEmoji(u.countryCode)}</span>
                        </div>
                        <p className="truncate font-mono text-[11px] font-bold text-[#278b78]">
                          {u.safiTag ? `@${u.safiTag}` : u.id.slice(0, 8)} •{" "}
                          {u.email || "—"}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(u.walletBalanceUsd)}
                      </p>
                      <p className="font-mono text-[10px] text-[#278b78]">
                        Tatum {formatUsd(u.tatumBalanceUsd ?? 0)} • KTAP {formatUsd(u.ktapBalanceUsd ?? 0)}
                      </p>
                      <p className="text-[10.5px] text-[#5c706a]">
                        {u.cardsCount} cards • {u.txCount} txs
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(u.kycStatus)}`}
                      >
                        {u.kycStatus}
                      </span>
                      {u.isFrozen && (
                        <span className="rounded-full border border-[#f5c2c2] bg-[#fdecec] px-2.5 py-0.5 text-[10px] font-extrabold text-[#c93e3e]">
                          FROZEN
                        </span>
                      )}
                      {u.latestDevice && (
                        <span className="max-w-[150px] truncate rounded-md bg-[#f1f6f4] px-2 py-0.5 text-[10px] font-semibold text-[#5c706a]">
                          {u.latestDevice}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 font-extrabold text-[#173c37]">
                      <Eye className="h-3.5 w-3.5" />
                      Inspect 360°
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Customer &amp; @SafiTag</th>
                  <th className="px-4 py-3.5">Contact &amp; Security</th>
                  <th className="px-4 py-3.5">Devices &amp; Observed IPs</th>
                  <th className="px-4 py-3.5 text-right">Balance &amp; Cards</th>
                  <th className="px-4 py-3.5">KYC &amp; State</th>
                  <th className="px-4 py-3.5">Last Active</th>
                  <th className="px-5 py-3.5 text-right">360° Dossier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.users.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => setSelectedUserId(u.id)}
                    className={u.isFrozen ? "cursor-pointer bg-[#fff0ed] transition hover:bg-[#ffe4df]" : "cursor-pointer transition hover:bg-[#f6fbf9]"}
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-xs font-extrabold text-white ${u.isFrozen ? "bg-gradient-to-br from-[#c94a3c] to-[#862b25]" : "bg-gradient-to-br from-[#2ea08a] to-[#173c37]"}`}>
                          {u.fullName.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-extrabold text-[#172b28]">
                              {u.fullName}
                            </span>
                            <span>{countryFlagEmoji(u.countryCode)}</span>
                          </div>
                          <p className="font-mono text-[11px] font-bold text-[#278b78]">
                            {u.safiTag ? `@${u.safiTag}` : u.id.slice(0, 8)}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1 font-semibold text-[#172b28]">
                        <span>{u.email || "—"}</span>
                        {u.emailVerified && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#1c8559]" />
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#5c706a]">
                        <span>{u.phone || "No phone"}</span>
                        {u.pinEnabled && (
                          <span className="rounded bg-[#eaf3f0] px-1.5 py-0.5 text-[9.5px] font-bold text-[#173c37]">
                            PIN
                          </span>
                        )}
                        {u.bioLoginEnabled && (
                          <Fingerprint className="h-3.5 w-3.5 text-[#278b78]" />
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="space-y-0.5">
                        <p className="flex items-center gap-1.5 font-semibold text-[#172b28]">
                          <Smartphone className="h-3.5 w-3.5 text-[#278b78]" />
                          <span className="max-w-[190px] truncate">
                            {u.latestDevice || "No device log yet"}
                          </span>
                        </p>
                        <p className="flex items-center gap-1.5 font-mono text-[11px] text-[#5c706a]">
                          <Globe className="h-3 w-3 text-[#879a93]" />
                          <span>
                            {u.latestIp
                              ? `${u.latestIp} (${countryFlagEmoji(
                                  u.latestCountryCode
                                )} ${u.latestCity || u.latestCountryCode})`
                              : "IP pending login"}
                          </span>
                        </p>
                        {u.securityEventsCount > 0 && (
                          <span className="inline-block rounded-md bg-[#f1f6f4] px-1.5 py-0.5 text-[10px] font-bold text-[#5c706a]">
                            {u.uniqueDevicesCount} dev • {u.uniqueIpsCount} IPs •{" "}
                            {u.securityEventsCount} logs
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-right">
                      <p className="font-mono text-sm font-extrabold text-[#172b28]">
                        {formatUsd(u.walletBalanceUsd)}
                      </p>
                      <p className="font-mono text-[10.5px] text-[#278b78]">
                        Tatum {formatUsd(u.tatumBalanceUsd ?? 0)} • KTAP {formatUsd(u.ktapBalanceUsd ?? 0)}
                      </p>
                      <p className="text-[11px] text-[#5c706a]">
                        {u.cardsCount} cards • {u.txCount} txs
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                            u.kycStatus
                          )}`}
                        >
                          {u.kycStatus}
                        </span>
                        {u.isFrozen && (
                          <span className="rounded-full border border-[#f5c2c2] bg-[#fdecec] px-2.5 py-0.5 text-[10px] font-extrabold text-[#c93e3e]">
                            FROZEN
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-[11px] text-[#5c706a]">
                      <p>{formatDateTime(u.lastSignInAt || u.createdAt)}</p>
                      <p className="text-[10px] text-[#879a93]">
                        Joined {formatDateTime(u.createdAt)}
                      </p>
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedUserId(u.id);
                        }}
                        className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37] hover:text-[#278b78]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect 360°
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
            <p className="text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading SafiPay users, wallets, devices & IPs..."
                : "No users match the current filter"}
            </p>
          </div>
        )}
      </section>

      <UserInspectorDrawer
        key={selectedUserId ?? "closed"}
        userId={selectedUserId}
        onClose={() => setSelectedUserId(null)}
        onMutated={loadUsers}
      />
    </div>
  );
}
