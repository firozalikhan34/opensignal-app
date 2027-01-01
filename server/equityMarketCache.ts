/** Merge only completed bounded batches; dashboard reads never start or await upstream I/O. */
export interface EquityBatch {ok:boolean; error?:string; batchIndex:number; batchCount:number; universeSize:number; attempted:number; generatedAt:string; dataSource:string; quotes:any[]; indices:any[]; intradaySignals:any[]; shortlistCandidates?:any[]; quantRejections?:any[]; longTermPicks:any[]; verifiedHistory?:any[]; openResolutions?:any[]; alertEvaluations:any[]; vixRegime?:any; sectorRotation?:any[]; totalScanned?:number}
const MIN=60_000;
function localParts(now:Date) {const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);const get=(k:string)=>p.find(x=>x.type===k)?.value||'';return {day:`${get('year')}-${get('month')}-${get('day')}`,open:!['Sat','Sun'].includes(get('weekday'))&&Number(get('hour'))*60+Number(get('minute'))>=555&&Number(get('hour'))*60+Number(get('minute'))<930};}
export const regularEquityOpen=(now=new Date())=>localParts(now).open;
const validAge=(s:string,now:number,max:number)=>{const t=Date.parse(s);return Number.isFinite(t)&&t<=now&&now-t<=max;};
function unique<T>(rows:T[],key:(r:T)=>string):T[]{return [...new Map(rows.map(r=>[key(r),r])).values()];}
export function createEquityMarketCache(run:(index:number)=>Promise<EquityBatch>,now=()=>new Date(),enabled=()=>Boolean(process.env.NIFTY500_CSV_PATH)) {
  let index=0,running=false,error:string|null=null,lastScanAt:string|null=null,closedKey='';const batches=new Map<number,EquityBatch>();
  let day=''; let lastClosedSweep=0;
  function reset(){const p=localParts(now());if(p.day!==day){day=p.day;index=0;batches.clear();error=null;lastScanAt=null;closedKey='';lastClosedSweep=0;}return p;}
  async function tick(){
    if(running||!enabled())return;const p=reset();if(p.open){closedKey='';lastClosedSweep=0;}else if(closedKey===p.day&&now().getTime()-lastClosedSweep<15*MIN)return;running=true;
    const i=index;
    try{const b=await run(i);if(!b.ok||b.batchIndex!==i||b.batchCount!==10||b.universeSize!==500||b.attempted!==50||!Array.isArray(b.quotes)||!Array.isArray(b.longTermPicks))throw new Error(b.error||'Invalid market batch');if(localParts(now()).day!==p.day)return;batches.set(i,b);lastScanAt=now().toISOString();error=null;}
    catch(e){batches.delete(i);error=e instanceof Error?e.message:'Market scan failed';}
    finally{if(localParts(now()).day===p.day){index=(i+1)%10;if(!p.open&&index===0){closedKey=p.day;lastClosedSweep=now().getTime();}}running=false;}
  }
  function snapshot(){const p=reset(),t=now().getTime(),list=[...batches.values()],fresh=list.filter(b=>validAge(b.generatedAt,t,p.open?35*MIN:7*24*60*MIN));
    const last=fresh.slice().sort((a,b)=>Date.parse(b.generatedAt)-Date.parse(a.generatedAt))[0];
    const quotes=unique(fresh.flatMap(b=>b.quotes).filter(q=>validAge(q.candleAt,t,p.open?35*MIN:7*24*60*MIN)&&(!p.open||localParts(new Date(q.candleAt)).day===p.day)),q=>q.symbol);
    const symbols=new Set(quotes.map(q=>q.symbol));const freshVix=last?.vixRegime?.source==='Live NSE VIX' && fresh.every(b=>b.vixRegime?.source==='Live NSE VIX'&&b.vixRegime?.regime!=='HIGH_VOL'&&Number(b.vixRegime?.value)<=18&&Math.abs(Number(b.vixRegime?.changePct))<12);
    const shortlist=p.open&&freshVix?unique(fresh.flatMap(b=>b.shortlistCandidates||b.intradaySignals).filter(s=>symbols.has(s.symbol)&&validAge(s.candleAt,t,35*MIN)),s=>s.symbol).sort((a,b)=>Number(b.gatesPassed)-Number(a.gatesPassed)||Number(b.score)-Number(a.score)).slice(0,3):[];
    const sectors=new Map<string,number[]>(); for(const q of quotes){if(typeof q.sector==='string'&&Number.isFinite(q.changePct)){const arr=sectors.get(q.sector)||[];arr.push(q.changePct);sectors.set(q.sector,arr);}}
    const indices=last?.indices||[],nifty=indices.find(i=>i.symbol==='NIFTY50');const sectorRotation=nifty?Array.from(sectors,([sector,arr])=>{const avgChangePct=arr.reduce((a,b)=>a+b,0)/arr.length,relativeStrength=avgChangePct-nifty.changePct;return{sector,avgChangePct,relativeStrength,status:relativeStrength>.15?'LEADING':relativeStrength<-.15?'LAGGING':'INLINE'};}):[];
    return {ok:true,generatedAt:last?.generatedAt||now().toISOString(),dataSource:quotes.length?'Yahoo Finance completed candles (third-party)':'Waiting for verified market data',indices,quotes,intradaySignals:shortlist,shortlistCandidates:shortlist,quantRejections:fresh.flatMap(b=>b.quantRejections||[]).filter(q=>symbols.has(q.symbol)).slice(0,12),totalScanned:quotes.length,longTermPicks:unique(fresh.flatMap(b=>b.longTermPicks).filter(q=>symbols.has(q.symbol)),q=>q.symbol).sort((a,b)=>Number(b.ltScore)-Number(a.ltScore)).slice(0,6),verifiedHistory:unique(fresh.flatMap(b=>b.verifiedHistory||[]),q=>q.id).sort((a,b)=>String(b.resolvedAt).localeCompare(String(a.resolvedAt))).slice(0,120),openResolutions:unique(fresh.flatMap(b=>b.openResolutions||[]),q=>q.id),alertEvaluations:[],vixRegime:last?.vixRegime?.source==='Live NSE VIX'?last.vixRegime:undefined,sectorRotation,marketScan:{status:!enabled()?'NOT_CONFIGURED':running?'SCANNING':error||lastScanAt&&!quotes.length?'DEGRADED':lastScanAt?'READY':'WAITING',marketOpen:p.open,batchesCovered:fresh.length,attempted:fresh.reduce((n,b)=>n+b.attempted,0),analyzed:quotes.length,universeSize:500,lastScanAt,error}};
  }
  return {tick,snapshot};
}
