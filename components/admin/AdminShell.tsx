"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Menu, ShieldCheck, Sparkles } from "lucide-react";
import { AdminSidebar } from "./AdminSidebar";
import { findNavItemByPath } from "./navigation";

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const activeNav = findNavItemByPath(pathname);

  if (pathname === "/login") {
    return <div className="min-h-screen bg-[#f7f9f8] text-[#172b28]">{children}</div>;
  }

  return (
    <div className="min-h-screen bg-[#f7f9f8] text-[#172b28]">
      <div className="mx-auto flex w-full max-w-[1680px] gap-4 p-3 sm:p-4">
        <AdminSidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((v) => !v)}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {/* Top Compact Clay Command Bar */}
          <header className="clay-surface flex items-center justify-between gap-3 rounded-[24px] px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="clay-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#173c37] lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-[17px] font-extrabold tracking-tight text-[#172b28] sm:text-[19px]">
                    {activeNav?.label ?? "SafiPay Admin Console"}
                  </h1>
                  <span className="hidden items-center gap-1 rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10.5px] font-bold text-[#278b78] sm:inline-flex">
                    <ShieldCheck className="h-3 w-3" />
                    RBAC Protected
                  </span>
                </div>
                <p className="truncate text-xs font-medium text-[#879a93]">
                  {activeNav?.description ??
                    "SAFI INTERNATIONAL CAPITAL LTD • Operations & Compliance"}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              <div className="hidden items-center gap-1.5 rounded-full border border-[#d6e7e0] bg-[#eaf3f0] px-3 py-1.5 text-[11px] font-bold text-[#173c37] md:flex">
                <Sparkles className="h-3.5 w-3.5 text-[#278b78]" />
                SafiPay Emerald Engine
              </div>

              <Link
                href="/support"
                title="Live Support & Telegram Alerts"
                className="clay-badge relative flex h-10 w-10 items-center justify-center rounded-xl text-[#173c37] transition hover:text-[#278b78]"
              >
                <Bell className="h-[18px] w-[18px]" />
                <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#249b69]" />
              </Link>
            </div>
          </header>

          {/* Main Workspace Canvas */}
          <main className="flex-1">{children}</main>
        </div>
      </div>
    </div>
  );
}
