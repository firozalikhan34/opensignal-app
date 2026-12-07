import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Search,
  Target,
  X,
  XCircle,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { MarketQuote, SignalOutcomeItem, SignalTrackRecord } from '../types';

interface TargetHitsPanelProps {
  trackRecord?: SignalTrackRecord;
  quotes?: MarketQuote[];
  onCreateAlert: (symbol: string) => void;
}

function getIstDateOffset(daysAgo = 0): string {
  const d = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatDateLabel(dateStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00+05:30`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export const TargetHitsPanel: React.FC<TargetHitsPanelProps> = ({
  trackRecord,
  quotes = [],
  onCreateAlert,
}) => {
  const [outcomeMode, setOutcomeMode] = useState<'TARGET_ONLY' | 'ALL'>('TARGET_ONLY');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'LIVE' | 'VERIFIED_5D'>('ALL');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [datePreset, setDatePreset] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [query, setQuery] = useState('');

  const quoteBySymbol = useMemo(() => {
    const map = new Map<string, MarketQuote>();
    for (const q of quotes) {
      map.set(q.symbol, q);
    }
    return map;
  }, [quotes]);

  const combinedRows = useMemo(() => {
    const liveRows: SignalOutcomeItem[] = (trackRecord?.history || []).map((r) => ({
      ...r,
      source: r.source || 'LIVE',
    }));
    const verifiedRows: SignalOutcomeItem[] = (trackRecord?.verifiedHistory || []).map((r) => ({
      ...r,
      source: 'VERIFIED_5D',
    }));

    const all = [...liveRows, ...verifiedRows];
    all.sort((a, b) => {
      // Prioritize Live Published resolved/open items first within same timestamp window, then chronological newest
      const tsA = Date.parse(a.resolvedAt || a.createdAt || '') || 0;
      const tsB = Date.parse(b.resolvedAt || b.createdAt || '') || 0;
      return tsB - tsA;
    });
    return all;
  }, [trackRecord]);

  const availableDates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of combinedRows) {
      const d = (r.dateIST || '').slice(0, 10);
      if (d) counts.set(d, (counts.get(d) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, count]) => ({ date, count }));
  }, [combinedRows]);

  const handleDatePresetChange = (val: string) => {
    setDatePreset(val);
    if (val === 'ALL') {
      setFromDate('');
      setToDate('');
    } else if (val === 'TODAY') {
      const t = getIstDateOffset(0);
      setFromDate(t);
      setToDate(t);
    } else if (val === 'YESTERDAY') {
      const y = getIstDateOffset(1);
      setFromDate(y);
      setToDate(y);
    } else if (val === 'LAST_3D') {
      setFromDate(getIstDateOffset(2));
      setToDate(getIstDateOffset(0));
    } else if (val === 'LAST_7D') {
      setFromDate(getIstDateOffset(6));
      setToDate(getIstDateOffset(0));
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      setFromDate(val);
      setToDate(val);
    }
  };

  const handleFromDateChange = (val: string) => {
    setFromDate(val);
    setDatePreset(val || toDate ? 'CUSTOM' : 'ALL');
  };

  const handleToDateChange = (val: string) => {
    setToDate(val);
    setDatePreset(fromDate || val ? 'CUSTOM' : 'ALL');
  };

  const clearDateFilter = () => {
    setDatePreset('ALL');
    setFromDate('');
    setToDate('');
  };

  const hasDateFilter = Boolean(fromDate || toDate || datePreset !== 'ALL');

  const activeDateLabel = useMemo(() => {
    if (!hasDateFilter) return 'All Dates';
    if (fromDate && toDate) {
      if (fromDate === toDate) return formatDateLabel(fromDate);
      return `${formatDateLabel(fromDate)} to ${formatDateLabel(toDate)}`;
    }
    if (fromDate) return `From ${formatDateLabel(fromDate)}`;
    if (toDate) return `Up to ${formatDateLabel(toDate)}`;
    return 'All Dates';
  }, [hasDateFilter, fromDate, toDate]);

  const dateFilteredRows = useMemo(() => {
    if (!fromDate && !toDate) return combinedRows;
    return combinedRows.filter((row) => {
      const d = (row.dateIST || '').slice(0, 10);
      if (!d) return false;
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    });
  }, [combinedRows, fromDate, toDate]);

  const metrics = useMemo(() => {
    const targetRows = dateFilteredRows.filter((r) => r.status === 'TARGET_HIT');
    const resolvedRows = dateFilteredRows.filter((r) => r.status !== 'OPEN');
    const liveTargetHits = targetRows.filter((r) => r.source === 'LIVE').length;
    const verifiedTargetHits = targetRows.filter((r) => r.source === 'VERIFIED_5D').length;
    const t1Hits = targetRows.filter((r) => !r.hitLevel || r.hitLevel === 'TARGET_1').length;
    const t2Hits = targetRows.filter((r) => r.hitLevel === 'TARGET_2').length;
    const buyHits = targetRows.filter((r) => r.direction === 'BUY').length;
    const sellHits = targetRows.filter((r) => r.direction === 'SELL').length;
    const winRatePct =
      resolvedRows.length > 0 ? (targetRows.length / resolvedRows.length) * 100 : null;
    const netR = resolvedRows.reduce((acc, r) => acc + (r.returnR ?? 0), 0);

    const gains = targetRows
      .map((r) => {
        if (typeof r.gainPct === 'number') return r.gainPct;
        if (r.hitPrice && r.entryPrice > 0) {
          return r.direction === 'BUY'
            ? ((r.hitPrice - r.entryPrice) / r.entryPrice) * 100
            : ((r.entryPrice - r.hitPrice) / r.entryPrice) * 100;
        }
        return null;
      })
      .filter((v): v is number => v !== null);

    const avgGainPct =
      gains.length > 0 ? gains.reduce((a, b) => a + b, 0) / gains.length : null;

    return {
      totalTargets: targetRows.length,
      totalResolved: resolvedRows.length,
      liveTargetHits,
      verifiedTargetHits,
      t1Hits,
      t2Hits,
      buyHits,
      sellHits,
      winRatePct,
      netR,
      avgGainPct,
    };
  }, [dateFilteredRows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dateFilteredRows.filter((row) => {
      if (outcomeMode === 'TARGET_ONLY' && row.status !== 'TARGET_HIT') {
        return false;
      }
      if (sourceFilter !== 'ALL' && (row.source || 'LIVE') !== sourceFilter) {
        return false;
      }
      if (directionFilter !== 'ALL' && row.direction !== directionFilter) {
        return false;
      }
      if (q) {
        const hay = `${row.symbol} ${row.name || ''} ${row.sector || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dateFilteredRows, outcomeMode, sourceFilter, directionFilter, query]);

  const handleExportExcel = () => {
    if (filteredRows.length === 0) return;

    const exportRows = filteredRows.map((row) => {
      const isBuy = row.direction === 'BUY';
      const computedGain =
        typeof row.gainPct === 'number'
          ? row.gainPct
          : row.hitPrice && row.entryPrice > 0
          ? isBuy
            ? ((row.hitPrice - row.entryPrice) / row.entryPrice) * 100
            : ((row.entryPrice - row.hitPrice) / row.entryPrice) * 100
          : null;

      const hitLevelLabel =
        row.status === 'TARGET_HIT'
          ? row.hitLevel === 'TARGET_2'
            ? 'Target 2 Hit'
            : 'Target 1 Hit'
          : row.status === 'SL_HIT'
          ? 'Stop Loss Hit'
          : 'Open';

      const liveQuote = quoteBySymbol.get(row.symbol);

      return {
        'Signal ID': row.id,
        'Date (IST)': row.dateIST,
        'Entry Time (IST)': row.entryTimeIST || row.dateIST,
        'Hit Time (IST)': row.hitTimeIST || (row.status === 'OPEN' ? 'Monitoring Live' : row.dateIST),
        Symbol: row.symbol,
        'Company Name': row.name || row.symbol,
        Sector: row.sector || 'NSE Equity',
        Side: row.direction,
        Conviction: row.conviction || '-',
        Score: typeof row.score === 'number' ? Number(row.score.toFixed(2)) : '',
        'Entry Price (INR)': Number(row.entryPrice.toFixed(2)),
        'Current Price (INR)': liveQuote ? Number(liveQuote.ltp.toFixed(2)) : '',
        'Day Change (%)': liveQuote ? Number(liveQuote.changePct.toFixed(2)) : '',
        'Target 1 (INR)': Number(row.targetPrice1.toFixed(2)),
        'Target 2 (INR)': typeof row.targetPrice2 === 'number' ? Number(row.targetPrice2.toFixed(2)) : '',
        'Stop Loss (INR)': Number(row.stopLoss.toFixed(2)),
        Status: row.status,
        'Hit Level': hitLevelLabel,
        'Hit Price (INR)': row.hitPrice !== null ? Number(row.hitPrice.toFixed(2)) : '',
        'Move (%)': computedGain !== null ? Number(computedGain.toFixed(2)) : '',
        'Return (R)': row.returnR !== null ? Number(row.returnR.toFixed(2)) : '',
        'Backtest Win Rate (%)': Number(row.backtestWinRate.toFixed(1)),
        Source: row.source === 'VERIFIED_5D' ? '5D NSE Verified' : 'Live Published',
        'Created At (ISO)': row.createdAt,
        'Resolved At (ISO)': row.resolvedAt || '',
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const colKeys = Object.keys(exportRows[0] || {});
    worksheet['!cols'] = colKeys.map((key) => {
      const maxCellLen = exportRows.reduce(
        (maxLen, r) => Math.max(maxLen, String(r[key as keyof typeof r] ?? '').length),
        key.length
      );
      return { wch: Math.min(Math.max(maxCellLen + 3, 12), 34) };
    });

    const summaryData = [
      { Metric: 'Exported At (IST)', Value: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) },
      { Metric: 'Date Filter (IST)', Value: activeDateLabel },
      { Metric: 'Outcome Filter', Value: outcomeMode === 'TARGET_ONLY' ? 'Target Hits Only' : 'All Outcomes' },
      { Metric: 'Source Filter', Value: sourceFilter === 'ALL' ? 'All Sources' : sourceFilter === 'LIVE' ? 'Live Published' : '5D NSE Verified' },
      { Metric: 'Side Filter', Value: directionFilter },
      { Metric: 'Search Query', Value: query.trim() || 'None' },
      { Metric: 'Exported Rows', Value: exportRows.length },
      { Metric: 'Total Target Hits', Value: metrics.totalTargets },
      { Metric: 'Target 1 Hits', Value: metrics.t1Hits },
      { Metric: 'Target 2 Hits', Value: metrics.t2Hits },
      { Metric: 'BUY Target Hits', Value: metrics.buyHits },
      { Metric: 'SELL Target Hits', Value: metrics.sellHits },
      { Metric: 'Verified Win Rate (%)', Value: metrics.winRatePct !== null ? Number(metrics.winRatePct.toFixed(1)) : 'Pending' },
      { Metric: 'Net Return (R)', Value: Number(metrics.netR.toFixed(2)) },
      { Metric: 'Avg Target Move (%)', Value: metrics.avgGainPct !== null ? Number(metrics.avgGainPct.toFixed(2)) : 'N/A' },
    ];
    const summarySheet = XLSX.utils.json_to_sheet(summaryData);
    summarySheet['!cols'] = [{ wch: 24 }, { wch: 32 }];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Target Hit History');
    XLSX.utils.book_append_sheet(workbook, summarySheet, 'Summary');

    const dateStamp = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const modeTag = outcomeMode === 'TARGET_ONLY' ? 'target-hits' : 'all-outcomes';
    XLSX.writeFile(workbook, `SignalDesk-${modeTag}-${dateStamp}.xlsx`);
  };

  return (
    <div className="space-y-6">
      {/* Header & KPI Strip */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Target className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Target Hit History & Signal Outcome Ledger
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Audited record of Target 1, Target 2, and Stop Loss resolutions across live published signals and 5-day NSE 15m verified setups.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setOutcomeMode('TARGET_ONLY')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                outcomeMode === 'TARGET_ONLY'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Target Hits Only ({metrics.totalTargets})
            </button>
            <button
              type="button"
              onClick={() => setOutcomeMode('ALL')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                outcomeMode === 'ALL'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              All Outcomes ({dateFilteredRows.length})
            </button>
          </div>
        </div>

        {/* Single-level KPI Summary Strip (no nested cards) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          <div className="space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Target Hits</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {metrics.totalTargets}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              T1: {metrics.t1Hits} · T2: {metrics.t2Hits}
            </div>
          </div>

          <div className="space-y-1 lg:border-l lg:border-slate-100 dark:lg:border-slate-800 lg:pl-6">
            <div className="text-xs text-slate-500 dark:text-slate-400">BUY vs SELL Hits</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {metrics.buyHits} / {metrics.sellHits}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Live: {metrics.liveTargetHits} · 5D NSE: {metrics.verifiedTargetHits}
            </div>
          </div>

          <div className="space-y-1 lg:border-l lg:border-slate-100 dark:lg:border-slate-800 lg:pl-6">
            <div className="text-xs text-slate-500 dark:text-slate-400">Verified Win Rate & Net R</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {metrics.winRatePct !== null ? `${metrics.winRatePct.toFixed(1)}%` : 'Pending'}
            </div>
            <div
              className={`text-[11px] font-mono font-semibold tabular-nums ${
                metrics.netR >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              Net {metrics.netR >= 0 ? '+' : ''}
              {metrics.netR.toFixed(2)}R across {metrics.totalResolved} resolved
            </div>
          </div>

          <div className="space-y-1 lg:border-l lg:border-slate-100 dark:lg:border-slate-800 lg:pl-6">
            <div className="text-xs text-slate-500 dark:text-slate-400">Avg Target Move</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {metrics.avgGainPct !== null ? `+${metrics.avgGainPct.toFixed(2)}%` : '—'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Per winning intraday signal
            </div>
          </div>
        </div>
      </section>

      {/* Filter Bar & Ledger Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {([
                { key: 'ALL', label: 'All Sources' },
                { key: 'LIVE', label: 'Live Published' },
                { key: 'VERIFIED_5D', label: '5D NSE Verified' },
              ] as const).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSourceFilter(item.key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    sourceFilter === item.key
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['ALL', 'BUY', 'SELL'] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setDirectionFilter(dir)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    directionFilter === dir
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {dir === 'ALL' ? 'All Sides' : `${dir} Hits`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
            <div className="relative w-full sm:w-60">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter symbol or sector..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredRows.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel ({filteredRows.length})</span>
            </button>
          </div>
        </div>

        {/* Date Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
              <Calendar className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
              <span>Date (IST):</span>
            </span>

            <select
              aria-label="Date preset or trading day"
              value={datePreset}
              onChange={(e) => handleDatePresetChange(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              <option value="ALL">All Dates ({combinedRows.length})</option>
              <option value="TODAY">Today ({formatDateLabel(getIstDateOffset(0))})</option>
              <option value="YESTERDAY">Yesterday ({formatDateLabel(getIstDateOffset(1))})</option>
              <option value="LAST_3D">Last 3 Days</option>
              <option value="LAST_7D">Last 7 Days</option>
              {datePreset === 'CUSTOM' && <option value="CUSTOM">Custom Range</option>}
              {availableDates.length > 0 && (
                <optgroup label="Available Trading Days">
                  {availableDates.map((d) => (
                    <option key={d.date} value={d.date}>
                      {formatDateLabel(d.date)} ({d.count})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <span>From</span>
                <input
                  type="date"
                  aria-label="From date"
                  value={fromDate}
                  max={toDate || undefined}
                  onChange={(e) => handleFromDateChange(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 dark:[color-scheme:dark]"
                />
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <span>To</span>
                <input
                  type="date"
                  aria-label="To date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => handleToDateChange(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 dark:[color-scheme:dark]"
                />
              </label>

              {hasDateFilter && (
                <button
                  type="button"
                  onClick={clearDateFilter}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Clear Date</span>
                </button>
              )}
            </div>
          </div>

          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Showing {filteredRows.length} of {dateFilteredRows.length} signals ({activeDateLabel})
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800">
            No matching signal records for the current filter selection.{' '}
            <button
              type="button"
              onClick={() => {
                setOutcomeMode('ALL');
                setSourceFilter('ALL');
                setDirectionFilter('ALL');
                clearDateFilter();
                setQuery('');
              }}
              className="font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Reset All Filters
            </button>{' '}
            to inspect open and resolved signals.
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-100 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-3 pr-3 font-medium whitespace-nowrap">Date &amp; Hit Time (IST)</th>
                  <th className="py-3 pr-3 font-medium whitespace-nowrap">Stock &amp; Sector</th>
                  <th className="py-3 pr-3 font-medium whitespace-nowrap">Side</th>
                  <th className="py-3 pr-3 font-medium text-right whitespace-nowrap">Entry</th>
                  <th className="py-3 pr-3 font-medium text-right whitespace-nowrap">Current Price</th>
                  <th className="py-3 pr-3 font-medium text-right whitespace-nowrap">T1 / T2</th>
                  <th className="py-3 pr-3 font-medium text-right whitespace-nowrap">Stop Loss</th>
                  <th className="py-3 pr-3 font-medium whitespace-nowrap">Hit Price &amp; Level</th>
                  <th className="py-3 pr-3 font-medium text-right whitespace-nowrap">Move %</th>
                  <th className="py-3 pr-3 font-medium text-right whitespace-nowrap">Return (R)</th>
                  <th className="py-3 pr-3 font-medium whitespace-nowrap">Source</th>
                  <th className="py-3 font-medium text-right whitespace-nowrap">Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {filteredRows.map((row) => {
                  const isBuy = row.direction === 'BUY';
                  const liveQuote = quoteBySymbol.get(row.symbol);
                  const computedGain =
                    typeof row.gainPct === 'number'
                      ? row.gainPct
                      : row.hitPrice && row.entryPrice > 0
                      ? isBuy
                        ? ((row.hitPrice - row.entryPrice) / row.entryPrice) * 100
                        : ((row.entryPrice - row.hitPrice) / row.entryPrice) * 100
                      : null;

                  const hitLabel =
                    row.status === 'TARGET_HIT'
                      ? row.hitLevel === 'TARGET_2'
                        ? 'Target 2 Hit'
                        : 'Target 1 Hit'
                      : row.status === 'SL_HIT'
                      ? 'Stop Loss Hit'
                      : 'Open';

                  return (
                    <tr
                      key={row.id}
                      className="text-slate-800 dark:text-slate-200 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-3 pr-3 whitespace-nowrap text-slate-600 dark:text-slate-400">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {row.hitTimeIST || row.dateIST}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Entry {row.entryTimeIST || row.dateIST}
                        </div>
                      </td>

                      <td className="py-3 pr-3 font-sans whitespace-nowrap">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {row.symbol}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[150px]">
                          {row.sector || row.name || 'NSE Equity'}
                        </div>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border ${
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
                          {row.direction}
                        </span>
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap">
                        ₹{row.entryPrice.toFixed(2)}
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap">
                        {liveQuote ? (
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              ₹{liveQuote.ltp.toFixed(2)}
                            </div>
                            <div
                              className={`text-[11px] ${
                                liveQuote.changePct >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {liveQuote.changePct >= 0 ? '+' : ''}
                              {liveQuote.changePct.toFixed(2)}%
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap">
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          ₹{row.targetPrice1.toFixed(2)}
                        </div>
                        {typeof row.targetPrice2 === 'number' && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            T2 ₹{row.targetPrice2.toFixed(2)}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap text-red-600 dark:text-red-400">
                        ₹{row.stopLoss.toFixed(2)}
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        {row.status === 'TARGET_HIT' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 font-sans font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              {hitLabel}
                            </span>
                            {row.hitPrice !== null && (
                              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                                Hit ₹{row.hitPrice.toFixed(2)}
                              </div>
                            )}
                          </div>
                        ) : row.status === 'SL_HIT' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 font-sans font-semibold text-red-600 dark:text-red-400">
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                              {hitLabel}
                            </span>
                            {row.hitPrice !== null && (
                              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                                Hit ₹{row.hitPrice.toFixed(2)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-sans font-medium text-slate-600 dark:text-slate-400">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            Monitoring Live
                          </span>
                        )}
                      </td>

                      <td
                        className={`py-3 pr-3 text-right whitespace-nowrap font-semibold ${
                          computedGain === null
                            ? 'text-slate-400 dark:text-slate-500'
                            : computedGain >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {computedGain !== null
                          ? `${computedGain >= 0 ? '+' : ''}${computedGain.toFixed(2)}%`
                          : '—'}
                      </td>

                      <td
                        className={`py-3 pr-3 text-right whitespace-nowrap font-semibold ${
                          row.returnR === null
                            ? 'text-slate-400 dark:text-slate-500'
                            : row.returnR >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {row.returnR !== null
                          ? `${row.returnR >= 0 ? '+' : ''}${row.returnR.toFixed(2)}R`
                          : '—'}
                      </td>

                      <td className="py-3 pr-3 font-sans whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${
                            row.source === 'VERIFIED_5D'
                              ? 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                              : 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/80'
                          }`}
                        >
                          {row.source === 'VERIFIED_5D' ? '5D NSE Verified' : 'Live Published'}
                        </span>
                      </td>

                      <td className="py-3 text-right font-sans whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onCreateAlert(row.symbol)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
                        >
                          <BellPlus className="w-3 h-3" />
                          <span>Alert</span>
                        </button>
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
