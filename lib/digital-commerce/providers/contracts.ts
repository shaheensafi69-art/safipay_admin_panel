export interface ProviderCapabilities {
  supportsGiftCards: boolean;
  supportsPhoneRefills: boolean;
  supportsEsim: boolean;
  supportsInvoicePayFlow: boolean;
  supportsWebhook: boolean;
  supportsRefund: boolean;
}

export interface NormalizedProviderAccount {
  externalAccountId: string;
  currency: string;
  balance: number;
  status: string;
}

export interface NormalizedPackage {
  externalPackageId: string;
  faceValue?: number;
  faceCurrency?: string;
  priceUsd: number;
}

export interface NormalizedProviderOffer {
  externalProductId: string;
  category: string;
  region: string;
  countryName?: string;
  name: string;
  baseName?: string;
  description?: string;
  imageUrl?: string;
  typeRaw: string;
  recipientType?: string;
  wholesalePrice: number;
  wholesaleCurrency: string;
  inStock: number;
  isTest: boolean;
  packages: NormalizedPackage[];
  minValue?: number;
  maxValue?: number;
  stepValue?: number;
}

export interface CreateInvoiceRequest {
  externalProductId: string;
  externalPackageId?: string;
  value?: number;
  quantity: number;
  phoneNumber?: string;
  kind?: "gift_card" | "phone_refill" | "esim";
}

export interface NormalizedProviderInvoice {
  externalInvoiceId: string;
  stateRaw: string;
  stateNormalized: "UNPAID" | "PENDING" | "COMPLETE" | "FAILED" | "UNKNOWN";
  paymentAmount?: number;
  paymentCurrency?: string;
  orderIds: string[];
}

export interface NormalizedOrderResult {
  status: "DELIVERED" | "PROCESSING" | "FAILED" | "UNKNOWN";
  providerOrderId?: string;
  pins: Array<Record<string, unknown>>;
  errorCode?: string;
  sanitizedMessage?: string;
}

export interface DigitalProviderAdapter {
  readonly slug: string;
  readonly capabilities: ProviderCapabilities;
  isConfigured(): boolean;
  hasBusinessAuth(): boolean;
  ping(): Promise<{ ok: boolean; mode: string; message?: string }>;
  getBalance(): Promise<NormalizedProviderAccount[]>;
  listProducts(cursor?: string): Promise<{
    items: NormalizedProviderOffer[];
    nextCursor: string | null;
  }>;
  getProduct(externalProductId: string): Promise<NormalizedProviderOffer | null>;
  createInvoice(req: CreateInvoiceRequest): Promise<NormalizedProviderInvoice>;
  getInvoice(
    externalInvoiceId: string,
    kind?: string,
  ): Promise<NormalizedProviderInvoice>;
  payInvoice(
    externalInvoiceId: string,
    kind?: string,
  ): Promise<NormalizedProviderInvoice>;
  getOrder(externalOrderId: string): Promise<NormalizedOrderResult>;
}
