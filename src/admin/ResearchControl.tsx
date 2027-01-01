import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AdminOverview } from '../types';

export const ResearchControl: React.FC = () => {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<AdminOverview>('/api/admin/overview');
      setOverview(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const handleRunResearch = async () => {
    setRunning(true);
    setError(null);
    try {
      await apiRequest('/api/admin/research/run', { method: 'POST' });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Research run failed');
    } finally {
      setRunning(false);
    }
  };

  if (loading && !overview) {
    return <div className="h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Background Research & Signal Pipeline
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Monitor the Python quantitative scanner, active market data source, and Gemini news grounding runs.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunResearch}
          disabled={running}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} />
          <span>{running ? 'Running Pipeline...' : 'Run Background Scan'}</span>
        </button>
      </div>

      {error && (
        <div className="px-4 py-3 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-xl">
          {error}
        </div>
      )}

      {overview && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Active Data Feed</div>
              <div className="text-base font-display font-semibold text-slate-900 dark:text-slate-100 mt-1">
                {overview.dataSource}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Upstox {overview.upstoxEnabled ? 'On' : 'Off'} · Angel One{' '}
                {overview.angeloneEnabled ? 'On' : 'Off'}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Registered Traders</div>
              <div className="text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
                {overview.activeUsers} / {overview.totalUsers}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Active accounts</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">User Indicator Alerts</div>
              <div className="text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
                {overview.totalAlerts}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Monitored triggers</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Gemini News Grounding</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1 truncate">
                {overview.geminiStatus === 'connected' ? 'Active & Grounded' : overview.geminiStatus}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
                {overview.lastResearchAt
                  ? new Date(overview.lastResearchAt).toLocaleTimeString('en-IN')
                  : 'Pending'}
              </div>
            </div>
          </div>

          {overview.equityEngine && <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h3 className="font-semibold">Equity engine diagnostics (admin only)</h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
              <div>Market coverage <strong>{overview.equityEngine.marketScan.analyzed}/{overview.equityEngine.marketScan.universeSize}</strong></div>
              <div>Market batches <strong>{overview.equityEngine.marketScan.batchesCovered}/10</strong></div>
              <div>Company research <strong>{overview.equityEngine.companyResearch.companiesChecked}/500</strong></div>
              <div>Reported fundamentals <strong>{overview.equityEngine.companyResearch.fundamentalsAvailable}/500</strong></div>
            </div>
            <p className="text-xs text-slate-500">Market {overview.equityEngine.marketScan.status} · Research {overview.equityEngine.companyResearch.status} · Last research {overview.equityEngine.companyResearch.lastRun || 'Not yet'}</p>
            {[overview.equityEngine.marketScan.error,overview.equityEngine.companyResearch.error].filter(Boolean).map((message,index)=><p key={index} className="text-sm text-amber-600">{message}</p>)}
          </section>}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Recent Background Research Runs
              </h3>
            </div>
            {overview.researchLog.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No research runs logged yet. Click &ldquo;Run Background Scan&rdquo; above.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.researchLog.map((entry) => (
                  <div
                    key={entry.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {entry.dataSource} · {entry.signalCount} Signals · Bias {entry.marketBias}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{entry.note}</div>
                    </div>
                    <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {new Date(entry.timestamp).toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
