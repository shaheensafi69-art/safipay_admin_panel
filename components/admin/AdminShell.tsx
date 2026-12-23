"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  CreditCard,
  LayoutDashboard,
  LayoutGrid,
  Mail,
  Menu,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { AdminSidebar } from "./AdminSidebar";
import { PwaInstallButton } from "./PwaInstallPrompt";
import { findNavItemByPath } from "./navigation";

const MOBILE_BOTTOM_TABS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/users", label: "Users", icon: Users },
  { href: "/cards", label: "Cards", icon: CreditCard },
  { href: "/emails", label: "Emails", icon: Mail },
] as const;

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const activeNav = findNavItemByPath(pathname);

  if (pathname === "/login") {
    return (
      <div className="min-h-screen bg-[#f7f9f8] text-[#172b28]">
        {children}
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#f7f9f8] text-[#172b28]">
      <div className="w-full p-2.5 pb-24 sm:p-4 lg:pb-4">
        <AdminSidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((v) => !v)}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />

        <div
          className={`flex min-w-0 flex-1 flex-col gap-3 transition-all duration-300 sm:gap-4 ${
            collapsed ? "lg:pl-[104px]" : "lg:pl-[308px]"
          }`}
        >
          {/* Top Compact Clay Command Bar (Sticky on Mobile) */}
          <header className="clay-surface sticky top-2 z-30 flex items-center justify-between gap-2.5 rounded-[22px] px-3.5 py-2.5 sm:static sm:rounded-[24px] sm:px-6 sm:py-3">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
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
                  <h1 className="truncate text-[15.5px] font-extrabold tracking-tight text-[#172b28] sm:text-[19px]">
                    {activeNav?.label ?? "SafiPay Admin Console"}
                  </h1>
                  <span className="hidden items-center gap-1 rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10.5px] font-bold text-[#278b78] sm:inline-flex">
                    <ShieldCheck className="h-3 w-3" />
                    RBAC Protected
                  </span>
                </div>
                <p className="truncate text-[11px] font-medium text-[#879a93] sm:text-xs">
                  {activeNav?.description ??
                    "SAFI INTERNATIONAL CAPITAL LTD • Operations & Compliance"}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <PwaInstallButton />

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
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>

      {/* Mobile Bottom Executive Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="clay-surface fixed inset-x-2.5 bottom-2 z-40 flex items-center justify-around rounded-[22px] px-1.5 py-1.5 lg:hidden"
        style={{
          paddingBottom: "calc(0.375rem + env(safe-area-inset-bottom, 0px))",
        }}
      >
        {MOBILE_BOTTOM_TABS.map((tab) => {
          const Icon = tab.icon;
          const active =
            tab.href === "/"
              ? pathname === "/"
              : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 text-[10.5px] font-bold transition ${
                active
                  ? "clay-primary-pill text-white"
                  : "text-[#5c706a] hover:text-[#172b28]"
              }`}
            >
              <Icon className="h-[18px] w-[18px]" strokeWidth={2.1} />
              <span>{tab.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="flex flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 text-[10.5px] font-bold text-[#5c706a] transition hover:text-[#172b28]"
        >
          <LayoutGrid className="h-[18px] w-[18px]" strokeWidth={2.1} />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
