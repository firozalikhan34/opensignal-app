import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  Clock,
  Minus,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { PriceChart } from '../components/PriceChart';
import { RiskCalculator } from '../components/RiskCalculator';
import { apiRequest } from '../lib/api';
import { useTheme } from '../lib/theme';
import type {
  IndexMarketQuote,
  IndexQuote,
  IndexSegment,
  IndicesDashboardPayload,
} from '../types';

interface IndicesPanelProps {
  liveIndices?: IndexQuote[];
  onCreateAlert: (symbol: string) => void;
  onPaperTrade?: (symbol: string) => void;
  onQuotesLoaded?: (quotes: IndexMarketQuote[]) => void;
}

type SegmentFilter = 'ALL' | IndexSegment;
type DirectionFilter = 'ALL' | 'BUY' | 'SELL';

const SEGMENT_LABELS: Record<IndexSegment, string> = {
  CORE: 'Core Benchmark',
  FNO_BROAD: 'F&O & Broad',
  SECTORAL: 'Sectoral Index',
};

function fmtPts(val: number): string {
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const IndicesPanel: React.FC<IndicesPanelProps> = ({
  liveIndices,
  onCreateAlert,
  onPaperTrade,
  onQuotesLoaded,
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [data, setData] = useState<IndicesDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [segmentFilter, setSegmentFilter] = useState<SegmentFilter>('ALL');
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>('ALL');
  const [query, setQuery] = useState('');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  const loadIndices = useCallback(async () => {
    try {
      const res = await apiRequest<IndicesDashboardPayload>('/api/market/indices');
      setData(res);
      setError(null);
      if (res.signals?.length) {
        setSelectedSymbol((prev) =>
          prev && res.signals.some((s) => s.symbol === prev)
            ? prev
            : res.signals[0].symbol
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Indices market data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadIndices();
  }, [loadIndices]);

  // Sync updated index quotes to parent after state commit (never inside setState updater)
  useEffect(() => {
    if (data?.quotes?.length && onQuotesLoaded) {
      onQuotesLoaded(data.quotes);
    }
  }, [data?.quotes, onQuotesLoaded]);

  // Keep NIFTY 50, SENSEX & BANK NIFTY synced at 1-second speed with SSE stream ticks
  const liveCoreMap = useMemo(() => {
    const map = new Map<string, IndexQuote>();
    for (const idx of liveIndices || []) {
      map.set(idx.symbol, idx);
    }
    return map;
  }, [liveIndices]);

  // Live 3-second tick polling across all 12 NSE/BSE indices
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const ticks = await apiRequest<{
          generatedAt: string;
          dataSource: string;
          benchmarks: IndicesDashboardPayload['benchmarks'];
          quoteTicks: Array<{
            symbol: string;
            ltp: number;
            prevClose: number;
            change: number;
            changePct: number;
            high: number;
            low: number;
            volume: number;
          }>;
        }>('/api/market/indices/ticks');

        const tickMap = new Map((ticks.quoteTicks || []).map((q) => [q.symbol, q]));
        setData((prev) => {
          if (!prev) return prev;
          const nextQuotes = prev.quotes.map((q) => {
            const t = tickMap.get(q.symbol);
            return t
              ? {
                  ...q,
                  ltp: t.ltp,
                  change: t.change,
                  changePct: t.changePct,
                  high: t.high,
                  low: t.low,
                  volume: t.volume > 0 ? t.volume : q.volume,
                }
              : q;
          });
          return {
            ...prev,
            generatedAt: ticks.generatedAt || prev.generatedAt,
            dataSource: ticks.dataSource || prev.dataSource,
            benchmarks: ticks.benchmarks?.length ? ticks.benchmarks : prev.benchmarks,
            quotes: nextQuotes,
            signals: prev.signals.map((sig) => {
              const t = tickMap.get(sig.symbol);
              return t ? { ...sig, ltp: t.ltp } : sig;
            }),
          };
        });
      } catch {
        // Keep prior state during transient polling hiccup
      }
    }, 3000);
    return () => clearInterval(timer);
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    setNotice(null);
    try {
      const res = await apiRequest<IndicesDashboardPayload>('/api/market/indices/refresh', {
        method: 'POST',
      });
      setData(res);
      setError(null);
      setNotice('Indices setups and live levels refreshed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh Indices opportunities');
    } finally {
      setRefreshing(false);
    }
  };

  const mergedBenchmarks = useMemo(() => {
    const base = data?.benchmarks || [];
    if (base.length === 0) return liveIndices || [];
    return base.map((bm) => {
      const live = liveCoreMap.get(bm.symbol);
      if (!live) return bm;
      return {
        ...bm,
        ltp: live.ltp,
        prevClose: live.prevClose,
        change: live.change,
        changePct: live.changePct,
        high: Math.max(bm.high || live.high, live.high),
        low: bm.low > 0 ? Math.min(bm.low, live.low) : live.low,
        sparkline: live.sparkline?.length ? live.sparkline : bm.sparkline,
      };
    });
  }, [data?.benchmarks, liveCoreMap, liveIndices]);

  const mergedQuotes = useMemo(() => {
    return (data?.quotes || []).map((q) => {
      const live = liveCoreMap.get(q.symbol);
      return live
        ? {
            ...q,
            ltp: live.ltp,
            change: live.change,
            changePct: live.changePct,
            high: Math.max(q.high || live.high, live.high),
            low: q.low > 0 ? Math.min(q.low, live.low) : live.low,
          }
        : q;
    });
  }, [data?.quotes, liveCoreMap]);

  const mergedSignals = useMemo(() => {
    return (data?.signals || []).map((sig) => {
      const live = liveCoreMap.get(sig.symbol);
      return live ? { ...sig, ltp: live.ltp } : sig;
    });
  }, [data?.signals, liveCoreMap]);

  const segmentCounts = useMemo(() => {
    return {
      ALL: mergedSignals.length,
      CORE: mergedSignals.filter((s) => s.indexSegment === 'CORE').length,
      FNO_BROAD: mergedSignals.filter((s) => s.indexSegment === 'FNO_BROAD').length,
      SECTORAL: mergedSignals.filter((s) => s.indexSegment === 'SECTORAL').length,
    };
  }, [mergedSignals]);

  const segmentSignals = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return mergedSignals.filter((s) => {
      if (segmentFilter !== 'ALL' && s.indexSegment !== segmentFilter) return false;
      if (
        qLower &&
        !s.symbol.toLowerCase().includes(qLower) &&
        !s.name.toLowerCase().includes(qLower) &&
        !s.sector.toLowerCase().includes(qLower)
      ) {
        return false;
      }
      return true;
    });
  }, [mergedSignals, segmentFilter, query]);

  const buyCount = useMemo(
    () => segmentSignals.filter((s) => s.direction === 'BUY').length,
    [segmentSignals]
  );
  const sellCount = useMemo(
    () => segmentSignals.filter((s) => s.direction === 'SELL').length,
    [segmentSignals]
  );

  const filteredSignals = useMemo(() => {
    if (directionFilter === 'ALL') return segmentSignals;
    return segmentSignals.filter((s) => s.direction === directionFilter);
  }, [segmentSignals, directionFilter]);

  const activeSignal =
    filteredSignals.find((s) => s.symbol === selectedSymbol) ||
    filteredSignals[0] ||
    mergedSignals[0] ||
    null;

  const quoteMap = useMemo(() => {
    const map = new Map<string, IndexMarketQuote>();
    for (const q of mergedQuotes) {
      map.set(q.symbol, q);
    }
    return map;
  }, [mergedQuotes]);

  const handleInspect = (sym: string) => {
    setSelectedSymbol(sym);
    workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-36 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
          <div className="lg:col-span-7 h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="px-4 py-3 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadIndices}
            className="px-3 py-1 text-xs font-semibold bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 rounded-lg cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Core Live Indices Cards: NIFTY 50, SENSEX, BANK NIFTY */}
      {mergedBenchmarks.length > 0 && (
        <section
          aria-label="Core Benchmark Indices"
          className="grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          {mergedBenchmarks.map((idx) => {
            const isUp = idx.change >= 0;
            const pts = idx.sparkline || [];
            const minS = pts.length ? Math.min(...pts) : idx.ltp;
            const maxS = pts.length ? Math.max(...pts) : idx.ltp;
            const spanS = Math.max(maxS - minS, 0.01);
            const coords = pts.map((val, i) => {
              const x = pts.length > 1 ? (i / (pts.length - 1)) * 108 : 54;
              const y = 34 - ((val - minS) / spanS) * 28;
              return { x, y };
            });
            const poly = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
            const areaPath =
              coords.length > 1
                ? `M ${coords[0].x.toFixed(1)},36 L ${coords
                    .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
                    .join(' L ')} L ${coords[coords.length - 1].x.toFixed(1)},36 Z`
                : '';
            const lastPt = coords[coords.length - 1];
            const recentDelta =
              pts.length >= 6 ? pts[pts.length - 1] - pts[pts.length - 6] : idx.change;
            const momentum =
              idx.changePct >= 0.75 && recentDelta >= 0
                ? { label: 'Strong Uptrend', tone: 'up' as const }
                : idx.changePct >= 0.15
                ? { label: 'Bullish Drift', tone: 'up' as const }
                : idx.changePct <= -0.75 && recentDelta <= 0
                ? { label: 'Strong Downtrend', tone: 'down' as const }
                : idx.changePct <= -0.15
                ? { label: 'Bearish Drift', tone: 'down' as const }
                : { label: 'Range-Bound', tone: 'flat' as const };

            const daySpan = Math.max(idx.high - idx.low, 0.01);
            const rangePosPct = Math.max(
              0,
              Math.min(100, ((idx.ltp - idx.low) / daySpan) * 100)
            );
            const gradId = `indices-bm-${idx.symbol}`;
            const strokeColor =
              momentum.tone === 'flat'
                ? isDark
                  ? '#94A3B8'
                  : '#64748B'
                : isUp
                ? isDark
                  ? '#10B981'
                  : '#059669'
                : isDark
                ? '#F87171'
                : '#DC2626';
            const isActiveCard = activeSignal?.symbol === idx.symbol;

            return (
              <button
                key={idx.symbol}
                type="button"
                onClick={() => handleInspect(idx.symbol)}
                className={`text-left bg-white dark:bg-slate-900 border rounded-xl p-4 sm:p-5 flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                  isActiveCard
                    ? 'border-blue-500 dark:border-blue-500'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <span className="font-display font-semibold text-slate-800 dark:text-slate-200">
                      {idx.label}
                    </span>
                    <span>· {idx.exchange}</span>
                  </div>
                  <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtPts(idx.ltp)}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono font-semibold tabular-nums">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        isUp
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {isUp ? (
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                      )}
                      {isUp ? '+' : ''}
                      {idx.change.toFixed(2)} ({isUp ? '+' : ''}
                      {idx.changePct.toFixed(2)}%)
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 font-sans text-[11px] font-medium ${
                        momentum.tone === 'up'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : momentum.tone === 'down'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {momentum.tone === 'up' ? (
                        <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                      ) : momentum.tone === 'down' ? (
                        <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Minus className="w-3.5 h-3.5 shrink-0" />
                      )}
                      {momentum.label}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-end justify-between gap-2 shrink-0 w-28">
                  {coords.length > 1 && (
                    <svg
                      viewBox="0 0 108 38"
                      className="w-28 h-10 overflow-visible"
                      aria-label={`${idx.label} intraday trend sparkline`}
                    >
                      <defs>
                        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
                          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
                        </linearGradient>
                      </defs>
                      <path d={areaPath} fill={`url(#${gradId})`} />
                      <polyline
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth="1.85"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={poly}
                      />
                      {lastPt && (
                        <circle
                          cx={lastPt.x}
                          cy={lastPt.y}
                          r="2.75"
                          fill={strokeColor}
                        />
                      )}
                    </svg>
                  )}
                  <div className="w-full space-y-1">
                    <div
                      className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden"
                      title={`Day range position: ${rangePosPct.toFixed(0)}%`}
                    >
                      <div
                        className={`h-full ${
                          isUp
                            ? 'bg-emerald-600 dark:bg-emerald-500'
                            : 'bg-red-600 dark:bg-red-500'
                        }`}
                        style={{ width: `${rangePosPct.toFixed(0)}%` }}
                      />
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap text-right">
                      L {idx.low.toLocaleString('en-IN', { maximumFractionDigits: 0 })} · H{' '}
                      {idx.high.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </section>
      )}

      {/* Header, Filters & Workbench */}
      {data && (
        <section ref={workbenchRef} className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Indices Live Signals &amp; Recommendations ({filteredSignals.length}) ·{' '}
                <span className="font-mono text-base text-emerald-700 dark:text-emerald-400">
                  {buyCount} BUY
                </span>{' '}
                &amp;{' '}
                <span className="font-mono text-base text-red-600 dark:text-red-400">
                  {sellCount} SELL
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                NIFTY 50, SENSEX, BANK NIFTY, FINNIFTY &amp; Sectoral Indices · {data.dataSource} · Updated{' '}
                <span className="font-mono tabular-nums">
                  {new Date(data.generatedAt).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
                {notice && (
                  <span className="font-medium text-blue-700 dark:text-blue-400"> · {notice}</span>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search NIFTY, SENSEX, BANK..."
                  aria-label="Filter Indian indices"
                  className="pl-8 pr-3 py-1.5 w-52 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Scanning...' : 'Refresh Indices'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
              {([
                { key: 'ALL', label: `All Indices (${segmentCounts.ALL})` },
                { key: 'CORE', label: `Nifty · Sensex · Bank (${segmentCounts.CORE})` },
                { key: 'FNO_BROAD', label: `F&O & Broad (${segmentCounts.FNO_BROAD})` },
                { key: 'SECTORAL', label: `Sectoral (${segmentCounts.SECTORAL})` },
              ] as const).map((seg) => (
                <button
                  key={seg.key}
                  type="button"
                  onClick={() => setSegmentFilter(seg.key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    segmentFilter === seg.key
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {seg.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
              {([
                { key: 'ALL', label: `All (${segmentSignals.length})` },
                { key: 'BUY', label: `BUY (${buyCount})` },
                { key: 'SELL', label: `SELL (${sellCount})` },
              ] as const).map((dir) => (
                <button
                  key={dir.key}
                  type="button"
                  onClick={() => setDirectionFilter(dir.key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    directionFilter === dir.key
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {dir.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden lg:max-h-[840px] lg:overflow-y-auto">
              {filteredSignals.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No indices match the selected filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSegmentFilter('ALL');
                      setDirectionFilter('ALL');
                      setQuery('');
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 rounded-lg cursor-pointer"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                filteredSignals.map((sig) => {
                  const isSelected = activeSignal?.symbol === sig.symbol;
                  const isBuy = sig.direction === 'BUY';
                  const q = quoteMap.get(sig.symbol);
                  const chgUp = (q?.changePct ?? 0) >= 0;
                  const segName = sig.indexSegment ? SEGMENT_LABELS[sig.indexSegment] : 'Index';

                  return (
                    <button
                      key={sig.symbol}
                      type="button"
                      onClick={() => setSelectedSymbol(sig.symbol)}
                      className={`w-full text-left p-4 sm:p-5 transition-colors cursor-pointer block ${
                        isSelected
                          ? 'bg-slate-50 dark:bg-slate-800/80'
                          : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${
                                isBuy
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                                  : 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800/80'
                              }`}
                            >
                              {isBuy ? (
                                <ArrowUpRight className="w-3 h-3" />
                              ) : (
                                <ArrowDownRight className="w-3 h-3" />
                              )}
                              {sig.direction}
                            </span>
                            <span className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                              {sig.symbol}
                            </span>
                            {isSelected && (
                              <span className="text-[11px] font-medium text-blue-700 dark:text-blue-400">
                                Viewing
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                            {sig.name} · {segName}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {fmtPts(sig.ltp)}
                          </div>
                          <div
                            className={`text-[11px] font-mono tabular-nums ${
                              chgUp
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {q
                              ? `${chgUp ? '+' : ''}${q.changePct.toFixed(2)}%`
                              : `R:R ${sig.riskRewardRatio}`}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
                        <div>
                          <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                            Entry
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {fmtPts(sig.entryPrice)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                            Target 1
                          </span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {fmtPts(sig.targetPrice1)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                            Stop Loss
                          </span>
                          <span className="font-semibold text-red-600 dark:text-red-400">
                            {fmtPts(sig.stopLoss)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>
                          MTF {sig.mtf ? `${sig.mtf.alignedCount}/3` : '—'} · Win{' '}
                          {sig.backtest ? `${sig.backtest.winRatePct.toFixed(0)}%` : '—'} · PCR{' '}
                          {sig.optionStructure ? sig.optionStructure.pcr.toFixed(2) : '—'}
                        </span>
                        <span className="inline-flex items-center gap-2">
                          {sig.signalTimeIST && (
                            <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                              <Clock className="w-3 h-3 shrink-0" />
                              {sig.signalTimeIST}
                            </span>
                          )}
                          <span>R:R {sig.riskRewardRatio}</span>
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {activeSignal && (
              <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-mono font-semibold rounded border ${
                          activeSignal.direction === 'BUY'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                            : 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800/80'
                        }`}
                      >
                        {activeSignal.direction === 'BUY' ? (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowDownRight className="w-3.5 h-3.5" />
                        )}
                        {activeSignal.direction} SIGNAL
                      </span>
                      <h3 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                        {activeSignal.symbol} · {activeSignal.name}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono tabular-nums">
                      {activeSignal.sector} · RSI(14) {activeSignal.rsi14} · VWAP{' '}
                      {fmtPts(activeSignal.vwap)} · {activeSignal.conviction} Conviction
                      {activeSignal.signalTimeIST ? ` · Generated ${activeSignal.signalTimeIST}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {onPaperTrade && (
                      <button
                        type="button"
                        onClick={() => onPaperTrade(activeSignal.symbol)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        <span>Paper Trade</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onCreateAlert(activeSignal.symbol)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <BellPlus className="w-3.5 h-3.5" />
                      <span>Set Alert</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Live Level</div>
                    <div className="text-base font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {fmtPts(activeSignal.ltp)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Entry Level</div>
                    <div className="text-base font-mono font-bold tabular-nums text-blue-700 dark:text-blue-400">
                      {fmtPts(activeSignal.entryPrice)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Target 1</div>
                    <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {fmtPts(activeSignal.targetPrice1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Target 2</div>
                    <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {fmtPts(activeSignal.targetPrice2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Stop Loss</div>
                    <div className="text-base font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                      {fmtPts(activeSignal.stopLoss)}
                    </div>
                  </div>
                </div>

                <PriceChart signal={activeSignal} />

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Multi-Timeframe (15m/1H/1D)
                    </div>
                    {activeSignal.mtf ? (
                      <>
                        <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {activeSignal.mtf.alignedCount}/3 Aligned
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          15m {activeSignal.mtf.tf15m.slice(0, 4)} · 1H{' '}
                          {activeSignal.mtf.tf1h.slice(0, 4)} · 1D{' '}
                          {activeSignal.mtf.tf1d.slice(0, 4)}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-500 dark:text-slate-400">Calculating</div>
                    )}
                  </div>

                  <div className="space-y-1 sm:border-l sm:border-slate-100 dark:sm:border-slate-800 sm:pl-4">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Options OI &amp; Strike Levels
                    </div>
                    {activeSignal.optionStructure ? (
                      <>
                        <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          PCR {activeSignal.optionStructure.pcr.toFixed(2)} · Max Pain{' '}
                          {activeSignal.optionStructure.maxPain.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          CW {activeSignal.optionStructure.callWall.toLocaleString('en-IN')} · PW{' '}
                          {activeSignal.optionStructure.putWall.toLocaleString('en-IN')}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-500 dark:text-slate-400">Unavailable</div>
                    )}
                  </div>

                  <div className="space-y-1 xl:border-l xl:border-slate-100 dark:xl:border-slate-800 xl:pl-4">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Walk-Forward Backtest
                    </div>
                    {activeSignal.backtest ? (
                      <>
                        <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {activeSignal.backtest.winRatePct.toFixed(1)}% Win (
                          {activeSignal.backtest.wins}W/{activeSignal.backtest.losses}L)
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          Avg {activeSignal.backtest.avgReturnR >= 0 ? '+' : ''}
                          {activeSignal.backtest.avgReturnR.toFixed(2)}R · Weight{' '}
                          {activeSignal.backtest.calibrationWeight.toFixed(2)}x
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-500 dark:text-slate-400">Insufficient bars</div>
                    )}
                  </div>

                  <div className="space-y-1 sm:border-l sm:border-slate-100 dark:sm:border-slate-800 sm:pl-4">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Relative Strength vs. NIFTY 50
                    </div>
                    <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeSignal.sectorStatus ?? 'INLINE'} (
                      {(activeSignal.sectorRelativeStrength ?? 0) >= 0 ? '+' : ''}
                      {(activeSignal.sectorRelativeStrength ?? 0).toFixed(2)}%)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeSignal.indexSegment ? SEGMENT_LABELS[activeSignal.indexSegment] : 'Index'}
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Python Technical Indicators
                  </h4>
                  <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    {activeSignal.technicalReasons.map((reason, idx) => (
                      <li key={idx} className="leading-relaxed">
                        · {reason}
                      </li>
                    ))}
                    <li className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      · Pivot R1 {fmtPts(activeSignal.pivotR1)} · S1 {fmtPts(activeSignal.pivotS1)}
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                  <RiskCalculator signal={activeSignal} vixRegime={data.vixRegime} />
                </div>
              </div>
            )}
          </div>

          {/* All Indices Live Price & Recommendations Matrix */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Indices Live Price &amp; Recommendation Matrix ({filteredSignals.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Live spot levels and technical BUY/SELL levels across NIFTY 50, SENSEX, BANK NIFTY &amp; sectoral indices
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                1s core SSE · 3s sector refresh
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4">Index &amp; Segment</th>
                    <th className="py-3 px-3">Call</th>
                    <th className="py-3 px-3">Signal Time</th>
                    <th className="py-3 px-3 text-right">Live Level</th>
                    <th className="py-3 px-3 text-right">Day %</th>
                    <th className="py-3 px-3 text-right">Entry</th>
                    <th className="py-3 px-3 text-right">Target 1</th>
                    <th className="py-3 px-3 text-right">Target 2</th>
                    <th className="py-3 px-3 text-right">Stop Loss</th>
                    <th className="py-3 px-3 text-right">RSI(14)</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredSignals.map((sig) => {
                    const q = quoteMap.get(sig.symbol);
                    const chgPct = q?.changePct ?? 0;
                    const up = chgPct >= 0;
                    const isBuy = sig.direction === 'BUY';
                    const segName = sig.indexSegment ? SEGMENT_LABELS[sig.indexSegment] : 'Index';

                    return (
                      <tr
                        key={`row-${sig.symbol}`}
                        className={`transition-colors ${
                          activeSignal?.symbol === sig.symbol
                            ? 'bg-slate-50 dark:bg-slate-800/60'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => handleInspect(sig.symbol)}
                            className="text-left cursor-pointer group"
                          >
                            <div className="font-display font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400">
                              {sig.symbol}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {sig.name} · {segName}
                            </div>
                          </button>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${
                              isBuy
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                                : 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800/80'
                            }`}
                          >
                            {isBuy ? (
                              <ArrowUpRight className="w-3 h-3" />
                            ) : (
                              <ArrowDownRight className="w-3 h-3" />
                            )}
                            {sig.direction}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {sig.signalTimeIST || '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {fmtPts(sig.ltp)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-semibold tabular-nums ${
                            up
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {up ? '+' : ''}
                          {chgPct.toFixed(2)}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-blue-700 dark:text-blue-400">
                          {fmtPts(sig.entryPrice)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {fmtPts(sig.targetPrice1)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {fmtPts(sig.targetPrice2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                          {fmtPts(sig.stopLoss)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {sig.rsi14.toFixed(1)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleInspect(sig.symbol)}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                            >
                              Chart
                            </button>
                            <button
                              type="button"
                              onClick={() => onCreateAlert(sig.symbol)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                            >
                              <BellPlus className="w-3.5 h-3.5" />
                              <span>Alert</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
