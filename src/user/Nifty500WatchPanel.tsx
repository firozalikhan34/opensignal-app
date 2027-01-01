import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

interface WatchCandidate {
  symbol: string;
  name: string;
  direction: 'BUY' | 'SELL';
  ltp: number;
  score: number;
  volumeSurge: number;
  alignedTimeframes: number;
  candleAt: string;
  status: 'WATCH_ONLY';
}
interface WatchSnapshot {
  sessionDateIST: string;
  status: 'NOT_CONFIGURED' | 'MARKET_CLOSED' | 'SCANNING' | 'DEGRADED' | 'READY' | 'WAITING';
  universeSize: number;
  batchesCovered: number;
  batchCount: number;
  attempted: number;
  analyzed: number;
  reasonCounts: Record<string, number>;
  lastScanAt: string | null;
  lastError: string | null;
  legacyCount: number | null;
  missingLegacy: string[];
  candidates: WatchCandidate[];
}

const statusLabels: Record<WatchSnapshot['status'], string> = {
  NOT_CONFIGURED: 'Official constituent CSV not configured',
  MARKET_CLOSED: 'Outside regular market hours',
  SCANNING: 'Scanning next batch',
  DEGRADED: 'Scan incomplete — data or provider error',
  READY: 'Latest batch results available',
  WAITING: 'Waiting for first scan',
};
const istTime = (value: string) => new Date(value).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const rupee = (value: number) => value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

export function Nifty500WatchPanel() {
  const [data, setData] = useState<WatchSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const load = async () => {
      try {
        const next = await apiRequest<WatchSnapshot>('/api/market/nifty500-watch', { signal: controller.signal });
        if (!next || next.universeSize !== 500 || !Array.isArray(next.candidates) || !next.reasonCounts || !(next.status in statusLabels)) {
          throw new Error('Invalid scanner response');
        }
        if (active) { setData(next); setError(null); }
      } catch (err) {
        if (active) { setData(null); setError(err instanceof Error ? err.message : 'Unable to load scanner'); }
      } finally {
        if (active) timer = setTimeout(() => { void load(); }, 30_000);
      }
    };
    void load();
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, []);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" aria-label="Nifty 500 opportunity watch">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Nifty 500 Opportunity Watch</h2>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Research watchlist only. Not confirmed trades, entry calls or profit forecasts.</p>
      {error ? <p role="alert" className="mt-3 text-sm text-amber-700 dark:text-amber-300">{error}</p> :
        !data ? <p className="mt-3 text-sm text-slate-500">Loading scanner status…</p> : <>
          <p role="status" className="mt-3 text-sm font-medium">{statusLabels[data.status]} · {data.sessionDateIST} IST</p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Stocks covered', data.attempted + ' / ' + data.universeSize],
              ['Analyzed', String(data.analyzed)],
              ['Batches covered', data.batchesCovered + ' / ' + data.batchCount],
              ['Fresh watch candidates', String(data.candidates.length)],
            ].map(([label, value]) => <div key={label} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800">
              <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
              <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
            </div>)}
          </div>
          {data.lastScanAt && <p className="mt-2 text-xs text-slate-500">Last completed batch: {istTime(data.lastScanAt)} IST. Counts reflect the latest result per batch today, not a simultaneous full-market snapshot.</p>}
          {data.lastError && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{data.lastError}</p>}
          {data.missingLegacy.length > 0 && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Former watchlist symbols absent from official index: {data.missingLegacy.join(', ')}</p>}
          {Object.keys(data.reasonCounts).length > 0 && <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-medium">Scan diagnostics</summary>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
              {Object.entries(data.reasonCounts).sort((a, b) => b[1] - a[1]).map(([reason, count]) => <div key={reason} className="flex justify-between gap-2"><dt>{reason.replace(/_/g, ' ')}</dt><dd className="tabular-nums">{count}</dd></div>)}
            </dl>
          </details>}
          {data.candidates.length ? <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="text-xs text-slate-500"><tr>{['Stock', 'Bias', 'Last completed close', 'Score', 'Volume ratio', 'Trend alignment', 'Candle (IST)'].map(h => <th key={h} className="px-2 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody>{data.candidates.map(c => <tr key={c.symbol} className="border-t border-slate-200 dark:border-slate-800">
                <td className="px-2 py-2"><div className="font-semibold">{c.symbol}</div><div className="text-xs text-slate-500">{c.name}</div></td>
                <td className="px-2 py-2">{c.direction === 'BUY' ? 'Bullish' : 'Bearish'}</td>
                <td className="px-2 py-2 tabular-nums">{rupee(c.ltp)}</td>
                <td className="px-2 py-2 tabular-nums">{c.score.toFixed(1)}</td>
                <td className="px-2 py-2 tabular-nums">{c.volumeSurge.toFixed(2)}x</td>
                <td className="px-2 py-2">{c.alignedTimeframes}/3</td>
                <td className="px-2 py-2 text-xs">{istTime(c.candleAt)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="mt-4 text-sm text-slate-500">No fresh watch candidates available. See scan coverage and diagnostics above before interpreting an empty list.</p>}
        </>}
    </section>
  );
}
