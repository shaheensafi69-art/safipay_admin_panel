import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function POST(req: NextRequest, ctx: { params: Promise<{id:string}> }) {
  const admin = await requireAdminSession();
  if (!admin || admin.role !== "SUPER_ADMIN")
    return NextResponse.json({error:"Super admin access required"}, {status:403});
  try {
    const {id} = await ctx.params;
    const b = await req.json();
    if (![id,b.walletId,b.key].every(v => typeof v === "string" && uuid.test(v)) ||
      !["CREDIT","DEBIT"].includes(b.direction) || typeof b.amount !== "string" ||
      !/^\d{1,5}(\.\d{1,2})?$/.test(b.amount) || Number(b.amount)<=0 || Number(b.amount)>10000 ||
      typeof b.reason !== "string" || b.reason.trim().length<5 || b.reason.length>500)
      return NextResponse.json({error:"Invalid adjustment details"}, {status:400});
    const {data,error} = await getSupabaseAdmin().rpc("safipay_adjust_customer_wallet", {
      p_user:id,p_wallet:b.walletId,p_direction:b.direction,p_amount:b.amount,
      p_reason:b.reason.trim(),p_admin:admin.id,p_key:b.key
    });
    if(error) return NextResponse.json({error:"Adjustment rejected. Check wallet and balance."},{status:409});
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({error:"Unable to process adjustment"}, {status:500});
  }
}
