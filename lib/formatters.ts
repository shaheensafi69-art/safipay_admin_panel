export function formatUsd(amount: number, decimals = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safe);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function countryFlagEmoji(iso2: string | null | undefined): string {
  const code = (iso2 || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "🌐";
  const first = 0x1f1e6 + (code.charCodeAt(0) - 65);
  const second = 0x1f1e6 + (code.charCodeAt(1) - 65);
  return String.fromCodePoint(first, second);
}

export function statusPillClasses(status: string): string {
  const s = (status || "").toUpperCase();
  if (
    s === "APPROVED" ||
    s === "VERIFIED" ||
    s === "COMPLETED" ||
    s === "ACTIVE" ||
    s === "PAID" ||
    s === "RESOLVED"
  ) {
    return "bg-[#e7f7ef] text-[#1c8559] border border-[#bde6d3]";
  }
  if (
    s === "PENDING" ||
    s === "CONFIRMING" ||
    s === "PROCESSING" ||
    s === "OPEN" ||
    s === "ASSIGNED" ||
    s === "IN_PROGRESS"
  ) {
    return "bg-[#fef6e7] text-[#c7851c] border border-[#f5dfa8]";
  }
  if (
    s === "REJECTED" ||
    s === "FAILED" ||
    s === "DECLINED" ||
    s === "FROZEN" ||
    s === "CLOSED" ||
    s === "CANCELLED"
  ) {
    return "bg-[#fdecec] text-[#c93e3e] border border-[#f7c5c5]";
  }
  return "bg-[#eff4f3] text-[#5c706a] border border-[#d7e2df]";
}
