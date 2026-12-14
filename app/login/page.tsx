"use client";

import React, { useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Lock, LogIn, Mail, ShieldCheck } from "lucide-react";

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("founder@safipay.net");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "LOGIN", email, password }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Sign in failed");
      const rawNext =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("next")
          : null;
      const safeNext =
        rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
          ? rawNext
          : "/";
      router.push(safeNext);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[75vh] items-center justify-center px-4">
      <div className="clay-surface w-full max-w-md rounded-[30px] p-8">
        <div className="flex items-center gap-3">
          <div className="clay-primary-pill flex h-12 w-12 items-center justify-center rounded-2xl">
            <Image
              src="/bgr_logo.png"
              alt="SafiPay Logo"
              width={28}
              height={28}
              className="h-7 w-7 object-contain"
            />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-[#172b28]">
              Admin Operator Sign In
            </h1>
            <p className="text-xs font-semibold text-[#5c706a]">
              Individual account authentication • RBAC audited
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && (
            <div className="rounded-2xl border border-[#f5c2c2] bg-[#fdecec] px-4 py-2.5 text-xs font-bold text-[#c93e3e]">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#172b28]">
              Admin Email
            </label>
            <div className="clay-inset flex items-center gap-2 rounded-2xl px-4 py-3">
              <Mail className="h-4 w-4 text-[#879a93]" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-transparent text-sm font-bold text-[#172b28] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#172b28]">
              Admin Password
            </label>
            <div className="clay-inset flex items-center gap-2 rounded-2xl px-4 py-3">
              <Lock className="h-4 w-4 text-[#879a93]" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your individual admin password"
                className="w-full bg-transparent text-sm font-bold text-[#172b28] focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="clay-primary-pill flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-extrabold text-white disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" />
            {loading ? "Signing In..." : "Sign In to Admin Account"}
          </button>
        </form>

        <div className="mt-5 flex items-center gap-2 rounded-2xl bg-[#f3f8f6] px-3.5 py-2.5 text-[11px] font-semibold text-[#5c706a]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#278b78]" />
          Every login updates your session IP, timestamp &amp; security audit trail.
        </div>
      </div>
    </div>
  );
}
