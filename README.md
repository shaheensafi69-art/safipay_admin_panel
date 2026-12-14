# SafiPay Admin Panel

Production Next.js 16 administrative console for **SafiPay** (`SAFI INTERNATIONAL CAPITAL LTD`), backed by Supabase PostgreSQL, Cloudflare R2 private KYC/support vault, Ktap B2B card operations, and Hostinger SMTP.

## Modules & Capabilities

- **Overview & Financial Analytics (`/`)**: Real-time USD inflows/outflows across P2P, Crypto Deposits, Crypto Withdrawals, Visa Direct, and Virtual Cards with revenue & Ktap fee splits.
- **Users Directory (`/users`)**: 360° customer profiles, KYC/wallet inspection, IPs, countries, devices, and freeze controls.
- **KYC Verification & Address Appeals (`/kyc`, `/appeals`)**: Side-by-side Cloudflare R2 document/selfie review, automated approval/rejection emails via `no-reply@safipay.net`.
- **Virtual Cards & Wallets (`/cards`, `/wallets`)**: Issuance, freeze/unfreeze/close, 60-day `$200` lifecycle tracking, ledger balance adjustments.
- **Deposits, Transfers & Crypto Withdrawals (`/deposits`, `/transfers`, `/transactions`)**: Multi-rail inspection (P2P, USDT/USDC withdrawals across TRC20/BEP20/ERC20 with atomic completion/refund controls, Visa Direct, Remittances).
- **Security & Login Activity (`/security`, `/audit`)**: IP geolocation, hardware/OS session telemetry, PIN lockouts, webhook & audit logs.
- **Support Tickets & Realtime Concierge Chat (`/support`)**: Supabase Realtime customer chat with attachment viewing/uploading, automatic Telegram bot silence once an admin joins, chat resolution locking, and ticket resolution emails via `support@safipay.net`.
- **RBAC Admin Accounts & Settings (`/admins`, `/fees`, `/settings`)**: Strict isolation from mobile `auth.users` via `public.admin_staff_accounts`, signed HTTP-only cookies, `proxy.ts` route protection, and live `platform_settings` fee rules.

## Setup

```bash
cp .env.example .env.local
# Fill in live Supabase, Cloudflare R2, SMTP, and Ktap variables in .env.local
npm install
npm run dev
```

Verify lint and production build:

```bash
npm run lint && npm run build
```
