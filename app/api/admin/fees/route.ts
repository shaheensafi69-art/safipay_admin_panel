import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin, safeSelect } from "@/lib/supabase-admin";

export async function GET() {
  try {
    const admin = await requireAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const supabase = getSupabaseAdmin();
    const [{ data: settings }, exchangeRates, currencies] = await Promise.all([
      supabase.from("platform_settings").select("*").eq("id", 1).maybeSingle(),
      safeSelect("exchange_rates"),
      safeSelect("currencies"),
    ]);

    return NextResponse.json(
      {
        settings: settings ?? {
          id: 1,
          card_issuance_fee_usd: 8.0,
          min_initial_card_load_usd: 10.0,
          crypto_topup_fee_percent: 3.25,
          visa_direct_deposit_fee_percent: 3.5,
          fx_markup_percent: 0.75,
          inactivity_max_days: 60,
          inactivity_min_volume_usd: 200.0,
          free_declines_per_month: 3,
          decline_penalty_usd: 0.3,
          ktap_monthly_per_card_usd: 2.0,
          ktap_funding_fee_percent: 2.0,
          ktap_usd_tx_percent: 1.5,
          ktap_fx_tx_percent: 3.0,
          ktap_monthly_minimum_usd: 2000.0,
          max_decline_rate_percent: 20.0,
          p2p_transfer_fee_percent: 0.0,
          deposit_fee_fixed_usd: 0.0,
          card_monthly_fee_usd: 2.99,
          card_topup_fee_percent: 1.5,
          card_unload_fee_percent: 1.0,
          p2p_transfer_fee_flat_usd: 0.25,
          crypto_withdrawal_fee_fixed_usd: 2.0,
          crypto_withdrawal_fee_percent: 1.0,
          maintenance_mode: false,
        },
        exchangeRates,
        currencies,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load fees & rules";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const admin = await requireAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) as Record<string, unknown>;
    const supabase = getSupabaseAdmin();

    const payload = {
      id: 1,
      card_issuance_fee_usd: Number(body.card_issuance_fee_usd ?? 8.0),
      min_initial_card_load_usd: Number(body.min_initial_card_load_usd ?? 10.0),
      crypto_topup_fee_percent: Number(body.crypto_topup_fee_percent ?? 3.25),
      visa_direct_deposit_fee_percent: Number(
        body.visa_direct_deposit_fee_percent ?? 3.5
      ),
      fx_markup_percent: Number(body.fx_markup_percent ?? 0.75),
      inactivity_max_days: Number(body.inactivity_max_days ?? 60),
      inactivity_min_volume_usd: Number(body.inactivity_min_volume_usd ?? 200.0),
      free_declines_per_month: Number(body.free_declines_per_month ?? 3),
      decline_penalty_usd: Number(body.decline_penalty_usd ?? 0.3),
      ktap_monthly_per_card_usd: Number(body.ktap_monthly_per_card_usd ?? 2.0),
      ktap_funding_fee_percent: Number(body.ktap_funding_fee_percent ?? 2.0),
      ktap_usd_tx_percent: Number(body.ktap_usd_tx_percent ?? 1.5),
      ktap_fx_tx_percent: Number(body.ktap_fx_tx_percent ?? 3.0),
      ktap_monthly_minimum_usd: Number(body.ktap_monthly_minimum_usd ?? 2000.0),
      max_decline_rate_percent: Number(body.max_decline_rate_percent ?? 20.0),
      p2p_transfer_fee_percent: Number(body.p2p_transfer_fee_percent ?? 0.0),
      deposit_fee_fixed_usd: Number(body.deposit_fee_fixed_usd ?? 0.0),
      card_monthly_fee_usd: Number(body.card_monthly_fee_usd ?? 2.99),
      card_topup_fee_percent: Number(body.card_topup_fee_percent ?? 1.5),
      card_unload_fee_percent: Number(body.card_unload_fee_percent ?? 1.0),
      p2p_transfer_fee_flat_usd: Number(body.p2p_transfer_fee_flat_usd ?? 0.25),
      crypto_withdrawal_fee_fixed_usd: Number(body.crypto_withdrawal_fee_fixed_usd ?? 2.0),
      crypto_withdrawal_fee_percent: Number(body.crypto_withdrawal_fee_percent ?? 1.0),
      maintenance_mode: Boolean(body.maintenance_mode ?? false),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from("platform_settings")
      .upsert(payload, { onConflict: "id" })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    await supabase.from("audit_logs").insert({
      actor_role: "SUPER_ADMIN",
      action: "PLATFORM_FEES_RULES_UPDATED",
      resource_type: "platform_settings",
      details: payload,
    });

    return NextResponse.json({ ok: true, settings: data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save fee rules";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
