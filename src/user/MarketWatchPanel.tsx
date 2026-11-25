import React, { useMemo, useState } from 'react';
import { BellPlus, Search } from 'lucide-react';
import type { MarketQuote } from '../types';

interface MarketWatchPanelProps {
  quotes: MarketQuote[];
  dataSource: string;
  onCreateAlert: (symbol: string) => void;
}

export const MarketWatchPanel: React.FC<MarketWatchPanelProps> = ({
  quotes,
  dataSource,
  onCreateAlert,
}) => {
  const [query, setQuery] = useState('');
  const [trendFilter, setTrendFilter] = useState<'all' | 'gainers' | 'losers'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return quotes.filter((item) => {
      if (q && !item.symbol.toLowerCase().includes(q) && !item.name.toLowerCase().includes(q)) {
        return false;
      }
      if (trendFilter === 'gainers' && item.changePct < 0) return false;
      if (trendFilter === 'losers' && item.changePct >= 0) return false;
      return true;
    });
  }, [quotes, query, trendFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Live Marketplace Watchlist
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Real-time quotes and Python technical indicators · Feed: {dataSource}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter symbol..."
              className="pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 w-44"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {([
              { id: 'all', label: 'All' },
              { id: 'gainers', label: 'Advancing' },
              { id: 'losers', label: 'Declining' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTrendFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  trendFilter === tab.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Symbol</th>
                <th className="py-3 px-4 text-right">Live Price</th>
                <th className="py-3 px-4 text-right">Change</th>
                <th className="py-3 px-4 text-right hidden md:table-cell">Day Range</th>
                <th className="py-3 px-4 text-right hidden sm:table-cell">VWAP</th>
                <th className="py-3 px-4 text-right">RSI (14)</th>
                <th className="py-3 px-4 text-right hidden lg:table-cell">Vol Surge</th>
                <th className="py-3 px-4 text-right">Alert</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No matching stocks found.
                  </td>
                </tr>
              ) : (
                filtered.map((q) => {
                  const isUp = q.changePct >= 0;
                  return (
                    <tr key={q.symbol} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-display font-semibold text-slate-900 dark:text-slate-100">{q.symbol}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                          {q.name}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        ₹{q.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-medium tabular-nums ${
                          isUp ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {isUp ? '+' : ''}
                        {q.changePct.toFixed(2)}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400 hidden md:table-cell">
                        {q.low.toFixed(0)} – {q.high.toFixed(0)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 hidden sm:table-cell">
                        ₹{q.vwap.toFixed(2)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums ${
                          q.rsi14 >= 70
                            ? 'text-red-600 dark:text-red-400'
                            : q.rsi14 <= 32
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {q.rsi14.toFixed(1)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400 hidden lg:table-cell">
                        {q.volSurge.toFixed(2)}x
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onCreateAlert(q.symbol)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <BellPlus className="w-3.5 h-3.5" />
                          <span>Alert</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
