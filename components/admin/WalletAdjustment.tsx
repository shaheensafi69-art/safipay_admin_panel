"use client";
import { useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, SlidersHorizontal, ShieldCheck } from "lucide-react";

export function WalletAdjustment({userId,walletId,onDone}:{userId:string;walletId:string;onDone:()=>void}) {
 const [open,setOpen]=useState(false), [direction,setDirection]=useState("CREDIT");
 const [amount,setAmount]=useState(""), [reason,setReason]=useState("");
 const [busy,setBusy]=useState(false), [error,setError]=useState("");
 const key=useRef<string|null>(null);
 async function submit() {
  if(busy) return;
  if(!/^\d{1,5}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0||Number(amount)>10000||reason.trim().length<5){
   setError("Enter $0.01–$10,000 and a reason of at least 5 characters.");return;
  }
  if(!window.confirm(`Confirm ${direction} of $${amount} USD to this customer's wallet? Reason: ${reason}`)) return;
  key.current ??= crypto.randomUUID();
  setBusy(true);setError("");
  try {
   const r=await fetch(`/api/admin/users/${userId}/adjustment`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({walletId,direction,amount,reason,key:key.current})});
   const data=await r.json();
   if(!r.ok) throw new Error(data.error||"Adjustment failed");
   key.current=null;setOpen(false);setAmount("");setReason("");onDone();
  } catch(e){setError(e instanceof Error?e.message:"Adjustment failed. Retry with the same details.");}
  finally{setBusy(false);}
 }
 function edit(){if(key.current){setError("Retry the same request to resolve its status before changing details.");return false;}return true;}
 return <div className="wallet-adjustment mt-4">
  {!open ? <button className="wa-trigger" onClick={()=>setOpen(true)}><SlidersHorizontal size={16}/> Adjust balance</button> :
  <div className="wa-form">
   <div className="wa-heading"><span className="wa-icon"><SlidersHorizontal size={19}/></span><div><h4>Adjust balance</h4><p>Correct this USD wallet balance</p></div></div>
   <div className="wa-direction">
    <button type="button" disabled={busy||!!key.current} aria-pressed={direction==="CREDIT"} onClick={()=>setDirection("CREDIT")}><ArrowDownLeft size={16}/> Increase</button>
    <button type="button" disabled={busy||!!key.current} aria-pressed={direction==="DEBIT"} onClick={()=>setDirection("DEBIT")}><ArrowUpRight size={16}/> Decrease</button>
   </div>

   <label className="wa-label">Amount in USD</label>
   <input aria-label="Amount USD" placeholder="Amount USD" value={amount} disabled={busy||!!key.current} onChange={e=>{if(edit())setAmount(e.target.value)}} className="wa-input"/>
   <label className="wa-label">Reason</label>
   <textarea aria-label="Reason" placeholder="Reason and reference" maxLength={500} value={reason} disabled={busy||!!key.current} onChange={e=>{if(edit())setReason(e.target.value)}} className="wa-input"/>
   {error&&<p role="alert" className="text-red-700">{error}</p>}
   <button disabled={busy} onClick={submit} className="wa-submit">{busy?"Saving…":"Confirm adjustment"}</button>
   <p className="wa-note"><ShieldCheck size={14}/> Recorded in the financial audit history</p>
   {!key.current&&<button onClick={()=>setOpen(false)} className="wa-cancel">Cancel</button>}
  </div>}
 </div>;
}
