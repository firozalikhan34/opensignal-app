import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
  Target,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiRequest } from '../lib/api';
import { getIndianMarketSessionStatus } from '../lib/marketHours';
import type {
  IndexQuote,
  IndexSignal,
  IndicesDashboardPayload,
  IntradaySignal,
  MarketQuote,
  MscDashboardPayload,
  MscSignal,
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
  unit?: string;
  isQualified?: boolean;
}

function fmtUnit(val: number, unit?: string, decimals = 2): string {
  const safe = unit === undefined ? '₹' : unit;
  const locale = safe === '$' ? 'en-US' : 'en-IN';
  return `${safe}${val.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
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
  const [mscData, setMscData] = useState<MscDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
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

  // Simple order ticket state (Qty + Invested Amount synced bidirectionally)
  const [orderSide, setOrderSide] = useState<'BUY' | 'SELL'>('BUY');
  const [entryMode, setEntryMode] = useState<PaperEntryMode>('LIVE');
  const [targetMode, setTargetMode] = useState<PaperTargetMode>('TARGET_1');
  const [customTarget, setCustomTarget] = useState<string>('');
  const [stopLossInput, setStopLossInput] = useState<string>('');
  const [qtyInput, setQtyInput] = useState<string>('10');
  const [amountInput, setAmountInput] = useState<string>('25000');

  // Positions / Saved History tab
  const [tradesTab, setTradesTab] = useState<'OPEN' | 'CLOSED'>('OPEN');
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'TARGET_HIT' | 'SL_HIT' | 'CLOSED_MANUAL'>('ALL');
  const [historySearch, setHistorySearch] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [ptRes, idxRes, mscRes] = await Promise.all([
        apiRequest<PaperPortfolioPayload>('/api/paper-trading'),
        apiRequest<IndicesDashboardPayload>('/api/market/indices'),
        apiRequest<MscDashboardPayload>('/api/market/msc').catch(() => null),
      ]);
      setPortfolio(ptRes);
      setIndicesData(idxRes);
      if (mscRes) setMscData(mscRes);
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

  // Poll portfolio every 4 seconds while open positions exist during live market hours
  useEffect(() => {
    const timer = setInterval(async () => {
      const session = getIndianMarketSessionStatus();
      const hasOpen = (portfolio?.openTrades?.length ?? 0) > 0;
      if (!hasOpen || (!session.isLive && !session.isMcxOpen)) {
        return;
      }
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
  }, [portfolio?.openTrades?.length]);

  // Build real-time LTP lookup across intraday, indices & commodities quotes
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
    for (const q of mscData?.quotes || []) {
      if (q.ltp > 0) map.set(q.symbol, q.ltp);
    }
    for (const idx of liveIndices || []) {
      if (idx.ltp > 0) map.set(idx.symbol, idx.ltp);
    }
    return map;
  }, [quotes, intradaySignals, indicesData?.quotes, mscData?.quotes, liveIndices]);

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
          : s.indexSegment === 'FNO_STOCKS'
          ? 'F&O Stock'
          : 'Sectoral Index',
      direction: s.direction,
      ltp: liveLtpMap.get(s.symbol) ?? s.ltp,
      entryPrice: s.entryPrice,
      targetPrice1: s.targetPrice1,
      targetPrice2: s.targetPrice2,
      stopLoss: s.stopLoss,
      riskRewardRatio: s.riskRewardRatio,
      signalTimeIST: s.signalTimeIST,
      unit: s.indexSegment === 'FNO_STOCKS' ? '₹' : '',
      isQualified: true,
    }));
  }, [indicesData?.signals, liveLtpMap]);

  const commoditySetups = useMemo<UnifiedSetup[]>(() => {
    const signals: MscSignal[] = mscData?.signals || [];
    const seen = new Set<string>();
    const out: UnifiedSetup[] = signals.map((s) => {
      seen.add(s.symbol);
      return {
        symbol: s.symbol,
        name: s.name,
        segment: 'COMMODITY',
        subLabel: s.sector,
        direction: s.direction,
        ltp: liveLtpMap.get(s.symbol) ?? s.ltp,
        entryPrice: s.entryPrice,
        targetPrice1: s.targetPrice1,
        targetPrice2: s.targetPrice2,
        stopLoss: s.stopLoss,
        riskRewardRatio: s.riskRewardRatio,
        signalTimeIST: s.signalTimeIST,
        unit: s.unit ?? (s.currency === 'USD' ? '$' : '₹'),
        isQualified: true,
      };
    });
    for (const q of mscData?.quotes || []) {
      if (seen.has(q.symbol) || !q.ltp || q.ltp <= 0) continue;
      const liveLtp = liveLtpMap.get(q.symbol) ?? q.ltp;
      const dir: 'BUY' | 'SELL' = q.changePct >= 0 ? 'BUY' : 'SELL';
      const t1 = Number((dir === 'BUY' ? liveLtp * 1.015 : liveLtp * 0.985).toFixed(2));
      const t2 = Number((dir === 'BUY' ? liveLtp * 1.025 : liveLtp * 0.975).toFixed(2));
      const sl = Number((dir === 'BUY' ? liveLtp * 0.99 : liveLtp * 1.01).toFixed(2));
      out.push({
        symbol: q.symbol,
        name: q.name,
        segment: 'COMMODITY',
        subLabel: q.sector,
        direction: dir,
        ltp: liveLtp,
        entryPrice: Number(liveLtp.toFixed(2)),
        targetPrice1: t1,
        targetPrice2: t2,
        stopLoss: sl,
        riskRewardRatio: '1:1.5',
        unit: q.unit ?? (q.currency === 'USD' ? '$' : '₹'),
        isQualified: false,
      });
    }
    return out;
  }, [mscData?.signals, mscData?.quotes, liveLtpMap]);

  const allSetups = useMemo(
    () => [...stockSetups, ...indexSetups, ...commoditySetups],
    [stockSetups, indexSetups, commoditySetups]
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
    let defaultQty: number;
    if (setup.segment === 'INDEX') {
      defaultQty = setup.ltp > 40000 ? 1 : 2;
    } else {
      defaultQty = Math.max(1, Math.min(100, Math.round(25000 / Math.max(setup.ltp, 1))));
    }
    setQtyInput(String(defaultQty));
    setAmountInput(String(Math.round(defaultQty * setup.ltp)));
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

  const activePool =
    segmentTab === 'INDEX'
      ? indexSetups
      : segmentTab === 'COMMODITY'
      ? commoditySetups
      : stockSetups;

  // Select default first signal once loaded
  useEffect(() => {
    if (selectedSymbol) return;
    if (activePool.length > 0) {
      applySetupToTicket(activePool[0]);
    }
  }, [selectedSymbol, activePool, applySetupToTicket]);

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

  const handleSwitchSegment = (seg: PaperTradeSegment) => {
    setSegmentTab(seg);
    const pool =
      seg === 'INDEX' ? indexSetups : seg === 'COMMODITY' ? commoditySetups : stockSetups;
    if (pool.length > 0 && !pool.some((s) => s.symbol === selectedSymbol)) {
      applySetupToTicket(pool[0]);
    }
  };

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
  const investedAmount = qtyNum * resolvedEntryPrice;

  const handleQtyChange = (val: string) => {
    setQtyInput(val);
    const q = Math.max(0, Math.floor(Number(val) || 0));
    if (resolvedEntryPrice > 0) {
      setAmountInput(String(Math.round(q * resolvedEntryPrice)));
    }
  };

  const handleAmountChange = (val: string) => {
    setAmountInput(val);
    const amt = Number(val);
    if (Number.isFinite(amt) && amt > 0 && resolvedEntryPrice > 0) {
      const calcQty = Math.max(1, Math.floor(amt / resolvedEntryPrice));
      setQtyInput(String(calcQty));
    }
  };

  const handleAmountPreset = (amt: number) => {
    if (resolvedEntryPrice <= 0) return;
    const calcQty = Math.max(1, Math.floor(amt / resolvedEntryPrice));
    setQtyInput(String(calcQty));
    setAmountInput(String(Math.round(calcQty * resolvedEntryPrice)));
  };

  const handleEntryModeChange = (mode: PaperEntryMode) => {
    setEntryMode(mode);
    if (!activeSetup) return;
    const nextEntry = mode === 'SIGNAL_ENTRY' ? activeSetup.entryPrice : activeSetup.ltp;
    if (nextEntry > 0 && qtyNum > 0) {
      setAmountInput(String(Math.round(qtyNum * nextEntry)));
    }
  };

  const estReward =
    orderSide === 'BUY'
      ? (resolvedTargetPrice - resolvedEntryPrice) * qtyNum
      : (resolvedEntryPrice - resolvedTargetPrice) * qtyNum;
  const estRewardPct = investedAmount > 0 ? (estReward / investedAmount) * 100 : 0;
  const estRisk =
    orderSide === 'BUY'
      ? (resolvedEntryPrice - resolvedStopLoss) * qtyNum
      : (resolvedStopLoss - resolvedEntryPrice) * qtyNum;
  const estRiskPct = investedAmount > 0 ? (estRisk / investedAmount) * 100 : 0;

  const handleAutoQty = () => {
    if (!activeSetup || !portfolio) return;
    const avail = Math.max(0, portfolio.account.availableBalance);
    const riskBudget = Math.max(500, portfolio.account.startingCapital * 0.02);
    const perUnitRisk = Math.max(Math.abs(resolvedEntryPrice - resolvedStopLoss), resolvedEntryPrice * 0.005);
    const maxAffordable = Math.floor(avail / Math.max(resolvedEntryPrice, 1));
    const riskQty = Math.floor(riskBudget / Math.max(perUnitRisk, 0.5));
    const chosen = Math.max(1, Math.min(riskQty, maxAffordable));
    setQtyInput(String(chosen));
    setAmountInput(String(Math.round(chosen * resolvedEntryPrice)));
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
          investAmount: Number(investedAmount.toFixed(2)),
          entryMode,
          targetMode,
          customTargetPrice: resolvedTargetPrice,
          stopLoss: resolvedStopLoss,
        }),
      });
      setPortfolio(res.portfolio);
      setTradesTab('OPEN');
      setNotice(
        `Paper ${res.trade.direction} placed: ${res.trade.qty} ${res.trade.symbol} (Invested ₹${fmtInr(
          res.trade.investedAmount,
          0
        )}) · Target ₹${fmtInr(res.trade.targetPrice)}`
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
        `Closed ${res.trade.symbol} · Invested ₹${fmtInr(res.trade.investedAmount, 0)} · P&L ${fmtSignedInr(
          res.trade.realizedPnl ?? 0
        )}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to close trade');
    } finally {
      setClosingId(null);
    }
  };

  const handleDeleteHistoryItem = async (id: string) => {
    setDeletingId(id);
    setError(null);
    try {
      const res = await apiRequest<{ portfolio: PaperPortfolioPayload }>(
        `/api/paper-trading/orders/${id}`,
        { method: 'DELETE' }
      );
      setPortfolio(res.portfolio);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove history item');
    } finally {
      setDeletingId(null);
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
            clearTrades: false,
          }),
        }
      );
      setPortfolio(res.portfolio);
      setShowResetBox(false);
      setNotice(
        `Session capital reset to ₹${fmtInr(resetCapital, 0)} · All previous trades kept in Saved History`
      );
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
      const invested = t.investedAmount ?? Math.max(t.entryPrice * t.qty, 0.01);
      const currentVal =
        t.direction === 'BUY'
          ? liveLtp * t.qty
          : invested + (t.entryPrice - liveLtp) * t.qty;
      const pnlPct = (pnl / Math.max(invested, 0.01)) * 100;
      return {
        ...t,
        investedAmount: Number(invested.toFixed(2)),
        currentValue: Number(currentVal.toFixed(2)),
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
  const historySummary = portfolio?.historySummary;

  const filteredClosedTrades = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return closedTrades.filter((t) => {
      if (historyFilter !== 'ALL' && t.status !== historyFilter) return false;
      if (q) {
        const hay = `${t.symbol} ${t.name} ${t.segment}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [closedTrades, historyFilter, historySearch]);

  const handleExportHistory = () => {
    if (filteredClosedTrades.length === 0) return;
    const rows = filteredClosedTrades.map((t) => {
      const inv = t.investedAmount ?? Number((t.entryPrice * t.qty).toFixed(2));
      const exitP = t.exitPrice ?? t.livePrice;
      const realized = t.realizedPnl ?? 0;
      const exitVal = Number((inv + realized).toFixed(2));
      return {
        'Trade ID': t.id,
        'Opened (IST)': t.openedAtIST,
        'Closed (IST)': t.closedAtIST || t.openedAtIST,
        Segment: t.segment,
        Symbol: t.symbol,
        Name: t.name,
        Side: t.direction,
        Qty: t.qty,
        'Entry Price (INR)': Number(t.entryPrice.toFixed(2)),
        'Exit Price (INR)': Number(exitP.toFixed(2)),
        'Invested Amount (INR)': inv,
        'Closing Value (INR)': exitVal,
        'Target (INR)': Number(t.targetPrice.toFixed(2)),
        'Stop Loss (INR)': Number(t.stopLoss.toFixed(2)),
        Outcome:
          t.status === 'TARGET_HIT'
            ? 'Target Hit'
            : t.status === 'SL_HIT'
            ? 'Stop Loss Hit'
            : 'Manual Exit',
        'Realized P&L (INR)': Number(realized.toFixed(2)),
        'Return (%)': Number((t.realizedPnlPct ?? 0).toFixed(2)),
        Session: t.archivedSession ? 'Past Session' : 'Current Session',
      };
    });

    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet['!cols'] = Object.keys(rows[0] || {}).map((k) => ({ wch: Math.max(k.length + 3, 14) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Paper Trade History');
    const dateStamp = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    XLSX.writeFile(wb, `SignalDesk-Paper-Trade-History-${dateStamp}.xlsx`);
  };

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
            Test Stocks, F&amp;O &amp; Commodity setups with virtual INR · Tracks exact invested amount, live value &amp; permanently saves trade history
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
              Reset Session Capital:
            </span>{' '}
            Start a fresh balance while keeping all past trades permanently in Saved History.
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
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {resetting ? 'Resetting...' : 'Start New Session'}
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
              Base ₹{fmtInr(account.startingCapital, 0)} · Deployed ₹{fmtInr(account.usedMargin, 0)}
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
            <div className="text-xs text-slate-500 dark:text-slate-400">Session Realized P&amp;L</div>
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
              Saved History: {historySummary?.totalClosedTrades ?? closedTrades.length} trades
            </div>
          </div>
        </section>
      )}

      {/* Two-Column Workspace: Left = Pick Setup | Right = Simple Order Ticket */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Qualified Signals Selector */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => handleSwitchSegment('STOCK')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    segmentTab === 'STOCK'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Stocks ({stockSetups.length})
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
                  F&amp;O ({indexSetups.length})
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchSegment('COMMODITY')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    segmentTab === 'COMMODITY'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Commodities ({commoditySetups.length})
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
                    : segmentTab === 'COMMODITY'
                    ? 'Search Gold, Silver, Crude Oil, Copper...'
                    : 'Search RELIANCE, HDFCBANK, TCS...'
                }
                aria-label="Filter setups"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[560px] overflow-y-auto">
            {filteredPool.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No qualified{' '}
                {segmentTab === 'INDEX'
                  ? 'index'
                  : segmentTab === 'COMMODITY'
                  ? 'commodity'
                  : 'intraday stock'}{' '}
                setups match your filter right now.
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
                          {item.isQualified === false && (
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              Live
                            </span>
                          )}
                          {item.isQualified === true && (
                            <span className="text-[10px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              Qualified
                            </span>
                          )}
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
                          {fmtUnit(item.ltp, item.unit)}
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
                          {fmtUnit(item.entryPrice, item.unit)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Target 1
                        </span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {fmtUnit(item.targetPrice1, item.unit)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Target 2
                        </span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {fmtUnit(item.targetPrice2, item.unit)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Stop Loss
                        </span>
                        <span className="font-semibold text-red-600 dark:text-red-400">
                          {fmtUnit(item.stopLoss, item.unit)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Simple Paper Order Ticket with Amount & Quantity */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          {!activeSetup ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Select any Stock, F&amp;O, or Commodity setup from the list to test it.
            </div>
          ) : (
            <form onSubmit={handlePlaceOrder} className="space-y-4">
              {/* Ticket Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {activeSetup.segment === 'INDEX'
                      ? 'F&O Paper Order'
                      : activeSetup.segment === 'COMMODITY'
                      ? 'Commodity Paper Order'
                      : 'Stock Paper Order'}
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
                    {fmtUnit(activeSetup.ltp, activeSetup.unit)}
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
                    onClick={() => handleEntryModeChange('LIVE')}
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
                    onClick={() => handleEntryModeChange('SIGNAL_ENTRY')}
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

              {/* Target & Stop Loss Inputs */}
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

              {/* Bidirectional Invested Amount (₹) + Quantity Inputs */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Investment Amount (₹) &amp; Quantity
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoQty}
                    className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Auto Size (2% Risk)
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="paper-amount"
                      className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Amount to Invest (₹)
                    </label>
                    <input
                      id="paper-amount"
                      type="number"
                      min={1}
                      step="100"
                      value={amountInput}
                      onChange={(e) => handleAmountChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="paper-qty"
                      className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Qty ({activeSetup.segment === 'INDEX' ? 'Units' : 'Shares'})
                    </label>
                    <input
                      id="paper-qty"
                      type="number"
                      min={1}
                      max={100000}
                      step={1}
                      value={qtyInput}
                      onChange={(e) => handleQtyChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[10000, 25000, 50000, 100000].map((amtPreset) => (
                    <button
                      key={amtPreset}
                      type="button"
                      onClick={() => handleAmountPreset(amtPreset)}
                      className="px-2.5 py-1 text-[11px] font-mono font-medium rounded-md border bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      ₹{(amtPreset / 1000).toFixed(0)}K
                    </button>
                  ))}
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 mx-0.5">|</span>
                  {(activeSetup.segment === 'INDEX' ? [1, 2, 5] : [10, 25, 50]).map((qPreset) => (
                    <button
                      key={qPreset}
                      type="button"
                      onClick={() => handleQtyChange(String(qPreset))}
                      className={`px-2 py-1 text-[11px] font-mono font-medium rounded-md border cursor-pointer ${
                        qtyNum === qPreset
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-700 dark:border-slate-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {qPreset} qty
                    </button>
                  ))}
                </div>
              </div>

              {/* Pre-Trade Amount & Payout Summary */}
              <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
                <div>
                  <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                    Exact Invested
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    ₹{fmtInr(investedAmount, 0)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                    Target Profit
                  </span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {fmtSignedInr(estReward)} ({estRewardPct >= 0 ? '+' : ''}
                    {estRewardPct.toFixed(1)}%)
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                    Max SL Loss
                  </span>
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    -₹{fmtInr(Math.max(0, estRisk), 0)} (-{Math.max(0, estRiskPct).toFixed(1)}%)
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
                  : `Place Paper ${orderSide} · ₹${fmtInr(investedAmount, 0)}`}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Open Positions & Permanently Saved Trade History */}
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
              Saved Trade History ({closedTrades.length})
            </button>
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400">
            {tradesTab === 'OPEN'
              ? 'Positions auto-close when live price hits your selected Target or Stop Loss'
              : 'All completed paper trades are saved permanently with invested amount and P&L'}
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
                Enter an investment amount above and click Place Paper Trade to start testing targets.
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
                    <th className="py-3 px-3 text-right">Invested Amt</th>
                    <th className="py-3 px-3 text-right">Entry → Live LTP</th>
                    <th className="py-3 px-3 text-right">Current Value</th>
                    <th className="py-3 px-3 text-right">Target / SL</th>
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
                            <span>
                              {t.segment === 'INDEX'
                                ? 'Index'
                                : t.segment === 'COMMODITY'
                                ? 'Commodity'
                                : 'Stock'}
                            </span>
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
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          ₹{fmtInr(t.investedAmount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-600 dark:text-slate-400">
                            ₹{fmtInr(t.entryPrice)}
                          </div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            → ₹{fmtInr(t.livePrice)}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          ₹{fmtInr(t.currentValue)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-emerald-700 dark:text-emerald-400">
                            T ₹{fmtInr(t.targetPrice)}
                          </div>
                          <div className="text-[11px] text-red-600 dark:text-red-400">
                            SL ₹{fmtInr(t.stopLoss)}
                          </div>
                          <div className="w-16 ml-auto h-1 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden mt-1">
                            <div
                              className={`h-full ${
                                isProfit ? 'bg-emerald-600' : 'bg-amber-500'
                              }`}
                              style={{ width: `${progressPct.toFixed(0)}%` }}
                            />
                          </div>
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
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
        ) : (
          <div className="space-y-4">
            {/* Saved History Summary & Filters */}
            {closedTrades.length > 0 && (
              <div className="px-4 sm:px-5 pt-4 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-3 border-b border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
                  <div>
                    <span className="block text-[11px] font-sans text-slate-500 dark:text-slate-400">
                      Total Saved Trades
                    </span>
                    <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {historySummary?.totalClosedTrades ?? closedTrades.length}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {historySummary?.wins ?? 0}W / {historySummary?.losses ?? 0}L
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] font-sans text-slate-500 dark:text-slate-400">
                      Total Capital Deployed
                    </span>
                    <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                      ₹{fmtInr(historySummary?.totalInvestedAmount ?? 0, 0)}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Cumulative invested
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] font-sans text-slate-500 dark:text-slate-400">
                      All-Time Realized P&amp;L
                    </span>
                    <span
                      className={`text-base font-bold ${
                        (historySummary?.cumulativeRealizedPnl ?? 0) >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {fmtSignedInr(historySummary?.cumulativeRealizedPnl ?? 0)}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Across all sessions
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] font-sans text-slate-500 dark:text-slate-400">
                      Saved Win Rate
                    </span>
                    <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {historySummary?.winRatePct !== null && historySummary?.winRatePct !== undefined
                        ? `${historySummary.winRatePct}%`
                        : '—'}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Preserved on reset
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    {([
                      { key: 'ALL', label: `All (${closedTrades.length})` },
                      { key: 'TARGET_HIT', label: 'Target Hit' },
                      { key: 'SL_HIT', label: 'SL Hit' },
                      { key: 'CLOSED_MANUAL', label: 'Manual Exit' },
                    ] as const).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setHistoryFilter(f.key)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          historyFilter === f.key
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={historySearch}
                        onChange={(e) => setHistorySearch(e.target.value)}
                        placeholder="Search saved trades..."
                        className="pl-8 pr-3 py-1.5 w-44 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleExportHistory}
                      disabled={filteredClosedTrades.length === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Excel ({filteredClosedTrades.length})</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {filteredClosedTrades.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {closedTrades.length === 0
                  ? 'No closed paper trades yet. Closed trades and Target/SL hits will be permanently saved here.'
                  : 'No saved trades match the selected filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Time (IST)</th>
                      <th className="py-3 px-3">Instrument</th>
                      <th className="py-3 px-3">Side</th>
                      <th className="py-3 px-3 text-right">Qty</th>
                      <th className="py-3 px-3 text-right">Invested Amt</th>
                      <th className="py-3 px-3 text-right">Entry → Exit</th>
                      <th className="py-3 px-3 text-right">Exit Value</th>
                      <th className="py-3 px-3">Outcome</th>
                      <th className="py-3 px-3 text-right">Net P&amp;L</th>
                      <th className="py-3 px-4 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredClosedTrades.map((t) => {
                      const pnl = t.realizedPnl ?? 0;
                      const pct = t.realizedPnlPct ?? 0;
                      const isProfit = pnl > 0;
                      const investedAmt =
                        t.investedAmount ?? Number((t.entryPrice * t.qty).toFixed(2));
                      const closingVal = Number((investedAmt + pnl).toFixed(2));
                      return (
                        <tr
                          key={t.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            <div>{t.closedAtIST || t.openedAtIST}</div>
                            {t.openedAtIST !== t.closedAtIST && (
                              <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                In {t.openedAtIST}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-display font-bold text-slate-900 dark:text-slate-100">
                              {t.symbol}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {t.segment === 'INDEX'
                                ? 'Index'
                                : t.segment === 'COMMODITY'
                                ? 'Commodity'
                                : 'Stock'}
                              {t.archivedSession ? ' · Past Session' : ''}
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
                          <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            ₹{fmtInr(investedAmt)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            <div>₹{fmtInr(t.entryPrice)}</div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              → ₹{fmtInr(t.exitPrice ?? t.livePrice)}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            ₹{fmtInr(closingVal)}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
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
                            className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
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
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              disabled={deletingId === t.id}
                              onClick={() => void handleDeleteHistoryItem(t.id)}
                              aria-label={`Remove ${t.symbol} from saved history`}
                              className="p-1.5 text-slate-400 hover:text-red-600 dark:text-slate-500 dark:hover:text-red-400 disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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
      </section>
    </div>
  );
};
