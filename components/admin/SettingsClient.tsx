"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BellRing,
  CheckCircle2,
  Database,
  HardDrive,
  KeyRound,
  LogIn,
  LogOut,
  Mail,
  Save,
  Send,
  Server,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import type { AdminAccountPublic } from "@/lib/admin-auth";
import { formatDateTime } from "@/lib/formatters";

interface InfraHealth {
  supabaseUrl: string;
  supabaseConfigured: boolean;
  r2Configured: boolean;
  r2BucketName: string;
  ktapBaseUrl: string;
  ktapMode: "SIMULATION" | "PRODUCTION";
  smtpHost: string;
  smtpPort: number;
  smtpSenderEmail: string;
  smtpConfigured: boolean;
  telegramBotConfigured: boolean;
  telegramRecipientsCount: number;
  maintenanceMode: boolean;
}

export function SettingsClient() {
  const router = useRouter();
  const [account, setAccount] = useState<AdminAccountPublic | null>(null);
  const [infra, setInfra] = useState<InfraHealth | null>(null);
  const [loading, setLoading] = useState(true);

  // Personal account form fields
  const [fullName, setFullName] = useState("");
  const [department, setDepartment] = useState("");
  const [telegramChatId, setTelegramChatId] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        const adm = json.activeAdmin as AdminAccountPublic | null;
        setAccount(adm);
        setInfra(json.infrastructure as InfraHealth);
        if (adm) {
          setFullName(adm.fullName);
          setDepartment(adm.department);
          setTelegramChatId(adm.telegramChatId);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const saveMyAccount = async () => {
    setSaving(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/auth", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          department,
          telegramChatId,
          currentPassword: currentPassword || undefined,
          newPassword: newPassword || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update account");
      setAccount(json.account);
      setCurrentPassword("");
      setNewPassword("");
      setToast({
        ok: true,
        msg: "Your personal admin account profile, Telegram ID & credentials were updated.",
      });
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Update failed",
      });
    } finally {
      setSaving(false);
    }
  };

  const runTest = async (action: "TEST_SMTP" | "TEST_TELEGRAM") => {
    setTesting(action);
    setToast(null);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          targetEmail: account?.email,
          chatId: telegramChatId || account?.telegramChatId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Diagnostic test failed");
      setToast({ ok: true, msg: json.message });
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Test failed",
      });
    } finally {
      setTesting(null);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "LOGOUT" }),
    });
    router.push("/login");
    router.refresh();
  };

  if (loading) {
    return (
      <div className="clay-surface rounded-[26px] p-10 text-center text-sm font-bold text-[#5c706a]">
        Loading your personal admin account &amp; system infrastructure...
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-10">
      {/* Active Individual Admin Identity Card */}
      <section className="clay-primary-pill flex flex-wrap items-center justify-between gap-4 rounded-[28px] p-6 text-white">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/18 text-lg font-extrabold">
            {(account?.fullName || "AD").slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-extrabold">{account?.fullName || "Admin"}</h2>
              <span className="rounded-full bg-white/20 px-3 py-0.5 text-[10.5px] font-extrabold tracking-wider">
                {account?.role || "SUPER_ADMIN"}
              </span>
              <span className="rounded-full bg-[#249b69] px-2.5 py-0.5 text-[10px] font-extrabold">
                {account?.isSignedInSession ? "SIGNED IN SESSION" : "PRIMARY CONSOLE"}
              </span>
            </div>
            <p className="mt-1 text-xs text-white/85">
              {account?.email} • {account?.department}
              {account?.lastLoginAt
                ? ` • Last Login: ${formatDateTime(account.lastLoginAt)} (${
                    account.lastLoginIp || "—"
                  })`
                : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/login"
            className="flex items-center gap-1.5 rounded-2xl bg-white/18 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-white/25"
          >
            <LogIn className="h-4 w-4" />
            Switch Admin Account
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 rounded-2xl bg-[#dc5656] px-4 py-2.5 text-xs font-extrabold text-white shadow-md"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </section>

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

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Individual Admin Profile & Password Security */}
        <section className="clay-surface space-y-4 rounded-[26px] p-6">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-[#172b28]">
            <UserCheck className="h-5 w-5 text-[#278b78]" />
            My Personal Admin Profile &amp; Security
          </h3>
          <p className="text-xs text-[#5c706a]">
            Changes here apply only to your own signed-in admin account (
            <strong>{account?.email}</strong>).
          </p>

          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-bold text-[#172b28]">
                Full Name
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="clay-inset w-full rounded-2xl px-4 py-2.5 font-bold text-[#172b28] focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-bold text-[#172b28]">
                  Department
                </label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 font-bold text-[#172b28] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-bold text-[#172b28]">
                  Personal Telegram Chat ID
                </label>
                <input
                  type="text"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="e.g. 5195615040"
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 font-mono font-bold text-[#172b28] focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#edf2f0] pt-3">
              <p className="mb-2 flex items-center gap-1.5 font-extrabold text-[#173c37]">
                <KeyRound className="h-4 w-4 text-[#278b78]" />
                Update My Account Password
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="clay-inset rounded-2xl px-4 py-2.5 font-bold text-[#172b28] focus:outline-none"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 8 chars)"
                  className="clay-inset rounded-2xl px-4 py-2.5 font-bold text-[#172b28] focus:outline-none"
                />
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={saveMyAccount}
                className="clay-primary-pill flex items-center gap-2 rounded-2xl px-6 py-3 text-xs font-extrabold text-white"
              >
                <Save className="h-4 w-4" />
                Save My Account Settings
              </button>
            </div>
          </div>

          {account && (
            <div className="border-t border-[#edf2f0] pt-3">
              <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[#879a93]">
                My Granted Permissions
              </p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(account.permissions).map(([k, v]) => (
                  <span
                    key={k}
                    className={`rounded-lg px-2 py-1 font-mono text-[10px] font-bold ${
                      v
                        ? "bg-[#e7f7ef] text-[#1c8559]"
                        : "bg-[#f1f5f4] text-[#879a93] line-through"
                    }`}
                  >
                    {k}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* System Infrastructure Health & Diagnostics */}
        <section className="clay-surface space-y-4 rounded-[26px] p-6">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-[#172b28]">
            <Server className="h-5 w-5 text-[#278b78]" />
            Platform Infrastructure &amp; Diagnostics
          </h3>

          <div className="space-y-2.5 text-xs">
            {[
              {
                icon: Database,
                name: "Supabase PostgreSQL & Auth",
                detail: infra?.supabaseUrl || "Configured",
                ok: Boolean(infra?.supabaseConfigured),
                badge: infra?.supabaseConfigured ? "CONNECTED" : "MISSING",
              },
              {
                icon: HardDrive,
                name: "Cloudflare R2 KYC Private Vault",
                detail: `Bucket: ${infra?.r2BucketName || "safipay-kyc-private"}`,
                ok: Boolean(infra?.r2Configured),
                badge: infra?.r2Configured ? "SIGNED READY" : "MISSING",
              },
              {
                icon: ShieldCheck,
                name: "Ktap B2B Card Issuing Engine",
                detail: infra?.ktapBaseUrl || "https://api.ktap.io/v1",
                ok: infra?.ktapMode === "PRODUCTION",
                badge: infra?.ktapMode || "SIMULATION",
              },
              {
                icon: Mail,
                name: "Hostinger SMTP (Auto-Emails)",
                detail: `${infra?.smtpHost}:${infra?.smtpPort} (${infra?.smtpSenderEmail})`,
                ok: Boolean(infra?.smtpConfigured),
                badge: infra?.smtpConfigured ? "SMTP READY" : "MISSING",
              },
              {
                icon: BellRing,
                name: "Telegram Support Bot (@safipay_bot)",
                detail: `${infra?.telegramRecipientsCount ?? 1} active admin recipients`,
                ok: Boolean(infra?.telegramBotConfigured),
                badge: infra?.telegramBotConfigured ? "BOT ACTIVE" : "MISSING",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.name}
                  className="clay-inset flex items-center justify-between gap-3 rounded-2xl p-3.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#173c37]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="font-extrabold text-[#172b28]">{item.name}</p>
                      <p className="truncate font-mono text-[10.5px] text-[#5c706a]">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                      item.ok
                        ? "bg-[#e7f7ef] text-[#1c8559]"
                        : "bg-[#fef6e7] text-[#c7851c]"
                    }`}
                  >
                    {item.badge}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="grid gap-3 pt-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={testing !== null}
              onClick={() => runTest("TEST_SMTP")}
              className="clay-badge flex items-center justify-center gap-1.5 rounded-2xl py-3 text-xs font-extrabold text-[#173c37] hover:text-[#278b78]"
            >
              <Mail className="h-4 w-4" />
              {testing === "TEST_SMTP" ? "Sending..." : "Test Hostinger SMTP"}
            </button>
            <button
              type="button"
              disabled={testing !== null}
              onClick={() => runTest("TEST_TELEGRAM")}
              className="clay-badge flex items-center justify-center gap-1.5 rounded-2xl py-3 text-xs font-extrabold text-[#173c37] hover:text-[#278b78]"
            >
              <Send className="h-4 w-4" />
              {testing === "TEST_TELEGRAM" ? "Sending..." : "Test @safipay_bot Ping"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
