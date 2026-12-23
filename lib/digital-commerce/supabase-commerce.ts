import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let _commerceClient: SupabaseClient | null = null;

export function getCommerceAdmin(): SupabaseClient {
  if (_commerceClient) return _commerceClient;
  const url = process.env.COMMERCE_SUPABASE_URL;
  const secretKey = process.env.COMMERCE_SUPABASE_SECRET_KEY;
  if (!url || !secretKey) {
    throw new Error(
      "Missing COMMERCE_SUPABASE_URL or COMMERCE_SUPABASE_SECRET_KEY in environment.",
    );
  }
  _commerceClient = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return _commerceClient;
}

export function isDigitalCommerceEnabled(): boolean {
  return process.env.DIGITAL_COMMERCE_ENABLED === "true";
}

export function isBitrefillSalesEnabled(): boolean {
  return (
    process.env.DIGITAL_COMMERCE_ENABLED === "true" &&
    process.env.BITREFILL_SALES_ENABLED === "true"
  );
}

export function getBitrefillEnvironment(): "development" | "production" {
  return process.env.BITREFILL_ENV === "production"
    ? "production"
    : "development";
}

export function allowBitrefillTestProducts(): boolean {
  return (
    getBitrefillEnvironment() !== "production" &&
    process.env.BITREFILL_ALLOW_TEST_PRODUCTS === "true"
  );
}
