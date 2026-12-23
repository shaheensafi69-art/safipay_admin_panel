export function quote(gross: number, cap: number) {
  if (
    !Number.isSafeInteger(cap) ||
    cap < 1000 ||
    cap > 99999999 ||
    !Number.isSafeInteger(gross) ||
    gross < 1000 ||
    gross > cap
  )
    throw Error("Invalid amount");
  const total = Math.floor((gross * 6 + 50) / 100);
  const processing = Math.floor((gross * 3 + 50) / 100);
  return {
    gross,
    processing,
    commission: total - processing,
    net: gross - total,
  };
}

type Order = {
  id: string;
  customer_id: string;
  intent: string;
  gross: number;
  live: boolean;
  net: number;
};
type Payment = {
  id: string;
  amount: number;
  amount_received: number;
  currency: string;
  status: string;
  customer: unknown;
  livemode: boolean;
  metadata: Record<string, string>;
};
export function matches(o: Order, p: Payment) {
  return (
    p.status === "succeeded" &&
    p.id === o.intent &&
    p.metadata.safi_order === o.id &&
    p.customer === o.customer_id &&
    p.livemode === o.live &&
    p.amount === o.gross &&
    p.amount_received === o.gross &&
    p.currency === "usd" &&
    quote(o.gross, 99999999).net === o.net
  );
}
export function confirmed(
  card: string,
  net: number,
  r: { card_id: string; credited_usd: number },
) {
  return (
    r.card_id === card &&
    Number.isFinite(r.credited_usd) &&
    r.credited_usd === net / 100
  );
}
