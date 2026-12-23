export const paymentPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SafiPay · Secure Checkout</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#102c28;background:radial-gradient(ellipse at top,#d4efe7,transparent 58%),#f4f8f6;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{width:min(100%,520px);padding:24px 16px 48px;margin:auto}
header{display:flex;align-items:center;gap:10px;font-weight:800;font-size:22px;margin:6px 0 22px}
header b{background:linear-gradient(135deg,#103c36,#147967);color:#fff;border-radius:13px;width:40px;height:40px;display:grid;place-items:center;font-size:18px;box-shadow:0 6px 16px #103c3626}
header small{margin-left:auto;font-size:12px;color:#117964;background:#e3f4ef;padding:5px 10px;border-radius:999px;font-weight:700}
section{padding:clamp(18px,5vw,28px);background:white;box-shadow:0 16px 48px #14372a12;border-radius:26px;border:1px solid #e4efec}
h1{font-size:24px;letter-spacing:-0.6px;margin:0 0 16px;font-weight:800}
aside{background:linear-gradient(135deg,#0d332d,#147967);color:white;padding:20px;border-radius:20px;margin-bottom:20px;box-shadow:0 10px 26px #103c3626}
#destLabel{font-size:12.5px;opacity:.88;font-weight:600}
strong{font-size:34px;display:block;letter-spacing:-1px;margin:4px 0 10px}
aside p{display:flex;justify-content:space-between;font-size:13.5px;margin:6px 0;opacity:.94}
hr{border:0;border-top:1px solid #ffffff33;margin:12px 0}
#msg{color:#345c55;margin:10px 0 14px;font-size:14px;font-weight:600;overflow-wrap:anywhere}
#express{margin-bottom:14px}
.divider{display:flex;align-items:center;gap:10px;margin:14px 0;color:#6c8881;font-size:11.5px;font-weight:700;letter-spacing:.6px;text-transform:uppercase}
.divider::before,.divider::after{content:"";flex:1;height:1px;background:#e0ece9}
button#payBtn{width:100%;padding:16px;margin-top:18px;border:0;border-radius:16px;background:linear-gradient(135deg,#103c36,#147967);color:white;font:inherit;font-weight:800;font-size:15.5px;cursor:pointer;box-shadow:0 8px 20px #11796433;transition:transform .12s,opacity .15s}
button#payBtn:active{transform:scale(.99)}
button#payBtn:disabled{opacity:.55;cursor:not-allowed}
.badges{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:16px}
.badge{font-size:11px;font-weight:700;color:#2c564e;background:#eef6f4;border:1px solid #d7eae5;padding:5px 10px;border-radius:999px}
footer{font-size:12.5px;color:#57746d;text-align:center;padding:18px}
</style></head>
<body><main><header><b>S</b>SafiPay <small>256-bit SSL</small></header><section><h1>Add money</h1>
<aside hidden><div id="destLabel">Amount added to your card</div><strong></strong><hr><p>You pay <span></span></p><p>Processing allocation · 3% <span></span></p><p>SafiPay · 3% <span></span></p></aside>
<div id="msg" role="status">Preparing your secure payment…</div>
<div id="express" hidden></div>
<div id="orDiv" class="divider" hidden>Or pay with card</div>
<div id="methods"></div>
<button id="payBtn" hidden></button>
<div class="badges"><span class="badge">Apple Pay</span><span class="badge">Google Pay</span><span class="badge">Visa &amp; Mastercard</span></div>
</section>
<footer>Return to the SafiPay app after payment.</footer></main>
<script>
const ticket=location.hash.slice(1);history.replaceState(null,'',location.pathname);
const msg=document.querySelector('#msg'),pay=document.querySelector('#payBtn'),expEl=document.querySelector('#express'),orDiv=document.querySelector('#orDiv');
const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const load=src=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=reject;document.head.append(s)});
async function api(status=false){
 if(!/^[a-f0-9]{64}$/.test(ticket))throw Error();
 const res=await fetch(location.pathname,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,status})});
 if(!res.ok)throw Error();return res.json()
}
async function receipt(){
 pay.hidden=true;expEl.hidden=true;orDiv.hidden=true;document.querySelector('#methods').hidden=true;
 msg.textContent='Checking payment and settlement. Do not pay again.';
 for(let i=0;i<20;i++){
 const {state}=await api(true);
 const text={credited:window._isCrypto?'Payment received. Your Tatum Crypto Vault has been credited.':'Payment received. Your card has been funded.',test_paid:'Test payment confirmed. No money moved.',review:'Payment under review. Contact support before trying again.',cancelled:'Payment failed or cancelled. Recorded in your transactions.'}[state];
 if(text){msg.textContent=text;return}
 await new Promise(r=>setTimeout(r,2000))
 }
 msg.textContent='Still processing. Check your activity in SafiPay before paying again.'
}
function unavailable(){msg.textContent='Unable to confirm status. Check activity in SafiPay before trying again.'}
async function start(){
 const d=await api();
 window._isCrypto=Boolean(d.crypto);
 if(!['requires_payment_method','requires_action','requires_confirmation'].includes(d.state))return receipt();
 await load('https://js.stripe.com/v3/');
 if(d.crypto){
  document.querySelector('h1').textContent='Buy '+(d.asset||'USDC')+' · Tatum Vault';
  document.querySelector('#destLabel').textContent='Credited to your Tatum '+(d.asset||'USDC')+' Vault';
 }
 document.querySelector('aside').hidden=false;document.querySelector('strong').textContent=usd(d.net);
 document.querySelectorAll('aside p span').forEach((el,i)=>el.textContent=usd([d.gross,d.processing,d.commission][i]));
 const stripe=Stripe(d.pk),elements=stripe.elements({clientSecret:d.secret,appearance:{theme:'stripe',variables:{colorPrimary:'#117964',colorBackground:'#f7faf9',colorText:'#102c28',borderRadius:'14px',spacingUnit:'4px'}}});
 const express=elements.create('expressCheckout',{buttonHeight:48,buttonType:{applePay:'buy',googlePay:'buy'},buttonTheme:{applePay:'black',googlePay:'black'}});
 express.on('ready',({availablePaymentMethods})=>{
  if(availablePaymentMethods&&(availablePaymentMethods.applePay||availablePaymentMethods.googlePay)){
   expEl.hidden=false;orDiv.hidden=false;
  }
 });
 express.on('confirm',async()=>{
  const {error}=await stripe.confirmPayment({elements,confirmParams:{return_url:location.href},redirect:'if_required'});
  if(error){msg.textContent=error.message||'Wallet payment failed.';return}
  await receipt();
 });
 express.mount('#express');
 const payment=elements.create('payment',{layout:'tabs',wallets:{applePay:'never',googlePay:'never'}});
 payment.on('ready',()=>{msg.textContent='Choose Express Wallet or Card';pay.hidden=false});
 payment.on('loaderror',unavailable);payment.mount('#methods');
 pay.textContent='Pay '+usd(d.gross);
 pay.onclick=async()=>{pay.disabled=true;try{
 const {error}=await stripe.confirmPayment({elements,redirect:'if_required'});
 if(error){msg.textContent=error.message||'Check your payment details.';pay.disabled=false;return}
 await receipt()
 }catch{unavailable()}}
}
start().catch(unavailable)
</script></body></html>`;
