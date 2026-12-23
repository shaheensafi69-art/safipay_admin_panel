"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  FileCheck2,
  Globe,
  Mail,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Wallet,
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

interface KycSubmissionItem {
  id: string;
  sourceTable: "kyc_verifications" | "kyc_submissions";
  userId: string;
  status: string;
  documentType: string;
  documentNumber: string;
  issuingCountry: string;
  idIssueDate: string;
  idExpiryDate: string;
  frontKey: string;
  backKey: string;
  selfieKey: string;
  livenessVideoKey: string;
  proofOfAddressKey: string;
  verificationTier: string;
  rejectionReason: string;
  reviewerNotes: string;
  submittedAt: string;
  verifiedAt: string;
  user: {
    fullName: string;
    safiTag: string;
    email: string;
    phone: string;
    dateOfBirth: string;
    nationality: string;
    countryResidence: string;
    residentialAddress: string;
    occupation: string;
    incomeRange: string;
    isFrozen: boolean;
    walletBalanceUsd: number;
    cardsCount: number;
    latestIp: string;
    latestDevice: string;
    latestCity: string;
    latestCountryCode: string;
    securityLogsCount: number;
  };
}

interface KycResponse {
  items: KycSubmissionItem[];
  summary: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
  };
}

function docViewUrl(keyOrUrl: string): string {
  if (!keyOrUrl) return "";
  return `/api/admin/r2-view?key=${encodeURIComponent(keyOrUrl)}`;
}

export function KycReviewClient() {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<KycResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<KycSubmissionItem | null>(null);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadQueue = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (query.trim()) params.set("q", query.trim());

    const res = await fetch(`/api/admin/kyc?${params.toString()}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load KYC queue");
    return json as KycResponse;
  }, [statusFilter, query]);

  const refreshQueue = useCallback(async () => {
    setLoading(true);
    try {
      const json = await loadQueue();
      setData(json);
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Failed to refresh KYC queue",
      });
    } finally {
      setLoading(false);
    }
  }, [loadQueue]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadQueue()
        .then((json) => setData(json))
        .catch((e) =>
          setToast({
            ok: false,
            msg: e instanceof Error ? e.message : "Failed to load KYC",
          })
        )
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [loadQueue]);

  const openReviewer = (item: KycSubmissionItem) => {
    setSelected(item);
    setReason(item.rejectionReason || "");
    setNotes(item.reviewerNotes || "");
    setToast(null);
  };

  const submitDecision = async (decision: "APPROVED" | "REJECTED") => {
    if (!selected) return;
    if (decision === "REJECTED" && !reason.trim()) {
      setToast({
        ok: false,
        msg: "Please enter a clear rejection reason to include in the customer email.",
      });
      return;
    }

    setSubmitting(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/kyc", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: selected.id,
          userId: selected.userId,
          sourceTable: selected.sourceTable,
          decision,
          reason: reason.trim(),
          reviewerNotes: notes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to submit KYC decision");

      const emailStatus = json.emailSent
        ? `Automatic email sent to ${json.recipientEmail}`
        : `Status saved (email skipped: ${json.emailError || "no recipient"})`;

      setToast({
        ok: true,
        msg: `KYC ${decision} • ${emailStatus}`,
      });
      setSelected(null);
      await refreshQueue();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Action failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Top KPI Strip */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="clay-primary-pill rounded-[24px] p-5 text-white">
          <p className="text-xs font-bold uppercase tracking-wider text-white/75">
            Total KYC Submissions
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold">
            {loading && !data ? "..." : data?.summary.total ?? 0}
          </p>
          <p className="mt-1 text-xs text-white/80">
            Stored securely in Cloudflare R2 Vault
          </p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c7851c]">
            Pending Review
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.pending ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Awaiting founder decision</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1c8559]">
            Approved Verifications
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.approved ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Unlocked for Virtual Visa</p>
        </div>

        <div className="clay-surface rounded-[24px] p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c93e3e]">
            Rejected / Resubmit
          </p>
          <p className="mt-2 font-mono text-2xl font-extrabold text-[#172b28]">
            {loading && !data ? "..." : data?.summary.rejected ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#5c706a]">Auto-emailed via SMTP</p>
        </div>
      </section>

      {/* Toolbar */}
      <section className="clay-surface flex flex-col gap-3 rounded-[24px] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="clay-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#879a93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search applicant name, @SafiTag, email, or passport/ID number..."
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
            onClick={refreshQueue}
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

      {/* KYC Queue Table */}
      <section className="clay-surface overflow-hidden rounded-[26px]">
        {data && data.items.length > 0 ? (
          <>
            <div className="divide-y divide-[#eef3f1] md:hidden">
              {data.items.map((item) => (
                <div
                  key={`${item.sourceTable}_${item.id}_mob`}
                  onClick={() => openReviewer(item)}
                  className="cursor-pointer space-y-2 p-4 active:bg-[#f6fbf9]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-[#172b28]">
                        {item.user.fullName}{" "}
                        {item.user.safiTag ? `@${item.user.safiTag}` : ""}
                      </p>
                      <p className="truncate text-[11px] text-[#5c706a]">
                        {item.user.email} • {item.documentType}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#5c706a]">
                    <span className="truncate">
                      {countryFlagEmoji(item.user.countryResidence)}{" "}
                      {item.user.nationality || item.user.countryResidence || "—"} •{" "}
                      {item.documentNumber || "—"}
                    </span>
                    <span className="shrink-0 font-extrabold text-[#173c37]">
                      Review 360° →
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[960px] text-left text-xs">
              <thead className="bg-[#f3f8f6] text-[10.5px] font-extrabold uppercase tracking-wider text-[#879a93]">
                <tr>
                  <th className="px-5 py-3.5">Applicant</th>
                  <th className="px-4 py-3.5">Document &amp; ID Number</th>
                  <th className="px-4 py-3.5">Nationality / Address</th>
                  <th className="px-4 py-3.5">Device &amp; IP</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Submitted</th>
                  <th className="px-5 py-3.5 text-right">Inspect Dossier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {data.items.map((item) => (
                  <tr
                    key={`${item.sourceTable}_${item.id}`}
                    onClick={() => openReviewer(item)}
                    className="cursor-pointer transition hover:bg-[#f6fbf9]"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-extrabold text-[#172b28]">
                        {item.user.fullName}{" "}
                        {item.user.safiTag && (
                          <span className="font-mono text-[11px] font-bold text-[#278b78]">
                            @{item.user.safiTag}
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-[#5c706a]">
                        {item.user.email} • {item.user.phone || "No phone"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="font-bold text-[#173c37]">
                        {item.documentType}
                      </p>
                      <p className="font-mono text-[11px] text-[#5c706a]">
                        No: {item.documentNumber || "—"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="font-semibold text-[#172b28]">
                        {countryFlagEmoji(item.user.countryResidence)}{" "}
                        {item.user.nationality || item.user.countryResidence || "—"}
                      </p>
                      <p className="max-w-[210px] truncate text-[11px] text-[#5c706a]">
                        {item.user.residentialAddress || "—"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="font-mono text-[11px] font-bold text-[#172b28]">
                        {item.user.latestIp || "No IP log"}
                      </p>
                      <p className="max-w-[160px] truncate text-[11px] text-[#5c706a]">
                        {item.user.latestDevice || "—"}
                      </p>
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
                      {formatDateTime(item.submittedAt)}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openReviewer(item);
                        }}
                        className="clay-badge inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-extrabold text-[#173c37] hover:text-[#278b78]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Review 360°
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
            <FileCheck2 className="mx-auto h-10 w-10 text-[#879a93]" />
            <p className="mt-3 text-sm font-bold text-[#172b28]">
              {loading
                ? "Loading KYC verification queue & Cloudflare R2 references..."
                : "No KYC submissions matching this filter"}
            </p>
          </div>
        )}
      </section>

      {/* Complete 0-to-100 KYC Dossier Reviewer Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close KYC reviewer"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />

          <aside className="relative z-10 flex h-full w-full max-w-5xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-extrabold text-[#172b28]">
                    KYC Compliance Review • {selected.user.fullName}
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${statusPillClasses(
                      selected.status
                    )}`}
                  >
                    {selected.status}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#5c706a]">
                  @{selected.user.safiTag || "member"} • {selected.user.email} •{" "}
                  {selected.documentType} ({selected.documentNumber})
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
              {/* Cloudflare R2 Private Document Viewer */}
              <div className="clay-surface rounded-[26px] p-5">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <ShieldCheck className="h-4 w-4 text-[#278b78]" />
                      Cloudflare R2 Private Vault Documents
                    </h3>
                    <p className="text-[11px] text-[#879a93]">
                      Click any document to inspect full resolution via signed R2 URL
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    { label: "Document Front", key: selected.frontKey, video: false },
                    { label: "Document Back", key: selected.backKey, video: false },
                    { label: "Live Selfie", key: selected.selfieKey, video: false },
                    { label: "Guided Liveness Video", key: selected.livenessVideoKey, video: true },
                    { label: "Proof of Address", key: selected.proofOfAddressKey, video: false },
                  ].map((doc) => {
                    const url = docViewUrl(doc.key);
                    return (
                      <div
                        key={doc.label}
                        className="clay-inset flex flex-col overflow-hidden rounded-2xl p-2.5"
                      >
                        <div className="mb-2 flex items-center justify-between text-[11px] font-extrabold text-[#173c37]">
                          <span>{doc.label}</span>
                          {url && (
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#278b78] hover:underline"
                              title="Open raw file"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                        {url && doc.video ? (
                          <video
                            src={url}
                            controls
                            playsInline
                            className="h-44 w-full rounded-xl bg-[#172b28] object-contain"
                            aria-label={doc.label}
                          />
                        ) : url ? (
                          <button
                            type="button"
                            onClick={() => setZoomUrl(url)}
                            className="group relative h-44 w-full overflow-hidden rounded-xl bg-white"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt={doc.label}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            />
                            <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-lg bg-[#173c37]/80 px-2 py-1 text-[10px] font-bold text-white">
                              <ZoomIn className="h-3 w-3" /> Zoom
                            </span>
                          </button>
                        ) : (
                          <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-[#cddad5] bg-white/60 text-[11px] font-semibold text-[#879a93]">
                            Not provided
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 0-to-100 Customer Identity & Device Context */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="clay-surface rounded-[24px] p-5">
                  <h3 className="text-sm font-extrabold text-[#173c37]">
                    Complete Identity &amp; Document Metadata
                  </h3>
                  <div className="mt-3 divide-y divide-[#eef3f1] text-xs">
                    {[
                      ["Legal Full Name", selected.user.fullName],
                      ["@SafiTag", selected.user.safiTag ? `@${selected.user.safiTag}` : "—"],
                      ["Email Address", selected.user.email || "—"],
                      ["Phone Number", selected.user.phone || "—"],
                      ["Date of Birth", selected.user.dateOfBirth || "—"],
                      ["Nationality", selected.user.nationality || "—"],
                      [
                        "Country of Residence",
                        `${countryFlagEmoji(selected.user.countryResidence)} ${
                          selected.user.countryResidence || "—"
                        }`,
                      ],
                      ["Residential Address", selected.user.residentialAddress || "—"],
                      ["Document Type", selected.documentType],
                      ["Document Number", selected.documentNumber || "—"],
                      ["Issuing Country", selected.issuingCountry || "—"],
                      [
                        "Issue / Expiry",
                        `${selected.idIssueDate || "—"} → ${selected.idExpiryDate || "—"}`,
                      ],
                      [
                        "Occupation / Income",
                        `${selected.user.occupation || "—"} • ${
                          selected.user.incomeRange || "—"
                        }`,
                      ],
                      ["Submitted At", formatDateTime(selected.submittedAt)],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-3 py-2">
                        <span className="font-semibold text-[#879a93]">{k}</span>
                        <span className="text-right font-bold text-[#172b28]">
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="clay-surface rounded-[24px] p-5">
                    <h3 className="text-sm font-extrabold text-[#173c37]">
                      Risk, Device &amp; Account Telemetry
                    </h3>
                    <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                      <div className="clay-inset rounded-xl p-3">
                        <p className="flex items-center gap-1 text-[10.5px] font-bold text-[#879a93]">
                          <Wallet className="h-3.5 w-3.5" /> Wallet Balance
                        </p>
                        <p className="mt-1 font-mono text-base font-extrabold text-[#172b28]">
                          {formatUsd(selected.user.walletBalanceUsd)}
                        </p>
                      </div>
                      <div className="clay-inset rounded-xl p-3">
                        <p className="flex items-center gap-1 text-[10.5px] font-bold text-[#879a93]">
                          <Globe className="h-3.5 w-3.5" /> Last Known IP
                        </p>
                        <p className="mt-1 font-mono text-xs font-extrabold text-[#173c37]">
                          {selected.user.latestIp || "—"}
                        </p>
                      </div>
                      <div className="clay-inset col-span-2 rounded-xl p-3">
                        <p className="flex items-center gap-1 text-[10.5px] font-bold text-[#879a93]">
                          <Smartphone className="h-3.5 w-3.5" /> Device &amp; Geolocation
                        </p>
                        <p className="mt-1 text-xs font-bold text-[#172b28]">
                          {selected.user.latestDevice || "No device info"} •{" "}
                          {countryFlagEmoji(selected.user.latestCountryCode)}{" "}
                          {selected.user.latestCity || selected.user.latestCountryCode || "—"}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Decision & Automatic SMTP Email Action Box */}
                  <div className="clay-surface space-y-3 rounded-[24px] p-5">
                    <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#173c37]">
                      <Mail className="h-4 w-4 text-[#278b78]" />
                      Compliance Decision + Auto Email Notice
                    </h3>
                    <p className="text-[11px] text-[#5c706a]">
                      Approving or rejecting automatically updates user access and
                      emails{" "}
                      <strong className="text-[#172b28]">
                        {selected.user.email || "applicant"}
                      </strong>{" "}
                      from <span className="font-mono">no-reply@safipay.net</span>.
                    </p>

                    <div className="flex flex-wrap gap-1.5">
                      {[
                        "Document image blurry or glare detected",
                        "Selfie does not clearly match passport photo",
                        "Document expired or corners cropped",
                        "Submitted details do not match ID",
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setReason(preset)}
                          className="rounded-lg bg-[#eaf3f0] px-2.5 py-1 text-[10.5px] font-bold text-[#173c37] hover:bg-[#d9ebe5]"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>

                    <textarea
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      rows={2}
                      placeholder="Rejection reason (emailed directly to user if rejected)..."
                      className="clay-inset w-full rounded-2xl p-3 text-xs font-medium text-[#172b28] placeholder-[#879a93] focus:outline-none"
                    />

                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Internal compliance reviewer notes (optional)..."
                      className="clay-inset w-full rounded-2xl px-3.5 py-2.5 text-xs font-medium text-[#172b28] placeholder-[#879a93] focus:outline-none"
                    />

                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitDecision("REJECTED")}
                        className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#f5c2c2] bg-[#fdecec] py-3 text-xs font-extrabold text-[#c93e3e] transition hover:bg-[#fadada] disabled:opacity-60"
                      >
                        <XCircle className="h-4 w-4" />
                        Reject &amp; Email
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitDecision("APPROVED")}
                        className="clay-primary-pill flex items-center justify-center gap-1.5 rounded-2xl py-3 text-xs font-extrabold text-white transition hover:opacity-95 disabled:opacity-60"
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

      {/* Fullscreen Image Lightbox */}
      {zoomUrl && (
        <div
          onClick={() => setZoomUrl(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-6"
        >
          <button
            type="button"
            onClick={() => setZoomUrl(null)}
            className="absolute top-5 right-5 rounded-full bg-white p-2 text-black"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomUrl}
            alt="Zoomed KYC document"
            className="max-h-[90vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
