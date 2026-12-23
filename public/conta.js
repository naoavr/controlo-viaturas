'use strict';
{
const $=i=>document.getElementById(i),call=async(m,p,b)=>{let r;try{r=await fetch('/api/'+p,{method:m,headers:{'content-type':'application/json','x-frota':'1'},body:b?JSON.stringify(b):undefined})}catch{throw Error('Sem ligação ao servidor.')}const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(j.erro||'Ocorreu um erro. Tente de novo.'),{status:r.status});return j};
const on=(id,f)=>$(id)?.addEventListener('submit',async e=>{e.preventDefault();const p=e.target.querySelector('.err'),b=e.target.querySelector('.go');p.textContent='';b.disabled=true;try{await f()}catch(x){p.textContent=x.message}b.disabled=false});
const novaForm=()=>{$('login').hidden=true;$('muda').hidden=false};
on('login',async()=>{const u=await call('POST','entrar',{login:$('user').value,password:$('pass').value});if(!u.must)return location.replace('/');$('atual').value=$('pass').value;document.querySelector('.at').hidden=true;novaForm();$('nova').focus()});
on('muda',async()=>{if($('nova').value!==$('rep').value)throw Error('As duas palavras-passe não são iguais.');await call('POST','password',{atual:$('atual').value,nova:$('nova').value});location.replace('/')});
if($('login'))call('GET','eu').then(u=>u.must?novaForm():location.replace('/')).catch(()=>{});
else{
 $('sair').onclick=async()=>{await call('POST','sair').catch(()=>{});location.replace('/entrar')};
 let me;const err=e=>$('uerr').textContent=e.message;
 const temp=(n,p)=>{const t=$('temp');t.replaceChildren(`Palavra-passe temporária de ${n}: `,Object.assign(document.createElement('b'),{textContent:p}),Object.assign(document.createElement('small'),{textContent:'Entregue-a em privado. Só aparece agora e terá de ser mudada na primeira entrada.'}));t.hidden=false;t.scrollIntoView({block:'center'})};
 const btn=(t,f)=>{const b=document.createElement('button');b.type='button';b.textContent=t;b.onclick=async()=>{$('uerr').textContent='';b.disabled=true;try{await f()}catch(e){err(e)}b.disabled=false};return b};
 const list=async()=>{const us=await call('GET','utilizadores');$('users').replaceChildren(...us.map(u=>{const li=document.createElement('li'),d=document.createElement('div');d.append(Object.assign(document.createElement('strong'),{textContent:u.name}),Object.assign(document.createElement('small'),{textContent:`${u.login}, ${u.role}${u.active?'':', desativado'}`}));li.append(d);
  if(u.id!==me.id)li.append(btn('Nova palavra-passe',async()=>{temp(u.name,(await call('POST',`utilizadores/${u.id}/password`)).password)}),btn(u.role==='gestor'?'Tornar condutor':'Tornar gestor',async()=>{await call('PUT','utilizadores/'+u.id,{role:u.role==='gestor'?'condutor':'gestor',active:u.active});await list()}),btn(u.active?'Desativar':'Reativar',async()=>{await call('PUT','utilizadores/'+u.id,{role:u.role,active:!u.active});await list()}));return li}))};
 on('novo',async()=>{const n=$('nname').value;const r=await call('POST','utilizadores',{name:n,login:$('nlogin').value,role:$('nrole').value});$('novo').reset();temp(n,r.password);await list()});
 /* histórico: 50 de cada vez */
 let hid=0;const el=(t,x)=>Object.assign(document.createElement(t),{textContent:x}),quando=s=>`${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)} ${s.slice(11,16)}`;
 $('hmais').onclick=async()=>{const b=$('hmais');b.disabled=true;$('herr').textContent='';try{const l=await call('GET','historico?antes='+hid);
  for(const a of l){const li=document.createElement('li'),d=document.createElement('div');d.append(el('strong',a.action[0].toUpperCase()+a.action.slice(1)+(a.item?`: ${a.item}`:'')),el('small',`${quando(a.at)}, por ${a.user}`));if(a.antes)d.append(el('small','Antes: '+a.antes));if(a.atual)d.append(el('small','Valor atual: '+a.atual));li.append(d);$('hist').append(li);hid=a.id}
  b.textContent='Mostrar mais';b.hidden=l.length<50;if(!hid)$('herr').textContent='Ainda não há alterações.'}catch(e){$('herr').textContent=e.message}b.disabled=false};
 call('GET','eu').then(u=>{me=u;$('quem').textContent=`Sessão iniciada como ${u.name} (${u.role}).`;if(u.role==='gestor'){$('gest').hidden=false;list().catch(err)}}).catch(e=>{if(e.status===401)location.replace('/entrar')});
}
}
