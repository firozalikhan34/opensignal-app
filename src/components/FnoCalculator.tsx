import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  Minus,
  Plus,
  Wallet,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  estimateFnoCharges,
  getFnoMeta,
  suggestOptionStrikes,
  type StrikeSuggestion,
} from '../lib/fnoMeta';
import type { IndexMarketQuote, IndexSignal, VixRegime } from '../types';

interface FnoCalculatorProps {
  /** Embedded mode synced to a specific qualified signal */
  signal?: IndexSignal;
  /** Standalone mode allowing selection from all 32 F&O indices & stocks */
  quotes?: IndexMarketQuote[];
  vixRegime?: VixRegime;
  /** Optional navigation callback to jump to the Paper Trade tab after adding */
  onOpenPaperTradeTab?: () => void;
}

function fmtInr(val: number, decimals = 0): string {
  return `₹${Math.abs(val).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function fmtSignedInr(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}${fmtInr(val, 0)}`;
}

export const FnoCalculator: React.FC<FnoCalculatorProps> = ({
  signal,
  quotes = [],
  vixRegime,
  onOpenPaperTradeTab,
}) => {
  const isStandalone = !signal;
  const defaultSymbol =
    signal?.symbol ||
    quotes.find((q) => q.symbol === 'NIFTY50')?.symbol ||
    quotes[0]?.symbol ||
    'NIFTY50';

  const [selectedSymbol, setSelectedSymbol] = useState<string>(defaultSymbol);
  const [manualDir, setManualDir] = useState<'BUY' | 'SELL'>('BUY');
  const [mode, setMode] = useState<'FUTURES' | 'OPTIONS'>('OPTIONS');
  const [lots, setLots] = useState<number>(1);
  const [selectedMoneyness, setSelectedMoneyness] = useState<'ITM' | 'ATM' | 'OTM'>('ATM');
  const [customPremium, setCustomPremium] = useState<string>('');
  const [showChargeDetail, setShowChargeDetail] = useState<boolean>(false);

  const [entryOverride, setEntryOverride] = useState<string>('');
  const [t1Override, setT1Override] = useState<string>('');
  const [t2Override, setT2Override] = useState<string>('');
  const [slOverride, setSlOverride] = useState<string>('');

  const [paperTarget, setPaperTarget] = useState<'TARGET_1' | 'TARGET_2'>('TARGET_1');
  const [addingPaper, setAddingPaper] = useState(false);
  const [paperFeedback, setPaperFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const selectedQuote = useMemo(
    () => quotes.find((q) => q.symbol === selectedSymbol) || quotes[0] || null,
    [quotes, selectedSymbol]
  );

  // Sync when embedded signal changes
  useEffect(() => {
    if (signal) {
      setSelectedSymbol(signal.symbol);
      setCustomPremium('');
    }
  }, [signal?.symbol]);

  // Populate default editable levels whenever user changes standalone symbol or direction
  useEffect(() => {
    if (!isStandalone || !selectedQuote) return;
    const spot = selectedQuote.ltp;
    const dir = manualDir;
    setEntryOverride(spot.toFixed(2));
    setT1Override((dir === 'BUY' ? spot * 1.012 : spot * 0.988).toFixed(2));
    setT2Override((dir === 'BUY' ? spot * 1.022 : spot * 0.978).toFixed(2));
    setSlOverride((dir === 'BUY' ? spot * 0.992 : spot * 1.008).toFixed(2));
    setCustomPremium('');
    setPaperFeedback(null);
  }, [isStandalone, selectedQuote?.symbol, manualDir]);

  const activeSymbol = signal ? signal.symbol : selectedQuote?.symbol || 'NIFTY50';
  const activeName = signal ? signal.name : selectedQuote?.name || activeSymbol;
  const spotPrice = signal ? signal.ltp : selectedQuote?.ltp || 25000;
  const direction: 'BUY' | 'SELL' = signal ? signal.direction : manualDir;

  const entryPrice = signal
    ? signal.entryPrice
    : Number(entryOverride) > 0
    ? Number(entryOverride)
    : spotPrice;
  const target1 = signal
    ? signal.targetPrice1
    : Number(t1Override) > 0
    ? Number(t1Override)
    : direction === 'BUY'
    ? entryPrice * 1.012
    : entryPrice * 0.988;
  const target2 = signal
    ? signal.targetPrice2
    : Number(t2Override) > 0
    ? Number(t2Override)
    : direction === 'BUY'
    ? entryPrice * 1.022
    : entryPrice * 0.978;
  const stopLoss = signal
    ? signal.stopLoss
    : Number(slOverride) > 0
    ? Number(slOverride)
    : direction === 'BUY'
    ? entryPrice * 0.992
    : entryPrice * 1.008;

  const meta = useMemo(() => getFnoMeta(activeSymbol, spotPrice), [activeSymbol, spotPrice]);

  const strikeMatrix = useMemo(
    () =>
      suggestOptionStrikes(
        spotPrice,
        direction,
        meta,
        entryPrice,
        target1,
        target2,
        stopLoss,
        signal?.optionStructure
      ),
    [spotPrice, direction, meta, entryPrice, target1, target2, stopLoss, signal?.optionStructure]
  );

  const activeStrike: StrikeSuggestion =
    strikeMatrix.strikes.find((s) => s.moneyness === selectedMoneyness) || strikeMatrix.strikes[1];

  const qty = Math.max(1, lots) * meta.lotSize;
  const contractValue = entryPrice * qty;

  const optionEntryPremium =
    Number(customPremium) > 0 ? Number(customPremium) : activeStrike.estPremium;

  const marginRequired =
    mode === 'OPTIONS'
      ? optionEntryPremium * qty
      : contractValue * (meta.marginPct / 100);

  // Prices for gross P&L & charges calculation
  const buyAtT1 =
    mode === 'OPTIONS'
      ? optionEntryPremium
      : direction === 'BUY'
      ? entryPrice
      : target1;
  const sellAtT1 =
    mode === 'OPTIONS'
      ? optionEntryPremium + activeStrike.estT1GainPerUnit
      : direction === 'BUY'
      ? target1
      : entryPrice;

  const buyAtT2 =
    mode === 'OPTIONS'
      ? optionEntryPremium
      : direction === 'BUY'
      ? entryPrice
      : target2;
  const sellAtT2 =
    mode === 'OPTIONS'
      ? optionEntryPremium + activeStrike.estT2GainPerUnit
      : direction === 'BUY'
      ? target2
      : entryPrice;

  const buyAtSl =
    mode === 'OPTIONS'
      ? optionEntryPremium
      : direction === 'BUY'
      ? entryPrice
      : stopLoss;
  const sellAtSl =
    mode === 'OPTIONS'
      ? Math.max(0.05, optionEntryPremium - activeStrike.estSlLossPerUnit)
      : direction === 'BUY'
      ? stopLoss
      : entryPrice;

  const t1Charges = estimateFnoCharges(mode, meta.exchange, buyAtT1, sellAtT1, qty);
  const t2Charges = estimateFnoCharges(mode, meta.exchange, buyAtT2, sellAtT2, qty);
  const slCharges = estimateFnoCharges(mode, meta.exchange, buyAtSl, sellAtSl, qty);

  const grossT1 = (sellAtT1 - buyAtT1) * qty;
  const grossT2 = (sellAtT2 - buyAtT2) * qty;
  const grossSl = -Math.abs((sellAtSl - buyAtSl) * qty);

  const netT1 = grossT1 - t1Charges.totalCharges;
  const netT2 = grossT2 - t2Charges.totalCharges;
  const netSl = grossSl - slCharges.totalCharges;

  const roiT1 = marginRequired > 0 ? (netT1 / marginRequired) * 100 : 0;
  const roiT2 = marginRequired > 0 ? (netT2 / marginRequired) * 100 : 0;
  const roiSl = marginRequired > 0 ? (netSl / marginRequired) * 100 : 0;

  const orderLabel =
    mode === 'OPTIONS' ? activeStrike.contractLabel : `${activeSymbol} FUT`;
  const orderEntry = mode === 'OPTIONS' ? optionEntryPremium : entryPrice;
  const orderT1 = mode === 'OPTIONS' ? sellAtT1 : target1;
  const orderT2 = mode === 'OPTIONS' ? sellAtT2 : target2;
  const orderSl = mode === 'OPTIONS' ? sellAtSl : stopLoss;
  const chosenTarget = paperTarget === 'TARGET_2' ? orderT2 : orderT1;

  const handleAddToPaperTrade = async () => {
    setAddingPaper(true);
    setPaperFeedback(null);
    try {
      const payload =
        mode === 'OPTIONS'
          ? {
              symbol: activeSymbol,
              underlyingSymbol: activeSymbol,
              segment: 'INDEX',
              instrumentType: 'OPTION',
              optionStrike: activeStrike.strike,
              optionType: strikeMatrix.optionType,
              optionDelta: activeStrike.delta,
              direction: 'BUY',
              qty,
              entryMode: 'LIVE',
              entryPrice: Number(optionEntryPremium.toFixed(2)),
              targetMode: paperTarget,
              targetPrice1: Number(sellAtT1.toFixed(2)),
              targetPrice2: Number(sellAtT2.toFixed(2)),
              stopLoss: Number(sellAtSl.toFixed(2)),
            }
          : {
              symbol: activeSymbol,
              segment: 'INDEX',
              instrumentType: 'FUTURES',
              marginPct: meta.marginPct,
              direction,
              qty,
              entryMode: isStandalone ? 'LIVE' : 'SIGNAL_ENTRY',
              entryPrice: Number(entryPrice.toFixed(2)),
              targetMode: paperTarget,
              targetPrice1: Number(target1.toFixed(2)),
              targetPrice2: Number(target2.toFixed(2)),
              stopLoss: Number(stopLoss.toFixed(2)),
            };

      const res = await apiRequest<{ trade: { symbol: string; qty: number; investedAmount: number } }>(
        '/api/paper-trading/orders',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );

      setPaperFeedback({
        type: 'ok',
        text: `Added ${res.trade.symbol} (${res.trade.qty.toLocaleString('en-IN')} qty · ₹${Math.round(
          res.trade.investedAmount
        ).toLocaleString('en-IN')} ${mode === 'OPTIONS' ? 'premium' : 'margin'}) to Paper Trade.`,
      });
    } catch (err) {
      setPaperFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to add trade to Paper Trade',
      });
    } finally {
      setAddingPaper(false);
    }
  };

  return (
    <div
      className={
        isStandalone
          ? 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5'
          : 'space-y-4'
      }
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              F&amp;O Lot Size, Margin &amp; Strike Calculator
              {!isStandalone && ` · ${activeSymbol}`}
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {meta.exchange} · Lot Size{' '}
            <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
              {meta.lotSize.toLocaleString('en-IN')}
            </span>{' '}
            · Strike Step <span className="font-mono">{meta.strikeStep}</span>
            {!meta.hasActiveFnoContract && ' · Indicative reference contract'}
            {vixRegime ? ` · India VIX ${vixRegime.value}` : ''}
          </p>
        </div>

        {/* Mode Toggle: Options Buyer vs Futures */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start shrink-0">
          {([
            { key: 'OPTIONS', label: 'Options Buyer' },
            { key: 'FUTURES', label: 'Futures' },
          ] as const).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setMode(tab.key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === tab.key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Standalone Instrument Picker & Editable Levels */}
      {isStandalone && quotes.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <div className="lg:col-span-2">
            <label
              htmlFor="fno-calc-symbol"
              className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
            >
              Instrument ({quotes.length} F&amp;O Indices &amp; Stocks)
            </label>
            <select
              id="fno-calc-symbol"
              value={selectedSymbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <optgroup label="Core &amp; F&amp;O Indices">
                {quotes
                  .filter((q) => q.indexSegment !== 'FNO_STOCKS')
                  .map((q) => (
                    <option key={q.symbol} value={q.symbol}>
                      {q.symbol} — {q.ltp.toLocaleString('en-IN', { maximumFractionDigits: 2 })} (Lot{' '}
                      {getFnoMeta(q.symbol, q.ltp).lotSize})
                    </option>
                  ))}
              </optgroup>
              <optgroup label="F&amp;O Stocks">
                {quotes
                  .filter((q) => q.indexSegment === 'FNO_STOCKS')
                  .map((q) => (
                    <option key={q.symbol} value={q.symbol}>
                      {q.symbol} — ₹{q.ltp.toLocaleString('en-IN', { maximumFractionDigits: 2 })} (Lot{' '}
                      {getFnoMeta(q.symbol, q.ltp).lotSize})
                    </option>
                  ))}
              </optgroup>
            </select>
          </div>

          <div>
            <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Direction
            </span>
            <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
              {(['BUY', 'SELL'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setManualDir(d)}
                  className={`py-1.5 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                    manualDir === d
                      ? d === 'BUY'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-red-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Entry
            </label>
            <input
              type="number"
              step="0.05"
              value={entryOverride}
              onChange={(e) => setEntryOverride(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Target 1
            </label>
            <input
              type="number"
              step="0.05"
              value={t1Override}
              onChange={(e) => setT1Override(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-emerald-700 dark:text-emerald-400"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Stop Loss
            </label>
            <input
              type="number"
              step="0.05"
              value={slOverride}
              onChange={(e) => setSlOverride(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-red-600 dark:text-red-400"
            />
          </div>
        </div>
      )}

      {/* Lots & Option Premium Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span className="font-medium">Number of Lots</span>
            <span className="font-mono tabular-nums text-[11px]">
              {qty.toLocaleString('en-IN')} qty ({lots} × {meta.lotSize})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden bg-white dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setLots((v) => Math.max(1, v - 1))}
                aria-label="Decrease lots"
                className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <input
                type="number"
                min={1}
                max={200}
                value={lots}
                onChange={(e) => setLots(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                className="w-12 text-center text-sm font-mono font-bold tabular-nums bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setLots((v) => Math.min(200, v + 1))}
                aria-label="Increase lots"
                className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1">
              {[1, 2, 5, 10].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setLots(preset)}
                  className={`px-2 py-1.5 text-[11px] font-mono font-semibold rounded-md border cursor-pointer transition-colors ${
                    lots === preset
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {preset}L
                </button>
              ))}
            </div>
          </div>
        </div>

        {mode === 'OPTIONS' ? (
          <div className="sm:col-span-4 space-y-1">
            <label
              htmlFor={`opt-prem-${activeSymbol}`}
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Option Premium (₹) · Editable
            </label>
            <input
              id={`opt-prem-${activeSymbol}`}
              type="number"
              step="0.5"
              min="0.5"
              value={customPremium}
              placeholder={`Est. ₹${activeStrike.estPremium.toFixed(1)}`}
              onChange={(e) => setCustomPremium(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        ) : (
          <div className="sm:col-span-4 space-y-1">
            <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Contract Notional Value
            </div>
            <div className="px-3 py-2 text-xs font-mono font-semibold tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100">
              {fmtInr(contractValue, 0)} ({meta.marginPct}% SPAN margin)
            </div>
          </div>
        )}

        <div className="sm:col-span-3 text-left sm:text-right">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {mode === 'OPTIONS' ? 'Est. Premium Capital' : 'Est. Futures Margin'}
          </div>
          <div className="text-lg font-mono font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {fmtInr(marginRequired, 0)}
          </div>
        </div>
      </div>

      {/* Strike Suggestion Matrix (ATM / ITM / Near-OTM) */}
      {mode === 'OPTIONS' && (
        <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
              <span
                className={`inline-flex items-center gap-0.5 font-mono ${
                  direction === 'BUY'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {direction === 'BUY' ? (
                  <ArrowUpRight className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDownRight className="w-3.5 h-3.5" />
                )}
                {strikeMatrix.optionType} Strikes
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-normal">
                for {activeName} ({direction} Bias · ATM {strikeMatrix.atmStrike})
              </span>
            </div>

            {strikeMatrix.optionStructure && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                PCR {strikeMatrix.optionStructure.pcr.toFixed(2)} · Max Pain{' '}
                {strikeMatrix.optionStructure.maxPain} · CW {strikeMatrix.optionStructure.callWall}{' '}
                · PW {strikeMatrix.optionStructure.putWall}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {strikeMatrix.strikes.map((st) => {
              const active = st.moneyness === selectedMoneyness;
              return (
                <button
                  key={st.moneyness}
                  type="button"
                  onClick={() => {
                    setSelectedMoneyness(st.moneyness);
                    setCustomPremium('');
                  }}
                  className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                    active
                      ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-500 dark:border-blue-500'
                      : 'bg-white dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {st.label}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      Δ ~{st.delta.toFixed(2)}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                    {st.contractLabel}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">
                      Est. Prem ₹{st.estPremium.toFixed(1)}
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      T1 +{st.estT1GainPerUnit.toFixed(1)} pts
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    {st.riskProfile}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Net P&L & Brokerage/Statutory Charges Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Net Profit at T1 ({roiT1 >= 0 ? '+' : ''}
            {roiT1.toFixed(1)}% ROI)
          </div>
          <div
            className={`text-base font-mono font-bold tabular-nums ${
              netT1 >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {fmtSignedInr(netT1)}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-400">
            Gross {fmtSignedInr(grossT1)}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Net Profit at T2 ({roiT2 >= 0 ? '+' : ''}
            {roiT2.toFixed(1)}% ROI)
          </div>
          <div
            className={`text-base font-mono font-bold tabular-nums ${
              netT2 >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {fmtSignedInr(netT2)}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-400">
            Gross {fmtSignedInr(grossT2)}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Net Loss at SL ({roiSl.toFixed(1)}% ROI)
          </div>
          <div className="text-base font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
            {fmtSignedInr(netSl)}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-400">
            Gross {fmtSignedInr(grossSl)}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Est. Total Charges (T1)
          </div>
          <div className="text-base font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {fmtInr(t1Charges.totalCharges, 2)}
          </div>
          <button
            type="button"
            onClick={() => setShowChargeDetail((v) => !v)}
            className="inline-flex items-center gap-0.5 text-[10px] font-mono text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <span>
              BE {t1Charges.breakevenPoints.toFixed(2)} pts ·{' '}
              {showChargeDetail ? 'Hide' : 'Breakdown'}
            </span>
            {showChargeDetail ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Statutory Charges Breakdown */}
      {showChargeDetail && (
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-[11px] font-mono tabular-nums">
          <div>
            <span className="block font-sans text-slate-500 dark:text-slate-400">Brokerage</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {fmtInr(t1Charges.brokerage, 2)}
            </span>
          </div>
          <div>
            <span className="block font-sans text-slate-500 dark:text-slate-400">STT</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {fmtInr(t1Charges.stt, 2)}
            </span>
          </div>
          <div>
            <span className="block font-sans text-slate-500 dark:text-slate-400">Exchange Txn</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {fmtInr(t1Charges.exchangeCharges, 2)}
            </span>
          </div>
          <div>
            <span className="block font-sans text-slate-500 dark:text-slate-400">GST (18%)</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {fmtInr(t1Charges.gst, 2)}
            </span>
          </div>
          <div>
            <span className="block font-sans text-slate-500 dark:text-slate-400">Stamp Duty</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {fmtInr(t1Charges.stampDuty, 2)}
            </span>
          </div>
          <div>
            <span className="block font-sans text-slate-500 dark:text-slate-400">SEBI Fee</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {fmtInr(t1Charges.sebiCharges, 2)}
            </span>
          </div>
        </div>
      )}

      {/* Add to Paper Trade Action Bar */}
      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                {orderLabel}
              </span>
              <span
                className={`font-mono font-semibold ${
                  mode === 'OPTIONS' || direction === 'BUY'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {mode === 'OPTIONS' ? 'BUY' : direction} · {lots}L ({qty.toLocaleString('en-IN')} qty)
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Entry ₹{orderEntry.toFixed(2)} · {paperTarget === 'TARGET_2' ? 'T2' : 'T1'} ₹
              {chosenTarget.toFixed(2)} · SL ₹{orderSl.toFixed(2)} ·{' '}
              {mode === 'OPTIONS' ? 'Capital' : 'Est. Margin'} {fmtInr(marginRequired, 0)}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg text-[11px] font-mono font-semibold">
              {([
                { key: 'TARGET_1', label: 'Target 1' },
                { key: 'TARGET_2', label: 'Target 2' },
              ] as const).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setPaperTarget(t.key)}
                  className={`px-2.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                    paperTarget === t.key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void handleAddToPaperTrade()}
              disabled={addingPaper}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {addingPaper ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wallet className="w-3.5 h-3.5" />
              )}
              <span>{addingPaper ? 'Adding...' : 'Add to Paper Trade'}</span>
            </button>
          </div>
        </div>

        {paperFeedback && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
              paperFeedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/80 text-emerald-900 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800/80 text-red-900 dark:text-red-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {paperFeedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              )}
              <span>{paperFeedback.text}</span>
            </div>
            {paperFeedback.type === 'ok' && onOpenPaperTradeTab && (
              <button
                type="button"
                onClick={onOpenPaperTradeTab}
                className="font-semibold text-emerald-800 dark:text-emerald-300 underline underline-offset-2 cursor-pointer whitespace-nowrap"
              >
                Open Paper Trade →
              </button>
            )}
          </div>
        )}
      </div>

      <p className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          Lot sizes, option premiums, SPAN/exposure margins, and brokerage/STT charges are indicative estimates (flat ₹20/order discount broker model). Always verify live option chain premiums and exact margin on your broker terminal before placing any F&amp;O order.
        </span>
      </p>
    </div>
  );
};
