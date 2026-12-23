import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  syncBitrefillBalance,
  syncBitrefillCatalog,
} from "@/lib/digital-commerce/catalog/sync";

export const maxDuration = 300;

let syncRunning = false;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") || "";
  const expected = secret ? `Bearer ${secret}` : "";
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);

  if (
    !expected ||
    suppliedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(suppliedBytes, expectedBytes)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (syncRunning) {
    return NextResponse.json(
      { ok: true, skipped: true, reason: "Bitrefill sync already in progress" },
      { status: 202 },
    );
  }

  syncRunning = true;
  try {
    const catalog = await syncBitrefillCatalog("cron-3m", 250, 0);
    let balanceResult: { ok: boolean; count?: number; error?: string } = {
      ok: false,
    };
    try {
      const bal = await syncBitrefillBalance("cron-3m");
      balanceResult = { ok: true, count: bal.count };
    } catch (err) {
      balanceResult = {
        ok: false,
        error: err instanceof Error ? err.message : "Balance sync skipped",
      };
    }
    return NextResponse.json({
      ok: true,
      interval: "*/3 * * * *",
      catalog,
      balance: balanceResult,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Bitrefill cron sync failed",
      },
      { status: 500 },
    );
  } finally {
    syncRunning = false;
  }
}
