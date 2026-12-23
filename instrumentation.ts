export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.BITREFILL_AUTO_SYNC_3M === "false") return;

  const globalRef = globalThis as unknown as {
    __safipayBitrefillCronStarted?: boolean;
    __safipayBitrefillSyncRunning?: boolean;
  };
  if (globalRef.__safipayBitrefillCronStarted) return;
  globalRef.__safipayBitrefillCronStarted = true;

  const THREE_MINUTES_MS = 3 * 60 * 1000;
  setInterval(async () => {
    if (globalRef.__safipayBitrefillSyncRunning) return;
    globalRef.__safipayBitrefillSyncRunning = true;
    try {
      const { syncBitrefillCatalog } = await import(
        "@/lib/digital-commerce/catalog/sync"
      );
      await syncBitrefillCatalog("auto-cron-3m", 250, 0);
    } catch (err) {
      console.error("[Bitrefill 3m Sync]", err);
    } finally {
      globalRef.__safipayBitrefillSyncRunning = false;
    }
  }, THREE_MINUTES_MS);
}
