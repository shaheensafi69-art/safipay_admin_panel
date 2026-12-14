import crypto from "crypto";
import type { WalletChain } from "@tatumio/wallet-sdk";

export type SafiCryptoEnv = "testnet" | "mainnet";
export type SafiAssetSymbol = "USDT" | "USDC";
export type SafiNetworkKey = "TRON" | "POLYGON";

export interface StablecoinRouteConfig {
  environment: SafiCryptoEnv;
  assetSymbol: SafiAssetSymbol;
  networkKey: SafiNetworkKey;
  networkDisplayName: string;
  standard: "TRC-20" | "ERC-20";
  tatumChain: string;
  smartWalletChain: WalletChain;
  evmChainId: number | null;
  contractAddress: string;
  tatumNotificationAlias?: string;
  decimals: 6;
  nativeGasSymbol: "TRX" | "POL";
  requiredConfirmations: number;
  minDepositUnits: bigint; // 6dp micro-units
  minWithdrawalUnits: bigint;
  fixedWithdrawalFeeUnits: bigint;
  maxSingleWithdrawalUnits: bigint;
  dailyWithdrawalLimitUnits: bigint;
  explorerTxBaseUrl: string;
  explorerAddressBaseUrl: string;
}

export const BLOCKED_POLYGON_BRIDGED_USDC_E =
  "0x2791bca1f2de4661ed88a30c99a7a9449aa84174";

const UNITS_DECIMALS = 6;
const UNITS_FACTOR = BigInt(1_000_000);

export function getTatumEnvironment(): SafiCryptoEnv {
  const raw = (process.env.TATUM_ENVIRONMENT || "testnet").trim().toLowerCase();
  return raw === "mainnet" ? "mainnet" : "testnet";
}

export const STABLECOIN_REGISTRY: Record<
  SafiCryptoEnv,
  Record<SafiAssetSymbol, StablecoinRouteConfig>
> = {
  mainnet: {
    USDT: {
      environment: "mainnet",
      assetSymbol: "USDT",
      networkKey: "TRON",
      networkDisplayName: "TRON Mainnet (TRC-20)",
      standard: "TRC-20",
      tatumChain: "tron-mainnet",
      smartWalletChain: "tron:mainnet" as WalletChain,
      evmChainId: null,
      contractAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
      tatumNotificationAlias: "USDT_TRON",
      decimals: 6,
      nativeGasSymbol: "TRX",
      requiredConfirmations: 19,
      minDepositUnits: BigInt(5_000_000),
      minWithdrawalUnits: BigInt(10_000_000),
      fixedWithdrawalFeeUnits: BigInt(1_500_000),
      maxSingleWithdrawalUnits: BigInt(10_000_000_000),
      dailyWithdrawalLimitUnits: BigInt(25_000_000_000),
      explorerTxBaseUrl: "https://tronscan.org/#/transaction/",
      explorerAddressBaseUrl: "https://tronscan.org/#/address/",
    },
    USDC: {
      environment: "mainnet",
      assetSymbol: "USDC",
      networkKey: "POLYGON",
      networkDisplayName: "Polygon PoS (Native USDC)",
      standard: "ERC-20",
      tatumChain: "polygon-mainnet",
      smartWalletChain: "eip155:137" as WalletChain,
      evmChainId: 137,
      contractAddress: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
      decimals: 6,
      nativeGasSymbol: "POL",
      requiredConfirmations: 64,
      minDepositUnits: BigInt(5_000_000),
      minWithdrawalUnits: BigInt(10_000_000),
      fixedWithdrawalFeeUnits: BigInt(800_000),
      maxSingleWithdrawalUnits: BigInt(10_000_000_000),
      dailyWithdrawalLimitUnits: BigInt(25_000_000_000),
      explorerTxBaseUrl: "https://polygonscan.com/tx/",
      explorerAddressBaseUrl: "https://polygonscan.com/address/",
    },
  },
  testnet: {
    USDT: {
      environment: "testnet",
      assetSymbol: "USDT",
      networkKey: "TRON",
      networkDisplayName: "TRON Nile Testnet (TRC-20)",
      standard: "TRC-20",
      tatumChain: "tron-testnet",
      smartWalletChain: "tron:nile" as WalletChain,
      evmChainId: null,
      contractAddress: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf",
      tatumNotificationAlias: "USDT_TRON",
      decimals: 6,
      nativeGasSymbol: "TRX",
      requiredConfirmations: 10,
      minDepositUnits: BigInt(1_000_000),
      minWithdrawalUnits: BigInt(2_000_000),
      fixedWithdrawalFeeUnits: BigInt(500_000),
      maxSingleWithdrawalUnits: BigInt(5_000_000_000),
      dailyWithdrawalLimitUnits: BigInt(10_000_000_000),
      explorerTxBaseUrl: "https://nile.tronscan.org/#/transaction/",
      explorerAddressBaseUrl: "https://nile.tronscan.org/#/address/",
    },
    USDC: {
      environment: "testnet",
      assetSymbol: "USDC",
      networkKey: "POLYGON",
      networkDisplayName: "Polygon Amoy Testnet (USDC)",
      standard: "ERC-20",
      tatumChain: "polygon-amoy-testnet",
      smartWalletChain: "eip155:80002" as WalletChain,
      evmChainId: 80002,
      contractAddress: "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582",
      decimals: 6,
      nativeGasSymbol: "POL",
      requiredConfirmations: 12,
      minDepositUnits: BigInt(1_000_000),
      minWithdrawalUnits: BigInt(2_000_000),
      fixedWithdrawalFeeUnits: BigInt(500_000),
      maxSingleWithdrawalUnits: BigInt(5_000_000_000),
      dailyWithdrawalLimitUnits: BigInt(10_000_000_000),
      explorerTxBaseUrl: "https://amoy.polygonscan.com/tx/",
      explorerAddressBaseUrl: "https://amoy.polygonscan.com/address/",
    },
  },
};

export function getRouteConfig(
  asset: SafiAssetSymbol,
  env: SafiCryptoEnv = getTatumEnvironment()
): StablecoinRouteConfig {
  return STABLECOIN_REGISTRY[env][asset];
}

export function getRouteByNetwork(
  network: SafiNetworkKey,
  env: SafiCryptoEnv = getTatumEnvironment()
): StablecoinRouteConfig {
  return network === "TRON"
    ? STABLECOIN_REGISTRY[env].USDT
    : STABLECOIN_REGISTRY[env].USDC;
}

/**
 * Exact 6-decimal integer micro-unit arithmetic (zero floating point).
 */
export function parseUnits6(value: unknown): bigint {
  if (value === null || value === undefined || value === "") {
    throw new Error("Missing 6-decimal stablecoin amount");
  }
  const str = typeof value === "number" ? value.toString() : String(value).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(str)) {
    throw new Error(`Invalid 6-decimal stablecoin amount: ${str}`);
  }
  const [intPart, fracRaw = ""] = str.split(".");
  const fracPadded = (fracRaw + "000000").slice(0, UNITS_DECIMALS);
  return BigInt(intPart) * UNITS_FACTOR + BigInt(fracPadded);
}

export function formatUnits6(units: bigint): string {
  const neg = units < BigInt(0);
  const abs = neg ? -units : units;
  const intPart = abs / UNITS_FACTOR;
  const frac = (abs % UNITS_FACTOR).toString().padStart(UNITS_DECIMALS, "0");
  return `${neg ? "-" : ""}${intPart.toString()}.${frac}`;
}

export function isOfficialTokenContract(
  network: SafiNetworkKey,
  rawContract: string | null | undefined,
  env: SafiCryptoEnv = getTatumEnvironment()
): { valid: boolean; reason?: string } {
  const clean = (rawContract || "").trim();
  if (!clean) return { valid: false, reason: "Missing token contract" };

  if (network === "POLYGON") {
    const lower = clean.toLowerCase();
    if (lower === BLOCKED_POLYGON_BRIDGED_USDC_E) {
      return {
        valid: false,
        reason: "Bridged USDC.e (0x2791...) is explicitly rejected. Only Circle Native USDC is accepted.",
      };
    }
    const expected = STABLECOIN_REGISTRY[env].USDC.contractAddress.toLowerCase();
    return lower === expected
      ? { valid: true }
      : { valid: false, reason: `Unsupported Polygon token contract ${clean}` };
  }

  // TRON: Tatum notifications may report "USDT_TRON" in contractAddress;
  // callers MUST also independently verify actual TRC-20 contract via blockchain lookup.
  const cfg = STABLECOIN_REGISTRY[env].USDT;
  if (clean === cfg.contractAddress || clean === cfg.tatumNotificationAlias) {
    return { valid: true };
  }
  return { valid: false, reason: `Unsupported TRON token contract ${clean}` };
}

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function decodeBase58(input: string): Uint8Array | null {
  let num = BigInt(0);
  for (const ch of input) {
    const idx = BASE58_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    num = num * BigInt(58) + BigInt(idx);
  }
  const bytes: number[] = [];
  while (num > BigInt(0)) {
    bytes.push(Number(num % BigInt(256)));
    num /= BigInt(256);
  }
  bytes.reverse();
  let leadingZeros = 0;
  for (const ch of input) {
    if (ch === "1") leadingZeros++;
    else break;
  }
  const out = new Uint8Array(leadingZeros + bytes.length);
  out.set(bytes, leadingZeros);
  return out;
}

/**
 * Strictly validates TRON Base58Check address:
 * Must decode to 25 bytes, start with 0x41 ('T'), and pass double SHA-256 4-byte checksum.
 */
export function isValidTronAddress(address: string): boolean {
  const clean = (address || "").trim();
  if (!clean.startsWith("T") || clean.length !== 34) return false;
  const decoded = decodeBase58(clean);
  if (!decoded || decoded.length !== 25 || decoded[0] !== 0x41) return false;
  const payload = decoded.slice(0, 21);
  const checksum = decoded.slice(21, 25);
  const hash1 = crypto.createHash("sha256").update(payload).digest();
  const hash2 = crypto.createHash("sha256").update(hash1).digest();
  return (
    hash2[0] === checksum[0] &&
    hash2[1] === checksum[1] &&
    hash2[2] === checksum[2] &&
    hash2[3] === checksum[3]
  );
}

export function isValidPolygonAddress(address: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test((address || "").trim());
}

export function validateNetworkAddress(network: SafiNetworkKey, address: string): boolean {
  return network === "TRON" ? isValidTronAddress(address) : isValidPolygonAddress(address);
}
