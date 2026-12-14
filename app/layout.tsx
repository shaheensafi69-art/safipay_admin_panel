import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/AdminShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "SafiPay Admin Console — SAFI INTERNATIONAL CAPITAL LTD",
  description:
    "Operations, KYC verification, Ktap Visa issuing, Double-Entry Ledger and Telegram live support console for SafiPay.",
  icons: {
    icon: "/icon.png",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-[#f7f9f8] text-[#172b28]">
        <AdminShell>{children}</AdminShell>
      </body>
    </html>
  );
}
