import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  BellPlus,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Filter,
  Layers,
  LineChart,
  Minus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { InstrumentSearchBar } from '../components/InstrumentSearchBar';
import { PriceChart } from '../components/PriceChart';
import { RiskCalculator } from '../components/RiskCalculator';
import { ThemeToggle } from '../components/ThemeToggle';
import { apiRequest, getAuthToken } from '../lib/api';
import { getIndianMarketWeekendStatus } from '../lib/marketHours';
import { sendTradePushNotification } from '../lib/notifications';
import { useTheme } from '../lib/theme';
import type {
  AuthUser,
  DashboardPayload,
  IndexMarketQuote,
  MscQuote,
  PaperTradeSegment,
  UserAlert,
} from '../types';
import { AlertsPanel } from './AlertsPanel';
import { IndicesPanel } from './IndicesPanel';
import { LongTermPanel } from './LongTermPanel';
import { MarketWatchPanel } from './MarketWatchPanel';
import { Nifty500WatchPanel } from './Nifty500WatchPanel';
import { MscPanel } from './MscPanel';
import { PaperTradingPanel } from './PaperTradingPanel';
import { TargetHitsPanel } from './TargetHitsPanel';

interface UserDashboardProps {
  user: AuthUser;
  onLogout: () => void;
  onNavigate: (path: string) => void;
  onUserUpdate: (user: AuthUser) => void;
}

type UserTab = 'intraday' | 'indices' | 'msc' | 'paper' | 'longterm' | 'targets' | 'alerts' | 'market';

export const UserDashboard: React.FC<UserDashboardProps> = ({
  user,
  onLogout,
  onNavigate,
  onUserUpdate,
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [activeTab, setActiveTab] = useState<UserTab>('intraday');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [mscQuotes, setMscQuotes] = useState<MscQuote[]>([]);
  const [indexQuotes, setIndexQuotes] = useState<IndexMarketQuote[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [alertPreselect, setAlertPreselect] = useState<string | null>(null);
  const [paperPreselect, setPaperPreselect] = useState<{
    symbol: string;
    segment: PaperTradeSegment;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingOpps, setRefreshingOpps] = useState(false);
  const [oppNotice, setOppNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [alertToasts, setAlertToasts] = useState<UserAlert[]>([]);
  const [weekendBannerDismissed, setWeekendBannerDismissed] = useState(false);
  const [showRejectedLog, setShowRejectedLog] = useState(true);
  const marketWeekendStatus = getIndianMarketWeekendStatus();

  const handleIncomingTriggered = useCallback(
    (triggered: UserAlert[]) => {
      if (!triggered || triggered.length === 0) return;
      setAlertToasts((prev) => [...triggered, ...prev].slice(0, 4));
      if (user.pushEnabled) {
        for (const item of triggered) {
          sendTradePushNotification(
            `${item.side} Alert: ${item.symbol}`,
            item.lastMessage
          );
        }
      }
    },
    [user.pushEnabled]
  );

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest<DashboardPayload>('/api/market/dashboard');
      if (!res || !Array.isArray(res.intradaySignals) || !Array.isArray(res.quotes)) {
        throw new Error('Market feed returned an incomplete payload. Please retry.');
      }
      setData(res);
      setError(null);
      if (res.intradaySignals.length > 0) {
        setSelectedSymbol((prev) =>
          prev && res.intradaySignals.some((s) => s.symbol === prev)
            ? prev
            : res.intradaySignals[0].symbol
        );
      }
      handleIncomingTriggered(res.newlyTriggered || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load market data');
    } finally {
      setLoading(false);
    }
  }, [handleIncomingTriggered]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Live marketplace price & indicator alert polling every 5 seconds (paused when market closed & research idle)
  useEffect(() => {
    const timer = setInterval(async () => {
      const session = getIndianMarketWeekendStatus();
      if (!session.isLive && !data?.researchRunning) {
        return;
      }
      try {
        const ticks = await apiRequest<
          Pick<
            DashboardPayload,
            | 'generatedAt'
            | 'dataSource'
            | 'vixRegime'
            | 'sectorRotation'
            | 'signalTrackRecord'
            | 'indices'
            | 'marketNews'
            | 'quotes'
            | 'intradaySignals'
            | 'rejectedSetups'
            | 'committeeSummary'
            | 'morningBrief'
            | 'briefError'
            | 'researchRunning'
            | 'alerts'
            | 'newlyTriggered'
          >
        >('/api/market/ticks');
        setData((prev) =>
          prev
            ? {
                ...prev,
                generatedAt: ticks.generatedAt || prev.generatedAt,
                dataSource: ticks.dataSource || prev.dataSource,
                vixRegime: ticks.vixRegime ?? prev.vixRegime,
                sectorRotation: ticks.sectorRotation?.length
                  ? ticks.sectorRotation
                  : prev.sectorRotation,
                signalTrackRecord: ticks.signalTrackRecord ?? prev.signalTrackRecord,
                indices: ticks.indices?.length ? ticks.indices : prev.indices,
                marketNews: ticks.marketNews?.length ? ticks.marketNews : prev.marketNews,
                quotes: Array.isArray(ticks.quotes) ? ticks.quotes : prev.quotes,
                intradaySignals: Array.isArray(ticks.intradaySignals)
                  ? ticks.intradaySignals
                  : prev.intradaySignals,
                rejectedSetups: Array.isArray(ticks.rejectedSetups)
                  ? ticks.rejectedSetups
                  : prev.rejectedSetups,
                committeeSummary: ticks.committeeSummary ?? prev.committeeSummary,
                morningBrief: ticks.morningBrief ?? prev.morningBrief,
                briefError: ticks.briefError ?? prev.briefError,
                researchRunning: ticks.researchRunning ?? prev.researchRunning,
                alerts: Array.isArray(ticks.alerts) ? ticks.alerts : prev.alerts,
              }
            : prev
        );
        handleIncomingTriggered(ticks.newlyTriggered || []);
      } catch {
        // Keep prior state during transient polling hiccup
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [handleIncomingTriggered, data?.researchRunning]);

  // Real-time 1-second SSE stream for Nifty 50, Sensex, Bank Nifty & live ticker strip
  useEffect(() => {
    const token = getAuthToken();

    let cancelled = false;
    let controller: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connectStream = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await fetch('/api/market/stream', {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`Stream HTTP ${res.status}`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((line) => line.startsWith('data: '));
            if (!dataLine) continue;
            try {
              const tick = JSON.parse(dataLine.slice(6)) as {
                generatedAt: string;
                dataSource: string;
                indices: DashboardPayload['indices'];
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
              };
              const tickMap = new Map((tick.quoteTicks || []).map((q) => [q.symbol, q]));
              setData((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  generatedAt: tick.generatedAt || prev.generatedAt,
                  dataSource: tick.dataSource || prev.dataSource,
                  indices: tick.indices?.length ? tick.indices : prev.indices,
                  quotes: (prev.quotes || []).map((q) => {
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
                  }),
                  intradaySignals: (prev.intradaySignals || []).map((sig) => {
                    const t = tickMap.get(sig.symbol);
                    return t ? { ...sig, ltp: t.ltp } : sig;
                  }),
                };
              });
            } catch {
              // Ignore malformed SSE chunk
            }
          }
        }
      } catch {
        // Reconnect cleanly on transient drop unless unmounted
      }
      if (!cancelled) {
        reconnectTimer = setTimeout(() => {
          void connectStream();
        }, 2000);
      }
    };

    void connectStream();

    return () => {
      cancelled = true;
      controller?.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, []);

  const handleRefreshResearch = async () => {
    setRefreshing(true);
    try {
      const res = await apiRequest<DashboardPayload>('/api/market/refresh-research', {
        method: 'POST',
      });
      if (!res || !Array.isArray(res.intradaySignals)) {
        throw new Error('Research refresh returned an incomplete response. Please retry.');
      }
      setData(res);
      handleIncomingTriggered(res.newlyTriggered || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Research refresh failed');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshOpportunities = async () => {
    setRefreshingOpps(true);
    setOppNotice(null);
    const prevKeys = new Set(
      (data?.intradaySignals || []).map((s) => `${s.symbol}:${s.direction}`)
    );
    try {
      const res = await apiRequest<DashboardPayload>('/api/market/refresh-opportunities', {
        method: 'POST',
      });
      if (!res || !Array.isArray(res.intradaySignals)) {
        throw new Error('Market scan returned an incomplete response. Please retry.');
      }
      setData(res);
      const nextSignals = res.intradaySignals || [];
      const newOnes = nextSignals.filter(
        (s) => !prevKeys.has(`${s.symbol}:${s.direction}`)
      );
      if (nextSignals.length === 0) {
        setOppNotice('Stand aside: 0 setups met all A+ quality & AI committee gates');
      } else if (newOnes.length > 0) {
        setSelectedSymbol(newOnes[0].symbol);
        setOppNotice(`Approved A+ setups: ${newOnes.map((s) => s.symbol).join(', ')}`);
      } else if (
        !selectedSymbol ||
        !nextSignals.some((s) => s.symbol === selectedSymbol)
      ) {
        setSelectedSymbol(nextSignals[0].symbol);
        setOppNotice('Qualified setups updated from live market scan');
      } else {
        setOppNotice('Scanned live market · qualified setups are up to date');
      }
      handleIncomingTriggered(res.newlyTriggered || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh intraday opportunities');
    } finally {
      setRefreshingOpps(false);
    }
  };

  const handleTogglePush = async (enabled: boolean) => {
    const res = await apiRequest<{ user: AuthUser }>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ pushEnabled: enabled }),
    });
    onUserUpdate(res.user);
  };

  const handleToggleEmail = async (enabled: boolean) => {
    const res = await apiRequest<{ user: AuthUser }>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ emailEnabled: enabled }),
    });
    onUserUpdate(res.user);
  };

  const openAlertSetupFor = (sym: string) => {
    setAlertPreselect(sym);
    setActiveTab('alerts');
  };

  const openPaperTradeFor = (symbol: string, segment: PaperTradeSegment) => {
    setPaperPreselect({ symbol, segment });
    setActiveTab('paper');
  };

  const buyCount = (data?.intradaySignals || []).filter((s) => s.direction === 'BUY').length;
  const sellCount = (data?.intradaySignals || []).filter((s) => s.direction === 'SELL').length;
  const filteredSignals = (data?.intradaySignals || []).filter((s) =>
    directionFilter === 'ALL' ? true : s.direction === directionFilter
  );

  const activeSignal =
    filteredSignals.find((s) => s.symbol === selectedSymbol) ||
    filteredSignals[0] ||
    data?.intradaySignals?.[0] ||
    null;

  const brief = data?.morningBrief || null;
  const activeAlertCount = (data?.alerts || []).filter((a) => a.active).length;
  const targetHitTotal =
    (data?.signalTrackRecord?.summary.targetHits || 0) +
    (data?.signalTrackRecord?.summary.verifiedTargetHits || 0);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col pb-16 md:pb-0 transition-colors">
      {/* Zone 1 - 2 - 3 Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('intraday')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            SignalDesk
          </button>

          <nav className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => setActiveTab('intraday')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'intraday'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              Stocks
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('indices')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'indices'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              F&amp;O
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('msc')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'msc'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              Commodities
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('paper')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'paper'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              Paper Trade
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('longterm')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'longterm'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              Long-Term
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('targets')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'targets'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              Target Hits{targetHitTotal > 0 ? ` (${targetHitTotal})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('alerts')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'alerts'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              Alerts ({activeAlertCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('market')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'market'
                  ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4'
                  : ''
              }`}
            >
              Market Watch
            </button>
            {user.role === 'admin' && (
              <button
                type="button"
                onClick={() => onNavigate('/admin')}
                className="text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Admin
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {user.role === 'admin' && (
              <button
                type="button"
                onClick={() => onNavigate('/admin')}
                className="md:hidden text-xs font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Admin
              </button>
            )}
            <ThemeToggle />
            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {/* Live Marketplace Price Strip */}
      {data && data.quotes.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center justify-between gap-4 overflow-x-auto">
            <div className="flex items-center gap-5 shrink-0">
              {data.quotes.slice(0, 6).map((q) => {
                const up = q.changePct >= 0;
                return (
                  <button
                    key={q.symbol}
                    type="button"
                    onClick={() => setActiveTab('market')}
                    className="flex items-center gap-2 text-xs whitespace-nowrap cursor-pointer hover:opacity-80"
                  >
                    <span className="font-display font-semibold text-slate-900 dark:text-slate-100">
                      {q.symbol}
                    </span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      ₹{q.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </span>
                    <span
                      className={`font-mono tabular-nums ${
                        up
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {up ? '+' : ''}
                      {q.changePct.toFixed(2)}%
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 hidden lg:block">
              {data.dataSource} · {marketWeekendStatus.isMarketClosed ? 'Settled' : 'Updated'}{' '}
              {new Date(data.generatedAt).toLocaleTimeString('en-IN', {
                timeZone: 'Asia/Kolkata',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
              })}{' '}
              IST
            </div>
          </div>
        </div>
      )}

      {/* Triggered Alert Toasts */}
      {alertToasts.length > 0 && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4 space-y-2">
          {alertToasts.map((toast, idx) => (
            <div
              key={`${toast.id}-${idx}`}
              className="flex items-center justify-between gap-3 px-4 py-3 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 rounded-xl text-sm text-amber-950 dark:text-amber-200"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Bell className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                <span className="font-semibold">{toast.side} Alert Triggered:</span>
                <span className="truncate">{toast.lastMessage}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setAlertToasts((prev) => prev.filter((_, i) => i !== idx))
                }
                aria-label="Dismiss alert notification"
                className="p-1 text-amber-700 dark:text-amber-400 hover:text-amber-950 dark:hover:text-amber-200 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {marketWeekendStatus.isMarketClosed && !weekendBannerDismissed && (
          <div
            role="status"
            className="flex items-start justify-between gap-3 px-4 py-3.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/80 rounded-xl text-amber-950 dark:text-amber-100"
          >
            <div className="flex items-start gap-3 min-w-0">
              <Calendar className="w-4 h-4 text-amber-700 dark:text-amber-400 mt-0.5 shrink-0" />
              <div className="space-y-0.5 text-xs sm:text-sm">
                <div className="font-display font-semibold flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>{marketWeekendStatus.title}</span>
                  <span className="font-mono text-[11px] font-medium text-amber-800 dark:text-amber-300 tabular-nums">
                    ({marketWeekendStatus.istDateLabel} · {marketWeekendStatus.istTimeLabel} IST)
                  </span>
                </div>
                <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                  {marketWeekendStatus.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWeekendBannerDismissed(true)}
              aria-label="Dismiss market closed notice"
              className="p-1 text-amber-700 dark:text-amber-400 hover:text-amber-950 dark:hover:text-amber-200 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {error && (
          <div className="px-4 py-3 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl flex items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadDashboard}
              className="px-3 py-1 text-xs font-semibold bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 rounded-lg cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="space-y-4">
            <div className="h-36 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
              <div className="lg:col-span-7 h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
            </div>
          </div>
        ) : data ? (
          <>
            {activeTab === 'intraday' && (
              <div className="space-y-6">
                {/* Live Benchmark Index Cards: NIFTY 50, SENSEX, BANK NIFTY */}
                {data.indices && data.indices.length > 0 && (
                  <section aria-label="Live Benchmark Indices" className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {data.indices.map((idx) => {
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

                      // Recent sparkline slope + session % change for momentum classification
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
                      const gradId = `idx-grad-${idx.symbol}`;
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

                      return (
                        <div
                          key={idx.symbol}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex items-center justify-between gap-4"
                        >
                          <div className="min-w-0 space-y-1.5">
                            <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                              <span className="font-display font-semibold text-slate-800 dark:text-slate-200">
                                {idx.label}
                              </span>
                              <span>· {idx.exchange}</span>
                            </div>
                            <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {idx.ltp.toLocaleString('en-IN', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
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
                                    isUp ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-red-600 dark:bg-red-500'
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
                        </div>
                      );
                    })}
                  </section>
                )}

                {/* High-Probability 1–3 A+ Qualified Intraday Gatekeeper Workbench */}
                <section className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                        Qualified Intraday Setups · Quality Over Quantity ·{' '}
                        {(data.intradaySignals || []).length === 0 ? (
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
                        2-Stage Gatekeeper: Quantitative Quality Gates → AI Risk Committee (AI-Determined Qualification) · Advisory only
                        {oppNotice && (
                          <span className="font-medium text-blue-700 dark:text-blue-400"> · {oppNotice}</span>
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 self-start">
                      <InstrumentSearchBar
                        scope="stocks"
                        placeholder="Search RELIANCE, TCS, HAL..."
                        localQuotes={data.quotes || []}
                        signalBySymbol={new Map((data.intradaySignals || []).map((s) => [s.symbol, s]))}
                        onCreateAlert={openAlertSetupFor}
                        onPaperTrade={(sym) => openPaperTradeFor(sym, 'STOCK')}
                        inputClassName="w-52 sm:w-60"
                      />

                      <button
                        type="button"
                        onClick={handleRefreshOpportunities}
                        disabled={refreshingOpps}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${refreshingOpps ? 'animate-spin' : ''}`}
                        />
                        <span>{refreshingOpps ? 'Scanning...' : 'Rescan Quality Setups'}</span>
                      </button>

                      {(data.intradaySignals || []).length > 0 && (
                        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
                          {([
                            { key: 'ALL', label: `All (${(data.intradaySignals || []).length})` },
                            { key: 'BUY', label: `BUY (${buyCount})` },
                            { key: 'SELL', label: `SELL (${sellCount})` },
                          ] as const).map((item) => (
                            <button
                              key={item.key}
                              type="button"
                              onClick={() => setDirectionFilter(item.key)}
                              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                directionFilter === item.key
                                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                              }`}
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      )}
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

                  {(data.intradaySignals || []).length === 0 ? (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5 max-w-2xl">
                        <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 text-xs font-mono font-semibold uppercase tracking-wide">
                          <ShieldAlert className="w-4 h-4 shrink-0" />
                          <span>Capital Protection Mode · Stand Aside</span>
                        </div>
                        <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                          0 Qualified A+ Intraday Setups Today
                        </h3>
                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                          No Nifty 50 / Bank Nifty equities passed all 6 quantitative quality gates and AI risk committee verification. Skipping low-conviction choppy sessions protects capital.
                        </p>
                        {brief?.volatilityWarning && (
                          <p className="text-xs text-amber-700 dark:text-amber-300 pt-1">
                            Volatility Note: {brief.volatilityWarning}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleRefreshOpportunities}
                        disabled={refreshingOpps}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap self-start sm:self-center shrink-0"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${refreshingOpps ? 'animate-spin' : ''}`}
                        />
                        <span>{refreshingOpps ? 'Rescanning...' : 'Rescan Market Gates'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                      {/* Signal Selector List */}
                      <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden lg:max-h-[840px] lg:overflow-y-auto">
                        {filteredSignals.length === 0 ? (
                          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                            No qualified setups match the selected direction filter.
                          </div>
                        ) : (
                          filteredSignals.map((sig) => {
                            const isSelected = activeSignal?.symbol === sig.symbol;
                            const isBuy = sig.direction === 'BUY';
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
                                      {sig.name} · {sig.sector}
                                    </p>
                                  </div>

                                  <div className="text-right shrink-0">
                                    <div className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                                      ₹{sig.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </div>
                                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                      R:R {sig.riskRewardRatio}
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
                                      ₹{sig.stopLoss.toFixed(2)}
                                      <span className="ml-1 text-[10px] opacity-80">
                                        (-{(sig.stopLossPct ?? (Math.abs(sig.entryPrice - sig.stopLoss) / Math.max(sig.entryPrice, 0.01)) * 100).toFixed(1)}%)
                                      </span>
                                    </span>
                                  </div>
                                </div>

                                <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  <span>
                                    Gates {sig.gatesPassed ?? (sig.qualityGates?.filter((g) => g.passed).length ?? 0)}/6 · MTF{' '}
                                    {sig.mtf ? `${sig.mtf.alignedCount}/3` : '—'} · Win{' '}
                                    {sig.backtest ? `${sig.backtest.winRatePct.toFixed(0)}%` : '—'}
                                  </span>
                                  <span className="inline-flex items-center gap-2">
                                    {sig.signalTimeIST && (
                                      <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                                        <Clock className="w-3 h-3 shrink-0" />
                                        {sig.signalTimeIST}
                                      </span>
                                    )}
                                    {brief?.signalInsights?.[sig.symbol]?.eventRisk &&
                                      brief.signalInsights[sig.symbol].eventRisk !== 'LOW' && (
                                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold">
                                          <ShieldAlert className="w-3 h-3 shrink-0" />
                                          {brief.signalInsights[sig.symbol].eventRisk?.replace('_', ' ')}
                                        </span>
                                      )}
                                  </span>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>

                      {/* Active Signal Deep-Dive Workbench */}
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
                                {activeSignal.sector} · RSI(14) {activeSignal.rsi14} · VWAP ₹
                                {activeSignal.vwap.toFixed(2)} · Vol {activeSignal.volSurge}x · Gates{' '}
                                {activeSignal.gatesPassed ?? (activeSignal.qualityGates?.filter((g) => g.passed).length ?? 0)}/6
                                {activeSignal.signalTimeIST ? ` · Generated ${activeSignal.signalTimeIST}` : ''}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => openPaperTradeFor(activeSignal.symbol, 'STOCK')}
                                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>Paper Trade</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openAlertSetupFor(activeSignal.symbol)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <BellPlus className="w-3.5 h-3.5" />
                                <span>Set Alert</span>
                              </button>
                            </div>
                          </div>

                          {/* Key Trade Levels */}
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
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Target 1 (+{(activeSignal.target1Pct ?? (Math.abs(activeSignal.targetPrice1 - activeSignal.entryPrice) / Math.max(activeSignal.entryPrice, 0.01)) * 100).toFixed(2)}%)
                              </div>
                              <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                ₹{activeSignal.targetPrice1.toFixed(2)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Target 2 (+{(activeSignal.target2Pct ?? (Math.abs(activeSignal.targetPrice2 - activeSignal.entryPrice) / Math.max(activeSignal.entryPrice, 0.01)) * 100).toFixed(2)}%)
                              </div>
                              <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                ₹{activeSignal.targetPrice2.toFixed(2)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Stop Loss (-{(activeSignal.stopLossPct ?? (Math.abs(activeSignal.entryPrice - activeSignal.stopLoss) / Math.max(activeSignal.entryPrice, 0.01)) * 100).toFixed(2)}%)
                              </div>
                              <div className="text-base font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                                ₹{activeSignal.stopLoss.toFixed(2)}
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

                          {/* Intraday Chart */}
                          <PriceChart signal={activeSignal} />

                        {/* 4-Factor Quantitative Confirmation */}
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
                              Options OI & Strike Levels
                            </div>
                            {activeSignal.optionStructure ? (
                              <>
                                <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                  PCR {activeSignal.optionStructure.pcr.toFixed(2)} · Max Pain ₹
                                  {activeSignal.optionStructure.maxPain}
                                </div>
                                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  CW ₹{activeSignal.optionStructure.callWall} · PW ₹
                                  {activeSignal.optionStructure.putWall} ({activeSignal.optionStructure.source})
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
                              Sector Relative Strength
                            </div>
                            <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {activeSignal.sectorStatus ?? 'INLINE'} (
                              {(activeSignal.sectorRelativeStrength ?? 0) >= 0 ? '+' : ''}
                              {(activeSignal.sectorRelativeStrength ?? 0).toFixed(2)}%)
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {activeSignal.sector} vs. NIFTY 50
                            </div>
                          </div>
                        </div>

                        {/* Technical & Gemini News Factors */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-4 border-t border-slate-100 dark:border-slate-800">
                          <div className="space-y-2">
                            <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                              Python Technical Indicators
                            </h4>
                            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                              {activeSignal.technicalReasons.map((reason, idx) => (
                                <li key={idx} className="leading-relaxed">
                                  · {reason}
                                </li>
                              ))}
                              <li className="font-mono text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                                Pivot R1 ₹{activeSignal.pivotR1} · S1 ₹{activeSignal.pivotS1}
                              </li>
                            </ul>
                          </div>

                          <div className="space-y-2">
                            <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                              News Polarity & Event-Risk Guard
                            </h4>
                            {brief?.signalInsights?.[activeSignal.symbol] ? (
                              <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                                {(() => {
                                  const insight = brief.signalInsights[activeSignal.symbol];
                                  const sentimentLabel = insight.sentimentLabel || 'NEUTRAL';
                                  const sentimentScore =
                                    typeof insight.sentimentScore === 'number'
                                      ? insight.sentimentScore
                                      : 0;
                                  const eventRisk = insight.eventRisk || 'LOW';
                                  return (
                                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
                                      <span
                                        className={`font-semibold ${
                                          sentimentLabel === 'BULLISH'
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : sentimentLabel === 'BEARISH'
                                            ? 'text-red-600 dark:text-red-400'
                                            : 'text-slate-700 dark:text-slate-300'
                                        }`}
                                      >
                                        Sentiment: {sentimentLabel} ({sentimentScore >= 0 ? '+' : ''}
                                        {sentimentScore.toFixed(2)})
                                      </span>
                                      <span
                                        className={`inline-flex items-center gap-1 font-semibold ${
                                          eventRisk === 'HIGH_EVENT_RISK'
                                            ? 'text-red-700 dark:text-red-400'
                                            : eventRisk === 'ELEVATED'
                                            ? 'text-amber-700 dark:text-amber-400'
                                            : 'text-emerald-700 dark:text-emerald-400'
                                        }`}
                                      >
                                        {eventRisk === 'LOW' ? (
                                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                                        ) : (
                                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                                        )}
                                        Event Risk: {eventRisk.replace('_', ' ')}
                                      </span>
                                    </div>
                                  );
                                })()}
                                <p>{brief.signalInsights[activeSignal.symbol].newsCatalyst}</p>
                                <p className="text-slate-500 dark:text-slate-400">
                                  <strong className="text-slate-700 dark:text-slate-300">Factor: </strong>
                                  {brief.signalInsights[activeSignal.symbol].macroFactor} ·{' '}
                                  {brief.signalInsights[activeSignal.symbol].riskNote}
                                  {brief.signalInsights[activeSignal.symbol].eventReason
                                    ? ` · Guard: ${brief.signalInsights[activeSignal.symbol].eventReason}`
                                    : ''}
                                </p>
                              </div>
                            ) : (
                              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                                Quantitative momentum setup validated against intraday VWAP, ATR(14), and volume expansion.
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Integrated Capital & Risk Management */}
                        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                          <RiskCalculator signal={activeSignal} vixRegime={data.vixRegime} />
                        </div>
                      </div>
                    )}
                  </div>
                  )}

                  {/* Rejected & Filtered Setups Log */}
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
                              Why scanned stocks were disqualified instead of issued as bulk signals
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
                                <th className="py-2.5 px-4 font-medium">Stock</th>
                                <th className="py-2.5 px-3 font-medium">Bias</th>
                                <th className="py-2.5 px-3 font-medium text-right">LTP</th>
                                <th className="py-2.5 px-3 font-medium text-right">Score</th>
                                <th className="py-2.5 px-3 font-medium text-right">Gates</th>
                                <th className="py-2.5 px-3 font-medium">Filtered By</th>
                                <th className="py-2.5 px-4 font-medium">Disqualification Reason</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {data.rejectedSetups!.map((item) => (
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
                                    ₹{item.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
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
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                <Nifty500WatchPanel />

                {/* Morning Research Brief Summary (below Top Intraday Opportunities) */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Morning Research Brief · {user.name} · {data.dataSource}
                        {data.vixRegime && (
                          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {' · '}India VIX {data.vixRegime.value.toFixed(2)} (
                            {data.vixRegime.regime.replace('_', ' ')} ·{' '}
                            {data.vixRegime.positionSizeMultiplier.toFixed(2)}x Risk)
                          </span>
                        )}
                      </p>
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-0.5 text-balance">
                        {brief
                          ? brief.headline
                          : 'Intraday Quantitative Technical Scan Ready'}
                      </h2>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {brief && (
                        <span
                          className={`px-2.5 py-1 text-xs font-mono font-semibold rounded border whitespace-nowrap ${
                            brief.marketBias === 'BULLISH'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                              : brief.marketBias === 'BEARISH'
                              ? 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800/80'
                              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/80'
                          }`}
                        >
                          {brief.marketBias.replace('_', ' ')}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={handleRefreshResearch}
                        disabled={refreshing || data.researchRunning}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            refreshing || data.researchRunning ? 'animate-spin' : ''
                          }`}
                        />
                        <span>
                          {refreshing || data.researchRunning
                            ? 'Analyzing...'
                            : 'Refresh Brief'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {brief ? (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                      <div className="lg:col-span-7 space-y-3">
                        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                          {brief.niftyOutlook}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          <strong className="text-slate-800 dark:text-slate-200">Global & Institutional Cues: </strong>
                          {brief.globalCues}
                        </p>
                        {brief.groundingSources.length > 0 && (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-slate-500 dark:text-slate-400">
                            <span>Sources:</span>
                            {brief.groundingSources.slice(0, 4).map((src) => (
                              <a
                                key={src.uri}
                                href={src.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline truncate max-w-[180px]"
                              >
                                <span className="truncate">{src.title}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="lg:col-span-5 lg:border-l lg:border-slate-100 dark:lg:border-slate-800 lg:pl-6 space-y-2.5">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Key Session Catalysts
                        </div>
                        <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                          {brief.keyCatalysts.map((c, i) => (
                            <li key={i} className="leading-relaxed">
                              · {c}
                            </li>
                          ))}
                        </ul>
                        {brief.volatilityWarning && (
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
                            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <span>{brief.volatilityWarning}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span>
                          {data.researchRunning
                            ? 'Background Gemini research is synthesizing today’s macro and news catalysts...'
                            : data.briefError
                            ? data.briefError
                            : 'Python quantitative technical signals are active above.'}
                        </span>
                      </div>

                      {data.marketNews && data.marketNews.length > 0 && (
                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Live Market Headlines
                          </div>
                          <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                            {data.marketNews.slice(0, 6).map((item) => (
                              <li key={item.uri} className="truncate">
                                <a
                                  href={item.uri}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 hover:text-blue-700 dark:hover:text-blue-400 hover:underline max-w-full"
                                >
                                  <span className="font-medium text-slate-500 dark:text-slate-400 shrink-0">
                                    {item.source} ·
                                  </span>
                                  <span className="truncate">{item.title}</span>
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* India VIX Advisory & Sector Relative Strength Rotation */}
                  {(data.vixRegime || (data.sectorRotation && data.sectorRotation.length > 0)) && (
                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      {data.vixRegime && (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                          <div>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Volatility Regime ({data.vixRegime.regime.replace('_', ' ')}):{' '}
                            </span>
                            <span>{data.vixRegime.advisory}</span>
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                            SL Buffer {data.vixRegime.slMultiplier.toFixed(2)}x · Size{' '}
                            {data.vixRegime.positionSizeMultiplier.toFixed(2)}x · {data.vixRegime.source}
                          </span>
                        </div>
                      )}

                      {data.sectorRotation && data.sectorRotation.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Sector Relative Strength vs. NIFTY 50
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                            {data.sectorRotation.map((sec) => {
                              const pos = sec.relativeStrength >= 0;
                              return (
                                <div
                                  key={sec.sector}
                                  className="border-t border-slate-200 dark:border-slate-800 pt-2 space-y-0.5"
                                >
                                  <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                                    {sec.sector}
                                  </div>
                                  <div
                                    className={`text-xs font-mono font-semibold tabular-nums ${
                                      pos
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-red-600 dark:text-red-400'
                                    }`}
                                  >
                                    RS {pos ? '+' : ''}
                                    {sec.relativeStrength.toFixed(2)}%
                                  </div>
                                  <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {sec.status} ({sec.avgChangePct >= 0 ? '+' : ''}
                                    {sec.avgChangePct.toFixed(2)}%)
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Live Signal Outcome Track Record & Target Hits Preview */}
                {data.signalTrackRecord && (
                  <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                      <div>
                        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                          Signal Track Record &amp; Target Hit History
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Automated intraday outcome ledger tracking Target 1, Target 2, and Stop Loss hits across live &amp; 5-day NSE bars
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                        <span className="text-slate-600 dark:text-slate-400">
                          Tracked{' '}
                          <strong className="text-slate-900 dark:text-slate-100">
                            {data.signalTrackRecord.summary.totalTracked}
                          </strong>
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">
                          Target Hits{' '}
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {targetHitTotal}
                          </strong>
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">
                          Live Win{' '}
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {data.signalTrackRecord.summary.winRatePct !== null
                              ? `${data.signalTrackRecord.summary.winRatePct.toFixed(1)}%`
                              : 'Pending'}
                          </strong>
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">
                          Net R{' '}
                          <strong
                            className={
                              data.signalTrackRecord.summary.netR >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }
                          >
                            {data.signalTrackRecord.summary.netR >= 0 ? '+' : ''}
                            {data.signalTrackRecord.summary.netR.toFixed(2)}R
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveTab('targets')}
                          className="font-sans inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Target className="w-3.5 h-3.5" />
                          <span>View Full Target Hit History</span>
                        </button>
                      </div>
                    </div>

                    {data.signalTrackRecord.history.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Top daily signals are automatically logged here and resolved against live price ticks.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                              <th className="py-2 pr-4 font-medium">Date (IST)</th>
                              <th className="py-2 pr-4 font-medium">Setup</th>
                              <th className="py-2 pr-4 font-medium text-right">Entry</th>
                              <th className="py-2 pr-4 font-medium text-right">Target 1</th>
                              <th className="py-2 pr-4 font-medium text-right">Stop Loss</th>
                              <th className="py-2 pr-4 font-medium text-right">Backtest Win</th>
                              <th className="py-2 pr-4 font-medium">Outcome</th>
                              <th className="py-2 font-medium text-right">Return</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                            {data.signalTrackRecord.history.slice(0, 10).map((row) => (
                              <tr key={row.id} className="text-slate-800 dark:text-slate-200">
                                <td className="py-2.5 pr-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {row.hitTimeIST || row.dateIST}
                                </td>
                                <td className="py-2.5 pr-4 font-sans whitespace-nowrap">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">{row.symbol}</span>{' '}
                                  <span
                                    className={`font-mono text-[11px] font-semibold ${
                                      row.direction === 'BUY'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-red-600 dark:text-red-400'
                                    }`}
                                  >
                                    {row.direction}
                                  </span>
                                </td>
                                <td className="py-2.5 pr-4 text-right">₹{row.entryPrice.toFixed(2)}</td>
                                <td className="py-2.5 pr-4 text-right text-emerald-700 dark:text-emerald-400">
                                  ₹{row.targetPrice1.toFixed(2)}
                                </td>
                                <td className="py-2.5 pr-4 text-right text-red-600 dark:text-red-400">
                                  ₹{row.stopLoss.toFixed(2)}
                                </td>
                                <td className="py-2.5 pr-4 text-right text-slate-600 dark:text-slate-400">
                                  {row.backtestWinRate.toFixed(1)}%
                                </td>
                                <td className="py-2.5 pr-4 font-sans whitespace-nowrap">
                                  {row.status === 'TARGET_HIT' ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      {row.hitLevel === 'TARGET_2' ? 'Target 2 Hit' : 'Target 1 Hit'}
                                    </span>
                                  ) : row.status === 'SL_HIT' ? (
                                    <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                                      SL Hit
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 font-medium">
                                      <Clock className="w-3.5 h-3.5 shrink-0" />
                                      Open
                                    </span>
                                  )}
                                </td>
                                <td
                                  className={`py-2.5 text-right font-semibold ${
                                    row.returnR === null
                                      ? 'text-slate-400 dark:text-slate-500'
                                      : row.returnR >= 0
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {row.returnR !== null
                                    ? `${row.returnR >= 0 ? '+' : ''}${row.returnR.toFixed(2)}R`
                                    : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {activeTab === 'indices' && (
              <IndicesPanel
                liveIndices={data.indices}
                onCreateAlert={openAlertSetupFor}
                onPaperTrade={(sym) => openPaperTradeFor(sym, 'INDEX')}
                onOpenPaperTradeTab={() => setActiveTab('paper')}
                onQuotesLoaded={setIndexQuotes}
              />
            )}

            {activeTab === 'msc' && (
              <MscPanel
                onCreateAlert={openAlertSetupFor}
                onPaperTrade={(sym) => openPaperTradeFor(sym, 'COMMODITY')}
                onQuotesLoaded={setMscQuotes}
              />
            )}

            {activeTab === 'paper' && (
              <PaperTradingPanel
                intradaySignals={data.intradaySignals || []}
                quotes={data.quotes || []}
                liveIndices={data.indices || []}
                preselectedSetup={paperPreselect}
                onClearPreselect={() => setPaperPreselect(null)}
              />
            )}

            {activeTab === 'longterm' && (
              <LongTermPanel
                picks={data.longTermPicks || []}
                morningBrief={brief}
                onCreateAlert={openAlertSetupFor}
              />
            )}

            {activeTab === 'targets' && (
              <TargetHitsPanel
                trackRecord={data.signalTrackRecord}
                quotes={[...(data.quotes || []), ...mscQuotes, ...indexQuotes]}
                onCreateAlert={openAlertSetupFor}
              />
            )}

            {activeTab === 'alerts' && (
              <AlertsPanel
                alerts={data.alerts || []}
                quotes={[...(data.quotes || []), ...mscQuotes, ...indexQuotes]}
                pushEnabled={user.pushEnabled}
                emailEnabled={user.emailEnabled !== false}
                preselectedSymbol={alertPreselect}
                onAlertsChanged={(nextAlerts) =>
                  setData((prev) => (prev ? { ...prev, alerts: nextAlerts } : prev))
                }
                onTogglePushPreference={handleTogglePush}
                onToggleEmailPreference={handleToggleEmail}
              />
            )}

            {activeTab === 'market' && (
              <MarketWatchPanel
                quotes={data.quotes || []}
                dataSource={data.dataSource}
                onCreateAlert={openAlertSetupFor}
              />
            )}
          </>
        ) : null}
      </main>

      {/* Mobile Bottom Navigation (keeps combined sticky height <= 15% of viewport) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-8"
      >
        <button
          type="button"
          onClick={() => setActiveTab('intraday')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
            activeTab === 'intraday'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>Stocks</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('indices')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
            activeTab === 'indices'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>F&amp;O</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('msc')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-medium cursor-pointer min-w-0 px-0.5 ${
            activeTab === 'msc'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Layers className="w-4 h-4 shrink-0" />
          <span className="truncate max-w-full leading-none">Commodities</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('paper')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
            activeTab === 'paper'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Wallet className="w-4 h-4" />
          <span>Paper</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('longterm')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
            activeTab === 'longterm'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Long</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('targets')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
            activeTab === 'targets'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Target className="w-4 h-4" />
          <span>Targets</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('alerts')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
            activeTab === 'alerts'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Bell className="w-4 h-4" />
          <span>Alerts</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('market')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
            activeTab === 'market'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <LineChart className="w-4 h-4" />
          <span>Market</span>
        </button>
      </nav>
    </div>
  );
};
