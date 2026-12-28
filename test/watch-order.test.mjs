import { buildWatchOrder } from '../src/utils/watchOrder.js';
let pass=0, fail=0;
const ok=(c,m)=>{ if(c)pass++; else {fail++; console.log('FAIL',m);} };
const node=(id,year,extra={})=>({id,title:{english:'A'+id},format:'TV',type:'ANIME',status:'FINISHED',episodes:12,seasonYear:year,startDate:{year,month:1,day:1},coverImage:{large:'x'+id},...extra});
const edge=(rel,n)=>({relationType:rel,node:n});

// Demon Slayer-like, opened from middle
const ds=[node(1,2019),node(2,2020,{format:'MOVIE'}),node(3,2021),node(4,2023),node(5,2024),node(6,2026,{status:'NOT_YET_RELEASED',episodes:null})];
let chain=buildWatchOrder(ds[2],[edge('PREQUEL',ds[1]),edge('SEQUEL',ds[3]),edge('PREQUEL',ds[0]),edge('SEQUEL',ds[4]),edge('SEQUEL',ds[5]),edge('CHARACTER',node(99,2020)),edge('OTHER',node(98,2020)),edge('ADAPTATION',node(97,2020,{type:'MANGA'}))]);
ok(chain.map(c=>c.id).join()==='1,2,3,4,5,6','middle A-Z '+chain.map(c=>c.id));
ok(chain[2].isActive && chain[2].order===3,'current mark');
ok(chain[5].isUpcoming,'upcoming');
ok(chain.every((c,i)=>c.order===i+1),'numbering');
// single
ok(buildWatchOrder(ds[0],[]).length===0,'single hidden');
ok(buildWatchOrder(ds[0],[edge('OTHER',ds[1])]).length===0,'noise only hidden');
// duplicates + missing fields
chain=buildWatchOrder(node(1,2019),[edge('SEQUEL',{id:2,title:{romaji:'B'},type:'ANIME'}),edge('SEQUEL',node(2,2020)),edge('SEQUEL',node(2,2020))]);
ok(chain.length===2 && chain[1].episodes===12,'dedupe richest');
// MAL
chain=buildWatchOrder({id:100,idMal:100,isMAL:true,title:{english:'X'},format:'TV',type:'ANIME',seasonYear:2010},[edge('Sequel',{id:101,idMal:101,isMAL:true,title:{english:'Y'},type:'ANIME',format:'TV'})]);
ok(chain.length===2 && chain[0].isActive,'MAL + relation case');
// null/garbage
ok(buildWatchOrder(null,null).length===0,'null');
ok(buildWatchOrder(ds[0],[null,{},edge('SEQUEL',null),edge('SEQUEL',{title:{}})]).length===0,'garbage edges');
// remake/alternative same year
chain=buildWatchOrder(node(1,2000),[edge('ALTERNATIVE',node(2,2020)),edge('SEQUEL',node(3,2001))]);
ok(chain.map(c=>c.id).join()==='1,3,2','alternative by date');

// FUZZ: thousands of synthetic graphs
let seed=42; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
const rels=['PREQUEL','SEQUEL','PARENT','SIDE_STORY','ALTERNATIVE','SPIN_OFF','SUMMARY','OTHER','CHARACTER','ADAPTATION',null,'sequel'];
const fmts=['TV','MOVIE','OVA','ONA','SPECIAL','TV_SHORT','MUSIC',null];
let fuzzFail=0;
for(let iter=0;iter<20000;iter++){
  const n=1+Math.floor(rnd()*30);
  const nodes=Array.from({length:n},(_,i)=>node(i+1,1990+Math.floor(rnd()*40),{
    format:fmts[Math.floor(rnd()*fmts.length)],
    status:rnd()<0.1?'NOT_YET_RELEASED':'FINISHED',
    episodes:rnd()<0.2?null:12,
    coverImage:rnd()<0.2?null:{large:'x'},
    startDate:rnd()<0.2?null:{year:1990+Math.floor(rnd()*40),month:1+Math.floor(rnd()*12),day:1},
  }));
  const cur=nodes[Math.floor(rnd()*n)];
  const edges=[];
  for(let i=0;i<n*2;i++) edges.push(edge(rels[Math.floor(rnd()*rels.length)],nodes[Math.floor(rnd()*n)]));
  // shuffle
  edges.sort(()=>rnd()-0.5);
  let c;
  try{ c=buildWatchOrder(cur,edges); }catch(e){ fuzzFail++; console.log('THROW',iter,e.message); continue; }
  if(c.length===1) fuzzFail++;
  if(c.length>1){
    if(c.filter(x=>x.isActive).length!==1) fuzzFail++;
    if(new Set(c.map(x=>x.id)).size!==c.length) fuzzFail++;
    if(!c.every((x,i)=>x.order===i+1)) fuzzFail++;
    // upcoming never before released dated
    const firstUp=c.findIndex(x=>x.isUpcoming);
    if(firstUp>=0 && c.slice(firstUp).some(x=>!x.isUpcoming)) fuzzFail++;
    // dated released ascending
    const dated=c.filter(x=>!x.isUpcoming&&x.startDate?.year);
    for(let i=1;i<dated.length;i++){
      const a=dated[i-1].startDate,b=dated[i].startDate;
      if(a.year*372+a.month*31+a.day > b.year*372+b.month*31+b.day) { /* same-date tie ok, strictly greater is bug */ fuzzFail++; break; }
    }
  }
}
ok(fuzzFail===0,'fuzz 20000 failures='+fuzzFail);
// huge chain
const big=Array.from({length:500},(_,i)=>node(i+1,1980+Math.floor(i/10)));
chain=buildWatchOrder(big[250],big.filter((_,i)=>i!==250).map(n=>edge('SEQUEL',n)));
ok(chain.length===500 && chain[250].isActive,'huge 500');
// BFS deepen: long linear franchise (Dragon Ball-scale, 24 entries) opened
// from the middle must reach both ends — regression for 4-round truncation.
{
  const N = 24, mid = 17;
  const nodes = Array.from({length:N},(_,i)=>node(i+1,1986+i));
  const adj = nodes.map((n,i)=>[
    ...(i>0?[edge('PREQUEL',nodes[i-1])]:[]),
    ...(i<N-1?[edge('SEQUEL',nodes[i+1])]:[]),
  ]);
  globalThis.localStorage = { getItem:()=>null, setItem:()=>{} };
  globalThis.fetch = async (url,opts)=>{
    const ids = JSON.parse(opts.body).variables.ids;
    return { ok:true, json: async()=>({data:{Page:{media:ids.map(id=>({...nodes[id-1],relations:{edges:adj[id-1]}}))}}}) };
  };
  const { collectFranchiseEdges } = await import('../src/hooks/useWatchOrder.js');
  const anime = { ...nodes[mid], relations:{ edges: adj[mid] } };
  const edges = await collectFranchiseEdges(anime, undefined);
  chain = buildWatchOrder(anime, edges);
  ok(chain.length===N && chain[0].id===1 && chain[N-1].id===N && chain[mid].isActive,
     'BFS long chain middle A-Z len='+chain.length);
  // AniList failure: collect throws, hook keeps instant chain (simulated)
  globalThis.fetch = async ()=>({ ok:false, status:403, json: async()=>({}) });
  let threw=false;
  try { await collectFranchiseEdges({...nodes[mid],id:9999,relations:{edges:adj[mid]}}, undefined); } catch { threw=true; }
  ok(threw,'BFS failure surfaces for fallback');
}
console.log(`pass=${pass} fail=${fail}`);
process.exit(fail?1:0);
