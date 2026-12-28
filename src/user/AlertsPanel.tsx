import React, { useState } from 'react';
import { Bell, BellOff, CheckCircle2, Mail, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  getNotificationPermission,
  isNotificationSupported,
  requestNotificationPermission,
  sendTradePushNotification,
} from '../lib/notifications';
import type { AlertCondition, MarketQuote, UserAlert } from '../types';

interface AlertsPanelProps {
  alerts: UserAlert[];
  quotes: MarketQuote[];
  pushEnabled: boolean;
  emailEnabled?: boolean;
  preselectedSymbol?: string | null;
  onAlertsChanged: (nextAlerts: UserAlert[]) => void;
  onTogglePushPreference: (enabled: boolean) => Promise<void>;
  onToggleEmailPreference?: (enabled: boolean) => Promise<void>;
}

const CONDITION_OPTIONS: Array<{
  value: AlertCondition;
  label: string;
  needsThreshold: boolean;
  defaultSide: 'BUY' | 'SELL';
  defaultThreshold: number;
}> = [
  { value: 'price_above', label: 'Price Crosses Above (₹)', needsThreshold: true, defaultSide: 'BUY', defaultThreshold: 1400 },
  { value: 'price_below', label: 'Price Drops Below (₹)', needsThreshold: true, defaultSide: 'SELL', defaultThreshold: 1200 },
  { value: 'rsi_below', label: 'RSI(14) Oversold Below', needsThreshold: true, defaultSide: 'BUY', defaultThreshold: 30 },
  { value: 'rsi_above', label: 'RSI(14) Overbought Above', needsThreshold: true, defaultSide: 'SELL', defaultThreshold: 70 },
  { value: 'vwap_breakout', label: 'VWAP Bullish Breakout', needsThreshold: false, defaultSide: 'BUY', defaultThreshold: 0 },
  { value: 'vwap_breakdown', label: 'VWAP Bearish Breakdown', needsThreshold: false, defaultSide: 'SELL', defaultThreshold: 0 },
  { value: 'macd_bullish', label: 'MACD Bullish Crossover', needsThreshold: false, defaultSide: 'BUY', defaultThreshold: 0 },
  { value: 'macd_bearish', label: 'MACD Bearish Crossover', needsThreshold: false, defaultSide: 'SELL', defaultThreshold: 0 },
];

export const AlertsPanel: React.FC<AlertsPanelProps> = ({
  alerts,
  quotes,
  pushEnabled,
  emailEnabled = true,
  preselectedSymbol,
  onAlertsChanged,
  onTogglePushPreference,
  onToggleEmailPreference,
}) => {
  const initialSymbol = preselectedSymbol || quotes[0]?.symbol || 'RELIANCE';
  const [symbol, setSymbol] = useState(initialSymbol);
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [condition, setCondition] = useState<AlertCondition>('price_above');
  const [threshold, setThreshold] = useState<string>(() => {
    const q = quotes.find((item) => item.symbol === initialSymbol);
    return q ? String(Math.round(q.ltp * 1.01)) : '1400';
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permState, setPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );

  const selectedCondMeta = CONDITION_OPTIONS.find((c) => c.value === condition)!;
  const selectedQuote = quotes.find((q) => q.symbol === symbol);

  const handleSymbolChange = (nextSym: string) => {
    setSymbol(nextSym);
    const q = quotes.find((item) => item.symbol === nextSym);
    if (q && (condition === 'price_above' || condition === 'price_below')) {
      setThreshold(String(Math.round(q.ltp * (condition === 'price_above' ? 1.01 : 0.99))));
    }
  };

  const handleConditionChange = (nextCond: AlertCondition) => {
    setCondition(nextCond);
    const meta = CONDITION_OPTIONS.find((c) => c.value === nextCond)!;
    setSide(meta.defaultSide);
    if (nextCond === 'price_above' && selectedQuote) {
      setThreshold(String(Math.round(selectedQuote.ltp * 1.01)));
    } else if (nextCond === 'price_below' && selectedQuote) {
      setThreshold(String(Math.round(selectedQuote.ltp * 0.99)));
    } else {
      setThreshold(String(meta.defaultThreshold));
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ alert: UserAlert }>('/api/alerts', {
        method: 'POST',
        body: JSON.stringify({
          symbol,
          companyName: selectedQuote?.name || symbol,
          side,
          condition,
          threshold: selectedCondMeta.needsThreshold ? Number(threshold) : 0,
        }),
      });
      onAlertsChanged([res.alert, ...alerts]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create alert');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (alert: UserAlert) => {
    try {
      const res = await apiRequest<{ alert: UserAlert }>(`/api/alerts/${alert.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !alert.active }),
      });
      onAlertsChanged(alerts.map((a) => (a.id === alert.id ? res.alert : a)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update alert');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/alerts/${id}`, { method: 'DELETE' });
      onAlertsChanged(alerts.filter((a) => a.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete alert');
    }
  };

  const handleEnablePush = async () => {
    const result = await requestNotificationPermission();
    setPermState(result);
    if (result === 'granted') {
      await onTogglePushPreference(true);
      sendTradePushNotification(
        'SignalDesk Push Alerts Active',
        'You will receive instant BUY and SELL indicator alerts on this device.'
      );
    } else {
      await onTogglePushPreference(!pushEnabled);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Custom Indicator Alerts & Push Notifications
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Set technical buy and sell triggers on watched NSE stocks. Monitored continuously against live prices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-center shrink-0">
          {onToggleEmailPreference && (
            <button
              type="button"
              onClick={() => void onToggleEmailPreference(!emailEnabled)}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                emailEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Mail
                className={`w-4 h-4 ${
                  emailEnabled
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <span>{emailEnabled ? 'Email Alerts On' : 'Email Alerts Off'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleEnablePush}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              pushEnabled && permState === 'granted'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {pushEnabled && permState === 'granted' ? (
              <>
                <Bell className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Push Notifications Enabled</span>
              </>
            ) : (
              <>
                <BellOff className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>
                  {isNotificationSupported()
                    ? permState === 'denied'
                      ? 'Browser Notifications Blocked'
                      : 'Enable Push Alerts'
                    : 'In-App Alerts Active'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleCreate}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Add Stock Indicator Alert
          </h3>

          <div>
            <label htmlFor="alert-symbol" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Stock Symbol
            </label>
            <select
              id="alert-symbol"
              value={symbol}
              onChange={(e) => handleSymbolChange(e.target.value)}
              className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {quotes.map((q) => (
                <option key={q.symbol} value={q.symbol}>
                  {q.symbol} — {q.name} (₹{q.ltp.toFixed(2)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Signal Direction
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['BUY', 'SELL'] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setSide(dir)}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    side === dir
                      ? dir === 'BUY'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-red-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {dir} Indicator
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="alert-cond" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Technical Trigger Condition
            </label>
            <select
              id="alert-cond"
              value={condition}
              onChange={(e) => handleConditionChange(e.target.value as AlertCondition)}
              className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {CONDITION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {selectedCondMeta.needsThreshold && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="alert-threshold" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Target Level
                </label>
                {selectedQuote && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    LTP ₹{selectedQuote.ltp.toFixed(2)} · RSI {selectedQuote.rsi14}
                  </span>
                )}
              </div>
              <input
                id="alert-threshold"
                type="number"
                step="0.05"
                required
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                className="w-full px-3 py-2.5 text-sm font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          {error && (
            <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white dark:text-slate-950 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{submitting ? 'Saving Alert...' : 'Create Alert'}</span>
          </button>
        </form>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Configured Alerts ({alerts.length})
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">Auto-checked every 5s</span>
          </div>

          {alerts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No custom stock alerts yet. Add a price, RSI, VWAP, or MACD trigger on the left.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {alerts.map((alert) => {
                const condLabel =
                  CONDITION_OPTIONS.find((c) => c.value === alert.condition)?.label ||
                  alert.condition;
                const liveQ = quotes.find((q) => q.symbol === alert.symbol);
                return (
                  <div
                    key={alert.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded ${
                            alert.side === 'BUY'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800'
                          }`}
                        >
                          {alert.side}
                        </span>
                        <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {alert.symbol}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-500">·</span>
                        <span className="text-xs text-slate-600 dark:text-slate-300">
                          {condLabel}
                          {alert.threshold > 0 ? ` ${alert.threshold}` : ''}
                        </span>
                        {alert.triggered && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Triggered
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {alert.lastMessage}
                        {liveQ ? ` · Live ₹${liveQ.ltp.toFixed(2)}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(alert)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                          alert.active
                            ? 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {alert.active ? 'Active' : 'Paused'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(alert.id)}
                        aria-label={`Delete ${alert.symbol} alert`}
                        className="p-2 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
