(()=>{
const clubs="azcardinals.com atlantafalcons.com baltimoreravens.com buffalobills.com panthers.com chicagobears.com bengals.com clevelandbrowns.com dallascowboys.com denverbroncos.com detroitlions.com packers.com houstontexans.com colts.com jaguars.com chiefs.com raiders.com chargers.com therams.com miamidolphins.com vikings.com patriots.com neworleanssaints.com giants.com newyorkjets.com philadelphiaeagles.com steelers.com 49ers.com seahawks.com buccaneers.com tennesseetitans.com commanders.com".split(' ');
const pfr="crd atl rav buf car chi cin cle dal den det gnb htx clt jax kan rai sdg ram mia min nwe nor nyg nyj phi pit sfo sea tam oti was".split(' ');
const ROLE=/strength|conditioning|performance|head coach|game management|game manage|analytic|trainer|physician|medical|science|nutrition|data|research|strategy/i;
window.R={club:{},pfr:{},cdx:{},pages:{},err:[]};window.Q=[];window.done=0;
const P=new DOMParser();
const get=async u=>{const r=await fetch(u);return [r.status,r.url,await r.text()]};
for(const c of clubs)for(let y=2018;y<=2025;y++)Q.push(async()=>{const [s,u,t]=await get(`/web/${y}0915000000id_/https://www.${c}/team/coaches-roster/`);const d=P.parseFromString(t,'text/html');
 const rows=[...d.querySelectorAll('.d3-o-media-object__body')].map(b=>[(b.querySelector('.d3-o-media-object__roofline')?.textContent||'').trim(),(b.querySelector('.d3-o-media-object__title')?.textContent||'').trim()]).filter(x=>ROLE.test(x[0]));
 const ts=(u.match(/\/web\/(\d{8})/)||[])[1];R.club[c+'|'+y]={s,ts,n:d.querySelectorAll('.d3-o-media-object__body').length,rows};});
const tableTsv=(html,re)=>{const h=html.replace(/<!--|-->/g,'');const d=P.parseFromString(h,'text/html');const out={};for(const tb of d.querySelectorAll('table')){if(!re.test(tb.id||''))continue;out[tb.id]=[...tb.querySelectorAll('tr')].map(r=>[...r.children].map(c=>c.textContent.trim()).join('\t')).join('\n').slice(0,25000)}return out};
for(let y=2019;y<=2024;y++)Q.push(async()=>{const [s,u,t]=await get(`/web/${y+1}0315000000id_/https://www.pro-football-reference.com/years/${y}/passing_advanced.htm`);
 const h=t.replace(/<!--|-->/g,'');const ids=[...h.matchAll(/<table[^>]*id="([^"]+)"/g)].map(m=>m[1]);R.pfr['padv|'+y]={s,u,ids,t:tableTsv(t,/rpo|play|pa_|pressure|playtype/i)};});
for(const tm of pfr)for(const y of [2021,2022,2023,2024])Q.push(async()=>{const [s,u,t]=await get(`/web/${y+1}0315000000id_/https://www.pro-football-reference.com/teams/${tm}/${y}.htm`);
 const m=t.match(/Defensive Alignment:?\s*<\/strong>\s*:?\s*([^<\n]+)/i);const o=t.match(/Offensive Scheme:?\s*<\/strong>\s*:?\s*([^<\n]+)/i);R.pfr['team|'+tm+'|'+y]={s,ts:(u.match(/\/web\/(\d{8})/)||[])[1],def:m&&m[1].trim(),off:o&&o[1].trim()};});
const cdxq={spotrac_rfa:'url=spotrac.com/nfl/&matchType=prefix&filter=original:.*(rfa|tender|offer-sheet|restricted).*',spotrac_trades:'url=spotrac.com/nfl/&matchType=prefix&filter=original:.*trade.*',otc:'url=overthecap.com/&matchType=prefix&filter=original:.*(rfa|tender|offer|restricted|trade).*'};
for(const [k,q] of Object.entries(cdxq))Q.unshift(async()=>{const [s,u,t]=await get(`/cdx/search/cdx?${q}&collapse=urlkey&output=json&limit=300&fl=timestamp,original,statuscode`);let rows=[];try{rows=JSON.parse(t).slice(1)}catch(e){rows=[['err',t.slice(0,200)]]}
 R.cdx[k]=rows;const pick=rows.filter(r=>r[2]==='200').slice(0,25);for(const r of pick)Q.push(async()=>{const [s2,u2,t2]=await get(`/web/${r[0]}id_/${r[1]}`);const d=P.parseFromString(t2.replace(/<!--|-->/g,''),'text/html');d.querySelectorAll('script,style,nav,footer,header').forEach(e=>e.remove());
  const tabs=[...d.querySelectorAll('table')].map(tb=>[...tb.querySelectorAll('tr')].map(rr=>[...rr.children].map(c=>c.textContent.replace(/\s+/g,' ').trim()).join('\t')).join('\n')).join('\n---\n');R.pages[r[1]+'@'+r[0]]={s:s2,tables:tabs.slice(0,30000),text:tabs?'':d.body?.innerText?.replace(/\s+/g,' ').slice(0,8000)};});});
async function w(){while(Q.length){const f=Q.shift();try{await f()}catch(e){R.err.push(String(e))}done++;}}
window.W=[...Array(6)].map(w);
return 'queued '+Q.length;})()
