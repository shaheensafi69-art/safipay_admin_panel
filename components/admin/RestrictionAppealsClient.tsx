"use client";
import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, FileText, RefreshCw, X } from "lucide-react";

type Appeal = {
  id: string; user_id: string; explanation: string; status: string; created_at: string;
  review_note: string | null; evidenceUrl: string | null; object_key: string | null;
  customer: { full_name?: string; safi_tag?: string; blacklist_reason?: string; restriction_instructions?: string } | null;
};

export function RestrictionAppealsClient() {
  const [status, setStatus] = useState("PENDING");
  const [items, setItems] = useState<Appeal[]>([]);
  const [selected, setSelected] = useState<Appeal | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    const res = await fetch("/api/admin/restriction-appeals?status=" + status, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Unable to load appeals");
    setItems(data.items);
  }, [status]);
  useEffect(() => {
    let active = true;
    fetch("/api/admin/restriction-appeals?status=" + status, { cache: "no-store" })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Unable to load appeals");
        if (active) setItems(data.items);
      }).catch(e => { if (active) setMessage(e.message); });
    return () => { active = false; };
  }, [status]);
  async function decide(decision: string) {
    if (!selected || !note.trim()) return;
    if (decision === "APPROVED" && !window.confirm("Approve this appeal and restore account access?")) return;
    setBusy(true); setMessage("");
    try {
      const res = await fetch("/api/admin/restriction-appeals", { method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selected.id, status: decision, note }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Review failed");
      setSelected(null); setNote(""); setMessage(data.warning || "Decision saved.");
      await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Review failed"); }
    finally { setBusy(false); }
  }
  return <section className="space-y-6 p-4 sm:p-8">
    <header className="rounded-3xl border border-[#f2ccc8] bg-gradient-to-br from-[#fff5f2] to-white p-6">
      <div className="mb-3 inline-flex rounded-2xl bg-[#fbe1dc] p-3 text-[#a4362c]"><ShieldAlert /></div>
      <h1 className="text-2xl font-extrabold text-[#592b26]">Account restriction appeals</h1>
      <p className="mt-1 text-sm text-[#76534c]">Review customer explanations and private evidence.</p>
    </header>
    <div className="flex flex-wrap items-center gap-3">
      {["PENDING","APPROVED","REJECTED","ALL"].map(s => <button key={s} onClick={() => { setMessage(""); setStatus(s); }}
        className={`rounded-xl px-4 py-2 text-sm font-bold ${status === s ? "bg-[#173c37] text-white" : "bg-white text-[#36534d]"}`}>{s}</button>)}
      <button onClick={() => void load().catch(e => setMessage(e.message))} className="rounded-xl bg-white p-2" aria-label="Refresh"><RefreshCw size={18}/></button>
    </div>
    {message && <p role="status" className="rounded-xl bg-[#e6f1ed] p-3 text-sm">{message}</p>}
    <div className="space-y-3">
      {!items.length && <p className="rounded-2xl bg-white p-6 text-sm text-[#5c706a]">No appeals in this view.</p>}
      {items.map(a => <button key={a.id} onClick={() => { setSelected(a); setNote(""); }}
        className="flex w-full items-center justify-between gap-4 rounded-2xl border border-[#eadbd7] bg-white p-5 text-left">
        <span><strong className="block text-[#173c37]">{a.customer?.full_name || a.user_id}</strong>
          <span className="text-sm text-[#5c706a]">{new Date(a.created_at).toLocaleString()}</span></span>
        <span className="rounded-full bg-[#fbe7e2] px-3 py-1 text-xs font-bold text-[#a4362c]">{a.status}</span>
      </button>)}
    </div>
    {selected && <div className="fixed inset-0 z-50 flex justify-end bg-[#173c37]/35">
      <aside className="h-full w-full max-w-xl overflow-y-auto bg-[#f7f9f8] p-6 shadow-2xl">
        {message && <p role="status" className="mb-3 rounded-xl bg-[#fdecec] p-3 text-sm text-[#a4362c]">{message}</p>}
        <div className="flex items-start justify-between"><h2 className="text-xl font-extrabold">Appeal review</h2>
          <button onClick={() => setSelected(null)} aria-label="Close"><X/></button></div>
        <div className="mt-5 space-y-4 rounded-2xl bg-white p-5">
          <h3 className="font-bold">{selected.customer?.full_name || selected.user_id}</h3>
          <p className="text-sm"><b>Restriction reason</b><br/>{selected.customer?.blacklist_reason || "—"}</p>
          <p className="whitespace-pre-wrap text-sm"><b>Customer explanation</b><br/>{selected.explanation}</p>
          {selected.evidenceUrl && <a className="inline-flex gap-2 text-sm font-bold text-[#278b78]" href={selected.evidenceUrl} target="_blank" rel="noreferrer"><FileText size={16}/> Open private evidence</a>}
          {selected.object_key && !selected.evidenceUrl && <p>Evidence link unavailable. Refresh to retry.</p>}
          {selected.review_note && <p className="text-sm">Decision response · {selected.review_note}</p>}
        </div>
        {selected.status === "PENDING" && <div className="mt-5 space-y-3">
          <label className="block text-sm font-bold">Response to customer
            <textarea maxLength={2000} value={note} onChange={e => setNote(e.target.value)}
              className="mt-2 w-full rounded-xl border bg-white p-3" rows={4}/></label>
          <div className="flex gap-3">
            <button disabled={busy || !note.trim()} onClick={() => void decide("REJECTED")} className="rounded-xl bg-[#fbe1dc] px-4 py-2 font-bold text-[#a4362c] disabled:opacity-50">Reject</button>
            <button disabled={busy || !note.trim()} onClick={() => void decide("APPROVED")} className="rounded-xl bg-[#173c37] px-4 py-2 font-bold text-white disabled:opacity-50">Approve & restore</button>
          </div>
        </div>}
      </aside>
    </div>}
  </section>;
}
