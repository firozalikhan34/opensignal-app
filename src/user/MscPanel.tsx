import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Minus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Wallet,
  XCircle,
} from 'lucide-react';
import { InstrumentSearchBar } from '../components/InstrumentSearchBar';
import { PriceChart } from '../components/PriceChart';
import { RiskCalculator } from '../components/RiskCalculator';
import { apiRequest } from '../lib/api';
import { getIndianMarketSessionStatus } from '../lib/marketHours';
import { useTheme } from '../lib/theme';
import type { MscDashboardPayload, MscQuote, MscSegment } from '../types';

interface MscPanelProps {
  onCreateAlert: (symbol: string) => void;
  onPaperTrade?: (symbol: string) => void;
  onQuotesLoaded?: (quotes: MscQuote[]) => void;
}

type SegmentFilter = 'ALL' | MscSegment;
type DirectionFilter = 'ALL' | 'BUY' | 'SELL';

const SEGMENT_LABELS: Record<MscSegment, string> = {
  PRECIOUS: 'Precious Metals',
  ENERGY: 'Energy',
  BASE_METALS: 'Base Metals',
  COMEX: 'COMEX Global (USD)',
};

function fmtPrice(val: number, unit?: string, maxFrac = 2): string {
  const prefix = unit === '$' ? '$' : '₹';
  const locale = unit === '$' ? 'en-US' : 'en-IN';
  const minFrac = maxFrac >= 2 ? 2 : 0;
  return `${prefix}${val.toLocaleString(locale, {
    minimumFractionDigits: minFrac,
    maximumFractionDigits: maxFrac,
  })}`;
}

export const MscPanel: React.FC<MscPanelProps> = ({
  onCreateAlert,
  onPaperTrade,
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
  const [showRejectedLog, setShowRejectedLog] = useState(false);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  const loadMsc = useCallback(async () => {
    try {
      const res = await apiRequest<MscDashboardPayload>('/api/market/msc');
      if (!res || !Array.isArray(res.signals)) {
        throw new Error('Commodities feed returned an incomplete response. Please retry.');
      }
      setData(res);
      setError(null);
      if (res.signals.length > 0) {
        setSelectedSymbol((prev) =>
          prev && res.signals.some((s) => s.symbol === prev)
            ? prev
            : res.signals[0].symbol
        );
      } else {
        setSelectedSymbol(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Commodities market data');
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

  // Keep selectedSymbol valid whenever qualified signals change
  useEffect(() => {
    const signals = data?.signals || [];
    if (signals.length === 0) {
      if (selectedSymbol !== null) setSelectedSymbol(null);
      return;
    }
    if (!selectedSymbol || !signals.some((s) => s.symbol === selectedSymbol)) {
      setSelectedSymbol(signals[0].symbol);
    }
  }, [data?.signals, selectedSymbol]);

  // Live 3-second tick updates for Commodities benchmarks & NSE stocks (freezes NSE stocks at 15:40 IST; pauses completely after MCX closes)
  useEffect(() => {
    const timer = setInterval(async () => {
      const session = getIndianMarketSessionStatus();
      if (!session.isLive && !session.isMcxOpen && !data?.researchRunning) {
        return;
      }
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
            unit?: string;
            currency?: string;
          }>;
          signals?: MscDashboardPayload['signals'];
          rejectedSetups?: MscDashboardPayload['rejectedSetups'];
          committeeSummary?: MscDashboardPayload['committeeSummary'];
          briefError?: string | null;
          researchRunning?: boolean;
        }>('/api/market/msc/ticks');

        const tickMap = new Map((ticks.quoteTicks || []).map((q) => [q.symbol, q]));
        setData((prev) => {
          if (!prev) return prev;
          const nextQuotes = (prev.quotes || []).map((q) => {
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
                  unit: t.unit ?? q.unit,
                  currency: t.currency ?? q.currency,
                }
              : q;
          });
          const baseSignals = Array.isArray(ticks.signals)
            ? ticks.signals
            : prev.signals || [];
          return {
            ...prev,
            generatedAt: ticks.generatedAt || prev.generatedAt,
            dataSource: ticks.dataSource || prev.dataSource,
            benchmarks: ticks.benchmarks?.length ? ticks.benchmarks : prev.benchmarks,
            quotes: nextQuotes,
            signals: baseSignals.map((sig) => {
              const t = tickMap.get(sig.symbol);
              return t ? { ...sig, ltp: t.ltp } : sig;
            }),
            rejectedSetups: Array.isArray(ticks.rejectedSetups)
              ? ticks.rejectedSetups
              : prev.rejectedSetups,
            committeeSummary: ticks.committeeSummary ?? prev.committeeSummary,
            briefError:
              ticks.briefError !== undefined ? ticks.briefError : prev.briefError,
            researchRunning:
              ticks.researchRunning !== undefined
                ? ticks.researchRunning
                : prev.researchRunning,
          };
        });
      } catch {
        // Keep current prices across transient polling hiccups
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [data?.researchRunning]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setNotice(null);
    try {
      const res = await apiRequest<MscDashboardPayload>('/api/market/msc/refresh', {
        method: 'POST',
      });
      if (!res || !Array.isArray(res.signals)) {
        throw new Error('Commodities rescan returned an incomplete response. Please retry.');
      }
      setData(res);
      setError(null);
      if (res.signals.length === 0) {
        setSelectedSymbol(null);
        setNotice('Stand aside: 0 Commodities setups met all quality & AI committee gates');
      } else {
        setSelectedSymbol((prev) =>
          prev && res.signals.some((s) => s.symbol === prev)
            ? prev
            : res.signals[0].symbol
        );
        setNotice(
          `Approved ${res.signals.length} qualified Commodities setup${
            res.signals.length === 1 ? '' : 's'
          }: ${res.signals.map((s) => s.symbol).join(', ')}`
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to refresh Commodities opportunities'
      );
    } finally {
      setRefreshing(false);
    }
  };

  const mscSignals = data?.signals || [];

  const segmentCounts = useMemo(() => {
    return {
      ALL: mscSignals.length,
      PRECIOUS: mscSignals.filter((s) => s.mscSegment === 'PRECIOUS').length,
      ENERGY: mscSignals.filter((s) => s.mscSegment === 'ENERGY').length,
      BASE_METALS: mscSignals.filter((s) => s.mscSegment === 'BASE_METALS').length,
      COMEX: mscSignals.filter((s) => s.mscSegment === 'COMEX').length,
    };
  }, [mscSignals]);

  const segmentSignals = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return mscSignals.filter((s) => {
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
  }, [mscSignals, segmentFilter, query]);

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

  const filteredQuotes = useMemo(() => {
    const quotes = data?.quotes || [];
    const qLower = query.trim().toLowerCase();
    return quotes.filter((q) => {
      if (segmentFilter !== 'ALL' && q.mscSegment !== segmentFilter) return false;
      if (
        qLower &&
        !q.symbol.toLowerCase().includes(qLower) &&
        !q.name.toLowerCase().includes(qLower) &&
        !q.sector.toLowerCase().includes(qLower)
      ) {
        return false;
      }
      return true;
    });
  }, [data?.quotes, segmentFilter, query]);

  const activeSignal =
    filteredSignals.find((s) => s.symbol === selectedSymbol) ||
    filteredSignals[0] ||
    mscSignals[0] ||
    null;

  const quoteMap = useMemo(() => {
    const map = new Map<string, MscQuote>();
    for (const q of data?.quotes || []) {
      map.set(q.symbol, q);
    }
    return map;
  }, [data?.quotes]);

  const signalBySymbol = useMemo(() => {
    const map = new Map<string, MscDashboardPayload['signals'][number]>();
    for (const s of mscSignals) {
      map.set(s.symbol, s);
    }
    return map;
  }, [mscSignals]);

  const rejectionBySymbol = useMemo(() => {
    const map = new Map<string, NonNullable<MscDashboardPayload['rejectedSetups']>[number]>();
    for (const r of data?.rejectedSetups || []) {
      map.set(r.symbol, r);
    }
    return map;
  }, [data?.rejectedSetups]);

  const handleInspectFromTable = (sym: string) => {
    if (!mscSignals.some((s) => s.symbol === sym)) return;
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
                    {fmtPrice(bm.ltp, prefix)}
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
                      L {fmtPrice(bm.low, prefix, bm.low >= 1000 ? 0 : 1)}
                    </span>
                    <span>
                      H {fmtPrice(bm.high, prefix, bm.high >= 1000 ? 0 : 1)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Header, Gatekeeper Verdict & Workbench */}
      {data && (
        <section ref={workbenchRef} className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Qualified Commodities Setups · Quality Over Quantity ·{' '}
                {mscSignals.length === 0 ? (
                  <span className="font-mono text-base text-amber-700 dark:text-amber-400">
                    0 Qualified · Stand Aside
                  </span>
                ) : (
                  <>
                    <span className="font-mono text-base text-emerald-700 dark:text-emerald-400">
                      {buyCount} BUY
                    </span>{' '}
                    &amp;{' '}
                    <span className="font-mono text-base text-red-600 dark:text-red-400">
                      {sellCount} SELL
                    </span>
                  </>
                )}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                2-Stage Gatekeeper: Quantitative Quality Gates → AI Risk Committee (AI-Determined Qualification) ·{' '}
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
              <InstrumentSearchBar
                scope="commodities"
                placeholder="Search Gold, Crude, Copper..."
                query={query}
                onQueryChange={setQuery}
                localQuotes={data.quotes || []}
                signalBySymbol={signalBySymbol}
                onCreateAlert={onCreateAlert}
                onPaperTrade={onPaperTrade}
                inputClassName="w-52 sm:w-60"
              />

              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Scanning...' : 'Rescan Quality Setups'}</span>
              </button>
            </div>
          </div>

          {/* AI & Quant Committee Funnel Summary Bar */}
          {data.committeeSummary && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start sm:items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                {data.committeeSummary.standAside ? (
                  <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                )}
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {data.committeeSummary.mode === 'AI_AND_QUANT'
                      ? 'AI + Quant Committee: '
                      : 'Quant Gatekeeper: '}
                  </span>
                  <span>{data.committeeSummary.verdict}</span>
                </div>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                Scanned {data.committeeSummary.totalScanned} · Shortlisted{' '}
                {data.committeeSummary.shortlistedCount} ·{' '}
                {data.committeeSummary.mode === 'AI_AND_QUANT' ? 'AI Approved' : 'Quant Qualified'}{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {data.committeeSummary.approvedCount}
                </span>
              </div>
            </div>
          )}

          {/* Segment & Direction Toolbar (shown when qualified signals exist) */}
          {mscSignals.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
                {([
                  { key: 'ALL', label: `All (${segmentCounts.ALL})` },
                  { key: 'PRECIOUS', label: `Precious (${segmentCounts.PRECIOUS})` },
                  { key: 'ENERGY', label: `Energy (${segmentCounts.ENERGY})` },
                  { key: 'BASE_METALS', label: `Base Metals (${segmentCounts.BASE_METALS})` },
                  { key: 'COMEX', label: `COMEX USD (${segmentCounts.COMEX})` },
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
          )}

          {mscSignals.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5 max-w-2xl">
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 text-xs font-mono font-semibold uppercase tracking-wide">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Capital Protection Mode · Stand Aside</span>
                </div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  0 Qualified Commodities Setups Today
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  No setups across Gold, Silver, Crude Oil, Natural Gas, Copper, Zinc, Aluminium, Nickel, Lead, Comex Gold USD, or Comex Silver passed all quantitative quality gates and AI risk committee verification. Skipping low-conviction choppy setups protects capital.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap self-start sm:self-center shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Rescanning...' : 'Rescan Commodities Gates'}</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden lg:max-h-[840px] lg:overflow-y-auto">
                {filteredSignals.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      No qualified Commodities setups match the active segment or search filter.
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
                    const segName = sig.mscSegment ? SEGMENT_LABELS[sig.mscSegment] : 'Commodities';
                    const gradeLabel =
                      sig.aiGrade === 'A+'
                        ? 'A+ Sniper'
                        : sig.aiGrade === 'A'
                        ? 'A Qualified'
                        : 'Quant Gate';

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
                            <div className="flex flex-wrap items-center gap-2">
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
                              <span
                                className={`text-[11px] font-mono font-semibold ${
                                  sig.aiGrade === 'A+'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : sig.aiGrade === 'A'
                                    ? 'text-blue-700 dark:text-blue-400'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                · {gradeLabel}
                              </span>
                              {isSelected && (
                                <span className="text-[11px] font-medium text-blue-700 dark:text-blue-400">
                                  · Viewing
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                              {sig.name} · {segName}
                            </p>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {fmtPrice(sig.ltp, sig.unit ?? q?.unit)}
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
                              {fmtPrice(sig.entryPrice, sig.unit ?? q?.unit)}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                              Target 1
                            </span>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {fmtPrice(sig.targetPrice1, sig.unit ?? q?.unit)}
                              <span className="ml-1 text-[10px] opacity-80">
                                (+{(sig.target1Pct ?? (Math.abs(sig.targetPrice1 - sig.entryPrice) / Math.max(sig.entryPrice, 0.01)) * 100).toFixed(1)}%)
                              </span>
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                              Stop Loss
                            </span>
                            <span className="font-semibold text-red-600 dark:text-red-400">
                              {fmtPrice(sig.stopLoss, sig.unit ?? q?.unit)}
                              <span className="ml-1 text-[10px] opacity-80">
                                (-{(sig.stopLossPct ?? (Math.abs(sig.entryPrice - sig.stopLoss) / Math.max(sig.entryPrice, 0.01)) * 100).toFixed(1)}%)
                              </span>
                            </span>
                          </div>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          <span>
                            Gates{' '}
                            {sig.gatesPassed ??
                              (sig.qualityGates?.filter((g) => g.passed).length ?? 0)}
                            /6 · MTF {sig.mtf ? `${sig.mtf.alignedCount}/3` : '—'} · Win{' '}
                            {sig.backtest ? `${sig.backtest.winRatePct.toFixed(0)}%` : '—'}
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
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${
                            activeSignal.aiGrade === 'A+'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                              : activeSignal.aiGrade === 'A'
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-800/80'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {activeSignal.aiGrade === 'A+'
                            ? 'A+ SNIPER'
                            : activeSignal.aiGrade === 'A'
                            ? 'A QUALIFIED'
                            : 'QUANT SHORTLIST'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono tabular-nums">
                        {activeSignal.mscSegment ? SEGMENT_LABELS[activeSignal.mscSegment] : 'Commodities'} ·{' '}
                        {activeSignal.sector} · RSI(14) {activeSignal.rsi14} · VWAP{' '}
                        {fmtPrice(activeSignal.vwap, activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit)} · Vol {activeSignal.volSurge}x · Gates{' '}
                        {activeSignal.gatesPassed ??
                          (activeSignal.qualityGates?.filter((g) => g.passed).length ?? 0)}
                        /6
                        {activeSignal.signalTimeIST
                          ? ` · Generated ${activeSignal.signalTimeIST}`
                          : ''}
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
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Live Price</div>
                      <div className="text-base font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {fmtPrice(activeSignal.ltp, activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Entry Level</div>
                      <div className="text-base font-mono font-bold tabular-nums text-blue-700 dark:text-blue-400">
                        {fmtPrice(activeSignal.entryPrice, activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Target 1 (+{(activeSignal.target1Pct ?? (Math.abs(activeSignal.targetPrice1 - activeSignal.entryPrice) / Math.max(activeSignal.entryPrice, 0.01)) * 100).toFixed(2)}%)
                      </div>
                      <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {fmtPrice(activeSignal.targetPrice1, activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Target 2 (+{(activeSignal.target2Pct ?? (Math.abs(activeSignal.targetPrice2 - activeSignal.entryPrice) / Math.max(activeSignal.entryPrice, 0.01)) * 100).toFixed(2)}%)
                      </div>
                      <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {fmtPrice(activeSignal.targetPrice2, activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Stop Loss (-{(activeSignal.stopLossPct ?? (Math.abs(activeSignal.entryPrice - activeSignal.stopLoss) / Math.max(activeSignal.entryPrice, 0.01)) * 100).toFixed(2)}%)
                      </div>
                      <div className="text-base font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                        {fmtPrice(activeSignal.stopLoss, activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit)}
                      </div>
                    </div>
                  </div>

                  {/* AI Committee Thesis & 6-Point Quality Gate Checklist */}
                  {(activeSignal.aiThesis ||
                    activeSignal.invalidationRule ||
                    (activeSignal.qualityGates && activeSignal.qualityGates.length > 0)) && (
                    <div className="space-y-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                      {(activeSignal.aiThesis || activeSignal.invalidationRule) && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {activeSignal.aiThesis && (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                                AI Committee Thesis
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                                {activeSignal.aiThesis}
                              </p>
                            </div>
                          )}
                          {activeSignal.invalidationRule && (
                            <div className="space-y-1 md:border-l md:border-slate-100 dark:md:border-slate-800 md:pl-4">
                              <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                Early Invalidation Rule
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                                {activeSignal.invalidationRule}
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      {activeSignal.qualityGates && activeSignal.qualityGates.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                            <span>6-Point Quality Gate Checklist</span>
                            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {activeSignal.gatesPassed ??
                                activeSignal.qualityGates.filter((g) => g.passed).length}
                              /{activeSignal.qualityGates.length} Passed
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2.5 pt-1">
                            {activeSignal.qualityGates.map((gate) => (
                              <div key={gate.key} className="flex items-start gap-2 text-xs">
                                {gate.passed ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5 text-red-500 dark:text-red-400 shrink-0 mt-0.5" />
                                )}
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-800 dark:text-slate-200 leading-tight">
                                    {gate.label}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                                    {gate.detail}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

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
                            PCR {activeSignal.optionStructure.pcr.toFixed(2)} · Max Pain{' '}
                            {(activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit) === '$' ? '$' : '₹'}
                            {activeSignal.optionStructure.maxPain}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            CW {(activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit) === '$' ? '$' : '₹'}
                            {activeSignal.optionStructure.callWall} · PW{' '}
                            {(activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit) === '$' ? '$' : '₹'}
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
                        Commodities Relative Strength
                      </div>
                      <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {activeSignal.sectorStatus ?? 'INLINE'} (
                        {(activeSignal.sectorRelativeStrength ?? 0) >= 0 ? '+' : ''}
                        {(activeSignal.sectorRelativeStrength ?? 0).toFixed(2)}%)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        vs. Commodities Median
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
                        · Pivot R1 {(activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit) === '$' ? '$' : '₹'}
                        {activeSignal.pivotR1} · S1{' '}
                        {(activeSignal.unit ?? quoteMap.get(activeSignal.symbol)?.unit) === '$' ? '$' : '₹'}
                        {activeSignal.pivotS1}
                      </li>
                    </ul>
                  </div>

                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                    <RiskCalculator signal={activeSignal} vixRegime={data.vixRegime} />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* AI & Quantitative Rejection Log */}
          {(data.rejectedSetups || []).length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <Filter className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      AI &amp; Quantitative Rejection Log ({data.rejectedSetups!.length})
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      Why scanned commodities tickers were disqualified instead of issued as bulk recommendations
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRejectedLog((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>{showRejectedLog ? 'Hide Log' : 'Show Log'}</span>
                  {showRejectedLog ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showRejectedLog && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/40">
                        <th className="py-2.5 px-4 font-medium">Commodity</th>
                        <th className="py-2.5 px-3 font-medium">Bias</th>
                        <th className="py-2.5 px-3 font-medium text-right">LTP</th>
                        <th className="py-2.5 px-3 font-medium text-right">Score</th>
                        <th className="py-2.5 px-3 font-medium text-right">Gates</th>
                        <th className="py-2.5 px-3 font-medium">Filtered By</th>
                        <th className="py-2.5 px-4 font-medium">Disqualification Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.rejectedSetups!.map((item) => {
                        const itemUnit = quoteMap.get(item.symbol)?.unit;
                        return (
                        <tr
                          key={`${item.symbol}-${item.stage}`}
                          className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                        >
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {item.symbol}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.sector}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap font-mono font-semibold">
                            <span
                              className={
                                item.direction === 'BUY'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }
                            >
                              {item.direction}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {fmtPrice(item.ltp, itemUnit)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {item.score.toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {item.gatesPassed}/6
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${
                                item.stage === 'AI_COMMITTEE'
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/80'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {item.stage === 'AI_COMMITTEE' ? 'AI Committee' : 'Quant Gate'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 min-w-[240px]">
                            {item.reason}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Scanned MSC Live Quotes Watchlist (Data only — no unapproved trade calls) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Scanned Commodities Live Watchlist ({filteredQuotes.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Live quotes across Gold, Silver, Crude Oil, Natural Gas, Copper, Zinc, Aluminium, Nickel, Lead, Comex Gold USD &amp; Comex Silver · Trade calls appear above only when qualified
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
                    <th className="py-3 px-3 text-right">Live Price</th>
                    <th className="py-3 px-3 text-right">Day %</th>
                    <th className="py-3 px-3 text-right">Day Low / High</th>
                    <th className="py-3 px-3 text-right">VWAP</th>
                    <th className="py-3 px-3 text-right">RSI(14)</th>
                    <th className="py-3 px-3">Gate Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredQuotes.map((q) => {
                    const up = q.changePct >= 0;
                    const segName = q.mscSegment ? SEGMENT_LABELS[q.mscSegment] : 'Commodities';
                    const qualifiedSig = signalBySymbol.get(q.symbol);
                    const rejectedItem = rejectionBySymbol.get(q.symbol);

                    return (
                      <tr
                        key={`quote-${q.symbol}`}
                        className={`transition-colors ${
                          activeSignal?.symbol === q.symbol
                            ? 'bg-slate-50 dark:bg-slate-800/60'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-display font-semibold text-slate-900 dark:text-slate-100">
                            {q.symbol}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {q.name} · {segName}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {fmtPrice(q.ltp, q.unit)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-semibold tabular-nums ${
                            up
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {up ? '+' : ''}
                          {q.changePct.toFixed(2)}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {fmtPrice(q.low, q.unit)} / {fmtPrice(q.high, q.unit)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {fmtPrice(q.vwap, q.unit)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {q.rsi14.toFixed(1)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {qualifiedSig ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${
                                qualifiedSig.direction === 'BUY'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                                  : 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800/80'
                              }`}
                            >
                              {qualifiedSig.aiGrade === 'A+'
                                ? 'A+ '
                                : qualifiedSig.aiGrade === 'A'
                                ? 'A '
                                : ''}
                              {qualifiedSig.direction} Qualified
                            </span>
                          ) : rejectedItem ? (
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {rejectedItem.stage === 'AI_COMMITTEE'
                                ? `AI Rejected (${rejectedItem.gatesPassed}/6)`
                                : `Quant Filtered (${rejectedItem.gatesPassed}/6)`}
                            </span>
                          ) : (
                            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                              Stand Aside
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {qualifiedSig && (
                              <button
                                type="button"
                                onClick={() => handleInspectFromTable(q.symbol)}
                                className="px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950 border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors cursor-pointer"
                              >
                                Inspect
                              </button>
                            )}
                            {onPaperTrade && (
                              <button
                                type="button"
                                onClick={() => onPaperTrade(q.symbol)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/80 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-lg transition-colors cursor-pointer"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>Paper</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onCreateAlert(q.symbol)}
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
