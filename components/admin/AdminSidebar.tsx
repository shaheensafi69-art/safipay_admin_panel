"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  ChevronRight,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { ADMIN_NAV_GROUPS, type AdminNavItem } from "./navigation";

interface AdminSidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function AdminSidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: AdminSidebarProps) {
  const pathname = usePathname() || "/";
  const [query, setQuery] = useState("");
  const [activeAdmin, setActiveAdmin] = useState<{
    fullName: string;
    role: string;
    email: string;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let mounted = true;
    fetch("/api/admin/auth", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (mounted && json?.account) {
          setActiveAdmin(json.account);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (collapsed) onToggleCollapse();
        setTimeout(() => searchInputRef.current?.focus(), 60);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [collapsed, onToggleCollapse]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ADMIN_NAV_GROUPS;
    return ADMIN_NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          group.title.toLowerCase().includes(q)
      ),
    })).filter((group) => group.items.length > 0);
  }, [query]);

  const isRouteActive = (item: AdminNavItem) => {
    if (item.href === "/") return pathname === "/";
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const renderBadge = (item: AdminNavItem, active: boolean) => {
    if (!item.badge) return null;
    if (active) {
      return (
        <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white">
          {item.badge}
        </span>
      );
    }

    const toneClass =
      item.badgeTone === "warning"
        ? "bg-[#fef6e7] text-[#c7851c] border border-[#f5dfa8]"
        : item.badgeTone === "danger"
        ? "bg-[#fdecec] text-[#c93e3e] border border-[#f7c5c5]"
        : item.badgeTone === "emerald"
        ? "bg-[#eaf3f0] text-[#1d7463] border border-[#cde3dc]"
        : "bg-[#f1f5f4] text-[#5c706a] border border-[#dde7e3]";

    return (
      <span
        className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide ${toneClass}`}
      >
        {item.badge}
      </span>
    );
  };

  const sidebarBody = (isMobileDrawer: boolean) => {
    const isCompact = !isMobileDrawer && collapsed;

    return (
      <aside
        aria-label="SafiPay Admin Navigation"
        className={`clay-surface flex h-full flex-col rounded-[28px] transition-all duration-300 ease-out ${
          isCompact ? "w-[88px] px-3 py-4" : "w-[292px] px-4 py-4"
        }`}
      >
        {/* Top Brand + Collapse Control */}
        <div
          className={`flex items-center ${
            isCompact ? "justify-center" : "justify-between"
          } pb-3`}
        >
          <Link
            href="/"
            onClick={onCloseMobile}
            className={`group flex items-center gap-3 ${
              isCompact ? "justify-center" : ""
            }`}
          >
            <div className="clay-primary-pill relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-transform duration-200 group-hover:scale-[1.03]">
              <Image
                src="/bgr_logo.png"
                alt="SafiPay Emblem"
                width={26}
                height={26}
                priority
                className="h-[26px] w-[26px] object-contain"
              />
            </div>

            {!isCompact && (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[19px] font-extrabold tracking-tight text-[#172b28]">
                    SafiPay
                  </span>
                  <span className="rounded-full bg-[#eaf3f0] px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-[#278b78]">
                    Admin
                  </span>
                </div>
                <p className="truncate text-[10.5px] font-semibold tracking-wide text-[#879a93]">
                  SAFI CAPITAL CONSOLE
                </p>
              </div>
            )}
          </Link>

          {!isMobileDrawer && !isCompact && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Collapse sidebar"
              className="clay-badge flex h-9 w-9 items-center justify-center rounded-xl text-[#5c706a] transition hover:text-[#173c37]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}

          {isMobileDrawer && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation drawer"
              className="clay-badge flex h-9 w-9 items-center justify-center rounded-xl text-[#5c706a]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Expand button when collapsed on desktop */}
        {!isMobileDrawer && isCompact && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Expand sidebar"
            className="clay-badge mx-auto mb-3 flex h-9 w-11 items-center justify-center rounded-xl text-[#5c706a] transition hover:text-[#173c37]"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}

        {/* Quick Search Filter + Live Infra Strip */}
        {!isCompact && (
          <div className="mb-3 space-y-2.5">
            <div className="clay-inset flex items-center gap-2 rounded-2xl px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to module..."
                className="w-full bg-transparent text-[13px] font-medium text-[#172b28] placeholder-[#879a93] focus:outline-none"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="text-[#879a93] hover:text-[#172b28]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#879a93] shadow-xs">
                  ⌘K
                </kbd>
              )}
            </div>

            <div className="flex items-center justify-between rounded-2xl bg-[#f3f8f6] px-3 py-1.5 text-[10.5px] font-bold text-[#5c706a]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#249b69] ring-4 ring-[#249b69]/15" />
                Supabase Live
              </span>
              <span className="text-[#cde0da]">•</span>
              <span className="flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-[#278b78]" />
                Ktap Engine
              </span>
            </div>
          </div>
        )}

        {/* Grouped Navigation Items */}
        <nav className="safi-scroll flex-1 space-y-4 overflow-y-auto pr-0.5">
          {filteredGroups.map((group) => (
            <div key={group.id}>
              {!isCompact ? (
                <div className="mb-1.5 px-2.5 text-[10px] font-extrabold uppercase tracking-[0.11em] text-[#879a93]">
                  {group.title}
                </div>
              ) : (
                <div className="mx-auto my-2 h-px w-8 bg-[#e5ece9]" />
              )}

              <ul className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isRouteActive(item);

                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        onClick={onCloseMobile}
                        title={
                          isCompact
                            ? `${item.label} — ${item.description}`
                            : undefined
                        }
                        className={`group flex items-center rounded-2xl transition-all duration-200 ${
                          isCompact
                            ? "justify-center p-2.5"
                            : "justify-between px-2.5 py-2"
                        } ${
                          active
                            ? "clay-primary-pill text-white"
                            : "text-[#172b28] hover:bg-[#edf5f2]"
                        }`}
                      >
                        <div
                          className={`flex min-w-0 items-center ${
                            isCompact ? "justify-center" : "gap-2.5"
                          }`}
                        >
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                              active
                                ? "bg-white/18 text-white"
                                : "bg-[#eaf3f0] text-[#173c37] group-hover:bg-white"
                            }`}
                          >
                            <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                          </span>

                          {!isCompact && (
                            <span
                              className={`truncate text-[13.5px] ${
                                active ? "font-bold text-white" : "font-semibold"
                              }`}
                            >
                              {item.label}
                            </span>
                          )}
                        </div>

                        {!isCompact && (
                          <div className="ml-2 flex shrink-0 items-center gap-1.5">
                            {renderBadge(item, active)}
                            {active && (
                              <ChevronRight className="h-3.5 w-3.5 text-white/80" />
                            )}
                          </div>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}

          {filteredGroups.length === 0 && !isCompact && (
            <div className="rounded-2xl bg-[#f3f8f6] p-4 text-center">
              <p className="text-xs font-bold text-[#172b28]">
                No matching modules
              </p>
              <p className="mt-1 text-[11px] text-[#879a93]">
                Try searching KYC, Cards, Float, or Support.
              </p>
            </div>
          )}
        </nav>

        {/* Footer Operator Card */}
        <div className="mt-3 border-t border-[#e8eeeb] pt-3">
          <div
            className={`clay-inset flex items-center rounded-2xl p-2 ${
              isCompact ? "justify-center" : "justify-between gap-2.5"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-xl border border-white bg-[#173c37] shadow-xs">
                <Image
                  src="/icon.png"
                  alt="Founder Admin"
                  width={36}
                  height={36}
                  className="h-full w-full object-cover"
                />
              </div>

              {!isCompact && (
                <Link
                  href="/settings"
                  onClick={onCloseMobile}
                  className="min-w-0 hover:opacity-85"
                >
                  <p className="truncate text-[12.5px] font-extrabold text-[#172b28]">
                    {activeAdmin?.fullName || "Safi Founder"}
                  </p>
                  <p className="truncate text-[10.5px] font-semibold text-[#278b78]">
                    {activeAdmin?.role || "SUPER_ADMIN"} • Account
                  </p>
                </Link>
              )}
            </div>

            {!isCompact && (
              <Link
                href="/login"
                onClick={onCloseMobile}
                title="Switch Admin Account / Sign Out"
                className="clay-badge flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[#5c706a] transition hover:text-[#dc5656]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>
      </aside>
    );
  };

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <div className="hidden lg:sticky lg:top-4 lg:block lg:h-[calc(100vh-2rem)] lg:shrink-0">
        {sidebarBody(false)}
      </div>

      {/* Mobile Drawer Backdrop + Slide-over */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Close sidebar overlay"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-[#173c37]/30 backdrop-blur-[2px]"
          />
          <div className="relative z-10 h-full p-3">{sidebarBody(true)}</div>
        </div>
      )}
    </>
  );
}
