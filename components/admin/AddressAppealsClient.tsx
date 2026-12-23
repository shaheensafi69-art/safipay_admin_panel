"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Eye,
  Mail,
  MapPinHouse,
  RefreshCw,
  Search,
  X,
  XCircle,
  ZoomIn,
} from "lucide-react";
import {
  countryFlagEmoji,
  formatDateTime,
  formatUsd,
  statusPillClasses,
} from "@/lib/formatters";

interface AddressAppealItem {
  id: string;
  userId: string;
  currentAddress: string;
  requestedStreet: string;
  requestedCity: string;
  requestedPostalCode: string;
  requestedCountry: string;
  reason: string;
  proofR2Key: string;
  status: string;
  adminNotes: string;
  reviewedAt: string;
  createdAt: string;
  user: {
    fullName: string;
    safiTag: string;
    email: string;
    phone: string;
    kycStatus: string;
    currentCountryCode: string;
    walletBalanceUsd: number;
    cardsCount: number;
    latestIp: string;
    latestCity: string;
    latestCountryCode: string;
    latestDevice: string;
  };
}

interface AppealsResponse {
  items: AddressAppealItem[];
  summary: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
  };
}

export function AddressAppealsClient() {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<AppealsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<AddressAppealItem | null>(null);
  const [adminNotes, setAdminNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadAppeals = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/appeals?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load appeals");
    return json as AppealsResponse;
  }, [statusFilter, query]);

  const refreshAppeals = useCallback(async () => {
    setLoading(true);
    try {
      const json = await loadAppeals();
      setData(json);
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to refresh appeals",
      });
    } finally {
      setLoading(false);
    }
  }, [loadAppeals]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadAppeals()
        .then((json) => setData(json))
        .catch((e) =>
          setToast({
            ok: false,
            msg: e instanceof Error ? e.message : "Failed to load appeals",
          })
        )
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadAppeals]);

  const submitDecision = async (decision: "APPROVED" | "REJECTED") => {
    if (!selected) return;
    if (decision === "REJECTED" && !adminNotes.trim()) {
      setToast({
        ok: false,
        msg: "Please write an explanation so the customer receives a clear email.",
      });
      return;
    }

    setSubmitting(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/appeals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appealId: selected.id,
          userId: selected.userId,
          decision,
          adminNotes: adminNotes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Appeal decision failed");

      const mailInfo = json.emailSent
        ? `Auto-email sent to ${json.recipientEmail}`
        : `Updated (email note: ${json.emailError || "no recipient"})`;

      setToast({
        ok: true,
        msg: `Address Appeal ${decision} • ${mailInfo}`,
      });
      setSelected(null);
      await refreshAppeals();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const proofUrl = selected?.proofR2Key
    ? `/api/admin/r2-view?key=${encodeURIComponent(selected.proofR2Key)}`
    : "";

  return (
    <div className="space-y-5 pb-10">
      {/* KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <p className="text-xs font-bold uppercase tracking-wider text-white/75">
            Total Address Appeals
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : data?.summary.total ?? 0}
          </p>
          <p className="mt-1 text-xs text-white/80">
            Locked KYC residence updates
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
            Pending Review
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.pending ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Requires proof check</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
            Approved Updates
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.approved ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Synced to user profile</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c93e3e]">
            Declined Appeals
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.rejected ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Auto-emailed via SMTP</p>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search user, @SafiTag, email, requested city, street or country..."
            className="w-full bg-transparent text-xs font-semibold text-[#172b28] placeholder-[#879a93] focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {["ALL", "PENDING", "APPROVED", "REJECTED"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-xl px-3.5 py-2 text-[11px] font-extrabold transition ${
                statusFilter === st
                  ? "clay-primary-pill text-white"
                  : "clay-badge text-[#5c706a] hover:text-[#172b28]"
              }`}
            >
              {st}
            </button>
          ))}

          <button
            type="button"
            onClick={refreshAppeals}
            disabled={loading}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[11px] font-extrabold text-[#173c37]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </section>

      {toast && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-bold sm:text-sm ${
            toast.ok
              ? "border-[#bde6d3] bg-[#e7f7ef] text-[#1c8559]"
              : "border-[#f5c2c2] bg-[#fdecec] text-[#c93e3e]"
          }`}
        >
          <span className="flex items-center gap-2">
            <Mail className="h-4 w-4 shrink-0" />
            {toast.msg}
          </span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Appeals Table */}
      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.items.length > 0 ? (
          <>
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.items.map((item) => (
                <div
                  key={`${item.id}_mob`}
                  onClick={() => {
                    setSelected(item);
                    setAdminNotes(item.adminNotes || "");
                  }}
                  className="cursor-pointer space-y-2 p-4 active:bg-[#f6fbf9]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-[#172b28]">
                        {item.user.fullName}
                      </p>
                      <p className="truncate font-mono text-[11px] font-bold text-[#278b78]">
                        {item.user.safiTag ? `@${item.user.safiTag}` : ""} •{" "}
                        {item.user.email}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#173c37]">
                    {item.requestedStreet}, {item.requestedCity},{" "}
                    {item.requestedCountry}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-[#5c706a]">
                    <span className="truncate">{item.reason}</span>
                    <span className="shrink-0 font-extrabold text-[#173c37]">
                      Inspect →
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[960px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Customer</th>
                  <th className="px-4 py-3.5">Current → Requested Address</th>
                  <th className="px-4 py-3.5">Reason</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Submitted</th>
                  <th className="px-5 py-3.5 text-right">Review Appeal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => {
                      setSelected(item);
                      setAdminNotes(item.adminNotes || "");
                    }}
                    className="cursor-pointer transition hover:bg-[#f6fbf9]"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-extrabold text-[#172b28]">
                        {item.user.fullName}
                      </p>
                      <p className="font-mono text-[11px] font-bold text-[#278b78]">
                        {item.user.safiTag ? `@${item.user.safiTag}` : ""} •{" "}
                        {item.user.email}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="text-[11px] text-[#879a93] line-through">
                        {item.currentAddress || "No prior address"}
                      </p>
                      <p className="mt-0.5 font-bold text-[#173c37]">
                        {item.requestedStreet}, {item.requestedCity}{" "}
                        {item.requestedPostalCode}, {item.requestedCountry}
                      </p>
                    </td>

                    <td className="max-w-[220px] truncate px-4 py-3.5 text-[#5c706a]">
                      {item.reason}
                    </td>

                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                          item.status
                        )}`}
                      >
                        {item.status}
                      </span>
                    </td>

                    <td className="px-4 py-3.5 text-[11px] text-[#5c706a]">
                      {formatDateTime(item.createdAt)}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(item);
                          setAdminNotes(item.adminNotes || "");
                        }}
                        className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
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
            <MapPinHouse className="mx-auto h-10 w-10 text-[#879a93]" />
            <p className="mt-3 text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading residential address appeals..."
                : "No address change appeals in this queue"}
            </p>
          </div>
        )}
      </section>

      {/* Appeal Reviewer Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close address appeal drawer"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />

          <aside className="relative z-10 flex h-full w-full max-w-4xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-[#172b28]">
                  Address Change Appeal • {selected.user.fullName}
                </h2>
                <p className="text-xs text-[#5c706a]">
                  {selected.user.email} • Wallet:{" "}
                  {formatUsd(selected.user.walletBalanceUsd)} • KYC:{" "}
                  {selected.user.kycStatus}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="clay-badge flex h-10 w-10 items-center justify-center rounded-xl text-[#5c706a]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="safi-scroll flex-1 space-y-5 overflow-y-auto p-6">
              {/* Old vs New Address Comparison */}
              <div className="clay-surface grid gap-4 rounded-[26px] p-5 md:grid-cols-2">
                <div className="clay-inset rounded-2xl p-4">
                  <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                    Current Verified Address
                  </p>
                  <p className="mt-2 text-sm font-bold text-[#5c706a]">
                    {selected.currentAddress || "Not previously recorded"}
                  </p>
                  <p className="mt-2 text-[11px] text-[#879a93]">
                    Registered Country:{" "}
                    {countryFlagEmoji(selected.user.currentCountryCode)}{" "}
                    {selected.user.currentCountryCode}
                  </p>
                </div>

                <div className="rounded-2xl border border-[#bde6d3] bg-[#effaf4] p-4">
                  <p className="flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[#1c8559]">
                    <ArrowRight className="h-3.5 w-3.5" /> Requested New Address
                  </p>
                  <p className="mt-2 text-sm font-extrabold text-[#172b28]">
                    {selected.requestedStreet}
                  </p>
                  <p className="text-xs font-bold text-[#173c37]">
                    {selected.requestedCity}, {selected.requestedPostalCode || "—"}{" "}
                    • {selected.requestedCountry}
                  </p>
                  <p className="mt-2 text-xs text-[#475d57]">
                    <strong>User Reason:</strong> {selected.reason}
                  </p>
                </div>
              </div>

              {/* Proof of Address Viewer + User Context */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="clay-surface rounded-[24px] p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-[#173c37]">
                      Cloudflare R2 Proof Document
                    </h3>
                    {proofUrl && (
                      <a
                        href={proofUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 text-xs font-bold text-[#278b78] hover:underline"
                      >
                        Open Raw <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>

                  {proofUrl ? (
                    <button
                      type="button"
                      onClick={() => setZoomUrl(proofUrl)}
                      className="group relative h-64 w-full overflow-hidden rounded-2xl bg-white"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={proofUrl}
                        alt="Proof of Address"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                      <span className="absolute right-3 bottom-3 flex items-center gap-1 rounded-xl bg-[#173c37]/80 px-2.5 py-1 text-xs font-bold text-white">
                        <ZoomIn className="h-3.5 w-3.5" /> Inspect Full Size
                      </span>
                    </button>
                  ) : (
                    <div className="clay-inset flex h-64 items-center justify-center rounded-2xl text-xs font-semibold text-[#879a93]">
                      No supporting proof image uploaded by user
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <div className="clay-surface rounded-[24px] p-5 text-xs">
                    <h3 className="text-sm font-extrabold text-[#173c37]">
                      Customer Security &amp; Telemetry
                    </h3>
                    <div className="mt-3 divide-y divide-[#eef3f1]">
                      {[
                        ["Customer Name", selected.user.fullName],
                        ["@SafiTag", selected.user.safiTag ? `@${selected.user.safiTag}` : "—"],
                        ["Email", selected.user.email || "—"],
                        ["Phone", selected.user.phone || "—"],
                        ["Latest IP", selected.user.latestIp || "—"],
                        [
                          "IP Location",
                          `${countryFlagEmoji(selected.user.latestCountryCode)} ${
                            selected.user.latestCity || selected.user.latestCountryCode || "—"
                          }`,
                        ],
                        ["Latest Device", selected.user.latestDevice || "—"],
                        ["Submitted At", formatDateTime(selected.createdAt)],
                      ].map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-2 py-2">
                          <span className="font-semibold text-[#879a93]">{k}</span>
                          <span className="text-right font-bold text-[#172b28]">
                            {v}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="clay-surface space-y-3 rounded-[24px] p-5">
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <Mail className="h-4 w-4 text-[#278b78]" />
                      Approval Decision + Automatic Email
                    </h3>
                    <p className="text-[11px] text-[#5c706a]">
                      Approving updates the user&apos;s locked profile address in
                      Supabase and sends confirmation via{" "}
                      <span className="font-mono">no-reply@safipay.net</span>.
                    </p>
                    <textarea
                      value={adminNotes}
                      onChange={(e) => setAdminNotes(e.target.value)}
                      rows={3}
                      placeholder="Reviewer notes / rejection reason (included in automatic email)..."
                      className="clay-inset w-full rounded-2xl p-3 text-xs font-medium text-[#172b28] placeholder-[#879a93] focus:outline-none"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitDecision("REJECTED")}
                        className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#f5c2c2] bg-[#fdecec] py-3 text-xs font-extrabold text-[#c93e3e]"
                      >
                        <XCircle className="h-4 w-4" />
                        Reject &amp; Email
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitDecision("APPROVED")}
                        className="clay-primary-pill flex items-center justify-center gap-1.5 rounded-2xl py-3 text-xs font-extrabold text-white"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Approve &amp; Email
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {zoomUrl && (
        <div
          onClick={() => setZoomUrl(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-6"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomUrl}
            alt="Zoomed address proof"
            className="max-h-[90vh] max-w-[92vw] rounded-2xl object-contain"
          />
        </div>
      )}
    </div>
  );
}
