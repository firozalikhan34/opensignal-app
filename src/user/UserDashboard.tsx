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
      setError('Market information is temporarily unavailable. Please retry.');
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
      try {
        const ticks = await apiRequest<
          Pick<
            DashboardPayload,
            | 'generatedAt'
            | 'marketClosed'
            | 'signalAvailability'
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
                marketClosed: ticks.marketClosed ?? prev.marketClosed,
                signalAvailability: ticks.signalAvailability ?? prev.signalAvailability,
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
        setData(prev => prev ? {...prev, intradaySignals: [], signalAvailability: 'UNAVAILABLE'} : prev);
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
              {activeTab === 'intraday' ? 'Stocks' : data.dataSource} · {marketWeekendStatus.isMarketClosed ? 'Market closed' : 'Updated'}{' '}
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
        {activeTab !== 'intraday' && marketWeekendStatus.isMarketClosed && !weekendBannerDismissed && (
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
              <Nifty500WatchPanel
                signals={data.intradaySignals || []}
                availability={data.signalAvailability || 'WAITING'}
                marketClosed={Boolean(data.marketClosed) || !marketWeekendStatus.isLive}
                onHistory={() => setActiveTab('targets')}
                onRefresh={loadDashboard}
                onPaperTrade={(symbol) => openPaperTradeFor(symbol, 'STOCK')}
                onAlert={openAlertSetupFor}
              />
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
