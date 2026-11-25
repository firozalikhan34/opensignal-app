import React, { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { IntradaySignal, VixRegime } from '../types';

interface RiskCalculatorProps {
  signal: IntradaySignal;
  vixRegime?: VixRegime;
}

export const RiskCalculator: React.FC<RiskCalculatorProps> = ({ signal, vixRegime }) => {
  const [capital, setCapital] = useState<number>(100000);
  const [riskPct, setRiskPct] = useState<number>(1.0);

  const sizeMultiplier = vixRegime?.positionSizeMultiplier ?? 1.0;
  const perShareRisk = Math.max(Math.abs(signal.entryPrice - signal.stopLoss), 0.5);
  const maxRiskAmount = Math.max(0, ((capital * riskPct) / 100) * sizeMultiplier);
  const maxAffordableQty = Math.floor(capital / Math.max(signal.entryPrice, 1));
  const riskBasedQty = Math.floor(maxRiskAmount / perShareRisk);
  const suggestedQty = Math.max(0, Math.min(riskBasedQty, maxAffordableQty));
  const capitalUsed = suggestedQty * signal.entryPrice;
  const projectedReward1 = suggestedQty * Math.abs(signal.targetPrice1 - signal.entryPrice);
  const actualRiskRupees = suggestedQty * perShareRisk;
  const atrPct = (signal.atr14 / Math.max(signal.ltp, 1)) * 100;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-slate-700 dark:text-slate-300" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            VIX-Adaptive Capital & Risk Sizing ({signal.symbol})
          </h3>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          ATR {atrPct.toFixed(2)}%
          {vixRegime ? ` · VIX ${vixRegime.value} (${sizeMultiplier}x sizing)` : ''}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="risk-capital" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Trading Capital (₹)
          </label>
          <input
            id="risk-capital"
            type="number"
            min={5000}
            step={5000}
            value={capital}
            onChange={(e) => setCapital(Math.max(0, Number(e.target.value)))}
            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Max Risk Per Trade
          </label>
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {[0.5, 1.0, 2.0].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => setRiskPct(pct)}
                className={`py-1.5 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  riskPct === pct
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Suggested Qty</div>
          <div className="text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {suggestedQty} sh
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Capital Required</div>
          <div className="text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            ₹{capitalUsed.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Max Risk at SL</div>
          <div className="text-base font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
            -₹{actualRiskRupees.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Est. Gain at T1</div>
          <div className="text-base font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            +₹{projectedReward1.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </div>
        </div>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        {vixRegime
          ? vixRegime.advisory
          : atrPct > 1.8
          ? 'Elevated intraday volatility detected. Keep risk capped at 0.5%–1.0% and respect the hard stop-loss level.'
          : 'Normal session volatility. Maintain strict stop-loss discipline and trail stops once Target 1 is approached.'}
      </p>
    </div>
  );
};
