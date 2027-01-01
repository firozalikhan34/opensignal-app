import fs from 'node:fs';
import path from 'node:path';
import { runPythonEngine } from './pythonBridge.ts';

export interface NewsEvidence { symbol: string; title: string; uri: string; source: string; publishedAt: string }
export interface FinancialPoint { period: string; value: number; currency: string }
export interface Fundamentals { source: string; uri: string; fetchedAt: string; metrics: Record<string, FinancialPoint[]> }
export interface CompanyEvidence { symbol: string; name: string; checkedAt: string; newsStatus: 'OK'|'UNAVAILABLE'; news: NewsEvidence[]; fundamentalsStatus: 'OK'|'UNAVAILABLE'|'NOT_DUE'; fundamentals?: Fundamentals }
interface ResearchBatch { ok: boolean; error?: string; batchIndex: number; batchCount: number; universeSize: number; rows: CompanyEvidence[] }
const DAY = 86400000;
const validDate = (s: string, now: number, maxAge: number) => { const t = Date.parse(s); return Number.isFinite(t) && t <= now && now - t <= maxAge; };

export function compareYearOverYear(points: FinancialPoint[] = []) {
  const valid = points.filter(p => Number.isFinite(p.value) && /^\d{4}-\d{2}-\d{2}$/.test(p.period) && /^[A-Z]{3}$/.test(p.currency)).sort((a,b)=>b.period.localeCompare(a.period));
  const latest = valid[0]; if (!latest) return null;
  const previous = valid.find(p => Number(p.period.slice(0,4)) === Number(latest.period.slice(0,4))-1 && p.period.slice(5,7) === latest.period.slice(5,7) && p.currency === latest.currency);
  if (!previous || previous.value === 0) return null;
  return { latest, previous, changePct: (latest.value-previous.value)/Math.abs(previous.value)*100 };
}

export function createEquityResearchWorker(run: (index:number,due:string[])=>Promise<ResearchBatch>, now=()=>new Date(), enabled=()=>Boolean(process.env.NIFTY500_CSV_PATH), cachePath?:string) {
  let index=0, running=false, error:string|null=null, lastRun:string|null=null;
  const records = new Map<string,CompanyEvidence>();
  const covered = new Set<number>();
  if (cachePath) try {
    const saved=JSON.parse(fs.readFileSync(cachePath,'utf8'));
    if (Array.isArray(saved.rows)) for (const row of saved.rows) if (row.symbol && row.checkedAt && Array.isArray(row.news)) records.set(row.symbol,row);
    if (Number.isInteger(saved.index) && saved.index>=0 && saved.index<50) index=saved.index;
    lastRun=typeof saved.lastRun==='string'?saved.lastRun:null;
  } catch { /* no cache on first launch */ }
  function persist() {
    if (!cachePath) return;
    fs.mkdirSync(path.dirname(cachePath),{recursive:true});
    const tmp=cachePath+'.tmp'; fs.writeFileSync(tmp,JSON.stringify({rows:[...records.values()],index,lastRun}),{mode:0o600}); fs.renameSync(tmp,cachePath);
  }
  async function tick() {
    if (running || !enabled()) return;
    running=true;
    try {
      const t=now().getTime();
      // Unknown companies also need fundamentals; backend receives a list of fresh symbols to skip.
      const fresh=[...records.values()].filter(r=>r.fundamentals && validDate(r.fundamentals.fetchedAt,t,DAY)).map(r=>r.symbol);
      const batch=await run(index,fresh);
      if (!batch.ok || batch.batchIndex!==index || batch.batchCount!==50 || batch.universeSize!==500 || batch.rows.length!==10 || new Set(batch.rows.map(r=>r.symbol)).size!==10) throw new Error(batch.error || 'Invalid evidence batch');
      for(const row of batch.rows) {
        const old=records.get(row.symbol);
        // Retain evidence through a temporary failure, while explicitly showing last attempt failure and original publication dates.
        records.set(row.symbol,{...row,news:row.newsStatus==='OK'?row.news:(old?.news||[]),fundamentals:row.fundamentals||old?.fundamentals,fundamentalsStatus:row.fundamentalsStatus==='NOT_DUE'?(old?.fundamentalsStatus||'NOT_DUE'):row.fundamentalsStatus});
      }
      covered.add(index); lastRun=now().toISOString(); error=null;
    } catch(e) { error=e instanceof Error?e.message:'Research provider unavailable'; }
    finally { index=(index+1)%50; running=false; try {persist()}catch{error='Cannot persist research cache'} }
  }
  function snapshot() {
    const t=now().getTime();
    const rows=[...records.values()].filter(r=>validDate(r.checkedAt,t,DAY));
    const headlines=rows.flatMap(r=>r.news.filter(n=>validDate(n.publishedAt,t,7*DAY))).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
    const seen=new Set<string>(); const news=headlines.filter(n=>{if(seen.has(n.uri))return false;seen.add(n.uri);return true;}).slice(0,50);
    const watch=rows.filter(r=>r.fundamentals && validDate(r.fundamentals.fetchedAt,t,7*DAY)).map(r=>{
      const revenue=compareYearOverYear(r.fundamentals!.metrics.quarterlyTotalRevenue),profit=compareYearOverYear(r.fundamentals!.metrics.quarterlyNetIncome);
      const relevant=r.news.filter(n=>validDate(n.publishedAt,t,2*DAY));
      const validRevenue=revenue && validDate(revenue.latest.period,t,220*DAY)?revenue:null;
      const validProfit=profit && validDate(profit.latest.period,t,220*DAY)?profit:null;
      if ((!validRevenue && !validProfit) || !relevant.length) return null;
      const comparable=validRevenue && validProfit && validRevenue.latest.period===validProfit.latest.period;
      const bias=!comparable?'PARTIAL_RESEARCH':validRevenue.changePct>0 && validProfit.changePct>0?'BULLISH_RESEARCH':validRevenue.changePct<0 && validProfit.changePct<0?'BEARISH_RESEARCH':'MIXED_RESEARCH';
      return {symbol:r.symbol,name:r.name,bias,revenue:validRevenue,profit:validProfit,source:r.fundamentals!.source,uri:r.fundamentals!.uri,checkedAt:r.checkedAt,news:relevant.slice(0,2),status:'WATCH_ONLY' as const};
    }).filter(w=>w!==null).sort((a,b)=>Math.abs(b.profit?.changePct??b.revenue?.changePct??0)-Math.abs(a.profit?.changePct??a.revenue?.changePct??0)).slice(0,15);
    return {status:!enabled()?'NOT_CONFIGURED':running?'RESEARCHING':error||lastRun&&rows.every(r=>r.newsStatus!=='OK'&&r.fundamentalsStatus!=='OK')?'DEGRADED':lastRun?'ACTIVE':'WAITING',lastRun,error,universeSize:500,batchesCovered:covered.size,companiesChecked:rows.length,newsAvailable:rows.filter(r=>r.newsStatus==='OK').length,fundamentalsAvailable:rows.filter(r=>r.fundamentals&&validDate(r.fundamentals.fetchedAt,t,7*DAY)).length,news,watch};
  }
  return {tick,snapshot};
}
export const equityResearchWorker=createEquityResearchWorker((batchIndex, freshSymbols)=>runPythonEngine<ResearchBatch>({command:'company_research_batch',batchIndex,freshFundamentals:freshSymbols},90_000),undefined,undefined,path.resolve(process.cwd(),'data/equity-research.json'));
export function startEquityResearchWorker(){const cycle=async()=>{await equityResearchWorker.tick();setTimeout(()=>void cycle(),equityResearchWorker.snapshot().status==='DEGRADED'?300_000:120_000)};void cycle();}
