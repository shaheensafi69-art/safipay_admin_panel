export interface FlowMetric {
  key: string;
  label: string;
  direction: "INBOUND" | "OUTBOUND" | "INTERNAL" | "FEE";
  volumeUsd: number;
  count: number;
  feeUsd: number;
}

export interface UnifiedTransactionItem {
  id: string;
  sourceTable: string;
  type: string;
  direction: "SEND" | "RECEIVE" | "CARD" | "FEE" | "DEPOSIT" | "WITHDRAWAL";
  title: string;
  userId: string;
  userLabel: string;
  amountUsd: number;
  feeUsd: number;
  status: string;
  createdAt: string;
}

export interface OverviewAnalytics {
  range: "all" | "30d" | "7d";
  generatedAt: string;
  totals: {
    totalVolumeUsd: number;
    totalTransactionsCount: number;
    totalInboundReceiveUsd: number;
    totalOutboundSendUsd: number;
    totalWalletBalanceUsd: number;
    totalTatumBalanceUsd: number;
    totalKtapCardBalanceUsd: number;
    totalPendingBalanceUsd: number;
    activeUsersCount: number;
    verifiedUsersCount: number;
    openCardsCount: number;
    frozenCardsCount: number;
    pendingKycCount: number;
    pendingAppealsCount: number;
    openSupportCount: number;
  };
  flows: {
    cardPayments: FlowMetric;
    p2pSend: FlowMetric;
    p2pReceive: FlowMetric;
    deposits: FlowMetric;
    withdrawals: FlowMetric;
    visaDirectSend: FlowMetric;
    visaDirectReceive: FlowMetric;
    cardIssuanceAndFees: FlowMetric;
  };
  revenue: {
    safipayCardIssuanceFeesUsd: number;
    safipayDepositFeesUsd: number;
    safipayVisaDirectFeesUsd: number;
    safipayTransferAndFxFeesUsd: number;
    safipayDeclinePenaltyUsd: number;
    safipayGrossProfitUsd: number;
    ktapCardMonthlyMaintenanceUsd: number;
    ktapCardFundingCostUsd: number;
    ktapUsdTxCostUsd: number;
    ktapFxTxCostUsd: number;
    ktapEstimatedTotalCostUsd: number;
    ktapContractMinimumMonthlyUsd: number;
    netSafiPayProfitUsd: number;
  };
  rates: {
    cardIssuanceFeeUsd: number;
    cryptoTopupFeePercent: number;
    visaDirectFeePercent: number;
    fxMarkupPercent: number;
    ktapMonthlyPerCardUsd: number;
    ktapFundingFeePercent: number;
    ktapUsdTxPercent: number;
    ktapFxTxPercent: number;
  };
  recentTransactions: UnifiedTransactionItem[];
}

type AnyRow = Record<string, unknown>;

function num(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v != null ? String(v) : fallback;
}

function inRange(dateIso: string, range: "all" | "30d" | "7d"): boolean {
  if (range === "all" || !dateIso) return true;
  const ts = Date.parse(dateIso);
  if (Number.isNaN(ts)) return true;
  const days = range === "7d" ? 7 : 30;
  return Date.now() - ts <= days * 24 * 60 * 60 * 1000;
}

export function computeOverviewAnalytics(params: {
  range: "all" | "30d" | "7d";
  profiles: AnyRow[];
  usersProfile: AnyRow[];
  wallets: AnyRow[];
  userWallets: AnyRow[];
  walletAssets?: AnyRow[];
  transactions: AnyRow[];
  cardTransactions: AnyRow[];
  deposits: AnyRow[];
  stripeFunding?: AnyRow[];
  remittances: AnyRow[];
  paymentRequests: AnyRow[];
  internalTransfers: AnyRow[];
  visaDirectTxs: AnyRow[];
  cards: AnyRow[];
  virtualCards: AnyRow[];
  wallesterCards: AnyRow[];
  systemLedgerAccounts: AnyRow[];
  kycVerifications: AnyRow[];
  addressAppeals: AnyRow[];
  supportTickets: AnyRow[];
  supportThreads: AnyRow[];
  platformSettings?: AnyRow | null;
}): OverviewAnalytics {
  const { range, platformSettings } = params;

  const rates = {
    cardIssuanceFeeUsd: num(platformSettings?.card_issuance_fee_usd, 8.0),
    cryptoTopupFeePercent: num(platformSettings?.crypto_topup_fee_percent, 3.25),
    visaDirectFeePercent: num(platformSettings?.visa_direct_deposit_fee_percent, 3.5),
    fxMarkupPercent: num(platformSettings?.fx_markup_percent, 0.75),
    ktapMonthlyPerCardUsd: 2.0,
    ktapFundingFeePercent: 2.0,
    ktapUsdTxPercent: 1.5,
    ktapFxTxPercent: 3.0,
  };

  // Merge user identity map for labels
  const userMap = new Map<string, { name: string; kycStatus: string }>();
  for (const p of [...params.usersProfile, ...params.profiles]) {
    const id = str(p.id);
    if (!id) continue;
    const fullName =
      str(p.full_name) ||
      `${str(p.first_name)} ${str(p.last_name)}`.trim() ||
      str(p.email).split("@")[0] ||
      "User";
    const tag = str(p.safi_tag || p.safipay_tag);
    userMap.set(id, {
      name: tag ? `${fullName} (@${tag})` : fullName,
      kycStatus: str(p.kyc_status || "UNVERIFIED").toUpperCase(),
    });
  }

  const labelForUser = (userId: string) =>
    userMap.get(userId)?.name ?? (userId ? userId.slice(0, 8) : "System");

  // Wallet, Tatum Vault & KTAP Card totals
  let totalWalletBalanceUsd = 0;
  let totalTatumBalanceUsd = 0;
  let totalKtapCardBalanceUsd = 0;
  let totalPendingBalanceUsd = 0;
  for (const w of params.wallets) {
    totalWalletBalanceUsd += num(w.available_balance);
    totalPendingBalanceUsd += num(w.withhold_balance);
  }
  for (const w of params.userWallets) {
    totalWalletBalanceUsd += num(w.available_balance);
  }
  for (const wa of params.walletAssets ?? []) {
    totalTatumBalanceUsd += num(wa.available_balance);
    totalPendingBalanceUsd += num(wa.pending_balance) + num(wa.reserved_balance);
  }
  for (const vc of params.virtualCards) {
    totalKtapCardBalanceUsd += num(vc.card_balance_usd);
  }
  totalWalletBalanceUsd += totalTatumBalanceUsd + totalKtapCardBalanceUsd;

  // Cards counts
  const combinedCards = [
    ...params.virtualCards,
    ...params.cards,
    ...params.wallesterCards,
  ];
  let openCardsCount = 0;
  let frozenCardsCount = 0;
  for (const c of combinedCards) {
    const status = str(c.status).toUpperCase();
    const frozen = Boolean(c.is_frozen) || status === "FROZEN";
    if (frozen) frozenCardsCount++;
    if (status !== "CLOSED" && status !== "CANCELLED") {
      openCardsCount++;
    }
  }

  // Flow buckets
  const cardPayments: FlowMetric = {
    key: "cardPayments",
    label: "Card Payments",
    direction: "OUTBOUND",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };
  const p2pSend: FlowMetric = {
    key: "p2pSend",
    label: "P2P Send",
    direction: "OUTBOUND",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };
  const p2pReceive: FlowMetric = {
    key: "p2pReceive",
    label: "P2P Receive",
    direction: "INBOUND",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };
  const deposits: FlowMetric = {
    key: "deposits",
    label: "Crypto & Wallet Deposits",
    direction: "INBOUND",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };
  const withdrawals: FlowMetric = {
    key: "withdrawals",
    label: "Withdrawals & Payouts",
    direction: "OUTBOUND",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };
  const visaDirectSend: FlowMetric = {
    key: "visaDirectSend",
    label: "Visa Direct Send",
    direction: "OUTBOUND",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };
  const visaDirectReceive: FlowMetric = {
    key: "visaDirectReceive",
    label: "Visa Direct Receive",
    direction: "INBOUND",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };
  const cardIssuanceAndFees: FlowMetric = {
    key: "cardIssuanceAndFees",
    label: "Card Issuance & Fees",
    direction: "FEE",
    volumeUsd: 0,
    count: 0,
    feeUsd: 0,
  };

  let safipayCardIssuanceFeesUsd = 0;
  let safipayDepositFeesUsd = 0;
  let safipayVisaDirectFeesUsd = 0;
  let safipayTransferAndFxFeesUsd = 0;
  let safipayDeclinePenaltyUsd = 0;

  let ktapCardFundingVolumeUsd = 0;
  let ktapUsdCardVolumeUsd = 0;
  let ktapFxCardVolumeUsd = 0;

  const feed: UnifiedTransactionItem[] = [];
  const seenRefs = new Set<string>();

  // 1. Unified `public.transactions`
  for (const tx of params.transactions) {
    const createdAt = str(tx.created_at);
    if (!inRange(createdAt, range)) continue;

    const status = str(tx.status, "COMPLETED").toUpperCase();
    if (status === "FAILED" || status === "CANCELLED") continue;

    const type = str(tx.transaction_type).toUpperCase();
    const amt = num(tx.source_amount) || num(tx.destination_amount);
    const fee = num(tx.fee_amount);
    const uid = str(tx.user_id);
    const currency = str(tx.source_currency || tx.destination_currency || "USD").toUpperCase();
    const idKey = `tx_${str(tx.id)}`;
    seenRefs.add(idKey);

    let feedDirection: UnifiedTransactionItem["direction"] = "SEND";

    if (
      type === "CARD_PURCHASE" ||
      type === "CARD_PAYMENT" ||
      type === "AUTHORIZATION" ||
      type === "SETTLEMENT"
    ) {
      cardPayments.volumeUsd += amt;
      cardPayments.count += 1;
      cardPayments.feeUsd += fee;
      safipayTransferAndFxFeesUsd += fee;
      if (currency === "USD") ktapUsdCardVolumeUsd += amt;
      else ktapFxCardVolumeUsd += amt;
      feedDirection = "CARD";
    } else if (type === "P2P_SEND" || type === "P2P_TRANSFER") {
      p2pSend.volumeUsd += amt;
      p2pSend.count += 1;
      p2pSend.feeUsd += fee;
      safipayTransferAndFxFeesUsd += fee;
      // Atomic P2P transfers also represent equivalent inbound received volume on SafiPay
      p2pReceive.volumeUsd += amt;
      p2pReceive.count += 1;
      feedDirection = "SEND";
    } else if (type === "P2P_RECEIVE") {
      p2pReceive.volumeUsd += amt;
      p2pReceive.count += 1;
      feedDirection = "RECEIVE";
    } else if (type === "DEPOSIT" || type === "CRYPTO_DEPOSIT") {
      deposits.volumeUsd += amt;
      deposits.count += 1;
      deposits.feeUsd += fee;
      safipayDepositFeesUsd += fee;
      feedDirection = "DEPOSIT";
    } else if (
      type === "WITHDRAWAL" ||
      type === "REMITTANCE_SEND" ||
      type === "CARD_UNLOAD"
    ) {
      withdrawals.volumeUsd += amt;
      withdrawals.count += 1;
      withdrawals.feeUsd += fee;
      safipayTransferAndFxFeesUsd += fee;
      feedDirection = "WITHDRAWAL";
    } else if (type === "VISA_DIRECT_OUT" || type === "VISA_DIRECT_SEND") {
      visaDirectSend.volumeUsd += amt;
      visaDirectSend.count += 1;
      visaDirectSend.feeUsd += fee;
      safipayVisaDirectFeesUsd += fee;
      feedDirection = "SEND";
    } else if (type === "VISA_DIRECT_IN" || type === "VISA_DIRECT_DEPOSIT") {
      visaDirectReceive.volumeUsd += amt;
      visaDirectReceive.count += 1;
      visaDirectReceive.feeUsd += fee;
      safipayVisaDirectFeesUsd += fee;
      feedDirection = "RECEIVE";
    } else if (type === "CARD_LOAD") {
      ktapCardFundingVolumeUsd += amt;
      cardIssuanceAndFees.volumeUsd += fee;
      cardIssuanceAndFees.count += 1;
      cardIssuanceAndFees.feeUsd += fee;
      feedDirection = "CARD";
    } else if (type === "CARD_FEE" || type === "CARD_ISSUANCE" || type === "FEE_CHARGE") {
      cardIssuanceAndFees.volumeUsd += amt;
      cardIssuanceAndFees.count += 1;
      cardIssuanceAndFees.feeUsd += amt;
      if (type === "CARD_FEE" || type === "CARD_ISSUANCE") {
        safipayCardIssuanceFeesUsd += amt;
      } else {
        safipayTransferAndFxFeesUsd += amt;
      }
      feedDirection = "FEE";
    } else if (type === "FX_EXCHANGE") {
      safipayTransferAndFxFeesUsd += fee;
      feedDirection = "SEND";
    }

    feed.push({
      id: idKey,
      sourceTable: "transactions",
      type,
      direction: feedDirection,
      title: str(tx.title) || type.replace(/_/g, " "),
      userId: uid,
      userLabel: labelForUser(uid),
      amountUsd: amt,
      feeUsd: fee,
      status,
      createdAt,
    });
  }

  // 2. Ktap `card_transactions`
  for (const ctx of params.cardTransactions) {
    const createdAt = str(ctx.created_at);
    if (!inRange(createdAt, range)) continue;
    const status = str(ctx.status, "COMPLETED").toUpperCase();
    const txType = str(ctx.tx_type).toUpperCase();
    const amt = num(ctx.billing_amount_usd);
    const fee = num(ctx.safipay_fee_usd);
    const uid = str(ctx.user_id);
    const origCurrency = str(ctx.original_currency || "USD").toUpperCase();

    if (txType === "VISA_DIRECT_DEPOSIT") {
      visaDirectReceive.volumeUsd += amt;
      visaDirectReceive.count += 1;
      visaDirectReceive.feeUsd += fee;
      safipayVisaDirectFeesUsd += fee;
    } else if (status !== "DECLINED") {
      cardPayments.volumeUsd += amt;
      cardPayments.count += 1;
      cardPayments.feeUsd += fee;
      if (origCurrency === "USD") ktapUsdCardVolumeUsd += amt;
      else ktapFxCardVolumeUsd += amt;
    }

    feed.push({
      id: `ctx_${str(ctx.id)}`,
      sourceTable: "card_transactions",
      type: txType,
      direction: txType === "VISA_DIRECT_DEPOSIT" ? "RECEIVE" : "CARD",
      title: str(ctx.merchant_name) || txType.replace(/_/g, " "),
      userId: uid,
      userLabel: labelForUser(uid),
      amountUsd: amt,
      feeUsd: fee,
      status,
      createdAt,
    });
  }

  // 3. Dedicated `deposits` table
  for (const dep of params.deposits) {
    const createdAt = str(dep.created_at);
    if (!inRange(createdAt, range)) continue;
    const status = str(dep.status, "COMPLETED").toUpperCase();
    if (status === "FAILED") continue;

    const gross = num(dep.gross_amount);
    const fee = num(dep.safipay_fee);
    const uid = str(dep.user_id);

    deposits.volumeUsd += gross;
    deposits.count += 1;
    deposits.feeUsd += fee;
    safipayDepositFeesUsd += fee;
    ktapCardFundingVolumeUsd += num(dep.net_credited_usd);

    feed.push({
      id: `dep_${str(dep.id)}`,
      sourceTable: "deposits",
      type: `${str(dep.asset_code, "USDT")} (${str(dep.network, "TRC20")})`,
      direction: "DEPOSIT",
      title: `Crypto Deposit • ${str(dep.asset_code, "USDT")}`,
      userId: uid,
      userLabel: labelForUser(uid),
      amountUsd: gross,
      feeUsd: fee,
      status,
      createdAt,
    });
  }

  // 3b. `stripe_funding` (Apple Pay, Google Pay, PayPal, Card)
  for (const sf of params.stripeFunding ?? []) {
    const createdAt = str(sf.created_at);
    if (!inRange(createdAt, range)) continue;
    const status = str(sf.state, "PENDING").toUpperCase();
    const gross = num(sf.gross) / 100;
    const commission = num(sf.commission) / 100;
    const stripeFee = num(sf.processing) / 100;
    const netUsd = num(sf.net) / 100;
    const uid = str(sf.user_id);
    const isVault = str(sf.card_id) === "CRYPTO_VAULT";
    const settled = status === "CREDITED" || status === "TEST_PAID";

    if (settled) {
      deposits.volumeUsd += gross;
      deposits.count += 1;
      deposits.feeUsd += commission;
      safipayDepositFeesUsd += commission;
      if (!isVault) {
        ktapCardFundingVolumeUsd += netUsd;
      }
    }

    feed.push({
      id: `sf_${str(sf.id)}`,
      sourceTable: "stripe_funding",
      type: isVault ? "STRIPE_TATUM_VAULT" : "STRIPE_KTAP_CARD",
      direction: "DEPOSIT",
      title: isVault
        ? `Stripe • Tatum ${str(sf.provider_card, "USDC")} Vault`
        : `Stripe • KTAP Card Top-Up`,
      userId: uid,
      userLabel: labelForUser(uid),
      amountUsd: gross,
      feeUsd: stripeFee + commission,
      status,
      createdAt,
    });
  }

  // 4. `internal_transfers` (if populated separately from `transactions`)
  for (const tr of params.internalTransfers) {
    const createdAt = str(tr.created_at);
    if (!inRange(createdAt, range)) continue;
    const amt = num(tr.amount_usd);
    const fee = num(tr.fee_usd);
    const senderId = str(tr.sender_id);
    p2pSend.volumeUsd += amt;
    p2pSend.count += 1;
    p2pSend.feeUsd += fee;
    p2pReceive.volumeUsd += amt;
    p2pReceive.count += 1;
    safipayTransferAndFxFeesUsd += fee;

    feed.push({
      id: `p2p_${str(tr.id)}`,
      sourceTable: "internal_transfers",
      type: "P2P_INTERNAL",
      direction: "SEND",
      title: `Internal Transfer • ${str(tr.reference_code)}`,
      userId: senderId,
      userLabel: labelForUser(senderId),
      amountUsd: amt,
      feeUsd: fee,
      status: str(tr.status, "COMPLETED").toUpperCase(),
      createdAt,
    });
  }

  // 5. `visa_direct_transactions`
  for (const vd of params.visaDirectTxs) {
    const createdAt = str(vd.created_at);
    if (!inRange(createdAt, range)) continue;
    const amt = num(vd.gross_amount_usd);
    const fee = num(vd.fee_usd);
    const dir = str(vd.direction).toUpperCase();
    const uid = str(vd.user_id);

    if (dir === "INBOUND") {
      visaDirectReceive.volumeUsd += amt;
      visaDirectReceive.count += 1;
      visaDirectReceive.feeUsd += fee;
    } else {
      visaDirectSend.volumeUsd += amt;
      visaDirectSend.count += 1;
      visaDirectSend.feeUsd += fee;
    }
    safipayVisaDirectFeesUsd += fee;

    feed.push({
      id: `vd_${str(vd.id)}`,
      sourceTable: "visa_direct_transactions",
      type: `VISA_DIRECT_${dir}`,
      direction: dir === "INBOUND" ? "RECEIVE" : "SEND",
      title:
        dir === "INBOUND"
          ? "Visa Direct Push-to-Card In"
          : `Visa Direct Send •••• ${str(vd.destination_card_last4)}`,
      userId: uid,
      userLabel: labelForUser(uid),
      amountUsd: amt,
      feeUsd: fee,
      status: str(vd.status, "COMPLETED").toUpperCase(),
      createdAt,
    });
  }

  // 6. Settled `payment_requests` not already recorded in `transactions`
  for (const pr of params.paymentRequests) {
    const createdAt = str(pr.updated_at || pr.created_at);
    if (!inRange(createdAt, range)) continue;
    if (str(pr.status).toUpperCase() !== "PAID") continue;
    const amt = num(pr.amount);
    const requesterId = str(pr.requester_id);
    p2pReceive.volumeUsd += amt;
    p2pReceive.count += 1;
    p2pSend.volumeUsd += amt;
    p2pSend.count += 1;

    feed.push({
      id: `req_${str(pr.id)}`,
      sourceTable: "payment_requests",
      type: "PAYMENT_REQUEST_SETTLED",
      direction: "RECEIVE",
      title: `Payment Request Paid (${str(pr.payer_email || pr.payer_safi_tag || "Member")})`,
      userId: requesterId,
      userLabel: labelForUser(requesterId),
      amountUsd: amt,
      feeUsd: 0,
      status: "COMPLETED",
      createdAt,
    });
  }

  // 7. Remittances not duplicated in `transactions`
  for (const rem of params.remittances) {
    const createdAt = str(rem.created_at);
    if (!inRange(createdAt, range)) continue;
    const linkedTxId = str(rem.transaction_id);
    if (linkedTxId && seenRefs.has(`tx_${linkedTxId}`)) continue;
    const amt = num(rem.payout_amount);
    const uid = str(rem.sender_user_id);
    withdrawals.volumeUsd += amt;
    withdrawals.count += 1;

    feed.push({
      id: `rem_${str(rem.id)}`,
      sourceTable: "remittances",
      type: "REMITTANCE_PAYOUT",
      direction: "WITHDRAWAL",
      title: `Remittance • ${str(rem.recipient_full_name || rem.payout_city || "Payout")}`,
      userId: uid,
      userLabel: labelForUser(uid),
      amountUsd: amt,
      feeUsd: 0,
      status: str(rem.payout_status, "COMPLETED").toUpperCase(),
      createdAt,
    });
  }

  // 8. Merge explicit System Ledger Accounts if seeded (REVENUE_* balances take priority if non-zero)
  for (const acc of params.systemLedgerAccounts) {
    const code = str(acc.account_code).toUpperCase();
    const bal = num(acc.balance);
    if (code === "REVENUE_CARD_ISSUANCE" && bal > safipayCardIssuanceFeesUsd) {
      safipayCardIssuanceFeesUsd = bal;
    } else if (code === "REVENUE_TOPUP_FEES" && bal > safipayDepositFeesUsd) {
      safipayDepositFeesUsd = bal;
    } else if (code === "REVENUE_FX_MARKUP" && bal > safipayTransferAndFxFeesUsd) {
      safipayTransferAndFxFeesUsd = bal;
    } else if (code === "REVENUE_DECLINE_PENALTY" && bal > safipayDeclinePenaltyUsd) {
      safipayDeclinePenaltyUsd = bal;
    }
  }

  // Fallback: count card issuance revenue from open/issued cards if no explicit fee tx logged yet
  if (safipayCardIssuanceFeesUsd === 0 && combinedCards.length > 0) {
    safipayCardIssuanceFeesUsd = combinedCards.length * rates.cardIssuanceFeeUsd;
    cardIssuanceAndFees.volumeUsd += safipayCardIssuanceFeesUsd;
    cardIssuanceAndFees.count += combinedCards.length;
    cardIssuanceAndFees.feeUsd += safipayCardIssuanceFeesUsd;
  }

  // SafiPay Gross vs Ktap Commercial Fees Breakdown
  const safipayGrossProfitUsd =
    safipayCardIssuanceFeesUsd +
    safipayDepositFeesUsd +
    safipayVisaDirectFeesUsd +
    safipayTransferAndFxFeesUsd +
    safipayDeclinePenaltyUsd;

  const ktapCardMonthlyMaintenanceUsd = openCardsCount * rates.ktapMonthlyPerCardUsd;
  const ktapCardFundingCostUsd =
    (ktapCardFundingVolumeUsd * rates.ktapFundingFeePercent) / 100;
  const ktapUsdTxCostUsd = (ktapUsdCardVolumeUsd * rates.ktapUsdTxPercent) / 100;
  const ktapFxTxCostUsd = (ktapFxCardVolumeUsd * rates.ktapFxTxPercent) / 100;
  const ktapEstimatedTotalCostUsd =
    ktapCardMonthlyMaintenanceUsd +
    ktapCardFundingCostUsd +
    ktapUsdTxCostUsd +
    ktapFxTxCostUsd;

  const netSafiPayProfitUsd = safipayGrossProfitUsd - ktapEstimatedTotalCostUsd;

  const totalInboundReceiveUsd =
    deposits.volumeUsd + p2pReceive.volumeUsd + visaDirectReceive.volumeUsd;
  const totalOutboundSendUsd =
    cardPayments.volumeUsd +
    p2pSend.volumeUsd +
    withdrawals.volumeUsd +
    visaDirectSend.volumeUsd;

  const totalVolumeUsd =
    cardPayments.volumeUsd +
    p2pSend.volumeUsd +
    deposits.volumeUsd +
    withdrawals.volumeUsd +
    visaDirectSend.volumeUsd +
    visaDirectReceive.volumeUsd +
    cardIssuanceAndFees.volumeUsd;

  const totalTransactionsCount =
    cardPayments.count +
    p2pSend.count +
    deposits.count +
    withdrawals.count +
    visaDirectSend.count +
    visaDirectReceive.count +
    cardIssuanceAndFees.count;

  const pendingKycCount = params.kycVerifications.filter(
    (k) => str(k.status).toUpperCase() === "PENDING"
  ).length;
  const pendingAppealsCount = params.addressAppeals.filter(
    (a) => str(a.status).toUpperCase() === "PENDING"
  ).length;
  const openSupportCount =
    params.supportTickets.filter(
      (t) => !["RESOLVED", "CLOSED"].includes(str(t.status).toUpperCase())
    ).length +
    params.supportThreads.filter(
      (t) => !["RESOLVED", "CLOSED"].includes(str(t.status).toUpperCase())
    ).length;

  let verifiedUsersCount = 0;
  for (const [, u] of userMap) {
    if (u.kycStatus === "APPROVED" || u.kycStatus === "VERIFIED") {
      verifiedUsersCount++;
    }
  }

  feed.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return {
    range,
    generatedAt: new Date().toISOString(),
    totals: {
      totalVolumeUsd,
      totalTransactionsCount,
      totalInboundReceiveUsd,
      totalOutboundSendUsd,
      totalWalletBalanceUsd,
      totalTatumBalanceUsd,
      totalKtapCardBalanceUsd,
      totalPendingBalanceUsd,
      activeUsersCount: userMap.size,
      verifiedUsersCount,
      openCardsCount,
      frozenCardsCount,
      pendingKycCount,
      pendingAppealsCount,
      openSupportCount,
    },
    flows: {
      cardPayments,
      p2pSend,
      p2pReceive,
      deposits,
      withdrawals,
      visaDirectSend,
      visaDirectReceive,
      cardIssuanceAndFees,
    },
    revenue: {
      safipayCardIssuanceFeesUsd,
      safipayDepositFeesUsd,
      safipayVisaDirectFeesUsd,
      safipayTransferAndFxFeesUsd,
      safipayDeclinePenaltyUsd,
      safipayGrossProfitUsd,
      ktapCardMonthlyMaintenanceUsd,
      ktapCardFundingCostUsd,
      ktapUsdTxCostUsd,
      ktapFxTxCostUsd,
      ktapEstimatedTotalCostUsd,
      ktapContractMinimumMonthlyUsd: 2000.0,
      netSafiPayProfitUsd,
    },
    rates,
    recentTransactions: feed.slice(0, 40),
  };
}
