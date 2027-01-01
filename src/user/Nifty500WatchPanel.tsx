import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Bell, CalendarClock, ChevronDown, History, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react';
import type { IntradaySignal, SignalAvailability } from '../types';

interface Props {
  signals: IntradaySignal[];
  availability: SignalAvailability;
  marketClosed: boolean;
  onHistory: () => void;
  onRefresh: () => Promise<void>;
  onPaperTrade: (symbol: string) => void;
  onAlert: (symbol: string) => void;
}
const money=(value:number)=>Number.isFinite(value)&&value>0?value.toLocaleString('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2}):'—';
const displayTime=(value?:string)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}):null;

export function visibleQualifiedSignals(signals:IntradaySignal[],marketClosed:boolean,availability:SignalAvailability,now=Date.now()) {
  if(marketClosed||availability!=='READY')return [];
  const seen=new Set<string>();
  return signals.filter(s=>{
    const timestamp=Date.parse(s.candleAt||'');
    const entry=[s.entryPrice,s.targetPrice1,s.targetPrice2,s.stopLoss];
    if(seen.has(s.symbol)||!entry.every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(timestamp)||timestamp>now||now-timestamp>35*60_000)return false;
    if(s.direction==='BUY'&&!(s.stopLoss<s.entryPrice&&s.entryPrice<s.targetPrice1&&s.targetPrice1<=s.targetPrice2&&s.stopLoss<s.ltp&&s.ltp<s.targetPrice1))return false;
    if(s.direction==='SELL'&&!(s.stopLoss>s.entryPrice&&s.entryPrice>s.targetPrice1&&s.targetPrice1>=s.targetPrice2&&s.stopLoss>s.ltp&&s.ltp>s.targetPrice1))return false;
    if(s.direction!=='BUY'&&s.direction!=='SELL')return false;
    seen.add(s.symbol);return true;
  });
}

function EntryCard({signal:s,onPaperTrade,onAlert}:{signal:IntradaySignal;onPaperTrade:(symbol:string)=>void;onAlert:(symbol:string)=>void}) {
  const buy=s.direction==='BUY',updated=displayTime(s.candleAt),[details,setDetails]=useState(false);
  return <article className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
    <div className={`h-1 ${buy?'bg-emerald-500':'bg-rose-500'}`}/>
    <div className="p-5 space-y-5">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="text-xl font-bold text-slate-950 dark:text-slate-100 tracking-tight break-words">{s.symbol}</h3><p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{s.name}</p></div><span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold ${buy?'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300':'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'}`}>{buy?<ArrowUpRight size={17}/>:<ArrowDownRight size={17}/>} {s.direction}</span></div>
      <div className="rounded-xl bg-slate-100 dark:bg-slate-800/75 px-4 py-3"><div className="text-xs font-medium text-slate-600 dark:text-slate-400">Entry price</div><div className="mt-1 text-3xl font-bold tabular-nums tracking-tight text-slate-950 dark:text-white">{money(s.entryPrice)}</div><div className="mt-2 text-xs text-slate-600 dark:text-slate-400">Last completed price: <strong>{money(s.ltp)}</strong></div></div>
      <dl className="grid grid-cols-3 gap-2 text-center"><div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-3"><dt className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">Target 1</dt><dd className="mt-1 text-sm sm:text-base font-bold tabular-nums text-emerald-800 dark:text-emerald-200">{money(s.targetPrice1)}</dd></div><div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-3"><dt className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">Target 2</dt><dd className="mt-1 text-sm sm:text-base font-bold tabular-nums text-emerald-800 dark:text-emerald-200">{money(s.targetPrice2)}</dd></div><div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 px-1.5 py-3"><dt className="text-xs font-semibold text-rose-800 dark:text-rose-300">Stop loss</dt><dd className="mt-1 text-sm sm:text-base font-bold tabular-nums text-rose-800 dark:text-rose-200">{money(s.stopLoss)}</dd></div></dl>
      <div className="flex flex-wrap items-center justify-between text-xs text-slate-600 dark:text-slate-400 gap-2"><span>Risk : reward <strong className="text-slate-900 dark:text-slate-100">{s.riskRewardRatio||'—'}</strong></span>{updated&&<span>Price as of {updated} IST</span>}</div>
      <div className="flex gap-2"><button type="button" onClick={()=>onPaperTrade(s.symbol)} className="flex-1 rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2.5 px-3 text-sm font-semibold">Paper trade</button><button type="button" onClick={()=>onAlert(s.symbol)} className="inline-flex justify-center items-center gap-1.5 flex-1 rounded-xl px-3 py-2.5 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"><Bell size={16}/> Set alert</button></div>
      {s.aiThesis&&<div className="border-t border-slate-200 dark:border-slate-800 pt-3"><button type="button" onClick={()=>setDetails(v=>!v)} aria-expanded={details} className="flex items-center justify-between w-full text-sm font-medium text-slate-700 dark:text-slate-300">Why this setup?<ChevronDown className={details?'rotate-180':''} size={16}/></button>{details&&<div className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{s.aiThesis}{s.invalidationRule&&<p className="mt-2"><strong>Invalid if:</strong> {s.invalidationRule}</p>}</div>}</div>}
    </div>
  </article>;
}

/** Customer-facing stock page; the scanner/coverage/provider diagnostics are admin only. */
export function Nifty500WatchPanel({signals,availability,marketClosed,onHistory,onRefresh,onPaperTrade,onAlert}:Props) {
  const [refreshing,setRefreshing]=useState(false);
  const entries=visibleQualifiedSignals(signals,marketClosed,availability);
  const unavailable=availability==='UNAVAILABLE';
  const title=marketClosed?'Market is closed':unavailable?'Market information unavailable':availability==='WAITING'?'Waiting for qualified entries':'No qualified entries right now';
  const message=marketClosed?'New intraday entries will appear when the next trading session opens and a setup is confirmed.':unavailable?'Please check back shortly. No entries are being displayed without current market information.':'When a setup meets the entry criteria, it will appear here. There is no need to force a trade.';
  const refresh=async()=>{if(refreshing)return;setRefreshing(true);try{await onRefresh();}finally{setRefreshing(false)}};
  return <section className="space-y-5" aria-label="Qualified stock entries">
    <header className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs uppercase tracking-[0.16em] font-semibold text-blue-700 dark:text-blue-300">Stocks</p><h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-white">Qualified entries</h1><p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Clear entry prices, targets and stop losses. Only confirmed setups.</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={onHistory} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"><History size={16}/> Results history</button><button type="button" onClick={()=>void refresh()} disabled={refreshing} aria-label="Refresh entries" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60"><RefreshCw size={16} className={refreshing?'animate-spin':''}/> Refresh</button></div></header>
    {entries.length?<div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">{entries.map(s=><EntryCard key={s.symbol} signal={s} onPaperTrade={onPaperTrade} onAlert={onAlert}/>)}</div>:<div role="status" className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-6 py-12 sm:py-16 text-center"><div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-300">{marketClosed?<CalendarClock size={28}/>:unavailable?<TrendingUp size={28}/>:<ShieldCheck size={28}/>}</div><h2 className="text-xl font-bold text-slate-950 dark:text-white">{title}</h2><p className="mt-2 max-w-lg mx-auto text-sm leading-relaxed text-slate-600 dark:text-slate-400">{message}</p></div>}
    <p className="text-center text-xs text-slate-600 dark:text-slate-400">Trading involves risk. Targets are not guaranteed outcomes.</p>
  </section>;
}
