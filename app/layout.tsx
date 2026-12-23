import type { Metadata, Viewport } from "next";
import { AdminShell } from "@/components/admin/AdminShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "SafiPay Admin Console — SAFI INTERNATIONAL CAPITAL LTD",
  description:
    "Operations, KYC verification, Ktap Visa issuing, Double-Entry Ledger, Company Emails and Telegram live support console for SafiPay.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "SafiPay Admin",
  },
  icons: {
    icon: [
      { url: "/icons/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#173c37",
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
