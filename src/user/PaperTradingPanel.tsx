import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  Search,
  Target,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  IndexQuote,
  IndexSignal,
  IndicesDashboardPayload,
  IntradaySignal,
  MarketQuote,
  PaperEntryMode,
  PaperPortfolioPayload,
  PaperTargetMode,
  PaperTradeItem,
  PaperTradeSegment,
} from '../types';

interface PaperTradingPanelProps {
  intradaySignals: IntradaySignal[];
  quotes: MarketQuote[];
  liveIndices?: IndexQuote[];
  preselectedSetup?: { symbol: string; segment: PaperTradeSegment } | null;
  onClearPreselect?: () => void;
}

interface UnifiedSetup {
  symbol: string;
  name: string;
  segment: PaperTradeSegment;
  subLabel: string;
  direction: 'BUY' | 'SELL';
  ltp: number;
  entryPrice: number;
  targetPrice1: number;
  targetPrice2: number;
  stopLoss: number;
  riskRewardRatio: string;
  signalTimeIST?: string;
}

function fmtInr(val: number, decimals = 2): string {
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtSignedInr(val: number): string {
  const prefix = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${prefix}₹${fmtInr(Math.abs(val))}`;
}

export const PaperTradingPanel: React.FC<PaperTradingPanelProps> = ({
  intradaySignals,
  quotes,
  liveIndices,
  preselectedSetup,
  onClearPreselect,
}) => {
  const [portfolio, setPortfolio] = useState<PaperPortfolioPayload | null>(null);
  const [indicesData, setIndicesData] = useState<IndicesDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [showResetBox, setShowResetBox] = useState(false);
  const [resetCapital, setResetCapital] = useState<number>(1000000);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Setup picker state
  const [segmentTab, setSegmentTab] = useState<PaperTradeSegment>(
    preselectedSetup?.segment || 'STOCK'
  );
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    preselectedSetup?.symbol || ''
  );

  // Simple order ticket state
  const [orderSide, setOrderSide] = useState<'BUY' | 'SELL'>('BUY');
  const [entryMode, setEntryMode] = useState<PaperEntryMode>('LIVE');
  const [targetMode, setTargetMode] = useState<PaperTargetMode>('TARGET_1');
  const [customTarget, setCustomTarget] = useState<string>('');
  const [stopLossInput, setStopLossInput] = useState<string>('');
  const [qtyInput, setQtyInput] = useState<string>('10');

  // Positions / History tab
  const [tradesTab, setTradesTab] = useState<'OPEN' | 'CLOSED'>('OPEN');

  const loadData = useCallback(async () => {
    try {
      const [ptRes, idxRes] = await Promise.all([
        apiRequest<PaperPortfolioPayload>('/api/paper-trading'),
        apiRequest<IndicesDashboardPayload>('/api/market/indices'),
      ]);
      setPortfolio(ptRes);
      setIndicesData(idxRes);
      setError(null);
      if (ptRes.autoResolved?.length) {
        const hitText = ptRes.autoResolved
          .map(
            (t) =>
              `${t.symbol} ${t.status === 'TARGET_HIT' ? 'Target Hit' : 'SL Hit'} (${fmtSignedInr(
                t.realizedPnl ?? 0
              )})`
          )
          .join(' · ');
        setNotice(`Auto-closed: ${hitText}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load paper trading workspace');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Poll portfolio & indices ticks every 4 seconds for automatic target/SL evaluation
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const ptRes = await apiRequest<PaperPortfolioPayload>('/api/paper-trading');
        setPortfolio(ptRes);
        if (ptRes.autoResolved?.length) {
          const hitText = ptRes.autoResolved
            .map(
              (t) =>
                `${t.symbol} ${
                  t.status === 'TARGET_HIT' ? 'Target Hit' : 'SL Hit'
                } (${fmtSignedInr(t.realizedPnl ?? 0)})`
            )
            .join(' · ');
          setNotice(`Auto-closed: ${hitText}`);
        }
      } catch {
        // Keep current portfolio during transient hiccups
      }
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  // Build real-time LTP lookup across intraday quotes + SSE core indices + Indices panel data
  const liveLtpMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of quotes) {
      if (q.ltp > 0) map.set(q.symbol, q.ltp);
    }
    for (const s of intradaySignals) {
      if (s.ltp > 0) map.set(s.symbol, s.ltp);
    }
    for (const q of indicesData?.quotes || []) {
      if (q.ltp > 0) map.set(q.symbol, q.ltp);
    }
    for (const idx of liveIndices || []) {
      if (idx.ltp > 0) map.set(idx.symbol, idx.ltp);
    }
    return map;
  }, [quotes, intradaySignals, indicesData?.quotes, liveIndices]);

  const stockSetups = useMemo<UnifiedSetup[]>(() => {
    return intradaySignals.map((s) => ({
      symbol: s.symbol,
      name: s.name,
      segment: 'STOCK',
      subLabel: s.sector,
      direction: s.direction,
      ltp: liveLtpMap.get(s.symbol) ?? s.ltp,
      entryPrice: s.entryPrice,
      targetPrice1: s.targetPrice1,
      targetPrice2: s.targetPrice2,
      stopLoss: s.stopLoss,
      riskRewardRatio: s.riskRewardRatio,
      signalTimeIST: s.signalTimeIST,
    }));
  }, [intradaySignals, liveLtpMap]);

  const indexSetups = useMemo<UnifiedSetup[]>(() => {
    const list: IndexSignal[] = indicesData?.signals || [];
    return list.map((s) => ({
      symbol: s.symbol,
      name: s.name,
      segment: 'INDEX',
      subLabel:
        s.indexSegment === 'CORE'
          ? 'Core Benchmark'
          : s.indexSegment === 'FNO_BROAD'
          ? 'F&O Index'
          : 'Sectoral Index',
      direction: s.direction,
      ltp: liveLtpMap.get(s.symbol) ?? s.ltp,
      entryPrice: s.entryPrice,
      targetPrice1: s.targetPrice1,
      targetPrice2: s.targetPrice2,
      stopLoss: s.stopLoss,
      riskRewardRatio: s.riskRewardRatio,
      signalTimeIST: s.signalTimeIST,
    }));
  }, [indicesData?.signals, liveLtpMap]);

  const allSetups = useMemo(
    () => [...stockSetups, ...indexSetups],
    [stockSetups, indexSetups]
  );

  // Sync ticket fields whenever user clicks a signal setup
  const applySetupToTicket = useCallback((setup: UnifiedSetup) => {
    setSelectedSymbol(setup.symbol);
    setSegmentTab(setup.segment);
    setOrderSide(setup.direction);
    setEntryMode('LIVE');
    setTargetMode('TARGET_1');
    setCustomTarget(setup.targetPrice1.toFixed(2));
    setStopLossInput(setup.stopLoss.toFixed(2));
    // Pick a clean default qty based on instrument price
    if (setup.segment === 'INDEX') {
      setQtyInput(setup.ltp > 40000 ? '1' : '2');
    } else {
      const approxUnits = Math.max(1, Math.min(100, Math.round(25000 / Math.max(setup.ltp, 1))));
      setQtyInput(String(approxUnits));
    }
    setError(null);
  }, []);

  // Honor external preselection (e.g. clicking "Paper Trade" from Intraday or Indices workbench)
  useEffect(() => {
    if (!preselectedSetup) return;
    const match = allSetups.find((s) => s.symbol === preselectedSetup.symbol);
    if (match) {
      applySetupToTicket(match);
      onClearPreselect?.();
    } else if (preselectedSetup.segment) {
      setSegmentTab(preselectedSetup.segment);
    }
  }, [preselectedSetup, allSetups, applySetupToTicket, onClearPreselect]);

  // Select default first signal once loaded
  useEffect(() => {
    if (selectedSymbol) return;
    const pool = segmentTab === 'INDEX' ? indexSetups : stockSetups;
    if (pool.length > 0) {
      applySetupToTicket(pool[0]);
    }
  }, [selectedSymbol, segmentTab, stockSetups, indexSetups, applySetupToTicket]);

  const activePool = segmentTab === 'INDEX' ? indexSetups : stockSetups;

  const filteredPool = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activePool.filter((item) => {
      if (directionFilter !== 'ALL' && item.direction !== directionFilter) return false;
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.name.toLowerCase().includes(q) &&
        !item.subLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [activePool, directionFilter, searchQuery]);

  const activeSetup = useMemo(() => {
    return (
      allSetups.find((s) => s.symbol === selectedSymbol) ||
      filteredPool[0] ||
      activePool[0] ||
      null
    );
  }, [allSetups, selectedSymbol, filteredPool, activePool]);

  // When user switches segment tab manually, select top item in that segment if current isn't in it
  const handleSwitchSegment = (seg: PaperTradeSegment) => {
    setSegmentTab(seg);
    const pool = seg === 'INDEX' ? indexSetups : stockSetups;
    if (pool.length > 0 && !pool.some((s) => s.symbol === selectedSymbol)) {
      applySetupToTicket(pool[0]);
    }
  };

  // When user flips BUY/SELL manually in the ticket, recalculate sensible levels if signal had opposite side
  const handleSideToggle = (nextSide: 'BUY' | 'SELL') => {
    setOrderSide(nextSide);
    if (!activeSetup) return;
    const baseEntry =
      entryMode === 'SIGNAL_ENTRY' ? activeSetup.entryPrice : activeSetup.ltp;
    if (nextSide === activeSetup.direction) {
      setCustomTarget(
        (targetMode === 'TARGET_2' ? activeSetup.targetPrice2 : activeSetup.targetPrice1).toFixed(2)
      );
      setStopLossInput(activeSetup.stopLoss.toFixed(2));
    } else {
      const t1Dist = Math.abs(activeSetup.targetPrice1 - activeSetup.entryPrice) || baseEntry * 0.015;
      const slDist = Math.abs(activeSetup.entryPrice - activeSetup.stopLoss) || baseEntry * 0.01;
      const flippedTarget =
        nextSide === 'BUY' ? baseEntry + t1Dist : Math.max(1, baseEntry - t1Dist);
      const flippedSl =
        nextSide === 'BUY' ? Math.max(1, baseEntry - slDist) : baseEntry + slDist;
      setTargetMode('CUSTOM');
      setCustomTarget(flippedTarget.toFixed(2));
      setStopLossInput(flippedSl.toFixed(2));
    }
  };

  const resolvedEntryPrice = useMemo(() => {
    if (!activeSetup) return 0;
    return entryMode === 'SIGNAL_ENTRY' ? activeSetup.entryPrice : activeSetup.ltp;
  }, [activeSetup, entryMode]);

  const resolvedTargetPrice = useMemo(() => {
    if (!activeSetup) return 0;
    if (targetMode === 'CUSTOM') {
      const n = Number(customTarget);
      return Number.isFinite(n) && n > 0 ? n : activeSetup.targetPrice1;
    }
    if (orderSide === activeSetup.direction) {
      return targetMode === 'TARGET_2' ? activeSetup.targetPrice2 : activeSetup.targetPrice1;
    }
    const n = Number(customTarget);
    return Number.isFinite(n) && n > 0 ? n : activeSetup.targetPrice1;
  }, [activeSetup, targetMode, customTarget, orderSide]);

  const resolvedStopLoss = useMemo(() => {
    if (!activeSetup) return 0;
    const n = Number(stopLossInput);
    return Number.isFinite(n) && n > 0 ? n : activeSetup.stopLoss;
  }, [activeSetup, stopLossInput]);

  const qtyNum = Math.max(0, Math.floor(Number(qtyInput) || 0));
  const requiredMargin = qtyNum * resolvedEntryPrice;
  const estReward =
    orderSide === 'BUY'
      ? (resolvedTargetPrice - resolvedEntryPrice) * qtyNum
      : (resolvedEntryPrice - resolvedTargetPrice) * qtyNum;
  const estRisk =
    orderSide === 'BUY'
      ? (resolvedEntryPrice - resolvedStopLoss) * qtyNum
      : (resolvedStopLoss - resolvedEntryPrice) * qtyNum;

  const handleAutoQty = () => {
    if (!activeSetup || !portfolio) return;
    const avail = Math.max(0, portfolio.account.availableBalance);
    const riskBudget = Math.max(500, portfolio.account.startingCapital * 0.02);
    const perUnitRisk = Math.max(Math.abs(resolvedEntryPrice - resolvedStopLoss), resolvedEntryPrice * 0.005);
    const maxAffordable = Math.floor(avail / Math.max(resolvedEntryPrice, 1));
    const riskQty = Math.floor(riskBudget / Math.max(perUnitRisk, 0.5));
    const chosen = Math.max(1, Math.min(riskQty, maxAffordable));
    setQtyInput(String(chosen));
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSetup) return;
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        trade: PaperTradeItem;
        portfolio: PaperPortfolioPayload;
      }>('/api/paper-trading/orders', {
        method: 'POST',
        body: JSON.stringify({
          symbol: activeSetup.symbol,
          segment: activeSetup.segment,
          direction: orderSide,
          qty: qtyNum,
          entryMode,
          targetMode,
          customTargetPrice: resolvedTargetPrice,
          stopLoss: resolvedStopLoss,
        }),
      });
      setPortfolio(res.portfolio);
      setTradesTab('OPEN');
      setNotice(
        `Paper ${res.trade.direction} placed: ${res.trade.qty} ${res.trade.symbol} @ ₹${fmtInr(
          res.trade.entryPrice
        )} · Target ₹${fmtInr(res.trade.targetPrice)}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to place paper order');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseTrade = async (id: string) => {
    setClosingId(id);
    setError(null);
    try {
      const res = await apiRequest<{
        trade: PaperTradeItem;
        portfolio: PaperPortfolioPayload;
      }>(`/api/paper-trading/orders/${id}/close`, {
        method: 'POST',
      });
      setPortfolio(res.portfolio);
      setNotice(
        `Closed ${res.trade.symbol} @ ₹${fmtInr(res.trade.exitPrice ?? res.trade.livePrice)} · P&L ${fmtSignedInr(
          res.trade.realizedPnl ?? 0
        )}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to close trade');
    } finally {
      setClosingId(null);
    }
  };

  const handleResetAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetting(true);
    setError(null);
    try {
      const res = await apiRequest<{ portfolio: PaperPortfolioPayload }>(
        '/api/paper-trading/reset',
        {
          method: 'POST',
          body: JSON.stringify({
            startingCapital: resetCapital,
            clearTrades: true,
          }),
        }
      );
      setPortfolio(res.portfolio);
      setShowResetBox(false);
      setNotice(`Virtual account reset to ₹${fmtInr(resetCapital, 0)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset virtual account');
    } finally {
      setResetting(false);
    }
  };

  // Live decorated open trades using 1s SSE live prices
  const liveOpenTrades = useMemo(() => {
    const trades = portfolio?.openTrades || [];
    return trades.map((t) => {
      const liveLtp = liveLtpMap.get(t.symbol) ?? t.livePrice ?? t.entryPrice;
      const pnl =
        t.direction === 'BUY'
          ? (liveLtp - t.entryPrice) * t.qty
          : (t.entryPrice - liveLtp) * t.qty;
      const invested = Math.max(t.entryPrice * t.qty, 0.01);
      const pnlPct = (pnl / invested) * 100;
      return {
        ...t,
        livePrice: liveLtp,
        unrealizedPnl: Number(pnl.toFixed(2)),
        unrealizedPnlPct: Number(pnlPct.toFixed(2)),
      };
    });
  }, [portfolio?.openTrades, liveLtpMap]);

  const liveUnrealizedTotal = useMemo(
    () => Number(liveOpenTrades.reduce((acc, t) => acc + t.unrealizedPnl, 0).toFixed(2)),
    [liveOpenTrades]
  );

  const account = portfolio?.account;
  const closedTrades = portfolio?.closedTrades || [];

  if (loading && !portfolio) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
          <div className="lg:col-span-5 h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            Paper Trading Simulator
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Practice with virtual INR capital on live Intraday Stock and Index setups · Auto-tracks Target 1, Target 2 &amp; Stop Loss
          </p>
        </div>

        <div className="flex items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync Live P&amp;L</span>
          </button>
          <button
            type="button"
            onClick={() => setShowResetBox((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Capital</span>
          </button>
        </div>
      </div>

      {/* Inline Reset Capital Bar */}
      {showResetBox && (
        <form
          onSubmit={handleResetAccount}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
        >
          <div className="text-xs text-slate-700 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Reset Virtual Paper Account:
            </span>{' '}
            Choose starting balance (clears open &amp; closed paper trades).
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[100000, 500000, 1000000, 2500000].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setResetCapital(amt)}
                className={`px-2.5 py-1.5 text-xs font-mono font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                  resetCapital === amt
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                ₹{(amt / 100000).toFixed(0)}L
              </button>
            ))}
            <button
              type="submit"
              disabled={resetting}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {resetting ? 'Resetting...' : 'Confirm Reset'}
            </button>
            <button
              type="button"
              onClick={() => setShowResetBox(false)}
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              aria-label="Cancel reset"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {/* Alerts / Notices */}
      {error && (
        <div className="px-4 py-3 text-xs sm:text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-1 text-red-700 dark:text-red-300 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {notice && (
        <div className="px-4 py-3 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-xl flex items-center justify-between gap-3">
          <span className="font-medium">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-1 text-emerald-700 dark:text-emerald-300 cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Virtual Portfolio Summary Strip */}
      {account && (
        <section
          aria-label="Virtual Portfolio Summary"
          className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800"
        >
          <div className="p-4 sm:p-5 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">Available Margin</div>
            <div className="text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              ₹{fmtInr(account.availableBalance, 0)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Base ₹{fmtInr(account.startingCapital, 0)} · Used ₹{fmtInr(account.usedMargin, 0)}
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">Live Open P&amp;L</div>
            <div
              className={`text-xl font-mono font-bold tabular-nums ${
                liveUnrealizedTotal > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : liveUnrealizedTotal < 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {fmtSignedInr(liveUnrealizedTotal)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {liveOpenTrades.length} Open Position{liveOpenTrades.length === 1 ? '' : 's'}
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">Realized P&amp;L</div>
            <div
              className={`text-xl font-mono font-bold tabular-nums ${
                account.realizedPnl > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : account.realizedPnl < 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {fmtSignedInr(account.realizedPnl)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {account.wins}W / {account.losses}L ·{' '}
              {account.winRatePct !== null ? `${account.winRatePct}% Win` : 'No closed trades'}
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Paper Equity</div>
            <div className="text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              ₹{fmtInr(account.startingCapital + account.realizedPnl + liveUnrealizedTotal, 0)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Net Return{' '}
              {(
                ((account.realizedPnl + liveUnrealizedTotal) /
                  Math.max(account.startingCapital, 1)) *
                100
              ).toFixed(2)}
              %
            </div>
          </div>
        </section>
      )}

      {/* Simple Two-Column Workspace: Left = Pick Setup | Right = Simple Order Ticket */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Given Signals Selector */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => handleSwitchSegment('STOCK')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    segmentTab === 'STOCK'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Intraday Stocks ({stockSetups.length})
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchSegment('INDEX')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    segmentTab === 'INDEX'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Indices ({indexSetups.length})
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['ALL', 'BUY', 'SELL'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setDirectionFilter(dir)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      directionFilter === dir
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  segmentTab === 'INDEX'
                    ? 'Search NIFTY 50, SENSEX, BANK NIFTY...'
                    : 'Search RELIANCE, HDFCBANK, TCS...'
                }
                aria-label="Filter setups"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
            {filteredPool.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No {segmentTab === 'INDEX' ? 'index' : 'stock'} setups match your filter.
              </div>
            ) : (
              filteredPool.map((item) => {
                const isSelected = activeSetup?.symbol === item.symbol;
                const isBuy = item.direction === 'BUY';
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => applySetupToTicket(item)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer block ${
                      isSelected
                        ? 'bg-blue-50/50 dark:bg-blue-950/20'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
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
                            {item.direction}
                          </span>
                          <span className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                            {item.symbol}
                          </span>
                          {isSelected && (
                            <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                              Loaded in Ticket
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {item.name} · {item.subLabel}
                          {item.signalTimeIST ? ` · ${item.signalTimeIST}` : ''}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {item.segment === 'INDEX' ? fmtInr(item.ltp) : `₹${fmtInr(item.ltp)}`}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          R:R {item.riskRewardRatio}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2 mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] font-mono tabular-nums">
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Entry
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          ₹{fmtInr(item.entryPrice)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Target 1
                        </span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          ₹{fmtInr(item.targetPrice1)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Target 2
                        </span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          ₹{fmtInr(item.targetPrice2)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Stop Loss
                        </span>
                        <span className="font-semibold text-red-600 dark:text-red-400">
                          ₹{fmtInr(item.stopLoss)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Simple Paper Order Ticket */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          {!activeSetup ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Select any Intraday Stock or Index setup from the list to test it.
            </div>
          ) : (
            <form onSubmit={handlePlaceOrder} className="space-y-4">
              {/* Ticket Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {activeSetup.segment === 'INDEX' ? 'Index Paper Order' : 'Intraday Stock Paper Order'}
                  </div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                    {activeSetup.symbol}
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {activeSetup.name}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Live Price</div>
                  <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    ₹{fmtInr(activeSetup.ltp)}
                  </div>
                </div>
              </div>

              {/* Side Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Trade Direction (Signal recommends {activeSetup.direction})
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => handleSideToggle('BUY')}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      orderSide === 'BUY'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    BUY (Long)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSideToggle('SELL')}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      orderSide === 'SELL'
                        ? 'bg-red-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    SELL (Short)
                  </button>
                </div>
              </div>

              {/* Entry Mode */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Entry Price Mode
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setEntryMode('LIVE')}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      entryMode === 'LIVE'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Live (₹{fmtInr(activeSetup.ltp)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMode('SIGNAL_ENTRY')}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      entryMode === 'SIGNAL_ENTRY'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Signal Entry (₹{fmtInr(activeSetup.entryPrice)})
                  </button>
                </div>
              </div>

              {/* Target Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Target Level to Test
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setTargetMode('TARGET_1');
                      setCustomTarget(activeSetup.targetPrice1.toFixed(2));
                    }}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      targetMode === 'TARGET_1'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Target 1
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetMode('TARGET_2');
                      setCustomTarget(activeSetup.targetPrice2.toFixed(2));
                    }}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      targetMode === 'TARGET_2'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Target 2
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetMode('CUSTOM')}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      targetMode === 'CUSTOM'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Custom
                  </button>
                </div>
              </div>

              {/* Target, Stop Loss & Quantity Inputs */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="paper-target"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Target Price (₹)
                  </label>
                  <input
                    id="paper-target"
                    type="number"
                    step="0.05"
                    value={
                      targetMode === 'CUSTOM' ? customTarget : resolvedTargetPrice.toFixed(2)
                    }
                    onChange={(e) => {
                      setTargetMode('CUSTOM');
                      setCustomTarget(e.target.value);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-emerald-700 dark:text-emerald-400 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="paper-sl"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Stop Loss (₹)
                  </label>
                  <input
                    id="paper-sl"
                    type="number"
                    step="0.05"
                    value={stopLossInput}
                    onChange={(e) => setStopLossInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-red-600 dark:text-red-400 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="paper-qty"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Quantity ({activeSetup.segment === 'INDEX' ? 'Units / Lots' : 'Shares'})
                  </label>
                  <button
                    type="button"
                    onClick={handleAutoQty}
                    className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Auto Size (2% Risk)
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="paper-qty"
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    value={qtyInput}
                    onChange={(e) => setQtyInput(e.target.value)}
                    className="w-28 px-3 py-2 text-sm font-mono font-bold tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(activeSetup.segment === 'INDEX' ? [1, 2, 5, 10] : [5, 10, 25, 50]).map(
                      (qPreset) => (
                        <button
                          key={qPreset}
                          type="button"
                          onClick={() => setQtyInput(String(qPreset))}
                          className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded-lg border cursor-pointer ${
                            qtyNum === qPreset
                              ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-700 dark:border-slate-600'
                              : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {qPreset}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>

              {/* Pre-Trade Payout Summary */}
              <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
                <div>
                  <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                    Margin Needed
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    ₹{fmtInr(requiredMargin, 0)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                    Est. Target Profit
                  </span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {fmtSignedInr(estReward)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                    Max Risk at SL
                  </span>
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    -{fmtInr(Math.max(0, estRisk))}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || qtyNum < 1}
                className={`w-full py-2.5 px-4 text-sm font-semibold text-white rounded-lg transition-colors cursor-pointer disabled:opacity-60 ${
                  orderSide === 'BUY'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {submitting
                  ? 'Placing Paper Trade...'
                  : `Place Paper ${orderSide} · ${activeSetup.symbol}`}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Open Positions & Closed Trade History */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setTradesTab('OPEN')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tradesTab === 'OPEN'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Open Positions ({liveOpenTrades.length})
            </button>
            <button
              type="button"
              onClick={() => setTradesTab('CLOSED')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tradesTab === 'CLOSED'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Closed Trade History ({closedTrades.length})
            </button>
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400">
            Positions auto-close when live price hits your selected Target or Stop Loss
          </span>
        </div>

        {tradesTab === 'OPEN' ? (
          liveOpenTrades.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Target className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No active paper positions right now
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select any Intraday Stock or Index setup above and click Place Paper Trade to start testing targets.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Instrument</th>
                    <th className="py-3 px-3">Side</th>
                    <th className="py-3 px-3 text-right">Qty</th>
                    <th className="py-3 px-3 text-right">Entry Price</th>
                    <th className="py-3 px-3 text-right">Live LTP</th>
                    <th className="py-3 px-3 text-right">Target</th>
                    <th className="py-3 px-3 text-right">Stop Loss</th>
                    <th className="py-3 px-3 text-right">Live P&amp;L</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {liveOpenTrades.map((t) => {
                    const isProfit = t.unrealizedPnl >= 0;
                    const isBuy = t.direction === 'BUY';
                    const totalSpan = Math.max(Math.abs(t.targetPrice - t.stopLoss), 0.01);
                    const progressPct = isBuy
                      ? Math.max(0, Math.min(100, ((t.livePrice - t.stopLoss) / totalSpan) * 100))
                      : Math.max(0, Math.min(100, ((t.stopLoss - t.livePrice) / totalSpan) * 100));

                    return (
                      <tr
                        key={t.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-3 px-4">
                          <div className="font-display font-bold text-slate-900 dark:text-slate-100">
                            {t.symbol}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                            <span>{t.segment === 'INDEX' ? 'Index' : 'Stock'}</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                              <Clock className="w-3 h-3" />
                              {t.openedAtIST}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-mono font-semibold ${
                              isBuy
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {t.direction}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {t.qty}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          ₹{fmtInr(t.entryPrice)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          ₹{fmtInr(t.livePrice)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          <div>₹{fmtInr(t.targetPrice)}</div>
                          <div className="w-16 ml-auto h-1 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden mt-1">
                            <div
                              className={`h-full ${
                                isProfit ? 'bg-emerald-600' : 'bg-amber-500'
                              }`}
                              style={{ width: `${progressPct.toFixed(0)}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                          ₹{fmtInr(t.stopLoss)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-bold tabular-nums ${
                            isProfit
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          <div>{fmtSignedInr(t.unrealizedPnl)}</div>
                          <div className="text-[10px] font-medium">
                            ({t.unrealizedPnlPct >= 0 ? '+' : ''}
                            {t.unrealizedPnlPct.toFixed(2)}%)
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            disabled={closingId === t.id}
                            onClick={() => void handleCloseTrade(t.id)}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
                          >
                            {closingId === t.id ? 'Exiting...' : 'Exit at Market'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : closedTrades.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No closed paper trades yet. Closed trades and Target/SL hits will be recorded here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Closed Time</th>
                  <th className="py-3 px-3">Instrument</th>
                  <th className="py-3 px-3">Side</th>
                  <th className="py-3 px-3 text-right">Qty</th>
                  <th className="py-3 px-3 text-right">Entry</th>
                  <th className="py-3 px-3 text-right">Exit</th>
                  <th className="py-3 px-3">Outcome</th>
                  <th className="py-3 px-4 text-right">Realized P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {closedTrades.map((t) => {
                  const pnl = t.realizedPnl ?? 0;
                  const pct = t.realizedPnlPct ?? 0;
                  const isProfit = pnl > 0;
                  return (
                    <tr
                      key={t.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {t.closedAtIST || t.openedAtIST}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-display font-bold text-slate-900 dark:text-slate-100">
                          {t.symbol}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t.segment === 'INDEX' ? 'Index' : 'Stock'}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold">
                        <span
                          className={
                            t.direction === 'BUY'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {t.direction}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {t.qty}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        ₹{fmtInr(t.entryPrice)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        ₹{fmtInr(t.exitPrice ?? t.livePrice)}
                      </td>
                      <td className="py-3 px-3">
                        {t.status === 'TARGET_HIT' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Target Hit
                          </span>
                        ) : t.status === 'SL_HIT' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            Stop Loss Hit
                          </span>
                        ) : (
                          <span className="font-medium text-slate-600 dark:text-slate-400">
                            Manual Exit
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-bold tabular-nums ${
                          isProfit
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : pnl < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <div>{fmtSignedInr(pnl)}</div>
                        <div className="text-[10px] font-medium">
                          ({pct >= 0 ? '+' : ''}
                          {pct.toFixed(2)}%)
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
