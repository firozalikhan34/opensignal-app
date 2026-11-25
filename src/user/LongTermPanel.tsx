import React from 'react';
import { ArrowUpRight, BellPlus, ShieldCheck } from 'lucide-react';
import type { LongTermPick, MorningBrief } from '../types';

interface LongTermPanelProps {
  picks: LongTermPick[];
  morningBrief: MorningBrief | null;
  onCreateAlert: (symbol: string) => void;
}

export const LongTermPanel: React.FC<LongTermPanelProps> = ({
  picks,
  morningBrief,
  onCreateAlert,
}) => {
  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Long-Term Stock Buying Suggestions
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Positional accumulation candidates filtered by 50-day EMA trend health, pullback depth, and sector fundamentals.
          </p>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
          Horizon: 6–12 Months · Equity Delivery
        </span>
      </div>

      {picks.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          Long-term candidates are being analyzed. Refresh in a moment.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {picks.map((pick) => {
            const theme =
              morningBrief?.longTermThemes?.[pick.symbol] ||
              `Trading near 50-day EMA (₹${pick.ema50Daily.toFixed(2)}) with ${pick.drawdownFromHighPct}% pullback from recent highs, offering favorable risk-adjusted accumulation.`;
            return (
              <article
                key={pick.symbol}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          <ArrowUpRight className="w-3 h-3" />
                          ACCUMULATE
                        </span>
                        <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                          {pick.symbol}
                        </h3>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {pick.name} · {pick.sector} · {pick.holdingHorizon}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Live Price</div>
                      <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        ₹{pick.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </div>
                    </div>
                  </div>

                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{theme}</p>
                </div>

                <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Buy Zone</div>
                      <div className="text-xs sm:text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        ₹{pick.accumulationLow.toFixed(0)}–{pick.accumulationHigh.toFixed(0)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">12M Target</div>
                      <div className="text-xs sm:text-sm font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                        ₹{pick.target12M.toLocaleString('en-IN', { maximumFractionDigits: 0 })} (+{pick.upsidePct}%)
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Structural SL</div>
                      <div className="text-xs sm:text-sm font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
                        ₹{pick.structuralStopLoss.toFixed(0)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <ShieldCheck className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      50-EMA ₹{pick.ema50Daily.toFixed(0)} · RSI {pick.rsiDaily}
                    </span>
                    <button
                      type="button"
                      onClick={() => onCreateAlert(pick.symbol)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer whitespace-nowrap"
                    >
                      <BellPlus className="w-3.5 h-3.5" />
                      <span>Set Buy Alert</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
