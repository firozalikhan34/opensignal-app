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
} from 'lucide-react';
import { PriceChart } from '../components/PriceChart';
import { RiskCalculator } from '../components/RiskCalculator';
import { apiRequest } from '../lib/api';
import { useTheme } from '../lib/theme';
import type { MscDashboardPayload, MscQuote, MscSegment } from '../types';

interface MscPanelProps {
  onCreateAlert: (symbol: string) => void;
  onQuotesLoaded?: (quotes: MscQuote[]) => void;
}

type SegmentFilter = 'ALL' | MscSegment;
type DirectionFilter = 'ALL' | 'BUY' | 'SELL';

const SEGMENT_LABELS: Record<MscSegment, string> = {
  MCX: 'MCX & Commodity',
  MSCI: 'MSCI India',
  MID_SMALL: 'Mid & Small Cap',
};

export const MscPanel: React.FC<MscPanelProps> = ({
  onCreateAlert,
  onQuotesLoaded,
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [data, setData] = useState<MscDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [segmentFilter, setSegmentFilter] = useState<SegmentFilter>('ALL');
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>('ALL');
  const [query, setQuery] = useState('');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  const loadMsc = useCallback(async () => {
    try {
      const res = await apiRequest<MscDashboardPayload>('/api/market/msc');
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
      setError(err instanceof Error ? err.message : 'Unable to load MSC market data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMsc();
  }, [loadMsc]);

  // Sync updated MSC quotes to parent after state commit (never inside setState updater)
  useEffect(() => {
    if (data?.quotes?.length && onQuotesLoaded) {
      onQuotesLoaded(data.quotes);
    }
  }, [data?.quotes, onQuotesLoaded]);

  // Live 3-second tick updates for MSC commodity benchmarks and NSE MSC stocks
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const ticks = await apiRequest<{
          generatedAt: string;
          dataSource: string;
          benchmarks: MscDashboardPayload['benchmarks'];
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
        }>('/api/market/msc/ticks');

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
        // Keep current prices across transient polling hiccups
      }
    }, 3000);
    return () => clearInterval(timer);
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    setNotice(null);
    try {
      const res = await apiRequest<MscDashboardPayload>('/api/market/msc/refresh', {
        method: 'POST',
      });
      setData(res);
      setError(null);
      setNotice('MSC setups and live prices refreshed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh MSC opportunities');
    } finally {
      setRefreshing(false);
    }
  };

  const segmentCounts = useMemo(() => {
    const signals = data?.signals || [];
    return {
      ALL: signals.length,
      MCX: signals.filter((s) => s.mscSegment === 'MCX').length,
      MSCI: signals.filter((s) => s.mscSegment === 'MSCI').length,
      MID_SMALL: signals.filter((s) => s.mscSegment === 'MID_SMALL').length,
    };
  }, [data?.signals]);

  const segmentSignals = useMemo(() => {
    const signals = data?.signals || [];
    const qLower = query.trim().toLowerCase();
    return signals.filter((s) => {
      if (segmentFilter !== 'ALL' && s.mscSegment !== segmentFilter) return false;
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
  }, [data?.signals, segmentFilter, query]);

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
    data?.signals?.[0] ||
    null;

  const quoteMap = useMemo(() => {
    const map = new Map<string, MscQuote>();
    for (const q of data?.quotes || []) {
      map.set(q.symbol, q);
    }
    return map;
  }, [data?.quotes]);

  const handleInspectFromTable = (sym: string) => {
    setSelectedSymbol(sym);
    workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-32 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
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
            onClick={loadMsc}
            className="px-3 py-1 text-xs font-semibold bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 rounded-lg cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Live Commodity & MCX Benchmark Cards */}
      {data?.benchmarks && data.benchmarks.length > 0 && (
        <section
          aria-label="Live Commodity & MCX Benchmarks"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {data.benchmarks.map((bm) => {
            const isUp = bm.change >= 0;
            const pts = bm.sparkline || [];
            const minS = pts.length ? Math.min(...pts) : bm.ltp;
            const maxS = pts.length ? Math.max(...pts) : bm.ltp;
            const spanS = Math.max(maxS - minS, 0.0001);
            const coords = pts.map((val, i) => {
              const x = pts.length > 1 ? (i / (pts.length - 1)) * 96 : 48;
              const y = 32 - ((val - minS) / spanS) * 26;
              return { x, y };
            });
            const poly = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
            const areaPath =
              coords.length > 1
                ? `M ${coords[0].x.toFixed(1)},34 L ${coords
                    .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
                    .join(' L ')} L ${coords[coords.length - 1].x.toFixed(1)},34 Z`
                : '';
            const lastPt = coords[coords.length - 1];
            const momentumTone =
              bm.changePct >= 0.25 ? 'up' : bm.changePct <= -0.25 ? 'down' : 'flat';
            const momentumLabel =
              bm.changePct >= 1.0
                ? 'Strong Uptrend'
                : bm.changePct >= 0.25
                ? 'Bullish Drift'
                : bm.changePct <= -1.0
                ? 'Strong Downtrend'
                : bm.changePct <= -0.25
                ? 'Bearish Drift'
                : 'Range-Bound';

            const strokeColor =
              momentumTone === 'flat'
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

            const gradId = `msc-bm-${bm.symbol}`;
            const daySpan = Math.max(bm.high - bm.low, 0.0001);
            const rangePosPct = Math.max(0, Math.min(100, ((bm.ltp - bm.low) / daySpan) * 100));
            const prefix = bm.unit ?? '₹';

            return (
              <div
                key={bm.symbol}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-display font-semibold text-slate-800 dark:text-slate-200">
                        {bm.label}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {bm.exchange}
                    </div>
                  </div>
                  {coords.length > 1 && (
                    <svg
                      viewBox="0 0 96 36"
                      className="w-20 h-8 overflow-visible shrink-0"
                      aria-label={`${bm.label} intraday trend sparkline`}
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
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={poly}
                      />
                      {lastPt && (
                        <circle cx={lastPt.x} cy={lastPt.y} r="2.5" fill={strokeColor} />
                      )}
                    </svg>
                  )}
                </div>

                <div>
                  <div className="text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {prefix}
                    {bm.ltp.toLocaleString('en-IN', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] font-mono font-semibold tabular-nums">
                    <span
                      className={`inline-flex items-center gap-0.5 ${
                        isUp
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {isUp ? (
                        <ArrowUpRight className="w-3 h-3 shrink-0" />
                      ) : (
                        <ArrowDownRight className="w-3 h-3 shrink-0" />
                      )}
                      {isUp ? '+' : ''}
                      {bm.changePct.toFixed(2)}%
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-sans font-medium ${
                        momentumTone === 'up'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : momentumTone === 'down'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {momentumTone === 'up' ? (
                        <TrendingUp className="w-3 h-3 shrink-0" />
                      ) : momentumTone === 'down' ? (
                        <TrendingDown className="w-3 h-3 shrink-0" />
                      ) : (
                        <Minus className="w-3 h-3 shrink-0" />
                      )}
                      {momentumLabel}
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div
                    className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden"
                    title={`Day range position: ${rangePosPct.toFixed(0)}%`}
                  >
                    <div
                      className={`h-full ${
                        isUp ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-red-600 dark:bg-red-500'
                      }`}
                      style={{ width: `${rangePosPct.toFixed(0)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <span>
                      L {prefix}
                      {bm.low.toLocaleString('en-IN', {
                        maximumFractionDigits: bm.low >= 1000 ? 0 : 1,
                      })}
                    </span>
                    <span>
                      H {prefix}
                      {bm.high.toLocaleString('en-IN', {
                        maximumFractionDigits: bm.high >= 1000 ? 0 : 1,
                      })}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Header, Segment Selector & Filter Controls */}
      {data && (
        <section ref={workbenchRef} className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                MSC Live Signals &amp; Stock Recommendations ({filteredSignals.length}) ·{' '}
                <span className="font-mono text-base text-emerald-700 dark:text-emerald-400">
                  {buyCount} BUY
                </span>{' '}
                &amp;{' '}
                <span className="font-mono text-base text-red-600 dark:text-red-400">
                  {sellCount} SELL
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                MCX Commodity-linked stocks, MSCI India leaders &amp; Mid-Small Cap movers ·{' '}
                {data.dataSource} · Updated{' '}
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
                  placeholder="Search MCX, TRENT, VEDL..."
                  aria-label="Filter MSC stocks"
                  className="pl-8 pr-3 py-1.5 w-48 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Scanning...' : 'Refresh MSC'}</span>
              </button>
            </div>
          </div>

          {/* Segment & Direction Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
              {([
                { key: 'ALL', label: `All MSC (${segmentCounts.ALL})` },
                { key: 'MCX', label: `MCX & Commodities (${segmentCounts.MCX})` },
                { key: 'MSCI', label: `MSCI India (${segmentCounts.MSCI})` },
                { key: 'MID_SMALL', label: `Mid & Small Cap (${segmentCounts.MID_SMALL})` },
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

          {/* Split-Pane Signal Selector + Deep-Dive Workbench */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden lg:max-h-[840px] lg:overflow-y-auto">
              {filteredSignals.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No MSC setups match the active segment or search filter.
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
                  const segName = sig.mscSegment ? SEGMENT_LABELS[sig.mscSegment] : 'MSC';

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
                            ₹{sig.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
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
                            ₹{sig.entryPrice.toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                            Target 1
                          </span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            ₹{sig.targetPrice1.toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                            Stop Loss
                          </span>
                          <span className="font-semibold text-red-600 dark:text-red-400">
                            ₹{sig.stopLoss.toFixed(2)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>
                          MTF {sig.mtf ? `${sig.mtf.alignedCount}/3` : '—'} · Win{' '}
                          {sig.backtest ? `${sig.backtest.winRatePct.toFixed(0)}%` : '—'} · RSI{' '}
                          {sig.rsi14.toFixed(1)}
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
                      {activeSignal.mscSegment ? SEGMENT_LABELS[activeSignal.mscSegment] : 'MSC'} ·{' '}
                      {activeSignal.sector} · RSI(14) {activeSignal.rsi14} · VWAP ₹
                      {activeSignal.vwap.toFixed(2)} · Vol {activeSignal.volSurge}x ·{' '}
                      {activeSignal.conviction} Conviction
                      {activeSignal.signalTimeIST ? ` · Generated ${activeSignal.signalTimeIST}` : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onCreateAlert(activeSignal.symbol)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <BellPlus className="w-3.5 h-3.5" />
                    <span>Set Alert</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Live Price</div>
                    <div className="text-base font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      ₹{activeSignal.ltp.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Entry Level</div>
                    <div className="text-base font-mono font-bold tabular-nums text-blue-700 dark:text-blue-400">
                      ₹{activeSignal.entryPrice.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Target 1</div>
                    <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      ₹{activeSignal.targetPrice1.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Target 2</div>
                    <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      ₹{activeSignal.targetPrice2.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Stop Loss</div>
                    <div className="text-base font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                      ₹{activeSignal.stopLoss.toFixed(2)}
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
                      Strike Walls &amp; OI Bias
                    </div>
                    {activeSignal.optionStructure ? (
                      <>
                        <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          PCR {activeSignal.optionStructure.pcr.toFixed(2)} · Max Pain ₹
                          {activeSignal.optionStructure.maxPain}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          CW ₹{activeSignal.optionStructure.callWall} · PW ₹
                          {activeSignal.optionStructure.putWall}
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
                      MSC Relative Strength
                    </div>
                    <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeSignal.sectorStatus ?? 'INLINE'} (
                      {(activeSignal.sectorRelativeStrength ?? 0) >= 0 ? '+' : ''}
                      {(activeSignal.sectorRelativeStrength ?? 0).toFixed(2)}%)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      vs. MSC Basket Median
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
                      · Pivot R1 ₹{activeSignal.pivotR1} · S1 ₹{activeSignal.pivotS1}
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                  <RiskCalculator signal={activeSignal} vixRegime={data.vixRegime} />
                </div>
              </div>
            )}
          </div>

          {/* All MSC Live Prices & Recommendations Matrix */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  MSC Live Price &amp; Recommendation Matrix ({filteredSignals.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Real-time NSE prices and quantitative BUY/SELL levels across MCX, MSCI India &amp; Mid-Small Cap stocks
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                3s live tick refresh
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4">Symbol &amp; Category</th>
                    <th className="py-3 px-3">Call</th>
                    <th className="py-3 px-3">Signal Time</th>
                    <th className="py-3 px-3 text-right">Live Price</th>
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
                    const segName = sig.mscSegment ? SEGMENT_LABELS[sig.mscSegment] : 'MSC';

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
                            onClick={() => handleInspectFromTable(sig.symbol)}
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
                          ₹{sig.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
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
                          ₹{sig.entryPrice.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          ₹{sig.targetPrice1.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          ₹{sig.targetPrice2.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                          ₹{sig.stopLoss.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {sig.rsi14.toFixed(1)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleInspectFromTable(sig.symbol)}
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
