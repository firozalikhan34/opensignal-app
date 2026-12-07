import React, { useState } from 'react';
import { ArrowRight, Calendar, Lock, ShieldCheck, TrendingUp } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { getIndianMarketWeekendStatus } from '../lib/marketHours';
import type { AuthUser } from '../types';
import { ThemeToggle } from './ThemeToggle';

interface LoginViewProps {
  isAdminRoute: boolean;
  onAuthenticated: (user: AuthUser) => void;
  onNavigate: (path: string) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  isAdminRoute,
  onAuthenticated,
  onNavigate,
}) => {
  const marketWeekendStatus = getIndianMarketWeekendStatus();
  const [email, setEmail] = useState(
    isAdminRoute ? 'admin@signaldesk.in' : 'trader@signaldesk.in'
  );
  const [password, setPassword] = useState(
    isAdminRoute ? 'Admin@2026!' : 'Trader@2026!'
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = (role: 'user' | 'admin') => {
    setError(null);
    if (role === 'admin') {
      setEmail('admin@signaldesk.in');
      setPassword('Admin@2026!');
      onNavigate('/admin');
    } else {
      setEmail('trader@signaldesk.in');
      setPassword('Trader@2026!');
      onNavigate('/');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between transition-colors">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            SignalDesk
          </span>
          <nav className="flex items-center gap-5 sm:gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !isAdminRoute ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4' : ''
              }`}
            >
              Trader Portal
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isAdminRoute ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4' : ''
              }`}
            >
              Admin Console
            </button>
            <ThemeToggle />
          </nav>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6 pr-0 lg:pr-6">
            <div className="space-y-3">
              <p className="text-xs font-medium tracking-wide text-blue-700 dark:text-blue-400">
                {isAdminRoute ? 'Administrator Access' : 'Strategic Decision Support'}
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                {isAdminRoute
                  ? 'Manage broker feeds, user access, and research.'
                  : 'High-conviction intraday signals, without the noise.'}
              </h1>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                {isAdminRoute
                  ? 'Configure Upstox v2 and Angel One SmartAPI credentials, onboard traders, and oversee the background Python & Gemini research pipeline.'
                  : 'Every morning, SignalDesk distills live market quotes, Python technical indicators, and Gemini news intelligence into 3–5 actionable setups with entry, target, and stop-loss levels.'}
              </p>
              {marketWeekendStatus.isWeekendClosed && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 px-3.5 py-2.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/80 rounded-lg text-xs text-amber-950 dark:text-amber-100"
                >
                  <Calendar className="w-4 h-4 text-amber-700 dark:text-amber-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="font-semibold">
                      {marketWeekendStatus.title} ({marketWeekendStatus.istDateLabel})
                    </div>
                    <p className="text-amber-900/90 dark:text-amber-200/90 mt-0.5 leading-relaxed">
                      {marketWeekendStatus.message}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-3">
              <div className="flex items-start gap-3">
                <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Advisory and alert platform only — SignalDesk never places or automates broker orders.
                </p>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Built-in position sizing and ATR stop-loss discipline protect capital during volatile sessions.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-6">
                <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                  {isAdminRoute ? 'Admin Sign In' : 'Sign in to SignalDesk'}
                </h2>
                <Lock className="w-4 h-4 text-slate-400" />
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Email address
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    placeholder="you@domain.com"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    placeholder="Enter password"
                  />
                </div>

                {error && (
                  <div className="px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white dark:text-slate-950 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>{loading ? 'Signing in...' : isAdminRoute ? 'Enter Admin Console' : 'Open Dashboard'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Test Credentials (Quick Fill)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => fillDemo('user')}
                  className="text-left px-3 py-2 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">Trader Account</div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">trader@signaldesk.in</div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Trader@2026!</div>
                </button>

                <button
                  type="button"
                  onClick={() => fillDemo('admin')}
                  className="text-left px-3 py-2 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">Admin Account (/admin)</div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">admin@signaldesk.in</div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Admin@2026!</div>
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-4 px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>SignalDesk · Market Intelligence & Alert Platform</span>
          <span>Educational & informational signals only · Not automated order execution</span>
        </div>
      </footer>
    </div>
  );
};
