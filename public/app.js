'use strict';
{
const $=i=>document.getElementById(i),E=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const p2=n=>String(n).padStart(2,'0');
const now=()=>{const d=new Date;return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`};
const group=s=>s.replace(/\B(?=(\d{3})+$)/g,'\u00a0');
const N=(n,d=0)=>{const [a,b]=Math.abs(+n||0).toFixed(d).split('.');return (n<0?'−':'')+group(a)+(b?','+b:'')};
const KM=n=>N(n)+'\u00a0km',L=n=>N(n,n%1?2:0)+'\u00a0L',EUR=n=>N(n,2)+'\u00a0€';
const D=s=>s?`${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)}`+(s.length>10?' '+s.slice(11,16):''):'';
const int=s=>{s=String(s).replace(/[\s.]/g,'');return /^\d{1,7}$/.test(s)?+s:null};
const dec=s=>{s=String(s).replace(/[\s€]/g,'');if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');return /^\d+(\.\d+)?$/.test(s)?+s:null};
const nid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const plate=p=>`<span class="plate"><i>P</i><b>${E(p||'AA-00-AA')}</b></span>`;
const fmtPlate=s=>{s=s.toUpperCase().replace(/[^A-Z0-9]/g,'');return s.length===6?s.match(/../g).join('-'):s};

const TABS=[['km','Serviço','<path d="M4 18a9 9 0 1 1 16 0M12 14l4-5"/><circle cx="12" cy="14" r="1.5"/>'],
['fuel','Abastecer','<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M7 7h4v4H7zM14 12h2a2 2 0 0 1 2 2v3a1.5 1.5 0 0 0 3 0V9l-3-3"/>'],
['tyre','Pneus','<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>'],
['loan','Emprestar','<circle cx="8" cy="15" r="4.5"/><path d="M11.5 11.5 20 3M16 7l3 3"/>'],
['serv','Revisão','<path d="M14.5 6.5a4.5 4.5 0 0 0-6 6L3 18l3 3 5.500-5.500a4.500 4.500 0 0 0 6-6L14.500 12.500 11.500 9.500z"/>'],
['insp','Inspeção','<path d="M9 4H6a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3M9 3h6v3H9zM8.500 13.500l2.500 2.500 4.500-5"/>']];

let db=null,dl=null,vs=[],bk=new Map,sel='',tab='km',edit='',editV=false,per='m',booted=false,drafts={},limit=30,okV=false,okL=false,lastForm=null,undoFn=null,tt=0,warned='';

/* ---- dados derivados ---- */
const logs=v=>{const o=[];for(const [k,d] of bk)if(d.v===v)for(const [id,e] of Object.entries(d.items||{}))if(e)o.push({...e,id,k});return o.sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:(b.km||0)-(a.km||0))};
const readings=(v,ls,skip)=>{const r=[];for(const e of ls){if(e.id===skip)continue;if(e.km!=null)r.push([e.at,e.km]);if(e.backKm!=null)r.push([e.backAt,e.backKm])}return r};
const bounds=(v,ls,at,km,skip)=>{let lo=[null,v.km0];for(const e of ls){if(e.id===skip)continue;const x=e.t==='km'?[e.at,e.km]:e.t==='loan'&&e.backKm!=null?[e.backAt,e.backKm]:null;if(x&&(x[0]<at||x[0]===at&&(km==null||x[1]<km))&&x[1]>=lo[1])lo=x}return lo};
const trip=(v,ls,e)=>e.t==='km'?e.km-bounds(v,ls,e.at,e.km,e.id)[1]:e.t==='loan'&&e.backKm!=null?e.backKm-e.km:null;
const today=()=>now().slice(0,10);
const monthBefore=d=>{let [y,m,q]=d.split('-').map(Number);if(--m<1){m=12;y--}return `${y}-${p2(m)}-${p2(Math.min(q,new Date(y,m,0).getDate()))}`};
const info=v=>{const ls=logs(v.id),km=Math.max(v.km0,...readings(v,ls).map(r=>r[1])),s=ls.find(e=>e.t==='serv'),next=s?.next??v.revNext??null,loan=ls.find(e=>e.t==='loan'&&!e.backAt)||null,ins=ls.find(e=>e.t==='insp'),insp=ins?.nextD??v.inspNext??null,rest=next==null?null:next-km,warn=v.warn??100;
 return{ls,km,s,next,ins,insp,inspDue:!!insp&&today()>=monthBefore(insp),inspLate:!!insp&&today()>insp,rest,warn,loan,due:rest!=null&&rest<=warn,late:!!(loan?.due&&loan.due<now().slice(0,10))}};
const revTxt=i=>i.rest<0?`Revisão ultrapassada em ${KM(-i.rest)}`:i.rest===0?'Revisão atingida':`Revisão daqui a ${KM(i.rest)}`;
const inspTxt=i=>i.inspLate?`Inspeção fora de prazo desde ${D(i.insp)}`:`Inspeção até ${D(i.insp)}`;
const tags=i=>(i.inspDue?`<span class="tag ${i.inspLate?'r':'y'}">${inspTxt(i)}</span>`:'')+(i.due?`<span class="tag ${i.rest<=0?'r':'y'}">${revTxt(i)}</span>`:'')+(i.loan?`<span class="tag ${i.late?'r':'b'}">Emprestada a ${E(i.loan.who)}${i.late?', devolução em atraso':''}</span>`:'');
const boss=()=>!window.EU||window.EU.role==='gestor';
const cur=()=>vs.find(v=>v.id===sel);

/* ---- desenho ---- */
const put=(el,h)=>{if(el._h!==h){el._h=h;el.innerHTML=h}};
function draw(){
 if(!okV||!okL)return;
 if(!booted){booted=true;if(!sel&&boss())sel='painel'}
 if(sel==='painel'&&!boss())sel='';
 const dash=sel==='painel'&&vs.length>0;$('main').hidden=dash;$('dash').hidden=!dash;$('nav').hidden=!boss()||!vs.length;$('ndash').setAttribute('aria-pressed',dash);$('nlist').setAttribute('aria-pressed',!dash);
 $("new").hidden=!db||!vs.length||!boss();$('csv').hidden=!dl||!vs.length;
 const inf=new Map(vs.map(v=>[v.id,info(v)])),nl=[...inf.values()].filter(i=>i.loan).length;
 $('sum').textContent=vs.length?`${vs.length} ${vs.length===1?'viatura':'viaturas'}${nl?`, ${nl} ${nl===1?'emprestada':'emprestadas'}`:''}`:'Sem viaturas registadas';
 const al=vs.filter(v=>(i=>i.due||i.late||i.inspDue)(inf.get(v.id)));
 $('alerts').hidden=!al.length||dash;
 put($('alerts').firstElementChild,al.map(v=>{const i=inf.get(v.id);return `<button data-a="pick" data-id="${E(v.id)}">${plate(v.plate)}<span>${[i.due&&revTxt(i),i.inspDue&&inspTxt(i),i.late&&'Devolução em atraso'].filter(Boolean).join('. ')}</span></button>`}).join(''));
 if(dash)return panel(inf,al);
 const q=$('q').value.toUpperCase().replace(/[^\p{L}\p{N}]/gu,'');
 const fl=vs.filter(v=>(v.plate+v.name).toUpperCase().replace(/[^\p{L}\p{N}]/gu,'').includes(q));
 $('q').hidden=vs.length<2;
 put($('cards'),fl.map(v=>{const i=inf.get(v.id);return `<li><button data-a="pick" data-id="${E(v.id)}" aria-current="${v.id===sel}">${plate(v.plate)}<span><strong>${E(v.name)}</strong>${KM(i.km)}</span><span class="tags">${tags(i)}</span></button></li>`}).join('')||`<li class="none">${vs.length?'Nenhuma viatura corresponde à procura.':'As viaturas aparecem aqui.'}</li>`);
 const v=cur(),add=boss()&&(sel==='nova'||!vs.length);
 $('main').classList.toggle('open',!!v||add);$('back').hidden=!vs.length;
 const full=v&&!editV&&!add;
 $('tabs').hidden=!full;$('hist').hidden=!full;$('head').hidden=!v||add;
 if(!full)put($('stats'),'');
 if(add)return form(null,null,'add');
 if(!v){put($('form'),`<p class="none">${vs.length?'Escolha uma viatura na lista para fazer um registo.':'Ainda não há viaturas. Peça ao gestor para as adicionar.'}</p>`);lastForm=null;return}
 const i=inf.get(v.id);
 const base=i.s?i.s.km:v.km0,pct=i.next==null?0:Math.max(0,Math.min(100,(i.km-base)/Math.max(1,i.next-base)*100));
 put($('head'),`<div class="sign"><div class="top">${plate(v.plate)}<h2>${E(v.name)}</h2>${boss()?'<button data-a="editv">Editar</button>':''}</div><p class="odo">${N(i.km)} <small>km</small></p>${i.next==null?`<p>Sem próxima revisão definida. ${boss()?'Indique-a em Editar.':''}</p>`:`<div class="bar ${i.due?'y':''}"><i style="width:${pct}%"></i></div><p>Próxima revisão aos ${KM(i.next)}${i.rest>i.warn?`, faltam ${KM(i.rest)}`:''}</p>`}<p>${i.insp?`Próxima inspeção até ${D(i.insp)}`:'Sem data de inspeção.'+(boss()?' Indique-a em Editar.':'')}</p>${tags(i)?`<p style="margin-top:12px">${tags(i)}</p>`:''}${v.galp||v.luso?`<dl class="cards">${[['Cartão Galp Frota',v.galp],['Cartão Lusoponte',v.luso]].filter(x=>x[1]).map(([a,b])=>`<div><dt>${a}</dt><dd>${E(b)}</dd></div>`).join('')}</dl>`:''}</div>`);
 put($('tabs'),TABS.map(([k,l,s])=>`<button data-a="tab" data-id="${k}" aria-pressed="${k===tab}"><svg viewBox="0 0 24 24" aria-hidden="true">${s}</svg>${k==='loan'&&i.loan?'Devolver':l}</button>`).join(''));
 form(v,i,editV?'veh':'rec');
 if(full){stats(v,i);hist(v,i)}
}
const F=(id,l,o={})=>`<label for="f-${id}" class="${o.big?'big':''}"><span>${l}${o.opt?' <small>(opcional)</small>':''}</span><input id="f-${id}" type="${o.type||'text'}" ${o.mode?`inputmode="${o.mode}"`:''} maxlength="${o.max||120}" autocomplete="off" value="${E(o.val??'')}" placeholder="${E(o.ph||'')}" ${o.list?`list="${o.list}"`:''}></label>`;
const DT=(id,l,d,t)=>`<fieldset><legend>${l}</legend><div class="dt"><input id="f-${id}D" type="date" aria-label="${l}: data" value="${d}"><input id="f-${id}T" type="time" aria-label="${l}: hora" value="${t}"></div></fieldset>`;
const dur=(a,b)=>{const m=Math.round((new Date(b.slice(0,16))-new Date(a.slice(0,16)))/6e4),h=Math.floor(m/60);return h?`${N(h)}\u00a0h${m%60?`\u00a0${m%60}\u00a0min`:''}`:`${m}\u00a0min`};
const span=e=>e.start?`${D(e.start)} ${e.start.slice(0,10)===e.at.slice(0,10)?`às ${e.at.slice(11,16)}`:`até ${D(e.at)}`} (${dur(e.start,e.at)})`:D(e.at);
/* data e hora de um par de campos; vazio ou igual ao minuto atual = agora */
const pair=(id,old)=>{const n=now(),x=($('f-'+id+'D').value||n.slice(0,10))+'T'+($('f-'+id+'T').value||n.slice(11,16));return old&&old.slice(0,16)===x?old:x===n.slice(0,16)?n:x+':00'};
/* enquanto não forem alterados, os campos acompanham o relógio */
const clock=()=>{if(!$('f-endT')||edit)return;const n=now(),d=drafts[fkey()]||{};for(const [id,v] of [['f-startD',n.slice(0,10)],['f-endD',n.slice(0,10)],['f-endT',n.slice(11,16)]]){const f=$(id);if(!d[id]&&document.activeElement!==f&&f.value!==v)f.value=v}};
const more=(e,cost,extra='',noAt)=>`<details ${e?'open':''}><summary>Mais detalhes</summary><div class="row">${extra}${noAt?'':F('at','Data e hora <small>(vazio: agora)</small>',{type:'datetime-local',val:e?.at?.slice(0,16)})}${cost?F('cost','Custo em €',{opt:1,mode:'decimal',val:e?.cost!=null?String(e.cost).replace('.',','):''}):''}${F('note','Notas',{opt:1,val:e?.note,max:400})}</div></details>`;
const fkey=()=>[sel,editV?'v':tab,edit].join('|');
function form(v,i,mode){
 const e=edit&&i?i.ls.find(x=>x.id===edit):null;
 const key=[mode,fkey(),i?.loan?.id].join('|');if(key===lastForm)return;lastForm=key;warned='';
 const names=[...new Set(vs.flatMap(x=>logs(x.id)).map(x=>x.who).filter(Boolean))].slice(0,60);
 const list=`<datalist id="names">${names.map(n=>`<option value="${E(n)}">`).join('')}</datalist>`;
 let h='',btn='Guardar';const k=x=>x!=null?String(x):'';
 $('form').className=mode==='rec'?'':'solo';
 if(mode!=='rec'){const a=mode==='add';btn=a?'Adicionar viatura':'Guardar alterações';
  h=`<h2>${a?(vs.length?'Nova viatura':'Registe a primeira viatura'):'Editar viatura'}</h2><span class="plate pv" aria-hidden="true"><i>P</i><b id="pv">${E(v?.plate||'AA-00-AA')}</b></span>
  <div class="row">${F('plate','Matrícula',{val:v?.plate,max:12})}${F('name','Marca e modelo',{val:v?.name,ph:'ex.: Renault Kangoo'})}</div>
  <div class="row">${F('km0',a?'Quilómetros atuais':'Quilómetros iniciais',{mode:'numeric',val:k(v?.km0)})}${F('next','Próxima revisão aos (km)',{mode:'numeric',opt:1,val:k(i?.next)})}</div>
  <div class="row">${F('int','Intervalo entre revisões (km)',{mode:'numeric',opt:1,val:k(v?.int)})}${F('warn','Avisar quantos km antes',{mode:'numeric',val:k(v?.warn??100)})}</div>
  <div class="row">${F('inspNext','Próxima inspeção até',{type:'date',opt:1,val:i?.insp})}</div>
  <div class="row">${F('galp','Cartão Galp Frota associado',{opt:1,val:v?.galp,max:40,ph:'Número do cartão'})}${F('luso','Cartão Lusoponte associado',{opt:1,val:v?.luso,max:40,ph:'Número do cartão'})}</div><p class="hint">Não guarde aqui os PIN dos cartões: todos os condutores veem estes campos.</p>`;
 }else if(tab==='km'){
  h=i.loan&&!e?`<p>Esta viatura está emprestada a <b>${E(i.loan.who)}</b> desde ${D(i.loan.at)}. Registe primeiro a devolução.</p><div class="acts"><button type="button" class="go" data-a="tab" data-id="loan">Registar devolução</button></div>`
  :`<div class="row">${DT('start','Início do serviço',(e?e.start||e.at:now()).slice(0,10),e?.start?.slice(11,16)||'')}${DT('end','Fim do serviço',(e?.at||now()).slice(0,10),(e?.at||now()).slice(11,16))}</div>`+F('km','Quilómetros no fim do serviço',{big:1,mode:'numeric',val:k(e?.km),ph:N(i.km)})+`<p class="live" id="live" aria-live="polite"></p>`+more(e,0,F('who','Condutor',{opt:1,val:e?.who,list:'names'}),1);
  btn='Guardar serviço'}
 else if(tab==='fuel'){btn='Guardar abastecimento';
  h=`<div class="row">${F('l','Litros',{big:1,mode:'decimal',val:e?String(e.l).replace('.',','):'',ph:'0,00'})}${F('km','Quilómetros',{big:1,opt:1,mode:'numeric',val:k(e?.km),ph:N(i.km)})}</div><label class="chk" for="f-full"><input type="checkbox" id="f-full" ${!e||e.full?'checked':''}>Depósito atestado <small>(usado no cálculo do consumo)</small></label>`+more(e,1,F('who','Condutor',{opt:1,val:e?.who,list:'names'}))}
 else if(tab==='tyre'){btn='Guardar mudança de pneus';const ps=['Os quatro','Dianteiros','Traseiros','Dianteiro esquerdo','Dianteiro direito','Traseiro esquerdo','Traseiro direito'];
  h=`<div class="row"><label for="f-pos">Pneus mudados<select id="f-pos">${ps.map(p=>`<option ${e?.pos===p?'selected':''}>${p}</option>`).join('')}</select></label>${F('km','Quilómetros',{mode:'numeric',val:k(e?.km??i.km)})}${F('spec','Marca e medida',{opt:1,val:e?.spec,ph:'ex.: 195/65 R15'})}</div>`+more(e,1)}
 else if(tab==='loan'){const o=e||i.loan,ret=!e&&i.loan;
  if(ret){btn='Registar devolução';h=`<p>Emprestada a <b>${E(o.who)}</b>${o.tel?` (${E(o.tel)})`:''} desde ${D(o.at)}, com ${KM(o.km)}.${o.due?` Devolução prevista: ${D(o.due)}.`:''}</p>`+F('back','Quilómetros na devolução',{big:1,mode:'numeric',ph:N(i.km)})+`<p class="live" id="live" aria-live="polite"></p><details><summary>Mais detalhes</summary><div class="row">${F('backAt','Data e hora da devolução <small>(vazio: agora)</small>',{type:'datetime-local'})}${F('note','Notas',{opt:1,val:o.note,max:400})}</div></details>`}
  else{btn=e?'Guardar empréstimo':'Registar empréstimo';h=`<div class="row">${F('who','Emprestada a',{val:e?.who,list:'names'})}${F('tel','Contacto',{opt:1,type:'tel',val:e?.tel,max:40})}</div><div class="row">${F('km','Quilómetros à saída',{mode:'numeric',val:k(e?.km??i.km)})}${F('due','Devolução prevista',{opt:1,type:'date',val:e?.due})}</div>${e?.backAt?`<div class="row">${F('back','Quilómetros na devolução',{mode:'numeric',val:k(e.backKm)})}${F('backAt','Data e hora da devolução',{type:'datetime-local',val:e.backAt.slice(0,16)})}</div>`:''}`+more(e,0)}}
 else if(tab==='insp'){btn='Guardar inspeção';const rs=['Aprovada','Aprovada com deficiências','Reprovada'];
  h=`<div class="row"><label for="f-res">Resultado<select id="f-res">${rs.map(p=>`<option ${e?.res===p?'selected':''}>${p}</option>`).join('')}</select></label>${F('nextD','Próxima inspeção até',{type:'date',val:e?.nextD})}${F('km','Quilómetros',{opt:1,mode:'numeric',val:k(e?e.km:i.km)})}</div><p class="hint">Use a data limite indicada na ficha de inspeção. O alerta aparece 1 mês antes.</p>`+more(e,1)}
 else{btn='Guardar revisão';const km=e?.km??i.km;
  h=`<div class="row">${F('km','Quilómetros da revisão',{mode:'numeric',val:k(km)})}${F('next','Próxima revisão aos (km)',{mode:'numeric',opt:1,val:k(e?e.next:v.int?km+v.int:null)})}</div><p class="hint">${v.int?`Intervalo definido: ${KM(v.int)}. `:''}O alerta aparece ${KM(i.warn)} antes.</p>`+more(e,1)}
 const blocked=mode==='rec'&&tab==='km'&&i.loan&&!e;
 put($('form'),`<form novalidate>${e?`<p><b>A editar o registo de ${D(e.at)}</b></p>`:''}${h}${list}<p class="err" id="err" role="alert"></p>${blocked?'':`<div class="acts"><button class="go" id="save">${btn}</button>${e||editV||mode==='add'&&vs.length?'<button type="button" data-a="cancel">Cancelar</button>':''}${mode==='veh'?'<button type="button" class="del" data-a="delv">Eliminar viatura</button>':''}</div>`}</form>`);
 const dr=drafts[fkey()];if(dr)for(const id in dr){const f=$(id);if(f)f.type==='checkbox'?f.checked=dr[id]:f.value=dr[id];if(f?.closest('details')&&dr[id])f.closest('details').open=true}
 if($('f-plate'))$('pv').textContent=fmtPlate($('f-plate').value)||'AA-00-AA';
 clock();live();
}
function live(){
 const el=$('live'),v=cur();if(!el||!v)return;const i=info(v),back=$('f-back'),e=i.ls.find(x=>x.id===edit);
 const raw=(back||$('f-km')).value,km=int(raw);
 const at=$('f-endT')?pair('end',e?.at):now();
 const from=back?[i.loan.at,i.loan.km]:bounds(v,i.ls,at,null,edit);
 const src=`Registo anterior: ${KM(from[1])}${from[0]?`, ${D(from[0])}`:' (inicial)'}`;
 el.innerHTML=km==null?`<span class="hint">${src}</span>`:km<from[1]?`<span class="err">Abaixo do registo anterior, ${KM(from[1])}</span>`:`${KM(km-from[1])} percorridos${$('f-startT')?.value&&pair('start',e?.start)<=at?` em ${dur(pair('start',e?.start),at)}`:''} <span class="hint">${src}</span>`;
}
/* litros e km entre atestos; só conta os troços que acabam no período */
const cons=(ls,a0='',b0='9')=>{let a=null,acc=0,tl=0,td=0;for(const f of ls.filter(e=>e.t==='fuel').reverse()){if(a)acc+=f.l;if(f.full&&f.km!=null){if(a&&f.km>a.km&&f.at>=a0&&f.at<b0){tl+=acc;td+=f.km-a.km}a=f;acc=0}}return[tl,td]};
/* ---- painel do gestor ---- */
const ym=(k,n=0)=>{const [y,m]=k.split('-').map(Number),d=new Date(y,m-1+n,1);return `${d.getFullYear()}-${p2(d.getMonth()+1)}`};
const MES=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const trips=(v,ls)=>{const b=[],o=[];for(const e of ls){if(e.t==='km')b.push([e.at,e.km,e]);else if(e.t==='loan'&&e.backKm!=null)b.push([e.backAt,e.backKm,e])}b.sort((x,y)=>x[0]<y[0]?-1:x[0]>y[0]?1:x[1]-y[1]);let hi=v.km0;for(const [at,k,e] of b){o.push([at,e.t==='km'?k-hi:k-e.km]);hi=Math.max(hi,k)}return o};
const HB=(x,mx)=>`<i class="hb" style="${x>0?`width:${x/mx*100}%`:'visibility:hidden'}"></i>`;
const agg=(i,tr,a,b)=>{const o={km:0,n:0,min:0,l:0,c:0,by:{}};for(const [at,k] of tr)if(at>=a&&at<b)o.km+=k;for(const e of i.ls)if(e.at>=a&&e.at<b){if(e.t==='km'){o.n++;if(e.start)o.min+=(new Date(e.at)-new Date(e.start))/6e4}if(e.t==='fuel')o.l+=e.l;if(e.cost){o.c+=e.cost;o.by[e.t]=(o.by[e.t]||0)+e.cost}}[o.tl,o.td]=cons(i.ls,a,b);return o};
const sumA=l=>l.reduce((s,o)=>{for(const k of ['km','n','min','l','c','tl','td'])s[k]+=o[k];for(const k in o.by)s.by[k]=(s.by[k]||0)+o.by[k];return s},{km:0,n:0,min:0,l:0,c:0,tl:0,td:0,by:{}});
const HR=m=>`${N(m/60,m&&m<600?1:0)}\u00a0h`,LC=o=>o.td?`${N(o.tl/o.td*100,1)}\u00a0L`:'–';
function panel(inf,al){
 const c=now().slice(0,7),y=c.slice(0,4),R={m:[c,ym(c,1),ym(c,-1),c],p:[ym(c,-1),c,ym(c,-2),ym(c,-1)],y:[y,String(+y+1),String(+y-1),y]}[per],was={m:'em todo o mês passado',p:'no mês anterior',y:'no ano passado'}[per];
 const nm=k=>MES[+k.slice(5,7)-1],T=vs.map(v=>({v,i:inf.get(v.id),tr:trips(v,inf.get(v.id).ls)}));
 for(const x of T)x.a=agg(x.i,x.tr,R[0],R[1]);
 const S=sumA(T.map(x=>x.a)),Q=sumA(T.map(x=>agg(x.i,x.tr,R[2],R[3])));
 const last=per==='p'?ym(c,-1):c,M=[-5,-4,-3,-2,-1,0].map(n=>{const k=ym(last,n),e=ym(k,1);return{k,...sumA(T.map(x=>agg(x.i,x.tr,k,e)))}}),mx=Math.max(1,...M.map(m=>m.km));
 const ld=T.filter(x=>x.i.loan),pk=(v,h)=>`<li><button data-a="pick" data-id="${E(v.id)}">${plate(v.plate)}<span>${h}</span></button></li>`;
 const K=[[N(S.n),'serviços',N(Q.n)],[HR(S.min),'em serviço',HR(Q.min)],[L(S.l),'abastecidos',L(Q.l)],[S.td?LC(S):'Sem dados','por 100 km, em média',Q.td?LC(Q):''],[EUR(S.c),'de custos registados',EUR(Q.c)]];
 const km=Math.max(1,...T.map(x=>x.a.km)),CT=[['fuel','Combustível'],['tyre','Pneus'],['serv','Revisões'],['insp','Inspeções']].map(([k,l])=>[l,S.by[k]||0]),cm=Math.max(...CT.map(x=>x[1]));
 const rec=T.flatMap(x=>x.i.ls.slice(0,8).map(e=>({e,x}))).sort((a,b)=>a.e.at<b.e.at?1:-1).slice(0,8);
 const td=(l,h,k='')=>`<td data-l="${l}" class="${k}">${h}</td>`;
 put($('dash'),`<div class="per"><h2>${per==='y'?`Ano de ${y}`:`${nm(R[0])[0].toUpperCase()+nm(R[0]).slice(1)} de ${R[0].slice(0,4)}`}</h2><div class="seg" role="group" aria-label="Período">${[['m','Este mês'],['p','Mês passado'],['y','Este ano']].map(([k,l])=>`<button data-a="per" data-id="${k}" aria-pressed="${k===per}">${l}</button>`).join('')}</div></div>
 <div class="top2"><div class="pan blue"><h2>Quilómetros percorridos</h2><p class="hero">${N(S.km)} <small>km</small></p><p>${KM(Q.km)} ${was}</p>
 <div class="cols" role="img" aria-label="Quilómetros por mês: ${M.map(m=>`${nm(m.k)} ${N(m.km)}`).join(', ')}">${M.map(m=>`<div tabindex="0" class="${m.k>=R[0]&&m.k<R[1]?'on':''}">${N(m.km)}<i style="height:${m.km/mx*80}%"></i><em>${nm(m.k)} de ${m.k.slice(0,4)}<br>${N(m.n)} ${m.n===1?'serviço':'serviços'}, ${L(m.l)}</em></div>`).join('')}</div><div class="mon" aria-hidden="true">${M.map(m=>`<span>${nm(m.k).slice(0,3)}</span>`).join('')}</div></div>
 <div class="pan ${al.length?'yel':''}"><h2>${al.length?`${al.length} ${al.length===1?'viatura precisa':'viaturas precisam'} de atenção`:'Tudo em dia'}</h2>${al.length?`<ul class="lst">${al.map(v=>{const i=inf.get(v.id);return pk(v,[i.due&&revTxt(i),i.inspDue&&inspTxt(i),i.late&&`Devolução em atraso, ${E(i.loan.who)}`].filter(Boolean).join('<br>'))}).join('')}</ul>`:'<p style="margin-top:10px">Sem revisões, inspeções ou devoluções a tratar.</p>'}</div></div>
 <div class="kpi">${K.map(([b,l,q])=>`<div><b>${b}</b><span>${l}</span>${q?`<small>${q} ${was}</small>`:''}</div>`).join('')}</div>
 <h2>Por viatura</h2><div class="tbl"><table><thead><tr>${['Viatura','Km no período','Serviços','Horas','Litros','L/100 km','Custos','Próxima revisão','Inspeção até'].map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${T.sort((a,b)=>b.a.km-a.a.km).map(({v,i,a})=>`<tr>${td('',`<button data-a="pick" data-id="${E(v.id)}">${plate(v.plate)}<small>${E(v.name)}</small></button>`,'v')}${td('Km no período',KM(a.km)+HB(a.km,km),'k')}${td('Serviços',N(a.n))}${td('Horas',HR(a.min))}${td('Litros',L(a.l))}${td('L/100 km',LC(a))}${td('Custos',EUR(a.c))}${td('Próxima revisão',i.next==null?'Por definir':i.due?`<span class="tag ${i.rest<=0?'r':'y'}">${i.rest<0?`Passou ${KM(-i.rest)}`:`Faltam ${KM(i.rest)}`}</span>`:`Faltam ${KM(i.rest)}`)}${td('Inspeção até',!i.insp?'Por definir':i.inspDue?`<span class="tag ${i.inspLate?'r':'y'}">${D(i.insp)}</span>`:D(i.insp))}</tr>`).join('')}</tbody></table></div>
 <div class="bot"><div><h2>Custos por tipo</h2>${S.c?`<div class="cst">${CT.map(([l,x])=>`<div><p><span>${l}</span><b>${EUR(x)}</b></p>${HB(x,cm)}</div>`).join('')}</div>`:'<p class="none">Sem custos registados neste período. Indique o custo em "Mais detalhes" ao registar.</p>'}
 <h2 style="margin-top:36px">Emprestadas agora</h2>${ld.length?`<ul class="lst">${ld.map(({v,i})=>pk(v,`${E(i.loan.who)}<small>Desde ${D(i.loan.at)}${i.loan.due?`, devolução a ${D(i.loan.due)}`:''}</small>`)).join('')}</ul>`:'<p class="none">Nenhuma viatura emprestada.</p>'}</div>
 <div><h2>Últimos registos</h2>${rec.length?`<ul class="lst">${rec.map(({e,x})=>pk(x.v,`${E(title(x.v,x.i.ls,e))}<small>${D(e.at)}</small>`)).join('')}</ul>`:'<p class="none">Ainda não há registos.</p>'}</div></div>`);
}
function stats(v,i){
 const m=now().slice(0,7);let km=0,l=0,c=0;
 for(const e of i.ls){if((e.backAt||e.at).startsWith(m))km+=trip(v,i.ls,e)||0;if(e.at.startsWith(m)){if(e.t==='fuel')l+=e.l;c+=e.cost||0}}
 const [tl,td]=cons(i.ls);
 const ty=i.ls.find(e=>e.t==='tyre');
 put($('stats'),[[KM(km),'percorridos este mês'],[L(l),'abastecidos este mês'],[td?N(tl/td*100,1)+'\u00a0L':'Sem dados',td?'por 100 km, em média':'consumo: requer 2 atestos com km'],[EUR(c),'custos este mês'],[ty?KM(i.km-ty.km):'Sem dados',ty?`desde a mudança de pneus (${E(ty.pos.toLowerCase())})`:'mudança de pneus']].map(([b,s])=>`<div><b>${b}</b><span>${s}</span></div>`).join(''));
}
const title=(v,ls,e)=>({km:()=>`${KM(trip(v,ls,e))} percorridos, fim de serviço aos ${KM(e.km)}`,fuel:()=>`Abastecimento de ${L(e.l)}`,tyre:()=>`Pneus: ${e.pos.toLowerCase()}`,loan:()=>`Empréstimo a ${e.who}${e.backAt?`, ${KM(trip(v,ls,e))} percorridos`:', por devolver'}`,serv:()=>`Revisão aos ${KM(e.km)}`,insp:()=>`Inspeção: ${e.res.toLowerCase()}`}[e.t]?.()||'Registo');
const det=e=>[e.t==='loan'?`Saída ${D(e.at)}, ${KM(e.km)}`:e.t==='km'?span(e):D(e.at),e.backAt&&`Devolução ${D(e.backAt)}, ${KM(e.backKm)}`,['fuel','tyre','insp'].includes(e.t)&&e.km!=null&&KM(e.km),e.t==='fuel'&&e.full&&'Atestado',e.spec,e.next!=null&&`Próxima aos ${KM(e.next)}`,e.nextD&&`Próxima até ${D(e.nextD)}`,e.t!=='loan'&&e.who,e.tel,e.cost!=null&&EUR(e.cost),e.note,e.by&&`Registado por ${e.by}`].filter(Boolean).join(' · ');
function hist(v,i){
 const t=$('flt').value,l=i.ls.filter(e=>!t||e.t===t);
 put($('log'),l.slice(0,limit).map(e=>`<li><div><p>${E(title(v,i.ls,e))}</p><p class="s">${E(det(e))}</p></div><div>${boss()||e.mine?`<button data-a="edit" data-id="${E(e.id)}">Editar</button><button class="del" data-a="del" data-id="${E(e.id)}">Apagar</button>`:""}</div></li>`).join('')||'<li class="none">Ainda não há registos aqui.</li>');
 $('more').hidden=l.length<=limit;
}

/* ---- gravação ---- */
let chain=Promise.resolve();
const queue=f=>{const r=chain.then(f);chain=r.catch(()=>{});return r};
const bucket=k=>'logs/'+k;
const putLog=(v,k,id,e)=>queue(async()=>{const r=db.doc(bucket(k));if(bk.has(k)||(await r.get()).exists)await r.update({items:{[id]:e}});else await r.set({v,items:{[id]:e}})});
const why=e=>e?.message||'Não foi possível guardar. Tente de novo.';
function toast(t,u){$('toast').firstElementChild.textContent=t;$('toast').lastElementChild.hidden=!u;undoFn=u||null;$('toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>$('toast').hidden=true,8000)}
const safe=async(f,err)=>{try{await f();return true}catch(e){console.error(e);err?err(why(e)):toast(why(e));return false}};
const go=h=>{edit='';editV=false;limit=30;if(sel!==h)tab='km';sel=h;const x=h==='nova'||h==='painel'?'#'+h:h?'#v-'+h:'';if(location.hash!==x)location.hash=x;draw();if(innerWidth<900||h==='painel'||!$('main').hidden&&scrollY>200)scrollTo(0,0)};

async function submit(){
 const err=t=>$('err').textContent=t,val=i=>$('f-'+i)?.value.trim()??'',fail=(i,t)=>{err(t);const f=$('f-'+i);if(f?.closest('details'))f.closest('details').open=true;f?.focus()};
 const num=(i,req,fn=int)=>{const s=val(i);if(!s)return req?undefined:null;return fn(s)??undefined};
 err('');if(!db)return err('A ligação aos dados não está disponível.');
 const key=fkey(),done=()=>{delete drafts[key];lastForm=null};
 const busy=b=>{const s=$('save');if(s)s.disabled=b};
 if($('f-plate')){
  const isNew=!editV,v=isNew?null:cur(),i=v&&info(v),pl=fmtPlate(val('plate')),km0=num('km0',1),next=num('next'),it=num('int'),warn=num('warn',1);
  if(pl.length<4)return fail('plate','Indique a matrícula.');
  if(vs.some(x=>x.plate===pl&&x.id!==v?.id))return fail('plate','Já existe uma viatura com esta matrícula.');
  if(!val('name'))return fail('name','Indique a marca e o modelo.');
  if(km0===undefined)return fail('km0','Indique os quilómetros em números inteiros.');
  if(v){const mn=Math.min(...readings(v,i.ls).map(r=>r[1]));if(km0>mn)return fail('km0',`Já existe um registo com ${KM(mn)}; o valor inicial não pode ser superior.`)}
  if(next===undefined)return fail('next','Indique os km da próxima revisão em números inteiros.');
  if(it===undefined)return fail('int','Indique o intervalo em números inteiros.');
  if(warn===undefined)return fail('warn','Indique quantos km antes quer o aviso.');
  const id=v?.id||nid(),keep=i?.s&&i.s.next!=null,iN=val('inspNext')||null,keepI=!!i?.ins?.nextD;
  const d={plate:pl,name:val('name'),km0,revNext:keep?v.revNext??null:next,int:it,warn,inspNext:keepI&&iN?v.inspNext??null:iN,galp:val('galp')||null,luso:val('luso')||null,made:v?.made||now()};
  busy(true);
  const ok=await safe(async()=>{await queue(()=>db.doc('vehicles/'+id).set(d));if(keep&&next!==i.s.next)await putLog(id,i.s.k,i.s.id,{next});if(keepI&&iN!==i.insp)await putLog(id,i.ins.k,i.ins.id,{nextD:iN})},err);
  busy(false);if(ok){done();toast(isNew?`Viatura ${pl} adicionada`:'Alterações guardadas');if(!vs.some(x=>x.id===id))vs=[...vs,{...d,id}];go(id)}return;
 }
 const v=cur();if(!v)return;const i=info(v),e=i.ls.find(x=>x.id===edit)||null;
 const stamp=(f,old)=>{const s=val(f);return !s?old||now():old&&old.slice(0,16)===s?old:s+':00'};
 const back=$('f-back'),ret=back&&!e;
 let o=ret?{...i.loan}:{...(e||{})};const k0=o.k,id=o.id||nid();delete o.k;delete o.id;
 const chk=(f,km,at)=>{if(at>now())return fail(f==='back'?'backAt':tab==='km'?'endT':'at','A data não pode ser no futuro.'),false;
  const rs=readings(v,i.ls,id),lo=Math.max(v.km0,...rs.filter(r=>r[0]<=at).map(r=>r[1])),hi=Math.min(...rs.filter(r=>r[0]>at).map(r=>r[1]));
  if(km<lo)return fail(f,`O valor não pode ser inferior ao registo anterior, ${KM(lo)}.`),false;
  if(km>hi)return fail(f,`Há um registo posterior com ${KM(hi)}; o valor não pode ser superior.`),false;return true};
 const far=(km,from)=>{if(km-from>1500&&warned!==String(km)){warned=String(km);err(`São ${KM(km-from)} de uma só vez. Se estiver certo, guarde de novo.`);return true}};
 if(!ret){
  const km=num('km',tab!=='fuel'&&tab!=='insp');if(km===undefined)return fail('km','Indique os quilómetros em números inteiros.');
  const at=tab==='km'?pair('end',e?.at):stamp('at',e?.at);if(at>now())return fail(tab==='km'?'endT':'at','A data não pode ser no futuro.');
  if(tab==='km'){if(!val('startT')){if(!e||e.start)return fail('startT','Indique a hora de início do serviço.');o.start=null}else{o.start=pair('start',e?.start);if(o.start>at)return fail('startT','O início é posterior ao fim. Se o serviço começou noutro dia, mude a data de início.')}}
  if(km!=null&&!chk('km',km,at))return;
  if(tab==='km'&&far(km,bounds(v,i.ls,at,null,id)[1]))return;
  const cost=$('f-cost')?num('cost',0,dec):o.cost??null;if(cost===undefined)return fail('cost','Indique o custo em euros, por exemplo 62,50.');
  o={...o,t:tab,at,km,cost,note:val('note')||null,who:val('who')||null};
  if(tab==='fuel'){const l=num('l',1,dec);if(!l)return fail('l','Indique os litros, por exemplo 42,5.');o.l=l;o.full=$('f-full').checked}
  if(tab==='tyre'){o.pos=$('f-pos').value;o.spec=val('spec')||null}
  if(tab==='serv'){const n=num('next');if(n===undefined||n!=null&&n<=km)return fail('next','A próxima revisão tem de ser superior aos km desta revisão.');o.next=n}
  if(tab==='insp'){const n=val('nextD');if(!n||n<=at.slice(0,10))return fail('nextD','Indique a data limite da próxima inspeção, posterior a esta.');o.nextD=n;o.res=$('f-res').value}
  if(tab==='loan'){if(!o.who)return fail('who','Indique a quem a viatura foi emprestada.');o.tel=val('tel')||null;o.due=val('due')||null;if(o.due&&o.due<at.slice(0,10))return fail('due','A devolução prevista é anterior à saída.');if(!e){o.backAt=null;o.backKm=null}}
 }else o.note=val('note')||null;
 if(back){const b=num('back',1);if(b===undefined)return fail('back','Indique os quilómetros da devolução.');const ba=stamp('backAt',e?.backAt);
  if(ba<o.at)return fail('backAt','A devolução é anterior à saída.');if(b<o.km)return fail('back',`Não pode ser inferior aos km de saída, ${KM(o.km)}.`);if(!chk('back',b,ba)||far(b,o.km))return;o.backKm=b;o.backAt=ba}
 const k=k0||`${v.id}_${now().slice(0,7)}`,prev=ret?(({k,id,...r})=>r)(i.loan):e?(({k,id,...r})=>r)(e):null;
 busy(true);const wasTab=tab;const ok=await safe(()=>putLog(v.id,k,id,o),err);busy(false);if(!ok)return;
 done();edit='';
 const ls=i.ls.filter(x=>x.id!==id),t={km:()=>`${KM(trip(v,ls,{...o,id}))} registados`,fuel:()=>`${L(o.l)} registados`,tyre:()=>'Mudança de pneus registada',loan:()=>ret?`Devolução registada, ${KM(o.backKm-o.km)}`:'Empréstimo registado',serv:()=>'Revisão registada',insp:()=>'Inspeção registada'}[wasTab]();
 const nk=o.backKm??o.km??0,w=wasTab!=='serv'&&i.next!=null&&nk>i.km&&i.next-nk<=i.warn;
 toast(t+(w?`. ${revTxt({rest:i.next-nk})}`:''),()=>putLog(v.id,k,id,prev));
 document.activeElement?.blur();draw();
}
function csv(){
 const c=x=>{x=String(x??'');if(/^[=+\-@\t\r]/.test(x))x="'"+x;return /[;"\r\n]/.test(x)?'"'+x.replace(/"/g,'""')+'"':x},n=x=>x==null?'':String(x).replace('.',',');
 const ty={km:'Fim de serviço',fuel:'Abastecimento',tyre:'Pneus',loan:'Empréstimo',serv:'Revisão',insp:'Inspeção'};
 const r=[['Data','Início do serviço','Matrícula','Viatura','Tipo','Km','Km percorridos','Litros','Custo (€)','Pessoa','Contacto','Data devolução','Km devolução','Pneus','Marca e medida','Próxima revisão','Resultado inspeção','Próxima inspeção','Notas','Registado por']];
 for(const v of vs){const ls=logs(v.id);for(const e of ls)r.push([D(e.at),D(e.start),v.plate,v.name,ty[e.t],n(e.km),n(trip(v,ls,e)),n(e.l),n(e.cost),e.who,e.tel,D(e.backAt),n(e.backKm),e.pos,e.spec,n(e.next),e.res,D(e.nextD),e.note,e.by])}
 dl.save({filename:`regviat-${now().slice(0,10)}.csv`,data:'\ufeff'+r.map(x=>x.map(c).join(';')).join('\r\n')}).catch(e=>{if(e?.code!=='declined')toast('Não foi possível exportar o ficheiro.')});
}
const A={
 pick:b=>go(b.dataset.id),new:()=>go('nova'),back:()=>go(''),csv,dash:()=>go('painel'),per:b=>{per=b.dataset.id;draw();$('dash').querySelector(`[data-a=per][data-id=${per}]`)?.focus({preventScroll:true})},
 tab:b=>{tab=b.dataset.id;edit='';draw();const f=$('f-startT')||$('form').querySelector('.big input');f?.focus({preventScroll:true})},
 editv:()=>{editV=!editV;edit='';draw()},
 cancel:()=>{delete drafts[fkey()];if(sel==='nova')return go('');edit='';editV=false;draw()},
 more:()=>{limit+=50;draw()},
 edit:b=>{const e=info(cur()).ls.find(x=>x.id===b.dataset.id);if(!e)return;tab=e.t;edit=e.id;draw();$('tabs').scrollIntoView({block:'start'})},
 del:async b=>{const v=cur(),e=info(v).ls.find(x=>x.id===b.dataset.id);if(!e)return;const {k,id,...r}=e;if(edit===id)edit='';if(await safe(()=>putLog(v.id,k,id,null)))toast('Registo apagado',()=>putLog(v.id,k,id,r));draw()},
 delv:async b=>{const v=cur();if(b.dataset.ok!=='1'){b.dataset.ok='1';b.textContent='Confirmar: eliminar tudo';$('err').textContent=`Isto elimina ${v.plate} e todo o seu histórico, sem recuperação.`;return}
  const ks=[...bk].filter(([,d])=>d.v===v.id).map(([k])=>k);b.disabled=true;
  if(await safe(()=>queue(async()=>{for(const k of ks)await db.doc(bucket(k)).delete();await db.doc('vehicles/'+v.id).delete()}),t=>$('err').textContent=t)){vs=vs.filter(x=>x.id!==v.id);toast(`Viatura ${v.plate} eliminada`);go('')}else b.disabled=false},
 undo:async()=>{const f=undoFn;undoFn=null;$('toast').hidden=true;if(f&&await safe(f)){lastForm=null;draw()}}
};
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b)A[b.dataset.a](b)});
document.addEventListener('submit',e=>{e.preventDefault();if(!$('save')?.disabled)submit()});
let nextTouched=false;
$('form').addEventListener('input',e=>{const f=e.target;if(!f.id)return;(drafts[fkey()]??={})[f.id]=f.type==='checkbox'?f.checked:f.value;$('err').textContent='';
 if(f.id==='f-plate')$('pv').textContent=fmtPlate(f.value)||'AA-00-AA';
 const v=cur();if(tab==='serv'&&!editV&&v?.int&&f.id==='f-km'&&!edit&&drafts[fkey()]['f-next']===undefined){const k=int(f.value);$('f-next').value=k==null?'':k+v.int}
 live()});
$('q').addEventListener('input',draw);$('flt').addEventListener('change',()=>{limit=30;draw()});
setInterval(()=>{clock();if($('f-endT')&&$('f-km')?.value)live()},5000);
const fromHash=()=>{const h=location.hash;return h==='#nova'?'nova':h==='#painel'?'painel':h.startsWith('#v-')?h.slice(3):''};
addEventListener('hashchange',()=>{const h=fromHash();if(h!==sel)go(h)});

const say=t=>{$('msg').textContent=t;$('msg').hidden=!t};
async function start(d){
 d=d||{};booted=d.sel!=null;sel=d.sel??fromHash();per=d.per||'m';tab=d.tab||'km';edit=d.edit||'';editV=!!d.editV;drafts=d.drafts||{};
 const c=window.claude;
 let timer=setTimeout(()=>say('Ainda não foi possível obter os dados. Verifique a ligação; a página atualiza-se sozinha.'),10000);
 c?.use?.('downloads').then(x=>{dl=x;draw()}).catch(()=>{});
 try{db=c?.use?await c.use('db'):null}catch{db=null}
 if(!db){clearTimeout(timer);$('sum').textContent='Dados indisponíveis';return say('Sem ligação ao servidor. Verifique a internet e abra de novo a aplicação.')}
 let fv=false,fl=false;const fin=()=>{if(fv&&fl){clearTimeout(timer);say('')}};
 const bad=e=>{clearTimeout(timer);console.error(e);say('A ligação aos dados foi interrompida. Feche e volte a abrir a página.')};
 const use=s=>!s.metadata.fromCache||!s.empty;
 db.collection('vehicles').onSnapshot(s=>{if(!use(s))return;vs=s.docs.map(x=>({...x.data(),id:x.id})).sort((a,b)=>a.plate<b.plate?-1:1);okV=true;if(!s.metadata.fromCache)fv=true;fin();draw()},bad);
 db.collection('logs').onSnapshot(s=>{bk=new Map(s.docs.map(x=>[x.id,x.data()]));if(use(s))okL=true;if(!s.metadata.fromCache)fl=true;fin();draw()},bad);
}
const hot=window.claude?.hot;
hot?.snapshot?.(()=>({sel,tab,edit,editV,drafts,per}));
hot?.ready?hot.ready(start):start(hot?.data);
}
