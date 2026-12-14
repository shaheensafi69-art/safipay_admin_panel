import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedAdmin: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (cachedAdmin) return cachedAdmin;

  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !serviceKey) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in admin_panel/.env.local"
    );
  }

  cachedAdmin = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return cachedAdmin;
}

/**
 * Queries an optional or V1/V2 Supabase table safely.
 * Returns [] if the table is empty or does not exist in the current schema.
 */
export async function safeSelect<T = Record<string, unknown>>(
  table: string,
  options?: {
    orderBy?: string;
    ascending?: boolean;
    limit?: number;
    filters?: Array<{ column: string; op: "eq" | "or"; value: string }>;
  }
): Promise<T[]> {
  try {
    const supabase = getSupabaseAdmin();
    let query = supabase.from(table).select("*");

    if (options?.filters) {
      for (const f of options.filters) {
        if (f.op === "eq") {
          query = query.eq(f.column, f.value);
        } else if (f.op === "or") {
          query = query.or(f.value);
        }
      }
    }

    if (options?.orderBy) {
      query = query.order(options.orderBy, {
        ascending: options.ascending ?? false,
      });
    }

    if (options?.limit) {
      query = query.limit(options.limit);
    }

    const { data, error } = await query;
    if (error || !data) return [];
    return data as T[];
  } catch {
    return [];
  }
}
