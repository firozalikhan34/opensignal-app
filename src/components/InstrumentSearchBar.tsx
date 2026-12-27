import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  InstrumentDetailPayload,
  InstrumentSearchResult,
  InstrumentSearchScope,
  IntradaySignal,
  MarketQuote,
} from '../types';
import { InstrumentDetailModal } from './InstrumentDetailModal';

interface InstrumentSearchBarProps {
  scope: InstrumentSearchScope;
  placeholder: string;
  query?: string;
  onQueryChange?: (val: string) => void;
  localQuotes?: Array<
    MarketQuote & { unit?: string; currency?: string; indexSegment?: string; mscSegment?: string }
  >;
  signalBySymbol?: Map<string, IntradaySignal>;
  onCreateAlert: (symbol: string) => void;
  onPaperTrade?: (symbol: string) => void;
  inputClassName?: string;
}

function fmtPriceCompact(val: number, unit?: string): string {
  const safeUnit = unit === undefined ? '₹' : unit;
  const locale = safeUnit === '$' ? 'en-US' : 'en-IN';
  return `${safeUnit}${val.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const InstrumentSearchBar: React.FC<InstrumentSearchBarProps> = ({
  scope,
  placeholder,
  query: controlledQuery,
  onQueryChange,
  localQuotes = [],
  signalBySymbol,
  onCreateAlert,
  onPaperTrade,
  inputClassName = 'w-60 sm:w-64',
}) => {
  const [internalQuery, setInternalQuery] = useState('');
  const query = controlledQuery !== undefined ? controlledQuery : internalQuery;
  const setQuery = (val: string) => {
    if (onQueryChange) onQueryChange(val);
    else setInternalQuery(val);
  };

  const [open, setOpen] = useState(false);
  const [remoteResults, setRemoteResults] = useState<InstrumentSearchResult[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detail, setDetail] = useState<InstrumentDetailPayload | null>(null);
  const [lastSelected, setLastSelected] = useState<InstrumentSearchResult | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Instant local watchlist matches
  const localMatches = useMemo<InstrumentSearchResult[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return localQuotes
      .filter(
        (item) =>
          item.symbol.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          (item.sector || '').toLowerCase().includes(q)
      )
      .slice(0, 6)
      .map((item) => {
        const isIdx = item.indexSegment && item.indexSegment !== 'FNO_STOCKS';
        const ticker =
          scope === 'commodities'
            ? item.symbol
            : isIdx
            ? item.symbol
            : `${item.symbol}.NS`;
        return {
          symbol: item.symbol,
          name: item.name,
          exchange:
            scope === 'commodities'
              ? item.currency === 'USD'
                ? 'COMEX'
                : 'MCX Parity'
              : item.symbol === 'SENSEX'
              ? 'BSE'
              : 'NSE',
          sector: item.sector,
          yahooTicker: ticker,
          segment: item.indexSegment || item.mscSegment || 'STOCK',
          currency: item.currency || 'INR',
          unit: item.unit !== undefined ? item.unit : isIdx ? '' : '₹',
          inWatchlist: true,
          ltp: item.ltp,
          changePct: item.changePct,
        };
      });
  }, [query, localQuotes, scope]);

  // Debounced live server search (Yahoo Finance + all watchlists)
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || !open) {
      setRemoteResults([]);
      setSearchingRemote(false);
      return;
    }
    let cancelled = false;
    setSearchingRemote(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<{ results: InstrumentSearchResult[] }>(
          `/api/market/search?q=${encodeURIComponent(trimmed)}&scope=${scope}`
        );
        if (!cancelled) {
          setRemoteResults(res.results || []);
        }
      } catch {
        if (!cancelled) setRemoteResults([]);
      } finally {
        if (!cancelled) setSearchingRemote(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, scope, open]);

  // Deduplicate combined results (local watchlist matches first, then live lookup)
  const combinedResults = useMemo(() => {
    const seen = new Set<string>();
    const out: InstrumentSearchResult[] = [];
    for (const item of localMatches) {
      seen.add(item.symbol.toUpperCase());
      out.push(item);
    }
    for (const item of remoteResults) {
      const key = item.symbol.toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
    return out.slice(0, 10);
  }, [localMatches, remoteResults]);

  const openDetail = async (item: InstrumentSearchResult) => {
    setLastSelected(item);
    setOpen(false);
    setModalOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    setDetail(null);
    try {
      const params = new URLSearchParams({
        symbol: item.symbol,
        scope,
      });
      if (!item.inWatchlist && item.yahooTicker) {
        params.set('ticker', item.yahooTicker);
      }
      if (item.name) params.set('name', item.name);
      const res = await apiRequest<InstrumentDetailPayload>(
        `/api/market/quote-detail?${params.toString()}`
      );
      setDetail(res);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Unable to fetch details for this symbol.'
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
    } else if (e.key === 'Enter' && query.trim()) {
      e.preventDefault();
      if (combinedResults.length > 0) {
        void openDetail(combinedResults[0]);
      } else {
        const clean = query.trim().toUpperCase();
        void openDetail({
          symbol: clean,
          name: clean,
          exchange: scope === 'commodities' ? 'GLOBAL' : 'NSE',
          sector: scope === 'commodities' ? 'Commodity' : 'Equity',
          yahooTicker: scope === 'commodities' ? clean : `${clean}.NS`,
          segment: scope === 'fno' ? 'FNO_STOCKS' : 'STOCK',
          currency: scope === 'commodities' ? 'USD' : 'INR',
          unit: scope === 'commodities' ? '$' : '₹',
          inWatchlist: false,
        });
      }
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label={placeholder}
          className={`pl-8 pr-7 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 ${inputClassName}`}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setRemoteResults([]);
            }}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Dropdown Search Suggestions */}
      {open && query.trim().length >= 1 && (
        <div className="absolute right-0 mt-1.5 w-80 sm:w-96 max-h-80 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-40 divide-y divide-slate-100 dark:divide-slate-800">
          {combinedResults.map((item) => {
            const sig = signalBySymbol?.get(item.symbol);
            const up = (item.changePct ?? 0) >= 0;
            return (
              <button
                key={`${item.yahooTicker}-${item.symbol}`}
                type="button"
                onClick={() => void openDetail(item)}
                className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-display font-bold text-xs text-slate-900 dark:text-slate-100">
                      {item.symbol}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {item.exchange}
                    </span>
                    {sig && (
                      <span
                        className={`text-[10px] font-mono font-semibold ${
                          sig.direction === 'BUY'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        · {sig.direction} Qualified
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.name}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  {item.ltp !== undefined ? (
                    <>
                      <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {fmtPriceCompact(item.ltp, item.unit)}
                      </div>
                      <div
                        className={`text-[10px] font-mono tabular-nums ${
                          up
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {up ? '+' : ''}
                        {(item.changePct ?? 0).toFixed(2)}%
                      </div>
                    </>
                  ) : (
                    <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                      View Details
                    </span>
                  )}
                </div>
              </button>
            );
          })}

          {searchingRemote && (
            <div className="px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Searching live market...</span>
            </div>
          )}

          {!searchingRemote && combinedResults.length === 0 && (
            <div className="px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400 text-center">
              No matches found for &ldquo;{query}&rdquo;. Press Enter to look up directly.
            </div>
          )}
        </div>
      )}

      <InstrumentDetailModal
        open={modalOpen}
        loading={detailLoading}
        error={detailError}
        detail={detail}
        onClose={() => setModalOpen(false)}
        onRetry={lastSelected ? () => void openDetail(lastSelected) : undefined}
        onCreateAlert={onCreateAlert}
        onPaperTrade={onPaperTrade}
      />
    </div>
  );
};
