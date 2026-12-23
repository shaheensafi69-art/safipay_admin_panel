import {
  LayoutDashboard,
  Users,
  ShieldCheck,
  MapPinHouse,
  CreditCard,
  Coins,
  Wallet,
  ArrowDownToLine,
  ArrowLeftRight,
  ReceiptText,
  Activity,
  MessageSquareHeart,
  Mail,
  SlidersHorizontal,
  UserCog,
  FileSearch,
  Settings,
  Webhook,
  type LucideIcon,
} from "lucide-react";

export interface AdminNavItem {
  id: string;
  label: string;
  shortLabel?: string;
  href: string;
  icon: LucideIcon;
  badge?: string;
  badgeTone?: "emerald" | "warning" | "danger" | "neutral";
  description: string;
}

export interface AdminNavGroup {
  id: string;
  title: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: "command",
    title: "Command Center",
    items: [
      {
        id: "overview",
        label: "Overview",
        href: "/",
        icon: LayoutDashboard,
        description: "Platform KPIs, float health & live operational summary",
      },
      {
        id: "users",
        label: "Users Directory",
        href: "/users",
        icon: Users,
        description: "Customer profiles, @SafiTag directory & account freezes",
      },
    ],
  },
  {
    id: "compliance",
    title: "KYC & Compliance",
    items: [
      {
        id: "kyc",
        label: "KYC Review Queue",
        href: "/kyc",
        icon: ShieldCheck,
        badge: "R2",
        badgeTone: "emerald",
        description: "Passport, residency ID & live selfie verification",
      },
      {
        id: "restriction-appeals",
        label: "Account Appeals",
        href: "/restriction-appeals",
        icon: ShieldCheck,
        badgeTone: "danger",
        description: "Review frozen account appeals and private evidence",
      },
      {
        id: "appeals",
        label: "Address Appeals",
        href: "/appeals",
        icon: MapPinHouse,
        badgeTone: "warning",
        description: "Review address_change_appeals & proof documents",
      },
    ],
  },
  {
    id: "finance",
    title: "Cards & Banking Engine",
    items: [
      {
        id: "cards",
        label: "Virtual Cards (Ktap)",
        href: "/cards",
        icon: CreditCard,
        description: "Issued Visa cards, 60d/$200 rule & freeze/close actions",
      },
      {
        id: "ktap",
        label: "KTAP Engine & 3DS",
        href: "/ktap",
        icon: Webhook,
        badge: "v1",
        badgeTone: "emerald",
        description: "Provider float, webhook inbox, 3DS queue & reconciliation",
      },
      {
        id: "wallets",
        label: "Wallets & Float",
        href: "/wallets",
        icon: Wallet,
        description: "USD user wallets, Master Ktap Float & system accounts",
      },
      {
        id: "crypto-vault",
        label: "Crypto Vault (Tatum)",
        href: "/crypto-vault",
        icon: Coins,
        badge: "MPC",
        badgeTone: "emerald",
        description: "USDT TRON & USDC Polygon addresses, gas, sweeps & withdrawals",
      },
      {
        id: "stripe",
        label: "Stripe Payments",
        href: "/stripe",
        icon: CreditCard,
        badge: "6%",
        badgeTone: "emerald",
        description: "Apple Pay, Google Pay, PayPal & Card top-ups (Tatum & KTAP)",
      },
      {
        id: "digital-commerce",
        label: "Digital Cards (Bitrefill)",
        href: "/digital-commerce",
        icon: Coins,
        badge: "v2",
        badgeTone: "warning",
        description: "Multi-provider gift cards, phone refills, eSIMs & commissions",
      },
      {
        id: "deposits",
        label: "Crypto Deposits",
        href: "/deposits",
        icon: ArrowDownToLine,
        description: "USDT / USDC TRC20, BEP20 & ERC20 deposit tracking",
      },
      {
        id: "transfers",
        label: "Transfers & Visa Direct",
        href: "/transfers",
        icon: ArrowLeftRight,
        description: "Internal P2P transfers & Visa Direct payouts",
      },
      {
        id: "transactions",
        label: "Ledger & Transactions",
        href: "/transactions",
        icon: ReceiptText,
        description: "Double-entry ACID ledger & fee revenue breakdown",
      },
    ],
  },
  {
    id: "operations",
    title: "Security & Operations",
    items: [
      {
        id: "security",
        label: "Login Activity & Risk",
        href: "/security",
        icon: Activity,
        badge: "<20%",
        badgeTone: "neutral",
        description: "Device telemetry, country IPs & decline rate guard",
      },
      {
        id: "support",
        label: "Live Support & Tickets",
        href: "/support",
        icon: MessageSquareHeart,
        badge: "Bot",
        badgeTone: "emerald",
        description: "Realtime support chat, tickets & @safipay_bot alerts",
      },
      {
        id: "emails",
        label: "Company Emails",
        href: "/emails",
        icon: Mail,
        badge: "7+",
        badgeTone: "emerald",
        description: "Receive & reply from @safipay.net company mailboxes",
      },
      {
        id: "fees",
        label: "Fee & Rule Engine",
        href: "/fees",
        icon: SlidersHorizontal,
        description: "Live platform_settings ($8 issuance, top-up fees, 60d)",
      },
    ],
  },
  {
    id: "governance",
    title: "Governance",
    items: [
      {
        id: "admins",
        label: "Admin Roles & Staff",
        href: "/admins",
        icon: UserCog,
        description: "RBAC permissions & Telegram admin chat IDs",
      },
      {
        id: "audit",
        label: "Audit & Webhooks",
        href: "/audit",
        icon: FileSearch,
        description: "Ktap webhook stream & administrative audit logs",
      },
      {
        id: "settings",
        label: "System Settings",
        href: "/settings",
        icon: Settings,
        description: "Supabase, Cloudflare R2 & Ktap environment health",
      },
    ],
  },
];

export function findNavItemByPath(pathname: string): AdminNavItem | undefined {
  for (const group of ADMIN_NAV_GROUPS) {
    for (const item of group.items) {
      if (item.href === "/" ? pathname === "/" : pathname.startsWith(item.href)) {
        return item;
      }
    }
  }
  return undefined;
}
