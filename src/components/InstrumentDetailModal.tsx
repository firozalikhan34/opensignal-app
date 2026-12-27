import React, { useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { PriceChart } from './PriceChart';
import { getFnoMeta, hasFnoMeta, suggestOptionStrikes } from '../lib/fnoMeta';
import type { InstrumentDetailPayload } from '../types';

interface InstrumentDetailModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  detail: InstrumentDetailPayload | null;
  onClose: () => void;
  onRetry?: () => void;
  onCreateAlert: (symbol: string) => void;
  onPaperTrade?: (symbol: string) => void;
}

function fmtMoney(val: number, unit?: string): string {
  const safeUnit = unit === undefined ? '₹' : unit;
  const locale = safeUnit === '$' ? 'en-US' : 'en-IN';
  return `${safeUnit}${val.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const InstrumentDetailModal: React.FC<InstrumentDetailModalProps> = ({
  open,
  loading,
  error,
  detail,
  onClose,
  onRetry,
  onCreateAlert,
  onPaperTrade,
}) => {
  const [setupSide, setSetupSide] = useState<'PRIMARY' | 'BUY' | 'SELL'>('PRIMARY');

  if (!open) return null;

  const activeSetup = detail
    ? setupSide === 'BUY'
      ? detail.buySetup
      : setupSide === 'SELL'
      ? detail.sellSetup
      : detail.signal
    : null;

  const unit = detail?.unit ?? '';
  const q = detail?.quote;
  const isUp = (q?.changePct ?? 0) >= 0;
  const daySpan = q ? Math.max(q.high - q.low, 0.0001) : 1;
  const rangePct = q
    ? Math.max(0, Math.min(100, ((q.ltp - q.low) / daySpan) * 100))
    : 50;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Instrument Details"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            {detail ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                    {detail.symbol}
                  </h2>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {detail.exchange} · {detail.yahooTicker}
                  </span>
                  {detail.isQualified ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold rounded border bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80">
                      <ShieldCheck className="w-3 h-3" />
                      {detail.primaryDirection} Qualified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold rounded border bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/80">
                      <ShieldAlert className="w-3 h-3" />
                      Watch Only · Not Qualified
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {detail.name} · {detail.sector} · {detail.dataSource}
                </p>
              </>
            ) : (
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Stock / Instrument Details
              </h2>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              <p className="text-sm font-medium">
                Fetching live candles, technicals &amp; quality gates...
              </p>
            </div>
          ) : error ? (
            <div className="py-16 text-center space-y-3">
              <p className="text-sm text-red-600 dark:text-red-400 font-medium">{error}</p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 rounded-lg cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          ) : detail && q && activeSetup ? (
            <>
              {/* Top Price & Day Range Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800 items-center">
                <div className="sm:col-span-5 space-y-1">
                  <div className="text-3xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtMoney(q.ltp, unit)}
                  </div>
                  <div
                    className={`inline-flex items-center gap-1 text-sm font-mono font-semibold tabular-nums ${
                      isUp
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {isUp ? (
                      <ArrowUpRight className="w-4 h-4" />
                    ) : (
                      <ArrowDownRight className="w-4 h-4" />
                    )}
                    <span>
                      {isUp ? '+' : ''}
                      {q.change.toFixed(2)} ({isUp ? '+' : ''}
                      {q.changePct.toFixed(2)}%)
                    </span>
                  </div>
                </div>

                <div className="sm:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Open</div>
                    <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {fmtMoney(q.open, unit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Prev Close</div>
                    <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {fmtMoney(q.prevClose, unit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Day Range</div>
                    <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {fmtMoney(q.low, unit)} – {fmtMoney(q.high, unit)}
                    </div>
                    <div className="w-full h-1 mt-1 bg-slate-200 dark:bg-slate-800 rounded-sm overflow-hidden">
                      <div
                        className={isUp ? 'h-full bg-emerald-600' : 'h-full bg-red-600'}
                        style={{ width: `${rangePct.toFixed(0)}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Volume / Surge</div>
                    <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {q.volume > 0 ? q.volume.toLocaleString('en-IN') : 'Spot Index'} ·{' '}
                      {q.volSurge.toFixed(2)}x
                    </div>
                  </div>
                </div>
              </div>

              {/* Compact F&O Contract Snapshot (Indian NSE/BSE indices & stocks) */}
              {detail.unit !== '$' &&
                (hasFnoMeta(detail.symbol) || detail.exchange === 'NSE') &&
                (() => {
                  const fnoMeta = getFnoMeta(detail.symbol, q.ltp);
                  const strikes = suggestOptionStrikes(
                    q.ltp,
                    activeSetup.direction,
                    fnoMeta,
                    activeSetup.entryPrice,
                    activeSetup.targetPrice1,
                    activeSetup.targetPrice2,
                    activeSetup.stopLoss,
                    activeSetup.optionStructure
                  );
                  const atm = strikes.strikes[1];
                  const contractVal = q.ltp * fnoMeta.lotSize;
                  const estFuturesMargin = contractVal * (fnoMeta.marginPct / 100);
                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          F&amp;O Lot Size{!fnoMeta.hasActiveFnoContract ? ' (Est.)' : ''}
                        </div>
                        <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {fnoMeta.lotSize.toLocaleString('en-IN')}{' '}
                          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            · Step {fnoMeta.strikeStep}
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          ATM Option Strike ({activeSetup.direction})
                        </div>
                        <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {atm.strike} {strikes.optionType}{' '}
                          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            ~₹{atm.estPremium.toFixed(0)}
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Est. Futures Margin (1L)
                        </div>
                        <div className="font-mono font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                          ₹{Math.round(estFuturesMargin).toLocaleString('en-IN')}{' '}
                          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            ({fnoMeta.marginPct}%)
                          </span>
                        </div>
                      </div>
                      <div>
                        {activeSetup.optionStructure ? (
                          <>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              PCR / Max Pain
                            </div>
                            <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {activeSetup.optionStructure.pcr.toFixed(2)} ·{' '}
                              {activeSetup.optionStructure.maxPain}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Contract Value (1 Lot)
                            </div>
                            <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              ₹{Math.round(contractVal).toLocaleString('en-IN')}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })()}

              {/* Prediction & Target Levels */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Quant Prediction &amp; Levels
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${
                        activeSetup.direction === 'BUY'
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800'
                      }`}
                    >
                      {activeSetup.direction} BIAS · R:R {activeSetup.riskRewardRatio}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-[11px] font-semibold">
                    {(['PRIMARY', 'BUY', 'SELL'] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => setSetupSide(side)}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                          setupSide === side
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {side === 'PRIMARY' ? `Primary (${detail.primaryDirection})` : side}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Entry Level</div>
                    <div className="text-base font-mono font-bold tabular-nums text-blue-700 dark:text-blue-400">
                      {fmtMoney(activeSetup.entryPrice, unit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Target 1 (+
                      {(
                        activeSetup.target1Pct ??
                        (Math.abs(activeSetup.targetPrice1 - activeSetup.entryPrice) /
                          Math.max(activeSetup.entryPrice, 0.01)) *
                          100
                      ).toFixed(2)}
                      %)
                    </div>
                    <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {fmtMoney(activeSetup.targetPrice1, unit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Target 2 (+
                      {(
                        activeSetup.target2Pct ??
                        (Math.abs(activeSetup.targetPrice2 - activeSetup.entryPrice) /
                          Math.max(activeSetup.entryPrice, 0.01)) *
                          100
                      ).toFixed(2)}
                      %)
                    </div>
                    <div className="text-base font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {fmtMoney(activeSetup.targetPrice2, unit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Stop Loss (-
                      {(
                        activeSetup.stopLossPct ??
                        (Math.abs(activeSetup.entryPrice - activeSetup.stopLoss) /
                          Math.max(activeSetup.entryPrice, 0.01)) *
                          100
                      ).toFixed(2)}
                      %)
                    </div>
                    <div className="text-base font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                      {fmtMoney(activeSetup.stopLoss, unit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Quant Score
                    </div>
                    <div className="text-base font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeSetup.score.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({activeSetup.gatesPassed ?? 0}/6 gates)
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 6-Point Quality Gate Checklist */}
              {activeSetup.qualityGates && activeSetup.qualityGates.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <span>6-Point Quality Gate Checklist</span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {activeSetup.qualityGates.filter((g) => g.passed).length}/
                      {activeSetup.qualityGates.length} Passed
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800">
                    {activeSetup.qualityGates.map((gate) => (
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

              {/* Intraday Chart */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-3 bg-white dark:bg-slate-950/40">
                <PriceChart signal={activeSetup} />
              </div>

              {/* Technical Indicators Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">VWAP</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtMoney(q.vwap, unit)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">RSI (14)</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {q.rsi14.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">EMA 9 / 21 / 50</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {q.ema9.toFixed(1)} / {q.ema21.toFixed(1)} / {q.ema50.toFixed(1)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">MACD Hist</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      q.macdHist >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {q.macdHist >= 0 ? '+' : ''}
                    {q.macdHist.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Pivot R1 / S1</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtMoney(activeSetup.pivotR1, unit)} / {fmtMoney(activeSetup.pivotS1, unit)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Bollinger Bands</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {activeSetup.bollingerLower.toFixed(1)} –{' '}
                    {activeSetup.bollingerUpper.toFixed(1)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">MTF Trend (15m/1H/1D)</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {activeSetup.mtf
                      ? `${activeSetup.mtf.alignedCount}/3 (${activeSetup.mtf.tf15m.slice(0, 4)}/${activeSetup.mtf.tf1h.slice(0, 4)}/${activeSetup.mtf.tf1d.slice(0, 4)})`
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Backtest Win Rate</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {activeSetup.backtest
                      ? `${activeSetup.backtest.winRatePct.toFixed(1)}% (${activeSetup.backtest.wins}W/${activeSetup.backtest.losses}L)`
                      : '—'}
                  </span>
                </div>
              </div>

              {/* Technical Reasons */}
              {activeSetup.technicalReasons?.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Technical Summary
                  </div>
                  <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                    {activeSetup.technicalReasons.map((r, i) => (
                      <li key={i}>· {r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Advisory analysis only · Not financial advice
          </span>
          <div className="flex items-center gap-2">
            {detail && onPaperTrade && (
              <button
                type="button"
                onClick={() => {
                  onPaperTrade(detail.symbol);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>Paper Trade</span>
              </button>
            )}
            {detail && (
              <button
                type="button"
                onClick={() => {
                  onCreateAlert(detail.symbol);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg cursor-pointer"
              >
                <BellPlus className="w-3.5 h-3.5" />
                <span>Set Alert</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
