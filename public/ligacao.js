'use strict';
// Liga a aplicação ao servidor: lê o estado, envia alterações e atualiza a cada 15 segundos.
{
let rev='',state=null;const subs=[];
const call=async(m,p,b)=>{let r;try{r=await fetch('/api/'+p,{method:m,headers:m==='GET'?{}:{'content-type':'application/json','x-frota':'1'},body:b?JSON.stringify(b):undefined})}catch{throw Error('Sem ligação ao servidor. O registo não foi guardado.')}
 if(r.status===204)return null;const j=await r.json().catch(()=>({}));if(r.status===401)location.href='/entrar';if(!r.ok)throw Error(j.erro||'Não foi possível guardar. Tente de novo.');return j};
const doc=(id,d)=>({id,exists:true,data:()=>d});
const snap=c=>{let docs;if(c==='vehicles')docs=state.vehicles.map(({id,...d})=>doc(id,d));else{const g={};for(const l of state.logs)(g[l.v]??={v:l.v,items:{}}).items[l.id]=l.e;docs=Object.entries(g).map(([v,d])=>doc(v+'_s',d))}return{docs,empty:!docs.length,metadata:{fromCache:false}}};
const load=async()=>{const d=await call('GET','dados?rev='+rev);if(d&&d.rev!==rev){rev=d.rev;state=d;window.EU=d.me;for(const[c,f]of subs)f(snap(c))}};
let off=false;const poll=async()=>{if(document.hidden)return;try{await load();if(off){off=false;banner('')}}catch{off=true;banner('Sem ligação. Os dados podem estar desatualizados.')}};
const banner=t=>{const m=document.getElementById('msg');m.textContent=t;m.hidden=!t};
const after=async p=>{await p;await load().catch(()=>{})};
const db={doc:p=>{const[c,k]=p.split('/');return c==='vehicles'?{set:d=>after(call('PUT','viaturas/'+k,d)),delete:()=>after(call('DELETE','viaturas/'+k))}
 :{get:async()=>({exists:true}),delete:async()=>{},update:async d=>{const v=k.slice(0,k.lastIndexOf('_'));for(const[id,e]of Object.entries(d.items)){const old=state.logs.find(l=>l.id===id)?.e;await after(e?call('PUT','registos/'+id,{v,e:{...old,...e}}):call('DELETE','registos/'+id))}}}},
 collection:c=>({onSnapshot:f=>{subs.push([c,f]);if(state)setTimeout(()=>f(snap(c)))}})};
const downloads={save:async({filename,data})=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'text/csv'}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),9000)}};
window.claude={use:async n=>{if(n==='downloads')return downloads;if(!state)await load();return db}};
setInterval(poll,15000);document.addEventListener('visibilitychange',poll);addEventListener('online',poll);
if('serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
}
