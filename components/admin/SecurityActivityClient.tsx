"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Unlock,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  statusPillClasses,
} from "@/lib/formatters";

interface SecurityLogItem {
  id: string;
  userId: string;
  eventType: string;
  severity: string;
  ipAddress: string;
  deviceName: string;
  deviceModel: string;
  osVersion: string;
  deviceId: string;
  userAgent: string;
  countryCode: string;
  countryName: string;
  city: string;
  createdAt: string;
  user: {
    fullName: string;
    safiTag: string;
    email: string;
    phone: string;
    kycStatus: string;
    isFrozen: boolean;
  };
}

interface SecurityStateItem {
  userId: string;
  fullName: string;
  email: string;
  isPinEnabled: boolean;
  isBiometricEnabled: boolean;
  failedPinAttempts: number;
  lockedUntil: string | null;
  requirePinForTransfers: boolean;
  updatedAt: string;
}

interface SecurityResponse {
  logs: SecurityLogItem[];
  securityStates: SecurityStateItem[];
  complianceEvents: Array<Record<string, unknown>>;
  summary: {
    totalLogs: number;
    uniqueIps: number;
    uniqueCountries: number;
    uniqueDevices: number;
    lockedUsers: number;
    openComplianceEvents: number;
    trackedCards: number;
  };
}

export function SecurityActivityClient() {
  const [tab, setTab] = useState<"logs" | "pin" | "compliance">("logs");
  const [severity, setSeverity] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<SecurityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const loadSecurity = useCallback(async () => {
    const params = new URLSearchParams();
    if (severity !== "ALL") params.set("severity", severity);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/security?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load security telemetry");
    return json as SecurityResponse;
  }, [severity, query]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadSecurity());
    } finally {
      setLoading(false);
    }
  }, [loadSecurity]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadSecurity()
        .then((j) => setData(j))
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadSecurity]);

  const unlockPin = async (userId: string) => {
    await fetch("/api/admin/security", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "UNLOCK_PIN", userId }),
    });
    setToast("User PIN lock cleared successfully.");
    await refreshNow();
  };

  const resolveEvent = async (eventId: string) => {
    await fetch("/api/admin/security", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "RESOLVE_COMPLIANCE", eventId }),
    });
    setToast("Compliance event marked resolved.");
    await refreshNow();
  };

  return (
    <div className="space-y-5 pb-10">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Login &amp; Device Events
            </span>
            <Activity className="h-4 w-4 text-white/90" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : data?.summary.totalLogs ?? 0}
          </p>
          <p className="mt-1 text-xs text-white/80">
            Full customer session telemetry
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#173c37]">
              Unique IPs &amp; Countries
            </span>
            <Globe className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : `${data?.summary.uniqueIps ?? 0} / ${data?.summary.uniqueCountries ?? 0}`}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Distinct IPs / Countries</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#278b78]">
              Detected Devices
            </span>
            <Smartphone className="h-4 w-4 text-[#278b78]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.uniqueDevices ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">iOS / Android hardware models</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#c93e3e]">
              PIN Lockouts / Alerts
            </span>
            <ShieldAlert className="h-4 w-4 text-[#c93e3e]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data
              ? "..."
              : `${data?.summary.lockedUsers ?? 0} / ${
                  data?.summary.openComplianceEvents ?? 0
                }`}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Locked PINs / Open Risks</p>
        </div>
      </section>

      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "logs", label: `Device & IP Activity (${data?.logs.length ?? 0})` },
            { id: "pin", label: `User PIN & Biometrics (${data?.securityStates.length ?? 0})` },
            { id: "compliance", label: `Compliance Alerts (${data?.complianceEvents.length ?? 0})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as "logs" | "pin" | "compliance")}
              className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                tab === t.id
                  ? "clay-primary-pill text-white"
                  : "clay-badge text-[#5c706a]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          <div className="clay-inset flex min-w-[240px] flex-1 items-center gap-2 rounded-2xl px-3.5 py-2 lg:max-w-sm">
            <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search user, IP, city, country, device..."
              className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none"
            />
          </div>

          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            aria-label="Filter by severity"
            className="clay-badge rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#172b28]"
          >
            <option value="ALL">All Severity</option>
            <option value="INFO">INFO</option>
            <option value="WARN">WARN</option>
            <option value="HIGH">HIGH</option>
            <option value="CRITICAL">CRITICAL</option>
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

      {toast && (
        <div className="rounded-2xl border border-[#bde6d3] bg-[#e7f7ef] px-4 py-3 text-xs font-bold text-[#1c8559]">
          {toast}
        </div>
      )}

      {tab === "logs" && (
        <section className="clay-surface overflow-hidden rounded-[26px]">
          {data && data.logs.length > 0 ? (
            <>
              <div className="divide-y divide-[#eef3f1] md:hidden">
                {data.logs.map((l) => (
                  <div key={`${l.id}_mob`} className="space-y-1.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-extrabold text-[#172b28]">
                          {l.user.fullName}
                        </p>
                        <p className="truncate font-mono text-[10.5px] text-[#278b78]">
                          {l.eventType} • {l.ipAddress || "—"}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${statusPillClasses(l.severity)}`}
                      >
                        {l.severity}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-[#5c706a]">
                      {countryFlagEmoji(l.countryCode)}{" "}
                      {l.city ? `${l.city}, ` : ""}
                      {l.countryName || l.countryCode || "Unknown"} •{" "}
                      {l.deviceModel || l.deviceName}
                    </p>
                    <p className="text-[10px] text-[#879a93]">
                      {formatDateTime(l.createdAt)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[1060px] text-left text-xs">
                <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                  <tr>
                    <th className="px-5 py-3.5">Customer</th>
                    <th className="px-4 py-3.5">Event Type</th>
                    <th className="px-4 py-3.5">IP Address &amp; Country</th>
                    <th className="px-4 py-3.5">Device Model &amp; OS</th>
                    <th className="px-4 py-3.5">User Agent / Device ID</th>
                    <th className="px-4 py-3.5">Severity</th>
                    <th className="px-5 py-3.5">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f1]">
                  {data.logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#f6fbf9]">
                      <td className="px-5 py-3.5">
                        <p className="font-extrabold text-[#172b28]">
                          {l.user.fullName}{" "}
                          {l.user.safiTag && (
                            <span className="font-mono text-[11px] text-[#278b78]">
                              @{l.user.safiTag}
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-[#5c706a]">{l.user.email}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="rounded-lg bg-[#eaf3f0] px-2 py-0.5 font-mono text-[10.5px] font-extrabold text-[#173c37]">
                          {l.eventType}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-mono font-bold text-[#172b28]">
                          {l.ipAddress || "—"}
                        </p>
                        <p className="text-[11px] text-[#5c706a]">
                          {countryFlagEmoji(l.countryCode)}{" "}
                          {l.city ? `${l.city}, ` : ""}
                          {l.countryName || l.countryCode || "Unknown"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-bold text-[#172b28]">{l.deviceName}</p>
                        <p className="text-[11px] text-[#5c706a]">
                          {l.deviceModel} {l.osVersion ? `• ${l.osVersion}` : ""}
                        </p>
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-3.5 font-mono text-[10.5px] text-[#879a93]">
                        {l.userAgent || l.deviceId || "—"}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                            l.severity
                          )}`}
                        >
                          {l.severity}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-[11px] text-[#5c706a]">
                        {formatDateTime(l.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          ) : (
            <div className="p-12 text-center text-sm font-bold text-[#5c706a]">
              {loading ? "Loading login & IP activity..." : "No security events recorded"}
            </div>
          )}
        </section>
      )}

      {tab === "pin" && (
        <section className="clay-surface overflow-hidden rounded-[26px]">
          <div className="divide-y divide-[#eef3f1] md:hidden">
            {(data?.securityStates ?? []).map((st) => (
              <div key={`${st.userId}_mob`} className="space-y-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-extrabold text-[#172b28]">
                      {st.fullName}
                    </p>
                    <p className="truncate text-[11px] text-[#5c706a]">
                      {st.email}
                    </p>
                  </div>
                  {st.failedPinAttempts > 0 || st.lockedUntil ? (
                    <button
                      type="button"
                      onClick={() => unlockPin(st.userId)}
                      className="clay-badge inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-bold text-[#1c8559]"
                    >
                      <Unlock className="h-3.5 w-3.5" /> Unlock
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1c8559]">
                      <Lock className="h-3 w-3" /> Healthy
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#5c706a]">
                  <span>
                    {st.isPinEnabled ? "PIN Active" : "No PIN"} •{" "}
                    {st.isBiometricEnabled ? "Bio On" : "Bio Off"}
                  </span>
                  <span className="font-mono font-bold">
                    Fails: {st.failedPinAttempts}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">User</th>
                  <th className="px-4 py-3.5">PIN Status</th>
                  <th className="px-4 py-3.5">Biometrics</th>
                  <th className="px-4 py-3.5">Failed Attempts</th>
                  <th className="px-4 py-3.5">Updated</th>
                  <th className="px-5 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {(data?.securityStates ?? []).map((st) => (
                  <tr key={st.userId}>
                    <td className="px-5 py-3.5">
                      <p className="font-extrabold text-[#172b28]">{st.fullName}</p>
                      <p className="text-[11px] text-[#5c706a]">{st.email}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1 font-bold text-[#173c37]">
                        <KeyRound className="h-3.5 w-3.5" />
                        {st.isPinEnabled ? "PIN Active" : "Not Set"}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      {st.isBiometricEnabled ? "Enabled" : "Disabled"}
                    </td>
                    <td className="px-4 py-3.5 font-mono font-bold">
                      {st.failedPinAttempts} {st.lockedUntil ? "(LOCKED)" : ""}
                    </td>
                    <td className="px-4 py-3.5 text-[11px] text-[#5c706a]">
                      {formatDateTime(st.updatedAt)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {st.failedPinAttempts > 0 || st.lockedUntil ? (
                        <button
                          type="button"
                          onClick={() => unlockPin(st.userId)}
                          className="clay-badge inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-bold text-[#1c8559]"
                        >
                          <Unlock className="h-3.5 w-3.5" /> Reset / Unlock
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1c8559]">
                          <Lock className="h-3 w-3" /> Healthy
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "compliance" && (
        <section className="clay-surface space-y-3 rounded-[26px] p-5">
          {(data?.complianceEvents ?? []).length === 0 ? (
            <p className="py-8 text-center text-sm font-bold text-[#5c706a]">
              No open compliance risk events flagged.
            </p>
          ) : (
            (data?.complianceEvents ?? []).map((ev) => (
              <div
                key={String(ev.id)}
                className="clay-inset flex items-center justify-between gap-4 rounded-2xl p-4 text-xs"
              >
                <div>
                  <p className="font-extrabold text-[#172b28]">
                    {String(ev.event_type)} ({String(ev.severity)})
                  </p>
                  <p className="mt-1 text-[#5c706a]">{String(ev.description)}</p>
                </div>
                {!ev.resolved ? (
                  <button
                    type="button"
                    onClick={() => resolveEvent(String(ev.id))}
                    className="clay-primary-pill flex items-center gap-1 rounded-xl px-3 py-2 font-bold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                  </button>
                ) : (
                  <span className="rounded-full bg-[#e7f7ef] px-2.5 py-1 text-[10px] font-extrabold text-[#1c8559]">
                    RESOLVED
                  </span>
                )}
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
}
