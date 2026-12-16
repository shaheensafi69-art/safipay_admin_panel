import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { setCardFrozenState } from "@/lib/ktap/cards";
import type { AdminAccountPublic } from "@/lib/admin-auth";

// Track only cards that were active before the account restriction.
export async function syncRestrictionCards(userId: string, frozen: boolean, admin: AdminAccountPublic) {
  const db = getSupabaseAdmin();
  if (frozen) {
    const { data: virtualCards, error: virtualError } = await db
      .from("virtual_cards").select("id,status").eq("user_id", userId);
    if (virtualError) return false;
    for (const card of virtualCards || []) {
      if (String(card.status).toUpperCase() !== "ACTIVE") continue;
      const saved = await db.from("account_restriction_card_locks").upsert(
        { user_id: userId, card_id: card.id }, { onConflict: "user_id,card_id" }
      );
      if (saved.error) return false;
    }
  }
  const { data: locks, error } = await db.from("account_restriction_card_locks").select("card_id").eq("user_id", userId);
  if (error) return false;
  let complete = true;
  for (const lock of locks || []) {
    try {
      const result = await setCardFrozenState(lock.card_id, frozen, { type: "ADMIN", admin });
      if (result.frozen !== frozen) { complete = false; continue; }
      if (!frozen) {
        const removed = await db.from("account_restriction_card_locks").delete()
          .eq("user_id", userId).eq("card_id", lock.card_id);
        if (removed.error) complete = false;
      }
    } catch { complete = false; }
  }
  return complete;
}
