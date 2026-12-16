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

## Customer email delivery and account holds

Customer notices are recorded in Supabase outboxes and the in-app notifications center. The Node route `/api/cron/customer-email` claims queued notices and sends email from `no-reply@safipay.net` (support replies use `support@safipay.net`) and push via FCM. It covers account restriction/reopening, requested and reviewed transaction evidence, sign-ins, password/email/phone changes, deposits, withdrawals, transfers, card payments, card status changes, wallet adjustments, KYC/address review, and support replies.

Apply migrations `014_account_notices_and_proof_requests.sql` and `015_push_device_registry_and_notices.sql` before enabling these flows. Set a unique random `CRON_SECRET` and a Firebase service-account JSON (or base64-encoded JSON) as `FIREBASE_SERVICE_ACCOUNT_JSON` in the production admin app environment. Keep the Firebase credential on the server only; neither the Android `google-services.json` nor the public Web Push VAPID key can send FCM messages. Configure the production host's cron scheduler to call `GET https://adminpanelmanage.safipay.net/api/cron/customer-email` every minute with `Authorization: Bearer <same secret>`. On Hostinger, add this in hPanel under **Advanced → Cron Jobs** (a `curl -fsS` request with the header is sufficient). `vercel.json` also configures the same schedule for Vercel deployments. Do not copy example placeholder secrets into production. Without the migrations and a working scheduled caller, notices stay queued and are not delivered.

Android registers each signed-in installation with FCM and supports up to four active devices per account. The same scheduler delivers email and push independently with retries; events also appear in the in-app notifications center. Firebase project setup for Android is under `mobile_app/android/app/google-services.json`. iOS still needs a Firebase iOS app registered for bundle ID `net.safipay.safipayApp`, its `GoogleService-Info.plist`, Push Notifications and Background Modes enabled in the Apple Developer/Xcode signing setup, and an APNs authentication key uploaded to Firebase. Web push needs a Firebase Web app configuration and a service worker. The public VAPID key shown in Firebase is used only by the web client.

When a customer is frozen from the user inspector, staff must enter both a reason and the action the customer needs to take. SafiPay blocks outgoing wallet, transfer, card, and payment actions, freezes issued cards where supported, shows a full-screen restriction notice, and queues an email. Incoming transfers or blockchain deposits can still arrive at an already-issued address; these cannot be stopped at the network level, and the frozen account cannot spend or withdraw them while restricted. Transaction evidence requests are delivered to the customer's app and email; files are uploaded to the private R2 vault.
