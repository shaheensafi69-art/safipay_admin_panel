import type { TatumWalletsSdk } from "@tatumio/wallet-sdk";
import { getSupabaseAdmin } from "../supabase-admin";
import {
  getRouteByNetwork,
  getTatumEnvironment,
  type SafiCryptoEnv,
  type SafiNetworkKey,
  validateNetworkAddress,
} from "./registry";
import {
  decryptServerSecret,
  decryptVaultCredential,
  encryptServerSecret,
  redactTatumSecrets,
} from "./security";

export const TATUM_API_BASE = "https://api.tatum.io";

export interface RuntimeTatumConfig {
  env: SafiCryptoEnv;
  apiKey: string;
  testnetApiKey: string;
  mainnetApiKey: string;
  webhookSecret: string;
  webhookBaseUrl: string;
  source: "env" | "vault" | "unconfigured";
}

export function getTatumApiKey(env: SafiCryptoEnv = getTatumEnvironment()): string {
  const key =
    env === "mainnet"
      ? process.env.TATUM_MAINNET_API_KEY
      : process.env.TATUM_TESTNET_API_KEY;
  return (key || process.env.TATUM_API_KEY || "").trim();
}

export function getTatumWebhookSecret(): string {
  return (process.env.TATUM_WEBHOOK_HMAC_SECRET || "").trim();
}

/**
 * Resolves live Tatum credentials:
 * 1) Server process.env takes top priority.
 * 2) Falls back to AES-256-GCM encrypted service_role table `wallet_provider_credentials`.
 */
export async function resolveRuntimeTatumConfig(): Promise<RuntimeTatumConfig> {
  const envTestKey = (process.env.TATUM_TESTNET_API_KEY || "").trim();
  const envMainKey = (process.env.TATUM_MAINNET_API_KEY || "").trim();
  const envHook = (process.env.TATUM_WEBHOOK_HMAC_SECRET || "").trim();
  const envBase = (
    process.env.SAFIPAY_PUBLIC_WEBHOOK_BASE_URL ||
    "https://adminpanelmanage.safipay.net"
  ).trim();
  let env = getTatumEnvironment();
  let testnetApiKey = envTestKey && !envTestKey.startsWith("PENDING_") ? envTestKey : "";
  let mainnetApiKey = envMainKey && !envMainKey.startsWith("PENDING_") ? envMainKey : "";
  let webhookSecret = envHook && !envHook.startsWith("PENDING_") ? envHook : "";
  let webhookBaseUrl = envBase;
  let source: "env" | "vault" | "unconfigured" =
    (env === "mainnet" ? mainnetApiKey : testnetApiKey) ? "env" : "unconfigured";

  {
    try {
      const supabase = getSupabaseAdmin();
      const { data: cred } = await supabase
        .from("wallet_provider_credentials")
        .select("*")
        .eq("id", "tatum_default")
        .maybeSingle();

      if (cred) {
        if (cred.environment === "mainnet" || cred.environment === "testnet") {
          env = cred.environment;
        }
        if (!testnetApiKey && cred.encrypted_testnet_api_key) {
          testnetApiKey = decryptVaultCredential(String(cred.encrypted_testnet_api_key));
          source = source === "env" ? "env" : "vault";
        }
        if (!mainnetApiKey && cred.encrypted_mainnet_api_key) {
          mainnetApiKey = decryptVaultCredential(String(cred.encrypted_mainnet_api_key));
          source = source === "env" ? "env" : "vault";
        }
        if (!webhookSecret && cred.encrypted_webhook_hmac_secret) {
          webhookSecret = decryptVaultCredential(String(cred.encrypted_webhook_hmac_secret));
        }
        if (!process.env.SAFIPAY_PUBLIC_WEBHOOK_BASE_URL && cred.public_webhook_base_url) {
          webhookBaseUrl = String(cred.public_webhook_base_url);
        }
      }
    } catch {
      // Table may not exist before migration or decryption failed; keep env values
    }
  }

  const activeKey = env === "mainnet" ? mainnetApiKey : testnetApiKey;
  if (!activeKey) source = "unconfigured";

  return {
    env,
    apiKey: activeKey,
    testnetApiKey,
    mainnetApiKey,
    webhookSecret,
    webhookBaseUrl: webhookBaseUrl.replace(/\/+$/, ""),
    source,
  };
}

export interface TatumTxVerification {
  found: boolean;
  succeeded: boolean;
  chain: string;
  txHash: string;
  blockNumber: number | null;
  confirmations: number;
  contractAddress: string | null;
  toAddress: string | null;
  fromAddress: string | null;
  amountRawBaseUnits: string | null;
}

export class TatumGatewayClient {
  private readonly env: SafiCryptoEnv;
  private readonly apiKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly webhookBaseUrl: string;
  private sdkPromise: Promise<TatumWalletsSdk> | null = null;

  constructor(opts?: {
    env?: SafiCryptoEnv;
    apiKey?: string;
    webhookBaseUrl?: string;
    fetchImpl?: typeof fetch;
  }) {
    this.env = opts?.env ?? getTatumEnvironment();
    this.apiKey = opts?.apiKey ?? getTatumApiKey(this.env);
    this.webhookBaseUrl = (
      opts?.webhookBaseUrl ||
      process.env.SAFIPAY_PUBLIC_WEBHOOK_BASE_URL ||
      "https://adminpanelmanage.safipay.net"
    ).replace(/\/+$/, "");
    this.fetchFn = opts?.fetchImpl ?? fetch;
  }

  static async fromRuntimeConfig(): Promise<TatumGatewayClient> {
    const cfg = await resolveRuntimeTatumConfig();
    return new TatumGatewayClient({
      env: cfg.env,
      apiKey: cfg.apiKey,
      webhookBaseUrl: cfg.webhookBaseUrl,
    });
  }

  private async getSdk(): Promise<TatumWalletsSdk> {
    if (!this.sdkPromise) {
      this.sdkPromise = import("@tatumio/wallet-sdk").then(
        ({ TatumWalletsSdk }) =>
          new TatumWalletsSdk({
            apiKey: this.apiKey,
            baseUrl: TATUM_API_BASE,
          })
      );
    }
    return this.sdkPromise;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey) && !this.apiKey.startsWith("PENDING_");
  }

  public getEnvironment(): SafiCryptoEnv {
    return this.env;
  }

  private async rest<T>(
    method: string,
    path: string,
    body?: Record<string, unknown>
  ): Promise<T> {
    if (!this.isConfigured()) {
      throw new Error(`Tatum ${this.env} API key is not configured.`);
    }
    const res = await this.fetchFn(`${TATUM_API_BASE}${path}`, {
      method,
      headers: {
        "x-api-key": this.apiKey,
        ...(body ? { "Content-Type": "application/json" } : {}),
        Accept: "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const text = await res.text();
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { message: text };
    }
    if (!res.ok) {
      const msg =
        typeof json === "object" && json && "message" in json
          ? String((json as { message: unknown }).message)
          : `Tatum HTTP ${res.status}`;
      throw new Error(redactTatumSecrets(msg));
    }
    return json as T;
  }

  /**
   * Provisions one permanent MPC wallet identity + TRON & Polygon deposit addresses per user.
   * Strictly idempotent: checks existing DB records & logs wallet_provider_operations.
   */
  async provisionUserPermanentWallets(userId: string) {
    const supabase = getSupabaseAdmin();
    const env = this.env;
    const tronCfg = getRouteByNetwork("TRON", env);
    const polyCfg = getRouteByNetwork("POLYGON", env);

    // 1. Always return persisted permanent addresses if they already exist
    const { data: existingAddrs } = await supabase
      .from("wallet_deposit_addresses")
      .select("*")
      .eq("user_id", userId)
      .eq("environment", env);

    const hasTron = existingAddrs?.find((a) => a.network_key === "TRON");
    const hasPoly = existingAddrs?.find((a) => a.network_key === "POLYGON");
    if (hasTron && hasPoly) {
      return {
        provisionedNow: false,
        status: "ACTIVE" as const,
        tronAddress: String(hasTron.address),
        polygonAddress: String(hasPoly.address),
      };
    }

    // 2. Check existing MPC wallet identity (recovery if DB address persistence partially failed)
    let { data: mpcRow } = await supabase
      .from("user_mpc_wallets")
      .select("*")
      .eq("user_id", userId)
      .eq("environment", env)
      .maybeSingle();

    const opKey = `mpc_provision_${userId}_${env}`;
    await supabase
      .from("wallet_provider_operations")
      .upsert(
        {
          user_id: userId,
          operation_type: "MPC_WALLET_PROVISION",
          environment: env,
          idempotency_key: opKey,
          status: "STARTED",
        },
        { onConflict: "idempotency_key" }
      );

    try {
      if (!this.isConfigured()) {
        throw new Error(`Tatum ${env} API key not configured`);
      }

      let tronAddress = hasTron?.address ? String(hasTron.address) : "";
      let polygonAddress = hasPoly?.address ? String(hasPoly.address) : "";
      let tatumClientId = mpcRow?.tatum_client_id ? String(mpcRow.tatum_client_id) : "";
      let tatumWalletId = mpcRow?.tatum_wallet_id ? String(mpcRow.tatum_wallet_id) : "";

      if (mpcRow && mpcRow.provisioning_status !== "ACTIVE") {
        throw new Error("Wallet provisioning requires operator recovery before it can continue.");
      }
      if (mpcRow && mpcRow.encrypted_client_token && (!tronAddress || !polygonAddress)) {
        const sdk = await this.getSdk();
        // Recover addresses from existing Tatum custodian client
        const details = await sdk.custodian.getClient({
          path: { clientId: tatumClientId },
        });
        tronAddress = String(details.metadata?.namespaces?.tron?.address || "");
        polygonAddress = String(details.metadata?.namespaces?.eip155?.address || "");
      } else if (!mpcRow) {
        const sdk = await this.getSdk();
        // Fresh MPC Client + SECP256K1 Wallet via @tatumio/wallet-sdk
        const createdClient = await sdk.custodian.createClient({
          body: { isAccountAbstracted: false },
        });
        tatumClientId = String(createdClient.id || "");
        const sessionToken = String(
          createdClient.clientApiKey || createdClient.clientSessionToken || ""
        );
        if (!tatumClientId || !sessionToken) {
          throw new Error("Tatum custodian.createClient did not return client credentials.");
        }

        const clientSdk = sdk.initClient({ token: sessionToken });
        const shares = await clientSdk.generateWallet();

        if (!shares.SECP256K1?.share || !shares.SECP256K1.id) {
          throw new Error("Tatum did not return the required signing share.");
        }
        // Persist the only copy of the signing share before acknowledging storage.
        const { data: saved, error: saveErr } = await supabase
          .from("user_mpc_wallets")
          .insert({
            user_id: userId,
            environment: env,
            tatum_client_id: tatumClientId,
            tatum_wallet_id: tatumClientId,
            curve: "SECP256K1",
            encrypted_secp256k1_share: encryptServerSecret(shares.SECP256K1.share),
            encrypted_client_token: encryptServerSecret(sessionToken),
            provisioning_status: "PENDING",
            idempotency_key: opKey,
          })
          .select()
          .single();
        if (saveErr) throw new Error(saveErr.message);
        mpcRow = saved;
        await clientSdk.updateSigningSharePairs({
          body: { signingSharePairIds: [shares.SECP256K1.id], status: "STORED_CLIENT" },
        });
        const details = await clientSdk.getClientDetails();
        const secpWallet = details.wallets?.find((w) => w.curve === "SECP256K1");
        tatumWalletId = String(secpWallet?.id || tatumClientId);
        tronAddress = String(details.metadata?.namespaces?.tron?.address || "");
        polygonAddress = String(details.metadata?.namespaces?.eip155?.address || "");
        const { error: updateErr } = await supabase.from("user_mpc_wallets").update({
          tatum_wallet_id: tatumWalletId,
          secp256k1_public_key: secpWallet?.publicKey ?? null,
          provisioning_status: "ACTIVE",
          updated_at: new Date().toISOString(),
        }).eq("id", saved.id);
        if (updateErr) throw new Error(updateErr.message);
      }

      if (!validateNetworkAddress("TRON", tronAddress)) {
        throw new Error(`Invalid TRON address returned by Tatum: ${tronAddress}`);
      }
      if (!validateNetworkAddress("POLYGON", polygonAddress)) {
        throw new Error(`Invalid Polygon EVM address returned by Tatum: ${polygonAddress}`);
      }

      // Create notification subscriptions on both chains cleanly
      const appBaseUrl = this.webhookBaseUrl;

      const [tronSubId, polySubId] = await Promise.all([
        this.ensureAddressSubscription(
          tronCfg.tatumChain,
          tronAddress,
          `${appBaseUrl}/api/webhooks/tatum/tron`
        ),
        this.ensureAddressSubscription(
          polyCfg.tatumChain,
          polygonAddress,
          `${appBaseUrl}/api/webhooks/tatum/polygon`
        ),
      ]);

      // Persist permanent addresses & wallet_assets buckets atomically
      const { data: tronAddrRow } = await supabase
        .from("wallet_addresses")
        .upsert(
          {
            user_id: userId,
            mpc_wallet_id: mpcRow?.id,
            environment: env,
            network_key: "TRON",
            asset_symbol: "USDT",
            address: tronAddress,
            address_role: "DEPOSIT",
            token_contract: tronCfg.contractAddress,
            tatum_subscription_id: tronSubId,
            status: "ACTIVE",
          },
          { onConflict: "user_id,environment,network_key,address_role" }
        )
        .select("id")
        .single();

      const { data: polyAddrRow } = await supabase
        .from("wallet_addresses")
        .upsert(
          {
            user_id: userId,
            mpc_wallet_id: mpcRow?.id,
            environment: env,
            network_key: "POLYGON",
            asset_symbol: "USDC",
            address: polygonAddress,
            address_role: "DEPOSIT",
            token_contract: polyCfg.contractAddress,
            tatum_subscription_id: polySubId,
            status: "ACTIVE",
          },
          { onConflict: "user_id,environment,network_key,address_role" }
        )
        .select("id")
        .single();

      if (tronAddrRow?.id) {
        await supabase.from("wallet_deposit_addresses").upsert(
          {
            user_id: userId,
            wallet_address_id: tronAddrRow.id,
            environment: env,
            asset_symbol: "USDT",
            network_key: "TRON",
            contract_address: tronCfg.contractAddress,
            address: tronAddress,
            tatum_subscription_id: tronSubId,
            is_permanent: true,
          },
          { onConflict: "user_id,environment,asset_symbol,network_key" }
        );
      }

      if (polyAddrRow?.id) {
        await supabase.from("wallet_deposit_addresses").upsert(
          {
            user_id: userId,
            wallet_address_id: polyAddrRow.id,
            environment: env,
            asset_symbol: "USDC",
            network_key: "POLYGON",
            contract_address: polyCfg.contractAddress,
            address: polygonAddress,
            tatum_subscription_id: polySubId,
            is_permanent: true,
          },
          { onConflict: "user_id,environment,asset_symbol,network_key" }
        );
      }

      await Promise.all([
        supabase.from("wallet_assets").upsert(
          { user_id: userId, environment: env, asset_symbol: "USDT", network_key: "TRON" },
          { onConflict: "user_id,environment,asset_symbol", ignoreDuplicates: true }
        ),
        supabase.from("wallet_assets").upsert(
          { user_id: userId, environment: env, asset_symbol: "USDC", network_key: "POLYGON" },
          { onConflict: "user_id,environment,asset_symbol", ignoreDuplicates: true }
        ),
      ]);

      await supabase
        .from("wallet_provider_operations")
        .update({
          status: "SUCCEEDED",
          provider_ref: tatumWalletId,
          updated_at: new Date().toISOString(),
        })
        .eq("idempotency_key", opKey);

      await supabase.from("wallet_audit_logs").insert({
        actor_id: userId,
        actor_role: "SYSTEM",
        action: "PERMANENT_WALLET_PROVISIONED",
        target_table: "user_mpc_wallets",
        target_id: mpcRow?.id ?? null,
        details: { environment: env, tronAddress, polygonAddress },
      });

      return {
        provisionedNow: true,
        status: "ACTIVE" as const,
        tronAddress,
        polygonAddress,
      };
    } catch (err) {
      const msg = redactTatumSecrets(err instanceof Error ? err.message : "Provisioning error");
      await supabase
        .from("wallet_provider_operations")
        .update({
          status: "FAILED",
          error_message: msg,
          updated_at: new Date().toISOString(),
        })
        .eq("idempotency_key", opKey);
      throw new Error(msg);
    }
  }

  /**
   * Registers Tatum Notification v4 ADDRESS_EVENT subscription for a permanent deposit address.
   */
  async ensureAddressSubscription(
    tatumChain: string,
    address: string,
    webhookUrl: string
  ): Promise<string | null> {
    try {
      const res = await this.rest<{ id?: string }>("POST", "/v4/subscription", {
        type: "ADDRESS_EVENT",
        attr: {
          address,
          chain: tatumChain,
          url: webhookUrl,
        },
      });
      return res.id ? String(res.id) : null;
    } catch (error) {
      throw new Error(`Could not register the deposit notification: ${redactTatumSecrets(error instanceof Error ? error.message : "provider error")}`);
    }
  }

  /**
   * Sends USDT TRC-20 or Native USDC Polygon from user's MPC wallet via @tatumio/wallet-sdk sendAssets().
   */
  async signAndSendStablecoin(params: {
    userId: string;
    network: SafiNetworkKey;
    toAddress: string;
    humanAmount6dp: string;
  }): Promise<{ txHash: string }> {
    const supabase = getSupabaseAdmin();
    const cfg = getRouteByNetwork(params.network, this.env);

    const { data: mpc } = await supabase
      .from("user_mpc_wallets")
      .select("*")
      .eq("user_id", params.userId)
      .eq("environment", this.env)
      .maybeSingle();

    if (!mpc || !mpc.encrypted_secp256k1_share) {
      throw new Error("Customer MPC wallet credentials not found.");
    }

    const sdk = await this.getSdk();
    const share = decryptServerSecret(String(mpc.encrypted_secp256k1_share));
    const sessionRes = await sdk.custodian.createClientSession({
      path: { clientId: String(mpc.tatum_client_id) },
      body: { isAccountAbstracted: false },
    });
    const clientSdk = sdk.initClient({
      token: String(sessionRes.clientSessionToken),
    });

    const rpcSlug = cfg.tatumChain;
    const rpcUrl =
      params.network === "TRON"
        ? `https://api.portalhq.io/rpc/v1/tron/${this.env === "mainnet" ? "mainnet" : "nile"}`
        : `https://${rpcSlug}.gateway.tatum.io/${this.apiKey}`;

    const result = await clientSdk.sendAssets({
      body: {
        share,
        chain: cfg.smartWalletChain,
        to: params.toAddress,
        token: cfg.contractAddress,
        amount: params.humanAmount6dp,
        rpcUrl,
      },
    });

    return { txHash: result.transactionHash };
  }

  /**
   * Authoritative on-chain transaction lookup (never trust webhook fields blindly).
   */
  async verifyTransactionOnChain(
    network: SafiNetworkKey,
    txHash: string
  ): Promise<TatumTxVerification> {
    if (!this.isConfigured()) {
      return {
        found: false,
        succeeded: false,
        chain: network,
        txHash,
        blockNumber: null,
        confirmations: 0,
        contractAddress: null,
        toAddress: null,
        fromAddress: null,
        amountRawBaseUnits: null,
      };
    }

    if (network === "TRON") {
      const tx = await this.rest<Record<string, unknown>>(
        "GET",
        `/v3/tron/transaction/${encodeURIComponent(txHash)}`
      );
      const retArr = (tx.ret as Array<{ contractRet?: string }>) ?? [];
      const succeeded = retArr.length === 0 || retArr[0]?.contractRet === "SUCCESS";
      const rawData = (tx.rawData as Record<string, unknown>) ?? {};
      const contractArr = (rawData.contract as Array<Record<string, unknown>>) ?? [];
      const paramVal =
        (contractArr[0]?.parameter as Record<string, unknown>)?.value as
          | Record<string, unknown>
          | undefined;
      const blockNum = typeof tx.blockNumber === "number" ? tx.blockNumber : null;
      let confirmations = 0;
      if (blockNum !== null) {
        const info = await this.rest<{ blockNumber?: number }>("GET", "/v3/tron/info").catch(() => null);
        if (info?.blockNumber && info.blockNumber >= blockNum) {
          confirmations = info.blockNumber - blockNum + 1;
        }
      }
      return {
        found: Boolean(tx.txID),
        succeeded,
        chain: "TRON",
        txHash,
        blockNumber: blockNum,
        confirmations,
        contractAddress: paramVal?.contractAddress ? String(paramVal.contractAddress) : null,
        toAddress: paramVal?.toAddress ? String(paramVal.toAddress) : null,
        fromAddress: paramVal?.ownerAddress ? String(paramVal.ownerAddress) : null,
        amountRawBaseUnits: paramVal?.amount ? String(paramVal.amount) : null,
      };
    }

    // POLYGON EVM
    const tx = await this.rest<Record<string, unknown>>(
      "GET",
      `/v3/polygon/transaction/${encodeURIComponent(txHash)}`
    );
    const blockNum = typeof tx.blockNumber === "number" ? tx.blockNumber : null;
    const succeeded = tx.status === true || tx.status === 1 || tx.status === "0x1";
    let confirmations = 0;
    if (blockNum !== null) {
      const curBlock = await this.rest<number>("GET", "/v3/polygon/block/current").catch(() => null);
      if (typeof curBlock === "number" && curBlock >= blockNum) {
        confirmations = curBlock - blockNum + 1;
      }
    }
    const logs = (tx.logs as Array<Record<string, unknown>>) ?? [];
    // Find ERC-20 Transfer(address,address,uint256) log matching official contract
    const transferTopic =
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    const expectedContract = getRouteByNetwork("POLYGON", this.env).contractAddress.toLowerCase();
    const matchedLog = logs.find(
      (l) =>
        String(l.address || "").toLowerCase() === expectedContract &&
        Array.isArray(l.topics) &&
        String(l.topics[0] || "").toLowerCase() === transferTopic
    );

    const topics = (matchedLog?.topics as string[]) ?? [];
    const fromHex = topics[1] ? `0x${topics[1].slice(-40)}` : (tx.from ? String(tx.from) : null);
    const toHex = topics[2] ? `0x${topics[2].slice(-40)}` : null;
    const rawUnits =
      matchedLog?.data && typeof matchedLog.data === "string"
        ? BigInt(matchedLog.data).toString()
        : null;

    return {
      found: Boolean(tx.hash || tx.transactionHash),
      succeeded,
      chain: "POLYGON",
      txHash,
      blockNumber: blockNum,
      confirmations,
      contractAddress: matchedLog?.address ? String(matchedLog.address) : null,
      toAddress: toHex,
      fromAddress: fromHex,
      amountRawBaseUnits: rawUnits,
    };
  }

  /**
   * Checks native gas reserve (TRX on TRON, POL on Polygon) for operational treasury / address.
   */
  async fetchNativeGasBalance(
    network: SafiNetworkKey,
    address: string
  ): Promise<string | null> {
    if (!this.isConfigured() || !address) return null;
    try {
      if (network === "TRON") {
        const acct = await this.rest<{ balance?: number }>(
          "GET",
          `/v3/tron/account/${encodeURIComponent(address)}`
        );
        // TRON returns balance in SUN (1 TRX = 1e6 SUN)
        const sun = BigInt(Math.trunc(acct.balance ?? 0));
        return (Number(sun) / 1_000_000).toFixed(6);
      }
      const res = await this.rest<{ balance?: string }>(
        "GET",
        `/v3/polygon/account/balance/${encodeURIComponent(address)}`
      );
      return res.balance ?? "0.000000";
    } catch {
      return null;
    }
  }
}
