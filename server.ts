import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  clearSessionCookie,
  createAuthToken,
  requireAdmin,
  requireAuth,
  sanitizeUser,
  setSessionCookie,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  generateDeskCommitteeReview,
  generateMorningResearch,
} from './server/geminiResearch.ts';
import {
  getEligibleEmailUsers,
  isValidEmail,
  normalizeSecurityForPort,
  notifyAlertTriggered,
  notifyNewRecommendation,
  notifyRecommendationTriggered,
  processHighImpactNewsEmails,
  sendTestSmtpEmail,
  stripHeaderBreaks,
  validateSmtpHost,
} from './server/mailer.ts';
import { runPythonEngine } from './server/pythonBridge.ts';
import { nifty500Worker, startNifty500Worker } from './server/nifty500Worker.ts';
import {
  hashPassword,
  maskSecret,
  readStore,
  verifyPassword,
  writeStore,
  type DeskCommitteeReview,
  type LockedSignalRecord,
  type MorningBrief,
  type PaperEntryMode,
  type PaperTargetMode,
  type PaperTradeRecord,
  type PaperTradeSegment,
  type SignalOutcomeCategory,
  type SignalOutcomeRecord,
  type SignalScope,
  type SmtpSecurityMode,
  type UserAlertRecord,
  type UserRecord,
} from './server/storage.ts';

interface IndexQuoteOutput {
  symbol: string;
  label: string;
  exchange: string;
  ltp: number;
  prevClose: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
  sparkline: number[];
}

interface MarketNewsItem {
  title: string;
  uri: string;
  source: string;
  publishedAt: string;
}

interface VixRegimeOutput {
  value: number;
  changePct: number;
  regime: 'LOW_VOL' | 'NORMAL_VOL' | 'HIGH_VOL';
  slMultiplier: number;
  positionSizeMultiplier: number;
  advisory: string;
  source: string;
}

interface SectorRotationItem {
  sector: string;
  avgChangePct: number;
  relativeStrength: number;
  status: 'LEADING' | 'LAGGING' | 'INLINE';
}

interface QualityGateOutput {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

interface QuantRejectionOutput {
  symbol: string;
  name: string;
  sector: string;
  direction: 'BUY' | 'SELL';
  ltp: number;
  score: number;
  gatesPassed: number;
  stage: 'AI_COMMITTEE' | 'QUANT_GATE';
  reason: string;
}

interface PythonSignalItem extends Record<string, unknown> {
  symbol: string;
  name: string;
  sector: string;
  direction: 'BUY' | 'SELL';
  conviction?: 'HIGH' | 'MODERATE';
  score?: number;
  ltp: number;
  entryPrice: number;
  targetPrice1: number;
  targetPrice2: number;
  stopLoss: number;
  target1Pct?: number;
  target2Pct?: number;
  stopLossPct?: number;
  dailyAtrPct?: number;
  riskRewardRatio?: string;
  rsi14: number;
  macdHist: number;
  vwap: number;
  volSurge: number;
  mtf?: { alignedCount: number };
  backtest?: { winRatePct: number };
  optionStructure?: { pcr: number; callWall?: number; putWall?: number };
  sectorStatus?: string;
  sectorRelativeStrength?: number;
  qualityGates?: QualityGateOutput[];
  gatesPassed?: number;
  aiGrade?: 'A+' | 'A' | 'QUANT_ONLY';
  aiThesis?: string;
  invalidationRule?: string;
  generatedAt?: string;
  signalTimeIST?: string;
}

interface PythonAnalysisOutput {
  ok: boolean;
  generatedAt: string;
  dataSource: string;
  vixRegime?: VixRegimeOutput;
  sectorRotation?: SectorRotationItem[];
  indices: IndexQuoteOutput[];
  marketNews?: MarketNewsItem[];
  quotes: Array<Record<string, unknown> & { symbol: string; name: string; ltp: number }>;
  intradaySignals: PythonSignalItem[];
  shortlistCandidates?: PythonSignalItem[];
  quantRejections?: QuantRejectionOutput[];
  totalScanned?: number;
  longTermPicks: Array<Record<string, unknown> & {
    symbol: string;
    name: string;
    sector: string;
    ltp: number;
    drawdownFromHighPct: number;
  }>;
  verifiedHistory?: Array<{
    id: string;
    category?: SignalOutcomeCategory;
    dateIST: string;
    entryTimeIST?: string;
    hitTimeIST?: string | null;
    symbol: string;
    name?: string;
    sector?: string;
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    targetPrice1: number;
    targetPrice2?: number;
    stopLoss: number;
    backtestWinRate: number;
    status: 'TARGET_HIT' | 'SL_HIT';
    hitLevel?: 'TARGET_1' | 'TARGET_2' | 'STOP_LOSS';
    hitPrice: number;
    gainPct?: number;
    returnR: number;
    createdAt: string;
    resolvedAt: string;
    source?: 'VERIFIED_5D';
  }>;
  openResolutions?: Array<{
    id: string;
    status: 'TARGET_HIT' | 'SL_HIT';
    hitLevel?: 'TARGET_1' | 'TARGET_2' | 'STOP_LOSS';
    hitPrice: number;
    gainPct: number;
    returnR: number;
    resolvedAt: string;
  }>;
  alertEvaluations: Array<{
    alertId: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    condition: string;
    triggered: boolean;
    actualValue: number;
    message: string;
  }>;
  error?: string;
}

const VALID_ALERT_CONDITIONS = new Set([
  'price_above',
  'price_below',
  'rsi_below',
  'rsi_above',
  'macd_bullish',
  'macd_bearish',
  'vwap_breakout',
  'vwap_breakdown',
]);

let cachedMarket: PythonAnalysisOutput | null = null;
let cachedMarketAt = 0;
let cachedMarketSessionKey = '';
let marketInFlight: Promise<PythonAnalysisOutput> | null = null;

interface MscAnalysisOutput {
  ok: boolean;
  generatedAt: string;
  dataSource: string;
  vixRegime?: VixRegimeOutput;
  benchmarks: Array<IndexQuoteOutput & { unit?: string }>;
  quotes: Array<
    Record<string, unknown> & {
      symbol: string;
      name: string;
      ltp: number;
      change: number;
      changePct: number;
      high: number;
      low: number;
      volume: number;
      mscSegment?: string;
    }
  >;
  signals: PythonSignalItem[];
  shortlistCandidates?: PythonSignalItem[];
  quantRejections?: QuantRejectionOutput[];
  totalScanned?: number;
  verifiedHistory?: PythonAnalysisOutput['verifiedHistory'];
  openResolutions?: PythonAnalysisOutput['openResolutions'];
  error?: string;
}

let cachedMsc: MscAnalysisOutput | null = null;
let cachedMscAt = 0;
let cachedMscSessionKey = '';
let mscInFlight: Promise<MscAnalysisOutput> | null = null;

interface IndicesAnalysisOutput {
  ok: boolean;
  generatedAt: string;
  dataSource: string;
  vixRegime?: VixRegimeOutput;
  benchmarks: IndexQuoteOutput[];
  quotes: Array<
    Record<string, unknown> & {
      symbol: string;
      name: string;
      ltp: number;
      change: number;
      changePct: number;
      high: number;
      low: number;
      volume: number;
      indexSegment?: string;
    }
  >;
  signals: PythonSignalItem[];
  shortlistCandidates?: PythonSignalItem[];
  quantRejections?: QuantRejectionOutput[];
  totalScanned?: number;
  verifiedHistory?: PythonAnalysisOutput['verifiedHistory'];
  openResolutions?: PythonAnalysisOutput['openResolutions'];
  error?: string;
}

let cachedIndices: IndicesAnalysisOutput | null = null;
let cachedIndicesAt = 0;
let cachedIndicesSessionKey = '';
let indicesInFlight: Promise<IndicesAnalysisOutput> | null = null;

let cachedNews: MarketNewsItem[] = [];
let cachedBrief: MorningBrief | null = null;
let reviewedSetups = new Set<string>();
let reviewedAt = 0;
function setupReviewKey(s: PythonSignalItem): string {
  return JSON.stringify([s.symbol.toUpperCase(), s.direction, s.entryPrice, s.targetPrice1, s.targetPrice2, s.stopLoss, s.candleAt ?? null]);
}
function reviewIsFresh(): boolean {
  return reviewedAt > 0 && Date.now() >= reviewedAt && Date.now() - reviewedAt < 10 * 60_000;
}
let cachedBriefError: string | null = null;
let geminiCooldownUntil = 0;
let researchInFlight: Promise<void> | null = null;

let cachedMscBrief: DeskCommitteeReview | null = null;
let cachedMscBriefError: string | null = null;
let mscResearchInFlight: Promise<void> | null = null;

let cachedIndicesBrief: DeskCommitteeReview | null = null;
let cachedIndicesBriefError: string | null = null;
let indicesResearchInFlight: Promise<void> | null = null;

interface LiveTickerPayload {
  ok: boolean;
  generatedAt: string;
  dataSource: string;
  indices: Array<{
    symbol: string;
    label: string;
    exchange: string;
    ltp: number;
    prevClose: number;
    change: number;
    changePct: number;
    high: number;
    low: number;
    sparkline?: number[];
  }>;
  quoteTicks: Array<{
    symbol: string;
    ltp: number;
    prevClose: number;
    change: number;
    changePct: number;
    high: number;
    low: number;
    volume: number;
  }>;
}

const sseClients = new Set<express.Response>();
let liveTickerTimer: ReturnType<typeof setInterval> | null = null;
let liveTickInFlight = false;
let lastClosedStreamBroadcastKey = '';

interface IndianMarketSessionStatus {
  isOpen: boolean;
  mcxOpen: boolean;
  phase: 'LIVE' | 'POST_CLOSE' | 'PRE_OPEN' | 'WEEKEND';
  isWeekendClosed: boolean;
  lastCloseKey: string;
  title: string;
  message: string;
}

function getIndianMarketSessionStatus(now = new Date()): IndianMarketSessionStatus {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const weekdayIST = get('weekday');
  const hourRaw = Number(get('hour'));
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(get('minute'));
  const mins = hour * 60 + minute;
  const ymd = `${get('year')}-${get('month')}-${get('day')}`;
  const isWeekendClosed = weekdayIST === 'Saturday' || weekdayIST === 'Sunday';

  if (isWeekendClosed) {
    return {
      isOpen: false,
      mcxOpen: false,
      phase: 'WEEKEND',
      isWeekendClosed: true,
      lastCloseKey: `WEEKEND:${ymd}`,
      title: `Market Closed · Today is ${weekdayIST}`,
      message: 'NSE & BSE are closed on Saturdays and Sundays. Showing last settled closing prices.',
    };
  }
  if (mins < 9 * 60) {
    return {
      isOpen: false,
      mcxOpen: false,
      phase: 'PRE_OPEN',
      isWeekendClosed: false,
      lastCloseKey: `PRE:${ymd}`,
      title: 'Pre-Market · Opens 09:15 IST',
      message: 'Showing previous session settled closing prices until 09:00 IST.',
    };
  }
  if (mins >= 15 * 60 + 40) {
    return {
      isOpen: false,
      mcxOpen: mins < 23 * 60 + 30,
      phase: 'POST_CLOSE',
      isWeekendClosed: false,
      lastCloseKey: `POST:${ymd}`,
      title: 'Market Closed (Settled at 15:40 IST)',
      message: 'NSE & BSE trading closed at 15:30 IST and settled by 15:40 IST. Live ticks paused until next trading session.',
    };
  }
  return {
    isOpen: true,
    mcxOpen: true,
    phase: 'LIVE',
    isWeekendClosed: false,
    lastCloseKey: `LIVE:${ymd}`,
    title: 'NSE & BSE Live Market Session',
    message: 'Live quotes active (09:00–15:40 IST).',
  };
}

function mergeIndicesWithSparkline(
  prevIndices: IndexQuoteOutput[],
  incoming: LiveTickerPayload['indices']
): IndexQuoteOutput[] {
  if (!incoming || incoming.length === 0) return prevIndices;
  const incomingMap = new Map(incoming.map((idx) => [idx.symbol, idx]));
  const baseList = prevIndices.length > 0 ? prevIndices : (incoming as IndexQuoteOutput[]);
  return baseList.map((existing) => {
    const next = incomingMap.get(existing.symbol);
    if (!next) return existing;
    const prevSpark = existing.sparkline || [];
    let sparkline = next.sparkline && next.sparkline.length >= 4 ? next.sparkline : [...prevSpark];
    if (sparkline.length === 0) {
      sparkline = [next.ltp];
    } else if (sparkline[sparkline.length - 1] !== next.ltp) {
      sparkline = [...sparkline.slice(-19), next.ltp];
    }
    return {
      ...existing,
      ltp: next.ltp,
      prevClose: next.prevClose,
      change: next.change,
      changePct: next.changePct,
      high: Math.max(existing.high || next.high, next.high),
      low: existing.low > 0 ? Math.min(existing.low, next.low) : next.low,
      sparkline,
    };
  });
}

async function pumpLiveTickers(): Promise<void> {
  if (sseClients.size === 0 || liveTickInFlight) return;
  const session = getIndianMarketSessionStatus();
  // Once closed and already synced for this closed session window, do not poll or mutate prices
  if (!session.isOpen && cachedMarket && lastClosedStreamBroadcastKey === session.lastCloseKey) {
    return;
  }

  liveTickInFlight = true;
  try {
    const store = readStore();
    const res = await runPythonEngine<LiveTickerPayload>(
      {
        command: 'fetch_live_tickers',
        brokers: store.brokers,
      },
      5000
    );
    if (!res.ok) return;

    let broadcastIndices: IndexQuoteOutput[] = (res.indices || []).map((idx) => ({
      ...idx,
      sparkline: idx.sparkline || [idx.ltp],
    }));

    if (cachedMarket) {
      broadcastIndices = mergeIndicesWithSparkline(cachedMarket.indices || [], res.indices || []);
      cachedMarket.indices = broadcastIndices;
      cachedMarket.generatedAt = res.generatedAt;
      if (res.dataSource) {
        cachedMarket.dataSource = res.dataSource;
      }

      const tickMap = new Map((res.quoteTicks || []).map((t) => [t.symbol, t]));
      for (const q of cachedMarket.quotes) {
        const t = tickMap.get(q.symbol);
        if (t) {
          q.ltp = t.ltp;
          q.change = t.change;
          q.changePct = t.changePct;
          q.high = t.high;
          q.low = t.low;
          if (t.volume > 0) q.volume = t.volume;
        }
      }
      for (const sig of cachedMarket.intradaySignals) {
        const t = tickMap.get(sig.symbol);
        if (t) {
          sig.ltp = t.ltp;
        }
      }
      cachedMarketSessionKey = session.lastCloseKey;
    }

    if (!session.isOpen) {
      lastClosedStreamBroadcastKey = session.lastCloseKey;
    } else {
      lastClosedStreamBroadcastKey = '';
    }

    const frame = `event: tick\ndata: ${JSON.stringify({
      generatedAt: res.generatedAt,
      dataSource: res.dataSource,
      marketClosed: !session.isOpen,
      marketSession: session,
      indices: broadcastIndices,
      quoteTicks: res.quoteTicks || [],
    })}\n\n`;

    for (const client of sseClients) {
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
  } catch {
    // Keep stream alive across transient upstream hiccups
  } finally {
    liveTickInFlight = false;
  }
}

function ensureLiveTickerLoop(): void {
  if (liveTickerTimer) return;
  liveTickerTimer = setInterval(() => {
    if (sseClients.size === 0) {
      if (liveTickerTimer) {
        clearInterval(liveTickerTimer);
        liveTickerTimer = null;
      }
      return;
    }
    void pumpLiveTickers();
  }, 1000);
}

function getTodayIST(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatSignalTimeIST(isoOrDate?: string | Date | null): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })} IST`;
}

function getLockedSignalsForScope(scope: SignalScope): Array<{ symbol: string; direction: 'BUY' | 'SELL' }> {
  const store = readStore();
  const dateIST = getTodayIST();
  const existing = store.lockedSignals.filter(
    (item) => item.scope === scope && item.dateIST === dateIST
  );
  if (existing.length > 0) {
    return existing.map((item) => ({ symbol: item.symbol, direction: item.direction }));
  }

  // If intraday lockedSignals aren't seeded yet today, seed from today's LIVE signalHistory
  if (scope === 'intraday') {
    const todayLive = store.signalHistory.filter(
      (h) => h.dateIST === dateIST && (!h.source || h.source === 'LIVE')
    );
    if (todayLive.length > 0) {
      return todayLive.map((h) => ({ symbol: h.symbol, direction: h.direction }));
    }
  }
  return [];
}

function lockAndHydrateSignals<
  T extends Record<string, unknown> & {
    symbol: string;
    direction: 'BUY' | 'SELL';
    conviction?: 'HIGH' | 'MODERATE';
    score?: number;
    entryPrice?: number;
    targetPrice1?: number;
    targetPrice2?: number;
    stopLoss?: number;
    riskRewardRatio?: string;
    generatedAt?: string;
    signalTimeIST?: string;
  }
>(scope: SignalScope, signals: T[]): T[] {
  const store = readStore();
  const dateIST = getTodayIST();
  let changed = false;

  // Prune locked signals older than 7 days
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  const pruned = store.lockedSignals.filter((item) => item.dateIST >= cutoff);
  if (pruned.length !== store.lockedSignals.length) {
    store.lockedSignals = pruned;
    changed = true;
  }

  const lockedMap = new Map<string, LockedSignalRecord>();
  for (const item of store.lockedSignals) {
    if (item.scope === scope && item.dateIST === dateIST) {
      lockedMap.set(item.symbol, item);
    }
  }

  // Seed intraday locks from today's signalHistory if none exist yet
  if (scope === 'intraday' && lockedMap.size === 0) {
    for (const h of store.signalHistory) {
      if (h.dateIST === dateIST && (!h.source || h.source === 'LIVE') && !lockedMap.has(h.symbol)) {
        const riskUnit = Math.max(Math.abs(h.entryPrice - h.stopLoss), 0.01);
        const rewardAmt = Math.abs(h.targetPrice1 - h.entryPrice);
        const rec: LockedSignalRecord = {
          id: `lck_${crypto.randomBytes(4).toString('hex')}`,
          scope: 'intraday',
          dateIST,
          symbol: h.symbol,
          direction: h.direction,
          conviction: h.conviction || 'MODERATE',
          score: typeof h.score === 'number' ? h.score : 7.5,
          entryPrice: h.entryPrice,
          targetPrice1: h.targetPrice1,
          targetPrice2:
            h.targetPrice2 ??
            Number(
              (h.direction === 'BUY'
                ? h.targetPrice1 + Math.abs(h.targetPrice1 - h.entryPrice) * 0.54
                : h.targetPrice1 - Math.abs(h.entryPrice - h.targetPrice1) * 0.54
              ).toFixed(2)
            ),
          stopLoss: h.stopLoss,
          riskRewardRatio: `1 : ${(rewardAmt / riskUnit).toFixed(1)}`,
          generatedAt: h.createdAt,
          signalTimeIST: formatSignalTimeIST(h.createdAt),
        };
        store.lockedSignals.push(rec);
        lockedMap.set(rec.symbol, rec);
        changed = true;
      }
    }
  }

  const hydrated = signals.map((sig) => {
    const locked = lockedMap.get(sig.symbol);
    if (locked) {
      return {
        ...sig,
        direction: locked.direction,
        conviction: locked.conviction,
        score: locked.score,
        entryPrice: locked.entryPrice,
        targetPrice1: locked.targetPrice1,
        targetPrice2: locked.targetPrice2,
        stopLoss: locked.stopLoss,
        riskRewardRatio: locked.riskRewardRatio,
        generatedAt: locked.generatedAt,
        signalTimeIST: locked.signalTimeIST,
      };
    }

    const nowIso = new Date().toISOString();
    const signalTimeIST = formatSignalTimeIST(nowIso);
    const entryPrice = Number(sig.entryPrice ?? 0);
    const targetPrice1 = Number(sig.targetPrice1 ?? 0);
    const targetPrice2 = Number(sig.targetPrice2 ?? targetPrice1);
    const stopLoss = Number(sig.stopLoss ?? 0);
    const rec: LockedSignalRecord = {
      id: `lck_${crypto.randomBytes(4).toString('hex')}`,
      scope,
      dateIST,
      symbol: sig.symbol,
      direction: sig.direction,
      conviction: sig.conviction || 'MODERATE',
      score: typeof sig.score === 'number' ? sig.score : 7.0,
      entryPrice,
      targetPrice1,
      targetPrice2,
      stopLoss,
      riskRewardRatio: String(sig.riskRewardRatio || '1 : 1.5'),
      generatedAt: nowIso,
      signalTimeIST,
    };
    store.lockedSignals.push(rec);
    lockedMap.set(sig.symbol, rec);
    changed = true;

    return {
      ...sig,
      generatedAt: nowIso,
      signalTimeIST,
    };
  });

  if (changed) {
    store.lockedSignals = store.lockedSignals.slice(-300);
    writeStore(store);
  }

  return hydrated;
}

async function getFreshMarketAnalysis(force = false, includeNews = false): Promise<PythonAnalysisOutput> {
  const now = Date.now();
  const session = getIndianMarketSessionStatus();
  if (!force && !includeNews && cachedMarket) {
    if (!session.isOpen && cachedMarketSessionKey === session.lastCloseKey) {
      return cachedMarket;
    }
    if (session.isOpen && now - cachedMarketAt < 15000) {
      return cachedMarket;
    }
  }
  if (!force && marketInFlight) {
    return marketInFlight;
  }

  const exec = (async () => {
    const store = readStore();
    const openSignals = store.signalHistory
      .filter((h) => h.status === 'OPEN' && (!h.category || h.category === 'INTRADAY'))
      .map((h) => ({
        id: h.id,
        symbol: h.symbol,
        direction: h.direction,
        entryPrice: h.entryPrice,
        targetPrice1: h.targetPrice1,
        targetPrice2: h.targetPrice2,
        stopLoss: h.stopLoss,
        status: h.status,
        hitLevel: h.hitLevel,
        hitPrice: h.hitPrice,
        createdAt: h.createdAt,
      }));
    const lockedSignals = getLockedSignalsForScope('intraday_aplus');
    const result = await runPythonEngine<PythonAnalysisOutput>({
      command: 'fetch_and_analyze',
      brokers: store.brokers,
      alerts: [],
      openSignals,
      lockedSignals,
      includeNews,
    });
    if (!result.ok) {
      throw new Error(result.error || 'Python analysis failed');
    }
    if (result.marketNews && result.marketNews.length > 0) {
      cachedNews = result.marketNews;
      void processHighImpactNewsEmails(cachedNews).catch(() => undefined);
    }
    cachedMarket = result;
    cachedMarketAt = Date.now();
    cachedMarketSessionKey = getIndianMarketSessionStatus().lastCloseKey;
    return result;
  })();

  if (!force) {
    marketInFlight = exec;
  }

  try {
    return await exec;
  } finally {
    if (!force) {
      marketInFlight = null;
    }
  }
}

function isHighVolatilityMarket(
  vixRegime?: { value?: number; changePct?: number; regime?: string } | null
): boolean {
  if (!vixRegime) return false;
  const regime = String(vixRegime.regime || '').toUpperCase();
  const value = Number(vixRegime.value || 0);
  const changePct = Math.abs(Number(vixRegime.changePct || 0));
  return regime === 'HIGH_VOL' || value > 18 || changePct >= 12;
}

function buildQualityFilteredMarketView(market: PythonAnalysisOutput) {
  const shortlist = market.shortlistCandidates || market.intradaySignals || [];
  const quantRejects = market.quantRejections || [];
  const totalScanned = market.totalScanned || market.quotes.length;
  const brief = cachedBrief;
  const matchesReview = (s: PythonSignalItem) => reviewIsFresh() && reviewedSetups.has(setupReviewKey(s));

  if (isHighVolatilityMarket(market.vixRegime)) {
    const vixVal = Number(market.vixRegime?.value || 0);
    const vixChg = Number(market.vixRegime?.changePct || 0);
    return {
      intradaySignals: [],
      rejectedSetups: quantRejects,
      committeeSummary: {
        mode: (brief && brief.engineStatus === 'gemini_live' ? 'AI_AND_QUANT' : 'QUANT_ONLY') as
          | 'AI_AND_QUANT'
          | 'QUANT_ONLY',
        totalScanned,
        shortlistedCount: 0,
        approvedCount: 0,
        standAside: true,
        verdict: `Market is highly volatile (India VIX ${vixVal.toFixed(2)}, ${
          vixChg >= 0 ? '+' : ''
        }${vixChg.toFixed(2)}%) — standing aside today with 0 recommendations to protect capital.`,
      },
    };
  }

  if (brief && brief.engineStatus === 'gemini_live') {
    const approvedMap = new Map(
      (brief.approvedSetups || []).map((a) => [a.symbol.toUpperCase(), a])
    );
    const aiRejectMap = new Map(
      (brief.rejectedByAi || []).map((r) => [r.symbol.toUpperCase(), r])
    );

    const approvedRaw = brief.standAside
      ? []
      : shortlist
          .filter((s) => approvedMap.has(s.symbol.toUpperCase()) && matchesReview(s))
          .map((s) => {
            const info = approvedMap.get(s.symbol.toUpperCase())!;
            return {
              ...s,
              aiGrade: info.grade,
              aiThesis: info.thesis,
              invalidationRule: info.invalidationRule,
            };
          });

    const lockedApproved =
      approvedRaw.length > 0 ? lockAndHydrateSignals('intraday_aplus', approvedRaw) : [];

    const aiRejections: QuantRejectionOutput[] = [];
    for (const s of shortlist) {
      if (approvedMap.has(s.symbol.toUpperCase()) && !brief.standAside && matchesReview(s)) continue;
      const rInfo = aiRejectMap.get(s.symbol.toUpperCase());
      aiRejections.push({
        symbol: s.symbol,
        name: s.name,
        sector: s.sector,
        direction: s.direction,
        ltp: s.ltp,
        score: Number(s.score || 0),
        gatesPassed: Number(s.gatesPassed || 0),
        stage: 'AI_COMMITTEE',
        reason:
          !matchesReview(s) ? 'Fresh AI review required for this setup' : rInfo?.reason ||
          (brief.standAside
            ? 'AI Committee advised Stand Aside for capital protection'
            : 'Vetoed by AI Trade Committee after risk/event review'),
      });
    }

    const rejectedSetups = [...aiRejections, ...quantRejects];
    const verdict =
      (reviewIsFresh() && shortlist.every(matchesReview) ? brief.committeeVerdict : null) ||
      (lockedApproved.length > 0
        ? `${lockedApproved.length} high-conviction setup${
            lockedApproved.length === 1 ? '' : 's'
          } cleared both 6-point quantitative gates and AI Risk Committee.`
        : 'AI Risk Committee advised standing aside — 0 setups cleared all institutional filters today.');

    return {
      intradaySignals: lockedApproved,
      rejectedSetups,
      committeeSummary: {
        mode: 'AI_AND_QUANT' as const,
        totalScanned,
        shortlistedCount: shortlist.length,
        approvedCount: lockedApproved.length,
        standAside: lockedApproved.length === 0,
        verdict,
      },
    };
  }

  // Fallback when AI Committee has not completed or key is unavailable: surface ONLY 6/6 perfect quant setups (no thin-margin or forced signals)
  const lockedTodaySyms = new Set(
    getLockedSignalsForScope('intraday_aplus').map((x) => x.symbol)
  );
  const eliteQuantOnly = shortlist.filter(
    (s) => Number(s.gatesPassed || 0) >= 6 || lockedTodaySyms.has(s.symbol)
  );
  const eliteSymSet = new Set(eliteQuantOnly.map((s) => s.symbol));
  const quantOnlyNotes: QuantRejectionOutput[] = shortlist
    .filter((s) => !eliteSymSet.has(s.symbol))
    .map((s) => ({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      direction: s.direction,
      ltp: s.ltp,
      score: Number(s.score || 0),
      gatesPassed: Number(s.gatesPassed || 0),
      stage: 'QUANT_GATE' as const,
      reason:
        (s.qualityGates || [])
          .filter((g) => !g.passed)
          .map((g) => `${g.label} (${g.detail})`)
          .join(' · ') || 'Held for AI Committee confirmation (below 6/6 quant perfection)',
    }));

  const quantCandidates = eliteQuantOnly.map((s) => ({
    ...s,
    aiGrade: 'QUANT_ONLY' as const,
  }));
  const finalSignals = researchInFlight
    ? quantCandidates
    : lockAndHydrateSignals('intraday_aplus', quantCandidates);

  const verdict = researchInFlight
    ? 'AI Trade Committee is reviewing the Stage-1 high-earning shortlist...'
    : finalSignals.length > 0
    ? `${finalSignals.length} setup${
        finalSignals.length === 1 ? '' : 's'
      } passed all 6/6 high-earning quantitative gates (AI Committee review pending/unavailable).`
    : '0 setups passed all 6/6 high-earning quantitative gates today — stand aside.';

  return {
    intradaySignals: finalSignals,
    rejectedSetups: [...quantOnlyNotes, ...quantRejects],
    committeeSummary: {
      mode: 'QUANT_ONLY' as const,
      totalScanned,
      shortlistedCount: shortlist.length,
      approvedCount: finalSignals.length,
      standAside: finalSignals.length === 0,
      verdict,
    },
  };
}

function buildDeskFilteredView(
  scope: 'msc_aplus' | 'indices_aplus',
  deskLabel: string,
  output: {
    quotes: unknown[];
    signals: PythonSignalItem[];
    shortlistCandidates?: PythonSignalItem[];
    quantRejections?: QuantRejectionOutput[];
    totalScanned?: number;
    vixRegime?: { value?: number; changePct?: number; regime?: string };
  },
  review: DeskCommitteeReview | null,
  inFlight: boolean
) {
  const shortlist = output.shortlistCandidates || output.signals || [];
  const quantRejects = output.quantRejections || [];
  const totalScanned = output.totalScanned || output.quotes.length;

  if (isHighVolatilityMarket(output.vixRegime)) {
    const vixVal = Number(output.vixRegime?.value || 0);
    const vixChg = Number(output.vixRegime?.changePct || 0);
    return {
      signals: [],
      rejectedSetups: quantRejects,
      committeeSummary: {
        mode: (review && review.engineStatus === 'gemini_live' ? 'AI_AND_QUANT' : 'QUANT_ONLY') as
          | 'AI_AND_QUANT'
          | 'QUANT_ONLY',
        totalScanned,
        shortlistedCount: 0,
        approvedCount: 0,
        standAside: true,
        verdict: `Market is highly volatile (India VIX ${vixVal.toFixed(2)}, ${
          vixChg >= 0 ? '+' : ''
        }${vixChg.toFixed(2)}%) — standing aside on ${deskLabel} today with 0 recommendations.`,
      },
    };
  }

  if (review && (review.engineStatus === 'gemini_live' || shortlist.length === 0)) {
    const approvedMap = new Map(
      (review.approvedSetups || []).map((a) => [a.symbol.toUpperCase(), a])
    );
    const aiRejectMap = new Map(
      (review.rejectedByAi || []).map((r) => [r.symbol.toUpperCase(), r])
    );

    const approvedRaw = review.standAside
      ? []
      : shortlist
          .filter((s) => approvedMap.has(s.symbol.toUpperCase()))
          .map((s) => {
            const info = approvedMap.get(s.symbol.toUpperCase())!;
            return {
              ...s,
              aiGrade: info.grade,
              aiThesis: info.thesis,
              invalidationRule: info.invalidationRule,
            };
          });

    const lockedApproved =
      approvedRaw.length > 0 ? lockAndHydrateSignals(scope, approvedRaw) : [];

    const aiRejections: QuantRejectionOutput[] = [];
    for (const s of shortlist) {
      if (approvedMap.has(s.symbol.toUpperCase()) && !review.standAside) continue;
      const rInfo = aiRejectMap.get(s.symbol.toUpperCase());
      aiRejections.push({
        symbol: s.symbol,
        name: s.name,
        sector: s.sector,
        direction: s.direction,
        ltp: s.ltp,
        score: Number(s.score || 0),
        gatesPassed: Number(s.gatesPassed || 0),
        stage: 'AI_COMMITTEE',
        reason:
          rInfo?.reason ||
          (review.standAside
            ? `AI Committee advised Stand Aside on ${deskLabel} for capital protection`
            : 'Vetoed by AI Trade Committee after risk review'),
      });
    }

    const rejectedSetups = [...aiRejections, ...quantRejects];
    const verdict =
      review.committeeVerdict ||
      (lockedApproved.length > 0
        ? `${lockedApproved.length} ${deskLabel} setup${
            lockedApproved.length === 1 ? '' : 's'
          } cleared quantitative gates and AI Risk Committee.`
        : `Stand aside on ${deskLabel}: 0 setups cleared all institutional filters today.`);

    return {
      signals: lockedApproved,
      rejectedSetups,
      committeeSummary: {
        mode: (review.engineStatus === 'gemini_live' ? 'AI_AND_QUANT' : 'QUANT_ONLY') as
          | 'AI_AND_QUANT'
          | 'QUANT_ONLY',
        totalScanned,
        shortlistedCount: shortlist.length,
        approvedCount: lockedApproved.length,
        standAside: lockedApproved.length === 0,
        verdict,
      },
    };
  }

  const lockedDeskSyms = new Set(
    getLockedSignalsForScope(scope).map((x) => x.symbol)
  );
  const eliteDeskOnly = shortlist.filter(
    (s) => Number(s.gatesPassed || 0) >= 6 || lockedDeskSyms.has(s.symbol)
  );
  const eliteDeskSet = new Set(eliteDeskOnly.map((s) => s.symbol));
  const deskHoldNotes: QuantRejectionOutput[] = shortlist
    .filter((s) => !eliteDeskSet.has(s.symbol))
    .map((s) => ({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      direction: s.direction,
      ltp: s.ltp,
      score: Number(s.score || 0),
      gatesPassed: Number(s.gatesPassed || 0),
      stage: 'QUANT_GATE' as const,
      reason:
        (s.qualityGates || [])
          .filter((g) => !g.passed)
          .map((g) => `${g.label} (${g.detail})`)
          .join(' · ') || 'Held for AI Committee confirmation (below 6/6 quant perfection)',
    }));

  const quantCandidates = eliteDeskOnly.map((s) => ({
    ...s,
    aiGrade: 'QUANT_ONLY' as const,
  }));
  const finalSignals = inFlight
    ? quantCandidates
    : lockAndHydrateSignals(scope, quantCandidates);

  const verdict = inFlight
    ? `AI Trade Committee is reviewing Stage-1 ${deskLabel} candidates...`
    : finalSignals.length > 0
    ? `${finalSignals.length} ${deskLabel} setup${
        finalSignals.length === 1 ? '' : 's'
      } passed all 6/6 high-earning quantitative gates (AI Committee review pending/unavailable).`
    : `0 ${deskLabel} setups passed all 6/6 high-earning quantitative gates today — stand aside.`;

  return {
    signals: finalSignals,
    rejectedSetups: [...deskHoldNotes, ...quantRejects],
    committeeSummary: {
      mode: 'QUANT_ONLY' as const,
      totalScanned,
      shortlistedCount: shortlist.length,
      approvedCount: finalSignals.length,
      standAside: finalSignals.length === 0,
      verdict,
    },
  };
}

async function getFreshMscAnalysis(force = false): Promise<MscAnalysisOutput> {
  const now = Date.now();
  const session = getIndianMarketSessionStatus();
  if (!force && cachedMsc) {
    if (!session.isOpen && !session.mcxOpen && cachedMscSessionKey === session.lastCloseKey) {
      return cachedMsc;
    }
    if (now - cachedMscAt < 15000) {
      return cachedMsc;
    }
  }
  if (mscInFlight && !force) {
    return mscInFlight;
  }

  const exec = (async () => {
    const store = readStore();
    const openSignals = store.signalHistory
      .filter((h) => h.status === 'OPEN' && h.category === 'COMMODITIES')
      .map((h) => ({
        id: h.id,
        symbol: h.symbol,
        direction: h.direction,
        entryPrice: h.entryPrice,
        targetPrice1: h.targetPrice1,
        targetPrice2: h.targetPrice2,
        stopLoss: h.stopLoss,
        status: h.status,
        hitLevel: h.hitLevel,
        hitPrice: h.hitPrice,
        createdAt: h.createdAt,
      }));
    const lockedSignals = getLockedSignalsForScope('msc_aplus');
    const result = await runPythonEngine<MscAnalysisOutput>({
      command: 'fetch_msc_and_analyze',
      brokers: store.brokers,
      openSignals,
      lockedSignals,
    });
    if (!result.ok) {
      throw new Error(result.error || 'Commodities analysis failed');
    }
    cachedMsc = result;
    cachedMscAt = Date.now();
    cachedMscSessionKey = getIndianMarketSessionStatus().lastCloseKey;
    return result;
  })();

  if (!force) {
    mscInFlight = exec;
  }

  try {
    return await exec;
  } finally {
    if (!force) {
      mscInFlight = null;
    }
  }
}

async function getFreshIndicesAnalysis(force = false): Promise<IndicesAnalysisOutput> {
  const now = Date.now();
  const session = getIndianMarketSessionStatus();
  if (!force && cachedIndices) {
    if (!session.isOpen && cachedIndicesSessionKey === session.lastCloseKey) {
      return cachedIndices;
    }
    if (session.isOpen && now - cachedIndicesAt < 15000) {
      return cachedIndices;
    }
  }
  if (indicesInFlight && !force) {
    return indicesInFlight;
  }

  const exec = (async () => {
    const store = readStore();
    const openSignals = store.signalHistory
      .filter((h) => h.status === 'OPEN' && h.category === 'INDICES')
      .map((h) => ({
        id: h.id,
        symbol: h.symbol,
        direction: h.direction,
        entryPrice: h.entryPrice,
        targetPrice1: h.targetPrice1,
        targetPrice2: h.targetPrice2,
        stopLoss: h.stopLoss,
        status: h.status,
        hitLevel: h.hitLevel,
        hitPrice: h.hitPrice,
        createdAt: h.createdAt,
      }));
    const lockedSignals = getLockedSignalsForScope('indices_aplus');
    const result = await runPythonEngine<IndicesAnalysisOutput>({
      command: 'fetch_indices_and_analyze',
      brokers: store.brokers,
      openSignals,
      lockedSignals,
    });
    if (!result.ok) {
      throw new Error(result.error || 'Indices analysis failed');
    }
    cachedIndices = result;
    cachedIndicesAt = Date.now();
    cachedIndicesSessionKey = getIndianMarketSessionStatus().lastCloseKey;
    return result;
  })();

  if (!force) {
    indicesInFlight = exec;
  }

  try {
    return await exec;
  } finally {
    if (!force) {
      indicesInFlight = null;
    }
  }
}

function mapCandidatesForCommittee(
  candidates: PythonSignalItem[],
  lockedTodaySet: Set<string>
) {
  return candidates.map((s) => ({
    symbol: s.symbol,
    name: s.name,
    sector: s.sector,
    direction: s.direction,
    ltp: s.ltp,
    entryPrice: s.entryPrice,
    targetPrice1: s.targetPrice1,
    targetPrice2: s.targetPrice2,
    stopLoss: s.stopLoss,
    target1Pct: s.target1Pct,
    target2Pct: s.target2Pct,
    dailyAtrPct: s.dailyAtrPct,
    riskRewardRatio: String(s.riskRewardRatio || '1 : 2.1'),
    score: Number(s.score || 0),
    gatesPassed: Number(s.gatesPassed || 0),
    failedGates: (s.qualityGates || [])
      .filter((g) => !g.passed)
      .map((g) => `${g.label} (${g.detail})`),
    rsi14: s.rsi14,
    macdHist: s.macdHist,
    vwap: s.vwap,
    volSurge: s.volSurge,
    mtfAligned: s.mtf?.alignedCount,
    backtestWinRate: s.backtest?.winRatePct,
    pcr: s.optionStructure?.pcr,
    callWall: s.optionStructure?.callWall,
    putWall: s.optionStructure?.putWall,
    sectorStatus: s.sectorStatus,
    sectorRelativeStrength: s.sectorRelativeStrength,
    isLockedToday: lockedTodaySet.has(s.symbol),
  }));
}

async function runMscCommitteePipeline(forceMarket = false, manualTrigger = false): Promise<void> {
  if (mscResearchInFlight) {
    return mscResearchInFlight;
  }
  if (!manualTrigger && Date.now() < geminiCooldownUntil) {
    return;
  }
  mscResearchInFlight = (async () => {
    try {
      const msc = await getFreshMscAnalysis(forceMarket);
      const shortlist = msc.shortlistCandidates || msc.signals || [];
      const lockedSet = new Set(getLockedSignalsForScope('msc_aplus').map((x) => x.symbol));
      const { review, error, isRateLimited } = await generateDeskCommitteeReview(
        'Commodities Desk',
        'Gold, Silver, Crude Oil, Natural Gas, Copper, Zinc, Aluminium, Nickel, Lead, Comex Gold USD & Comex Silver',
        mapCandidatesForCommittee(shortlist, lockedSet),
        (msc.benchmarks || []).map((b) => ({ label: b.label, ltp: b.ltp, changePct: b.changePct })),
        cachedNews,
        msc.vixRegime
      );
      if (review) {
        cachedMscBrief = review;
        cachedMscBriefError = null;
        if (review.engineStatus === 'gemini_live') {
          geminiCooldownUntil = 0;
        }
      } else {
        cachedMscBriefError = error || 'Gemini AI Committee unavailable for MSC';
        if (isRateLimited) {
          geminiCooldownUntil = Date.now() + 15 * 60 * 1000;
        }
      }
    } catch (err) {
      cachedMscBriefError = err instanceof Error ? err.message : 'MSC AI Committee error';
    }
  })();

  try {
    await mscResearchInFlight;
  } finally {
    mscResearchInFlight = null;
  }
}

async function runIndicesCommitteePipeline(forceMarket = false, manualTrigger = false): Promise<void> {
  if (indicesResearchInFlight) {
    return indicesResearchInFlight;
  }
  if (!manualTrigger && Date.now() < geminiCooldownUntil) {
    return;
  }
  indicesResearchInFlight = (async () => {
    try {
      const idx = await getFreshIndicesAnalysis(forceMarket);
      const shortlist = idx.shortlistCandidates || idx.signals || [];
      const lockedSet = new Set(getLockedSignalsForScope('indices_aplus').map((x) => x.symbol));
      const { review, error, isRateLimited } = await generateDeskCommitteeReview(
        'F&O Desk (Indices & Stocks)',
        'NIFTY 50, SENSEX, BANK NIFTY, FINNIFTY, Sectoral Indices & Flagship NSE F&O Stocks (RELIANCE, TCS, HDFCBANK, ICICIBANK, INFY, SBIN, etc.)',
        mapCandidatesForCommittee(shortlist, lockedSet),
        (idx.benchmarks || []).map((b) => ({ label: b.label, ltp: b.ltp, changePct: b.changePct })),
        cachedNews,
        idx.vixRegime
      );
      if (review) {
        cachedIndicesBrief = review;
        cachedIndicesBriefError = null;
        if (review.engineStatus === 'gemini_live') {
          geminiCooldownUntil = 0;
        }
      } else {
        cachedIndicesBriefError = error || 'Gemini AI Committee unavailable for Indices';
        if (isRateLimited) {
          geminiCooldownUntil = Date.now() + 15 * 60 * 1000;
        }
      }
    } catch (err) {
      cachedIndicesBriefError = err instanceof Error ? err.message : 'Indices AI Committee error';
    }
  })();

  try {
    await indicesResearchInFlight;
  } finally {
    indicesResearchInFlight = null;
  }
}

async function runBackgroundResearchPipeline(forceMarket = false, manualTrigger = false): Promise<void> {
  if (researchInFlight) {
    return researchInFlight;
  }
  if (!manualTrigger && Date.now() < geminiCooldownUntil) {
    return;
  }
  researchInFlight = (async () => {
    try {
      const market = await getFreshMarketAnalysis(forceMarket, true);
      const newsToUse = (market.marketNews && market.marketNews.length > 0) ? market.marketNews : cachedNews;
      const shortlist = market.shortlistCandidates || market.intradaySignals || [];
      const lockedTodaySet = new Set(
        getLockedSignalsForScope('intraday_aplus').map((x) => x.symbol)
      );

      const reviewStartedAt = Date.now();
      const reviewKeys = new Set(shortlist.map(setupReviewKey));
      const { brief, error, isRateLimited } = await generateMorningResearch(
        shortlist.map((s) => ({
          symbol: s.symbol,
          name: s.name,
          sector: s.sector,
          direction: s.direction,
          ltp: s.ltp,
          entryPrice: s.entryPrice,
          targetPrice1: s.targetPrice1,
          targetPrice2: s.targetPrice2,
          stopLoss: s.stopLoss,
          target1Pct: s.target1Pct,
          target2Pct: s.target2Pct,
          dailyAtrPct: s.dailyAtrPct,
          riskRewardRatio: String(s.riskRewardRatio || '1 : 2.1'),
          score: Number(s.score || 0),
          gatesPassed: Number(s.gatesPassed || 0),
          failedGates: (s.qualityGates || [])
            .filter((g) => !g.passed)
            .map((g) => `${g.label} (${g.detail})`),
          rsi14: s.rsi14,
          macdHist: s.macdHist,
          vwap: s.vwap,
          volSurge: s.volSurge,
          mtfAligned: s.mtf?.alignedCount,
          backtestWinRate: s.backtest?.winRatePct,
          pcr: s.optionStructure?.pcr,
          callWall: s.optionStructure?.callWall,
          putWall: s.optionStructure?.putWall,
          sectorStatus: s.sectorStatus,
          sectorRelativeStrength: s.sectorRelativeStrength,
          isLockedToday: lockedTodaySet.has(s.symbol),
        })),
        market.longTermPicks.map((p) => ({
          symbol: p.symbol,
          name: p.name,
          sector: p.sector,
          ltp: p.ltp,
          drawdownFromHighPct: p.drawdownFromHighPct,
        })),
        (market.indices || []).map((idx) => ({
          label: idx.label,
          ltp: idx.ltp,
          changePct: idx.changePct,
        })),
        newsToUse,
        market.vixRegime,
        market.sectorRotation || []
      );

      if (brief) {
        cachedBrief = brief;
        reviewedSetups = reviewKeys;
        reviewedAt = reviewStartedAt;
        cachedBriefError = null;
        geminiCooldownUntil = 0;
        const filtered = buildQualityFilteredMarketView(market);
        market.intradaySignals = filtered.intradaySignals;
      } else {
        cachedBriefError = error || 'Gemini AI Committee unavailable';
        if (isRateLimited) {
          geminiCooldownUntil = Date.now() + 15 * 60 * 1000;
        }
      }

      const store = readStore();
      const approvedCount = brief ? (brief.standAside ? 0 : (brief.approvedSetups || []).length) : shortlist.length;
      store.researchLog.unshift({
        id: `res_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date().toISOString(),
        dataSource: market.dataSource,
        signalCount: approvedCount,
        marketBias: brief ? brief.marketBias : 'TECHNICAL_ONLY',
        note: brief
          ? `AI Committee approved ${approvedCount}/${shortlist.length} shortlisted setups`
          : `Quant Gatekeeper active (${cachedBriefError})`,
      });
      store.researchLog = store.researchLog.slice(0, 25);
      writeStore(store);
    } catch (err) {
      cachedBriefError = err instanceof Error ? err.message : 'Research pipeline error';
    }
  })();

  try {
    await researchInFlight;
  } finally {
    researchInFlight = null;
  }
}

async function evaluateUserAlerts(userId: string, quotes: PythonAnalysisOutput['quotes']) {
  const store = readStore();
  const userAlerts = store.alerts.filter((a) => a.userId === userId);
  if (userAlerts.length === 0) {
    return { alerts: [], newlyTriggered: [] as UserAlertRecord[] };
  }

  const combinedQuotes = [
    ...quotes,
    ...(cachedMsc?.quotes || []),
    ...(cachedIndices?.quotes || []),
  ];

  const evalRes = await runPythonEngine<{
    ok: boolean;
    alertEvaluations: PythonAnalysisOutput['alertEvaluations'];
  }>({
    command: 'evaluate_alerts',
    alerts: userAlerts,
    quotes: combinedQuotes,
  });

  const newlyTriggered: UserAlertRecord[] = [];
  let changed = false;

  for (const ev of evalRes.alertEvaluations || []) {
    const idx = store.alerts.findIndex((a) => a.id === ev.alertId && a.userId === userId);
    if (idx === -1) continue;
    const alert = store.alerts[idx];
    if (ev.triggered && !alert.triggered) {
      alert.triggered = true;
      alert.lastMessage = ev.message;
      alert.lastTriggeredAt = new Date().toISOString();
      newlyTriggered.push({ ...alert });
      changed = true;
    } else if (!ev.triggered && alert.triggered) {
      alert.triggered = false;
      changed = true;
    }
  }

  if (changed) {
    writeStore(store);
  }

  if (newlyTriggered.length > 0) {
    const owner = store.users.find((u) => u.id === userId);
    if (owner) {
      for (const alert of newlyTriggered) {
        void notifyAlertTriggered(alert, owner).catch(() => undefined);
      }
    }
  }

  return {
    alerts: store.alerts.filter((a) => a.userId === userId),
    newlyTriggered,
  };
}

function formatShortTimeIST(isoOrDate?: string | Date | null): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

interface DeskSyncInput {
  category: SignalOutcomeCategory;
  signals: PythonSignalItem[];
  quotes: Array<Record<string, unknown> & { symbol: string; ltp: number; name?: string; sector?: string }>;
  openResolutions?: PythonAnalysisOutput['openResolutions'];
  verifiedHistory?: PythonAnalysisOutput['verifiedHistory'];
}

function syncSignalTrackRecord(market: PythonAnalysisOutput) {
  const desks: DeskSyncInput[] = [
    {
      category: 'INTRADAY',
      signals: market.intradaySignals,
      quotes: market.quotes,
      openResolutions: market.openResolutions,
      verifiedHistory: market.verifiedHistory,
    },
  ];

  if (cachedIndices) {
    const idxFiltered = buildDeskFilteredView(
      'indices_aplus',
      'Indices',
      cachedIndices,
      cachedIndicesBrief,
      Boolean(indicesResearchInFlight)
    );
    desks.push({
      category: 'INDICES',
      signals: idxFiltered.signals,
      quotes: cachedIndices.quotes,
      openResolutions: cachedIndices.openResolutions,
      verifiedHistory: cachedIndices.verifiedHistory,
    });
  }

  if (cachedMsc) {
    const mscFiltered = buildDeskFilteredView(
      'msc_aplus',
      'Commodities',
      cachedMsc,
      cachedMscBrief,
      Boolean(mscResearchInFlight)
    );
    desks.push({
      category: 'COMMODITIES',
      signals: mscFiltered.signals,
      quotes: cachedMsc.quotes,
      openResolutions: cachedMsc.openResolutions,
      verifiedHistory: cachedMsc.verifiedHistory,
    });
  }

  return syncDesksIntoSignalTrackRecord(desks);
}

function syncDesksIntoSignalTrackRecord(desks: DeskSyncInput[]) {
  const store = readStore();
  const dateIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  let changed = false;
  const newlyAddedSignals: Array<{ category: SignalOutcomeCategory; sig: PythonSignalItem }> = [];
  const newlyResolvedOutcomes: SignalOutcomeRecord[] = [];

  const quotesByCategory = new Map<SignalOutcomeCategory, Map<string, { symbol: string; ltp: number; name?: string; sector?: string }>>();
  const globalQuotesBySym = new Map<string, { symbol: string; ltp: number; name?: string; sector?: string }>();
  const combinedResMap = new Map<string, NonNullable<PythonAnalysisOutput['openResolutions']>[number]>();

  for (const desk of desks) {
    const catQuoteMap = new Map<string, { symbol: string; ltp: number; name?: string; sector?: string }>();
    for (const q of desk.quotes || []) {
      catQuoteMap.set(q.symbol, q);
      if (!globalQuotesBySym.has(q.symbol)) {
        globalQuotesBySym.set(q.symbol, q);
      }
    }
    quotesByCategory.set(desk.category, catQuoteMap);

    for (const r of desk.openResolutions || []) {
      combinedResMap.set(r.id, r);
    }

    for (const sig of desk.signals || []) {
      const exists = store.signalHistory.some(
        (h) =>
          h.dateIST === dateIST &&
          h.symbol === sig.symbol &&
          h.direction === sig.direction &&
          (h.category || 'INTRADAY') === desk.category
      );
      if (!exists) {
        const createdIso = sig.generatedAt || new Date().toISOString();
        store.signalHistory.unshift({
          id: `sig_${crypto.randomBytes(4).toString('hex')}`,
          category: desk.category,
          dateIST,
          entryTimeIST: formatShortTimeIST(createdIso),
          hitTimeIST: null,
          symbol: sig.symbol,
          name: sig.name,
          sector: sig.sector,
          direction: sig.direction,
          entryPrice: sig.entryPrice,
          targetPrice1: sig.targetPrice1,
          targetPrice2: sig.targetPrice2,
          stopLoss: sig.stopLoss,
          backtestWinRate: sig.backtest?.winRatePct ?? 55,
          score: sig.score,
          conviction: sig.conviction,
          status: 'OPEN',
          hitLevel: null,
          hitPrice: null,
          gainPct: null,
          returnR: null,
          createdAt: createdIso,
          resolvedAt: null,
          source: 'LIVE',
        });
        newlyAddedSignals.push({ category: desk.category, sig });
        changed = true;
      }
    }
  }

  // Apply historical 15m candle resolutions & backfill metadata for open signals
  for (const item of store.signalHistory) {
    const cat: SignalOutcomeCategory = item.category || 'INTRADAY';
    if (!item.category) {
      item.category = 'INTRADAY';
      changed = true;
    }
    if (!item.source) {
      item.source = 'LIVE';
      changed = true;
    }
    if (!item.entryTimeIST && item.createdAt) {
      item.entryTimeIST = formatShortTimeIST(item.createdAt);
      changed = true;
    }
    const qMeta =
      quotesByCategory.get(cat)?.get(item.symbol) || globalQuotesBySym.get(item.symbol);
    if (!item.name && qMeta?.name) {
      item.name = qMeta.name;
      changed = true;
    }
    if (!item.sector && qMeta?.sector) {
      item.sector = qMeta.sector;
      changed = true;
    }

    const res = combinedResMap.get(item.id);
    if (res && item.status === 'OPEN') {
      item.status = res.status;
      item.hitLevel = res.hitLevel || (res.status === 'TARGET_HIT' ? 'TARGET_1' : 'STOP_LOSS');
      item.hitPrice = res.hitPrice;
      item.gainPct = res.gainPct;
      item.returnR = res.returnR;
      item.resolvedAt = res.resolvedAt;
      item.hitTimeIST = formatShortTimeIST(res.resolvedAt);
      newlyResolvedOutcomes.push({ ...item });
      changed = true;
    }
  }

  // Evaluate open outcomes (and Target 1 -> Target 2 extensions) against live market LTP
  for (const item of store.signalHistory) {
    if (item.status === 'SL_HIT') continue;
    const cat: SignalOutcomeCategory = item.category || 'INTRADAY';
    const q = quotesByCategory.get(cat)?.get(item.symbol) || globalQuotesBySym.get(item.symbol);
    if (!q || q.ltp <= 0) continue;
    const ltp = q.ltp;
    const riskUnit = Math.max(Math.abs(item.entryPrice - item.stopLoss), 0.01);
    const t2 =
      item.targetPrice2 ??
      Number(
        (item.direction === 'BUY'
          ? item.targetPrice1 + Math.abs(item.targetPrice1 - item.entryPrice) * 0.54
          : item.targetPrice1 - Math.abs(item.entryPrice - item.targetPrice1) * 0.54
        ).toFixed(2)
      );

    if (item.direction === 'BUY') {
      if (ltp >= t2 && item.hitLevel !== 'TARGET_2') {
        const nowIso = new Date().toISOString();
        item.status = 'TARGET_HIT';
        item.hitLevel = 'TARGET_2';
        item.hitPrice = ltp;
        item.gainPct = Number((((ltp - item.entryPrice) / item.entryPrice) * 100).toFixed(2));
        item.returnR = Number((Math.abs(ltp - item.entryPrice) / riskUnit).toFixed(2));
        item.resolvedAt = nowIso;
        item.hitTimeIST = formatShortTimeIST(nowIso);
        newlyResolvedOutcomes.push({ ...item });
        changed = true;
      } else if (item.status === 'OPEN' && ltp >= item.targetPrice1) {
        const nowIso = new Date().toISOString();
        item.status = 'TARGET_HIT';
        item.hitLevel = 'TARGET_1';
        item.hitPrice = ltp;
        item.gainPct = Number((((ltp - item.entryPrice) / item.entryPrice) * 100).toFixed(2));
        item.returnR = Number((Math.abs(item.targetPrice1 - item.entryPrice) / riskUnit).toFixed(2));
        item.resolvedAt = nowIso;
        item.hitTimeIST = formatShortTimeIST(nowIso);
        newlyResolvedOutcomes.push({ ...item });
        changed = true;
      } else if (item.status === 'OPEN' && ltp <= item.stopLoss) {
        const nowIso = new Date().toISOString();
        item.status = 'SL_HIT';
        item.hitLevel = 'STOP_LOSS';
        item.hitPrice = ltp;
        item.gainPct = Number((((ltp - item.entryPrice) / item.entryPrice) * 100).toFixed(2));
        item.returnR = -1.0;
        item.resolvedAt = nowIso;
        item.hitTimeIST = formatShortTimeIST(nowIso);
        newlyResolvedOutcomes.push({ ...item });
        changed = true;
      }
    } else {
      if (ltp <= t2 && item.hitLevel !== 'TARGET_2') {
        const nowIso = new Date().toISOString();
        item.status = 'TARGET_HIT';
        item.hitLevel = 'TARGET_2';
        item.hitPrice = ltp;
        item.gainPct = Number((((item.entryPrice - ltp) / item.entryPrice) * 100).toFixed(2));
        item.returnR = Number((Math.abs(item.entryPrice - ltp) / riskUnit).toFixed(2));
        item.resolvedAt = nowIso;
        item.hitTimeIST = formatShortTimeIST(nowIso);
        newlyResolvedOutcomes.push({ ...item });
        changed = true;
      } else if (item.status === 'OPEN' && ltp <= item.targetPrice1) {
        const nowIso = new Date().toISOString();
        item.status = 'TARGET_HIT';
        item.hitLevel = 'TARGET_1';
        item.hitPrice = ltp;
        item.gainPct = Number((((item.entryPrice - ltp) / item.entryPrice) * 100).toFixed(2));
        item.returnR = Number((Math.abs(item.entryPrice - item.targetPrice1) / riskUnit).toFixed(2));
        item.resolvedAt = nowIso;
        item.hitTimeIST = formatShortTimeIST(nowIso);
        newlyResolvedOutcomes.push({ ...item });
        changed = true;
      } else if (item.status === 'OPEN' && ltp >= item.stopLoss) {
        const nowIso = new Date().toISOString();
        item.status = 'SL_HIT';
        item.hitLevel = 'STOP_LOSS';
        item.hitPrice = ltp;
        item.gainPct = Number((((item.entryPrice - ltp) / item.entryPrice) * 100).toFixed(2));
        item.returnR = -1.0;
        item.resolvedAt = nowIso;
        item.hitTimeIST = formatShortTimeIST(nowIso);
        newlyResolvedOutcomes.push({ ...item });
        changed = true;
      }
    }
  }

  store.signalHistory = store.signalHistory.slice(0, 400);
  if (changed) {
    writeStore(store);
  }

  if (newlyAddedSignals.length > 0) {
    for (const { category, sig } of newlyAddedSignals) {
      const briefRef =
        category === 'INDICES'
          ? cachedIndicesBrief
          : category === 'COMMODITIES'
          ? cachedMscBrief
          : cachedBrief;
      const thesis = briefRef?.approvedSetups?.find((x) => x.symbol === sig.symbol)?.thesis;
      void notifyNewRecommendation({
        dateIST,
        category,
        symbol: sig.symbol,
        name: sig.name,
        sector: sig.sector,
        direction: sig.direction,
        entryPrice: sig.entryPrice,
        targetPrice1: sig.targetPrice1,
        targetPrice2: sig.targetPrice2,
        stopLoss: sig.stopLoss,
        riskRewardRatio: sig.riskRewardRatio,
        score: sig.score,
        conviction: sig.conviction,
        aiThesis: thesis,
        signalTimeIST: sig.signalTimeIST,
        unit: typeof sig.unit === 'string' ? sig.unit : undefined,
      }).catch(() => undefined);
    }
  }

  if (newlyResolvedOutcomes.length > 0) {
    for (const outcome of newlyResolvedOutcomes) {
      void notifyRecommendationTriggered(outcome).catch(() => undefined);
    }
  }

  const resolved = store.signalHistory.filter((h) => h.status !== 'OPEN');
  const targetHits = resolved.filter((h) => h.status === 'TARGET_HIT').length;
  const target1Hits = resolved.filter(
    (h) => h.status === 'TARGET_HIT' && (!h.hitLevel || h.hitLevel === 'TARGET_1')
  ).length;
  const target2Hits = resolved.filter(
    (h) => h.status === 'TARGET_HIT' && h.hitLevel === 'TARGET_2'
  ).length;
  const slHits = resolved.filter((h) => h.status === 'SL_HIT').length;
  const buyTargetHits = resolved.filter(
    (h) => h.status === 'TARGET_HIT' && h.direction === 'BUY'
  ).length;
  const sellTargetHits = resolved.filter(
    (h) => h.status === 'TARGET_HIT' && h.direction === 'SELL'
  ).length;
  const netR = Number(
    resolved.reduce((acc, cur) => acc + (cur.returnR ?? 0), 0).toFixed(2)
  );
  const winRatePct =
    resolved.length > 0 ? Number(((targetHits / resolved.length) * 100).toFixed(1)) : null;

  const verifiedHistory = desks
    .flatMap((d) =>
      (d.verifiedHistory || []).map((v) => ({
        ...v,
        category: v.category || d.category,
      }))
    )
    .sort((a, b) => {
      const tsA = Date.parse(a.resolvedAt || a.createdAt || '') || 0;
      const tsB = Date.parse(b.resolvedAt || b.createdAt || '') || 0;
      return tsB - tsA;
    });
  const verifiedTargetHits = verifiedHistory.filter((h) => h.status === 'TARGET_HIT').length;

  return {
    history: store.signalHistory.slice(0, 250),
    verifiedHistory,
    summary: {
      totalTracked: store.signalHistory.length,
      resolvedCount: resolved.length,
      targetHits,
      target1Hits,
      target2Hits,
      slHits,
      winRatePct,
      netR,
      buyTargetHits,
      sellTargetHits,
      verifiedTargetHits,
    },
  };
}

interface PaperMarketLookupItem {
  symbol: string;
  name: string;
  segment: PaperTradeSegment;
  ltp: number;
  signal?: {
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    targetPrice1: number;
    targetPrice2: number;
    stopLoss: number;
    signalTimeIST?: string;
  };
}

async function ensurePaperMarketCaches(): Promise<Map<string, PaperMarketLookupItem>> {
  const tasks: Promise<unknown>[] = [];
  if (!cachedMarket) {
    tasks.push(getFreshMarketAnalysis(false, false).catch(() => null));
  }
  if (!cachedIndices) {
    tasks.push(getFreshIndicesAnalysis(false).catch(() => null));
  }
  if (!cachedMsc) {
    tasks.push(getFreshMscAnalysis(false).catch(() => null));
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }

  const map = new Map<string, PaperMarketLookupItem>();

  if (cachedMarket) {
    const filteredMkt = buildQualityFilteredMarketView(cachedMarket);
    const sigMap = new Map(filteredMkt.intradaySignals.map((s) => [s.symbol, s]));
    for (const q of cachedMarket.quotes) {
      const s = sigMap.get(q.symbol);
      map.set(q.symbol, {
        symbol: q.symbol,
        name: q.name,
        segment: 'STOCK',
        ltp: Number(q.ltp || 0),
        signal: s
          ? {
              direction: s.direction,
              entryPrice: Number(s.entryPrice || q.ltp),
              targetPrice1: Number(s.targetPrice1 || q.ltp),
              targetPrice2: Number(s.targetPrice2 || s.targetPrice1 || q.ltp),
              stopLoss: Number(s.stopLoss || q.ltp),
              signalTimeIST: s.signalTimeIST,
            }
          : undefined,
      });
    }
    for (const s of filteredMkt.intradaySignals) {
      if (!map.has(s.symbol)) {
        map.set(s.symbol, {
          symbol: s.symbol,
          name: s.name,
          segment: 'STOCK',
          ltp: Number(s.ltp || 0),
          signal: {
            direction: s.direction,
            entryPrice: Number(s.entryPrice || s.ltp),
            targetPrice1: Number(s.targetPrice1 || s.ltp),
            targetPrice2: Number(s.targetPrice2 || s.targetPrice1 || s.ltp),
            stopLoss: Number(s.stopLoss || s.ltp),
            signalTimeIST: s.signalTimeIST,
          },
        });
      }
    }
  }

  if (cachedMsc) {
    const filteredMsc = buildDeskFilteredView(
      'msc_aplus',
      'Commodities',
      cachedMsc,
      cachedMscBrief,
      Boolean(mscResearchInFlight)
    );
    const mscSigMap = new Map(filteredMsc.signals.map((s) => [s.symbol, s]));
    for (const q of cachedMsc.quotes) {
      if (map.has(q.symbol) && !mscSigMap.has(q.symbol)) continue;
      const s = mscSigMap.get(q.symbol);
      map.set(q.symbol, {
        symbol: q.symbol,
        name: q.name,
        segment: 'COMMODITY',
        ltp: Number(q.ltp || 0),
        signal: s
          ? {
              direction: s.direction,
              entryPrice: Number(s.entryPrice ?? q.ltp),
              targetPrice1: Number(s.targetPrice1 ?? q.ltp),
              targetPrice2: Number(s.targetPrice2 ?? s.targetPrice1 ?? q.ltp),
              stopLoss: Number(s.stopLoss ?? q.ltp),
              signalTimeIST: s.signalTimeIST,
            }
          : undefined,
      });
    }
  }

  if (cachedIndices) {
    const filteredIdx = buildDeskFilteredView(
      'indices_aplus',
      'Indices',
      cachedIndices,
      cachedIndicesBrief,
      Boolean(indicesResearchInFlight)
    );
    const idxSigMap = new Map(filteredIdx.signals.map((s) => [s.symbol, s]));
    for (const q of cachedIndices.quotes) {
      const s = idxSigMap.get(q.symbol);
      map.set(q.symbol, {
        symbol: q.symbol,
        name: q.name,
        segment: 'INDEX',
        ltp: Number(q.ltp || 0),
        signal: s
          ? {
              direction: s.direction,
              entryPrice: Number(s.entryPrice ?? q.ltp),
              targetPrice1: Number(s.targetPrice1 ?? q.ltp),
              targetPrice2: Number(s.targetPrice2 ?? s.targetPrice1 ?? q.ltp),
              stopLoss: Number(s.stopLoss ?? q.ltp),
              signalTimeIST: s.signalTimeIST,
            }
          : undefined,
      });
    }
    for (const b of cachedIndices.benchmarks || []) {
      const existing = map.get(b.symbol);
      if (existing && b.ltp > 0) {
        existing.ltp = b.ltp;
      }
    }
  }

  // Also ensure 1s SSE Nifty/Sensex/BankNifty updates override with freshest core index LTP
  if (cachedMarket?.indices) {
    for (const b of cachedMarket.indices) {
      const existing = map.get(b.symbol);
      if (existing && b.ltp > 0) {
        existing.ltp = b.ltp;
      }
    }
  }

  return map;
}

const DEFAULT_PAPER_CAPITAL = 1000000; // ₹10,00,000 virtual capital

function resolvePaperTradeLivePrice(
  trade: PaperTradeRecord,
  livePriceMap: Map<string, PaperMarketLookupItem>
): number | null {
  if (
    trade.instrumentType === 'OPTION' &&
    trade.underlyingSymbol &&
    typeof trade.underlyingEntryPrice === 'number' &&
    trade.underlyingEntryPrice > 0
  ) {
    const underlyingLtp = livePriceMap.get(trade.underlyingSymbol)?.ltp;
    if (!underlyingLtp || underlyingLtp <= 0) return null;
    const delta = Math.max(0.05, Math.min(1, Number(trade.optionDelta || 0.5)));
    const spotMove =
      trade.optionType === 'PE'
        ? trade.underlyingEntryPrice - underlyingLtp
        : underlyingLtp - trade.underlyingEntryPrice;
    return Math.max(0.05, Number((trade.entryPrice + spotMove * delta).toFixed(2)));
  }
  const directLtp = livePriceMap.get(trade.symbol)?.ltp;
  if (!directLtp || directLtp <= 0) return null;
  return directLtp;
}

function computeTradePnl(
  direction: 'BUY' | 'SELL',
  entryPrice: number,
  exitOrLtp: number,
  qty: number,
  capitalBase?: number
): { pnl: number; pnlPct: number } {
  const raw =
    direction === 'BUY'
      ? (exitOrLtp - entryPrice) * qty
      : (entryPrice - exitOrLtp) * qty;
  const pnl = Number(raw.toFixed(2));
  const invested = Math.max(capitalBase ?? entryPrice * qty, 0.01);
  const pnlPct = Number(((pnl / invested) * 100).toFixed(2));
  return { pnl, pnlPct };
}

function decoratePaperTrade(
  trade: PaperTradeRecord,
  livePriceMap: Map<string, PaperMarketLookupItem>
) {
  const resolvedLtp = resolvePaperTradeLivePrice(trade, livePriceMap);
  const liveLtp = resolvedLtp || trade.exitPrice || trade.entryPrice;
  const evalPrice = trade.status === 'OPEN' ? liveLtp : trade.exitPrice ?? liveLtp;
  const investedAmount = trade.investedAmount ?? Number((trade.entryPrice * trade.qty).toFixed(2));
  const { pnl, pnlPct } = computeTradePnl(
    trade.direction,
    trade.entryPrice,
    evalPrice,
    trade.qty,
    investedAmount
  );
  const exitValue =
    trade.status === 'OPEN'
      ? null
      : trade.exitValue ??
        Number(
          (trade.instrumentType === 'FUTURES'
            ? investedAmount + pnl
            : (trade.exitPrice ?? evalPrice) * trade.qty
          ).toFixed(2)
        );
  const currentValue = Number(
    (trade.instrumentType === 'FUTURES'
      ? investedAmount + pnl
      : evalPrice * trade.qty
    ).toFixed(2)
  );

  return {
    ...trade,
    investedAmount,
    exitValue,
    livePrice: Number(liveLtp.toFixed(2)),
    unrealizedPnl: trade.status === 'OPEN' ? pnl : 0,
    unrealizedPnlPct: trade.status === 'OPEN' ? pnlPct : 0,
    investedValue: investedAmount,
    currentValue,
  };
}

function buildPaperPortfolioForUser(
  userId: string,
  livePriceMap: Map<string, PaperMarketLookupItem>
) {
  const store = readStore();
  let changed = false;

  let account = store.paperAccounts.find((a) => a.userId === userId);
  if (!account) {
    account = {
      userId,
      startingCapital: DEFAULT_PAPER_CAPITAL,
      updatedAt: new Date().toISOString(),
    };
    store.paperAccounts.push(account);
    changed = true;
  }

  const autoResolved: ReturnType<typeof decoratePaperTrade>[] = [];

  for (const trade of store.paperTrades) {
    if (trade.userId !== userId || trade.status !== 'OPEN') continue;
    const ltp = resolvePaperTradeLivePrice(trade, livePriceMap);
    if (!ltp || ltp <= 0) continue;

    const wasTargetCrossedAtOpen =
      trade.direction === 'BUY'
        ? trade.openedLtp >= trade.targetPrice
        : trade.openedLtp <= trade.targetPrice;
    const wasSlCrossedAtOpen =
      trade.direction === 'BUY'
        ? trade.openedLtp <= trade.stopLoss
        : trade.openedLtp >= trade.stopLoss;
    const priceMovedSinceOpen = Math.abs(ltp - trade.openedLtp) > 0.0001;

    if ((!wasTargetCrossedAtOpen && !wasSlCrossedAtOpen) || priceMovedSinceOpen) {
      const targetHit =
        trade.direction === 'BUY' ? ltp >= trade.targetPrice : ltp <= trade.targetPrice;
      const slHit =
        trade.direction === 'BUY' ? ltp <= trade.stopLoss : ltp >= trade.stopLoss;

      if (targetHit || slHit) {
        const nowIso = new Date().toISOString();
        const investedAmount =
          trade.investedAmount ?? Number((trade.entryPrice * trade.qty).toFixed(2));
        const { pnl, pnlPct } = computeTradePnl(
          trade.direction,
          trade.entryPrice,
          ltp,
          trade.qty,
          investedAmount
        );
        const exitPrice = Number(ltp.toFixed(2));
        trade.status = targetHit ? 'TARGET_HIT' : 'SL_HIT';
        trade.exitPrice = exitPrice;
        trade.investedAmount = investedAmount;
        trade.exitValue = Number(
          (trade.instrumentType === 'FUTURES'
            ? investedAmount + pnl
            : exitPrice * trade.qty
          ).toFixed(2)
        );
        trade.realizedPnl = pnl;
        trade.realizedPnlPct = pnlPct;
        trade.closedAt = nowIso;
        trade.closedAtIST = formatShortTimeIST(nowIso);
        changed = true;
        autoResolved.push(decoratePaperTrade(trade, livePriceMap));
      }
    }
  }

  if (changed) {
    writeStore(store);
  }

  const userTrades = store.paperTrades.filter((t) => t.userId === userId);
  const openTrades = userTrades
    .filter((t) => t.status === 'OPEN')
    .map((t) => decoratePaperTrade(t, livePriceMap));
  const closedTrades = userTrades
    .filter((t) => t.status !== 'OPEN')
    .map((t) => decoratePaperTrade(t, livePriceMap));

  // Active-session trades compute live margin & session equity; archived trades stay in Saved History
  const sessionClosedTrades = closedTrades.filter((t) => !t.archivedSession);

  const usedMargin = Number(
    openTrades.reduce((acc, t) => acc + t.investedAmount, 0).toFixed(2)
  );
  const realizedPnl = Number(
    sessionClosedTrades.reduce((acc, t) => acc + (t.realizedPnl ?? 0), 0).toFixed(2)
  );
  const unrealizedPnl = Number(
    openTrades.reduce((acc, t) => acc + t.unrealizedPnl, 0).toFixed(2)
  );
  const availableBalance = Number(
    (account.startingCapital + realizedPnl - usedMargin).toFixed(2)
  );
  const totalEquity = Number(
    (account.startingCapital + realizedPnl + unrealizedPnl).toFixed(2)
  );
  const wins = sessionClosedTrades.filter((t) => (t.realizedPnl ?? 0) > 0).length;
  const losses = sessionClosedTrades.filter((t) => (t.realizedPnl ?? 0) <= 0).length;
  const winRatePct =
    sessionClosedTrades.length > 0
      ? Number(((wins / sessionClosedTrades.length) * 100).toFixed(1))
      : null;

  const allTimeInvested = Number(
    closedTrades.reduce((acc, t) => acc + t.investedAmount, 0).toFixed(2)
  );
  const allTimePnl = Number(
    closedTrades.reduce((acc, t) => acc + (t.realizedPnl ?? 0), 0).toFixed(2)
  );
  const allTimeWins = closedTrades.filter((t) => (t.realizedPnl ?? 0) > 0).length;
  const allTimeLosses = closedTrades.filter((t) => (t.realizedPnl ?? 0) <= 0).length;
  const allTimeWinRate =
    closedTrades.length > 0
      ? Number(((allTimeWins / closedTrades.length) * 100).toFixed(1))
      : null;

  return {
    account: {
      startingCapital: account.startingCapital,
      availableBalance,
      usedMargin,
      realizedPnl,
      unrealizedPnl,
      totalEquity,
      openCount: openTrades.length,
      closedCount: sessionClosedTrades.length,
      wins,
      losses,
      winRatePct,
    },
    historySummary: {
      totalClosedTrades: closedTrades.length,
      totalInvestedAmount: allTimeInvested,
      cumulativeRealizedPnl: allTimePnl,
      wins: allTimeWins,
      losses: allTimeLosses,
      winRatePct: allTimeWinRate,
    },
    openTrades,
    closedTrades,
    autoResolved,
    updatedAt: new Date().toISOString(),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Auth routes
  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }
    const store = readStore();
    const user = store.users.find((u) => u.email.toLowerCase() === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: 'Account is suspended. Contact an administrator.' });
      return;
    }
    const token = createAuthToken(user);
    setSessionCookie(req, res, token);
    res.json({ token, user: sanitizeUser(user) });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const token = createAuthToken(req.authUser!);
    setSessionCookie(req, res, token);
    res.json({ token, user: sanitizeUser(req.authUser!) });
  });

  app.patch('/api/auth/preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const store = readStore();
    const idx = store.users.findIndex((u) => u.id === req.authUser!.id);
    if (idx === -1) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    let updated = false;
    if (typeof req.body?.pushEnabled === 'boolean') {
      store.users[idx].pushEnabled = req.body.pushEnabled;
      updated = true;
    }
    if (typeof req.body?.emailEnabled === 'boolean') {
      store.users[idx].emailEnabled = req.body.emailEnabled;
      updated = true;
    }
    if (updated) {
      writeStore(store);
    }
    res.json({ user: sanitizeUser(store.users[idx]) });
  });

  // Market & Signal Dashboard routes
  app.get('/api/market/nifty500-watch', requireAuth, (_req, res) => {
    res.json(nifty500Worker.snapshot());
  });

  app.get('/api/market/dashboard', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      // Serve the Stocks dashboard immediately without blocking on Indices, Commodities, or Gemini AI.
      const market = await getFreshMarketAnalysis(false, cachedNews.length === 0);
      if (!cachedIndices && !indicesInFlight) {
        void getFreshIndicesAnalysis(false).catch(() => undefined);
      }
      if (!cachedMsc && !mscInFlight) {
        void getFreshMscAnalysis(false).catch(() => undefined);
      }
      if ((!cachedBrief || !reviewIsFresh()) && !researchInFlight && Date.now() >= geminiCooldownUntil) {
        void runBackgroundResearchPipeline(false, false);
      }
      const filtered = buildQualityFilteredMarketView(market);
      const { alerts, newlyTriggered } = await evaluateUserAlerts(req.authUser!.id, market.quotes);
      const signalTrackRecord = syncSignalTrackRecord({
        ...market,
        intradaySignals: filtered.intradaySignals,
      });

      res.json({
        generatedAt: market.generatedAt,
        dataSource: market.dataSource,
        marketClosed: !getIndianMarketSessionStatus().isOpen,
        vixRegime: market.vixRegime,
        sectorRotation: market.sectorRotation || [],
        signalTrackRecord,
        indices: market.indices || [],
        marketNews: cachedNews,
        quotes: market.quotes,
        intradaySignals: filtered.intradaySignals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        longTermPicks: market.longTermPicks,
        morningBrief: cachedBrief,
        briefError: cachedBriefError,
        researchRunning: Boolean(researchInFlight),
        alerts,
        newlyTriggered,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load market dashboard' });
    }
  });

  app.get('/api/market/ticks', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const market = await getFreshMarketAnalysis(false, false);
      const filtered = buildQualityFilteredMarketView(market);
      const { alerts, newlyTriggered } = await evaluateUserAlerts(req.authUser!.id, market.quotes);
      const signalTrackRecord = syncSignalTrackRecord({
        ...market,
        intradaySignals: filtered.intradaySignals,
      });
      res.json({
        generatedAt: market.generatedAt,
        dataSource: market.dataSource,
        marketClosed: !getIndianMarketSessionStatus().isOpen,
        vixRegime: market.vixRegime,
        sectorRotation: market.sectorRotation || [],
        signalTrackRecord,
        indices: market.indices || [],
        marketNews: cachedNews,
        quotes: market.quotes,
        intradaySignals: filtered.intradaySignals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        morningBrief: cachedBrief,
        briefError: cachedBriefError,
        researchRunning: Boolean(researchInFlight),
        alerts,
        newlyTriggered,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Tick update failed' });
    }
  });

  // 1-second Server-Sent Events live stream for Nifty 50, Sensex, Bank Nifty & top tickers
  app.get('/api/market/stream', requireAuth, (req: AuthenticatedRequest, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const session = getIndianMarketSessionStatus();
    sseClients.add(res);
    ensureLiveTickerLoop();

    if (cachedMarket) {
      const initPayload = {
        generatedAt: cachedMarket.generatedAt,
        dataSource: cachedMarket.dataSource,
        marketClosed: !session.isOpen,
        marketSession: session,
        indices: cachedMarket.indices || [],
        quoteTicks: cachedMarket.quotes.map((q) => ({
          symbol: q.symbol,
          ltp: q.ltp,
          prevClose: Number((q as Record<string, unknown>).prevClose ?? q.ltp),
          change: Number((q as Record<string, unknown>).change ?? 0),
          changePct: Number((q as Record<string, unknown>).changePct ?? 0),
          high: Number((q as Record<string, unknown>).high ?? q.ltp),
          low: Number((q as Record<string, unknown>).low ?? q.ltp),
          volume: Number((q as Record<string, unknown>).volume ?? 0),
        })),
      };
      res.write(`event: tick\ndata: ${JSON.stringify(initPayload)}\n\n`);
      if (!session.isOpen) {
        lastClosedStreamBroadcastKey = session.lastCloseKey;
      }
    } else {
      void pumpLiveTickers();
    }

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.post('/api/market/refresh-research', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await runBackgroundResearchPipeline(true, true);
      const market = await getFreshMarketAnalysis(false, false);
      const filtered = buildQualityFilteredMarketView(market);
      const { alerts, newlyTriggered } = await evaluateUserAlerts(req.authUser!.id, market.quotes);
      const signalTrackRecord = syncSignalTrackRecord({
        ...market,
        intradaySignals: filtered.intradaySignals,
      });
      res.json({
        generatedAt: market.generatedAt,
        dataSource: market.dataSource,
        vixRegime: market.vixRegime,
        sectorRotation: market.sectorRotation || [],
        signalTrackRecord,
        indices: market.indices || [],
        marketNews: cachedNews,
        quotes: market.quotes,
        intradaySignals: filtered.intradaySignals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        longTermPicks: market.longTermPicks,
        morningBrief: cachedBrief,
        briefError: cachedBriefError,
        researchRunning: Boolean(researchInFlight),
        alerts,
        newlyTriggered,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to refresh research' });
    }
  });

  app.post('/api/market/refresh-opportunities', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await runBackgroundResearchPipeline(true, true);
      const market = await getFreshMarketAnalysis(false, false);
      const filtered = buildQualityFilteredMarketView(market);
      const { alerts, newlyTriggered } = await evaluateUserAlerts(req.authUser!.id, market.quotes);
      const signalTrackRecord = syncSignalTrackRecord({
        ...market,
        intradaySignals: filtered.intradaySignals,
      });
      res.json({
        generatedAt: market.generatedAt,
        dataSource: market.dataSource,
        vixRegime: market.vixRegime,
        sectorRotation: market.sectorRotation || [],
        signalTrackRecord,
        indices: market.indices || [],
        marketNews: cachedNews,
        quotes: market.quotes,
        intradaySignals: filtered.intradaySignals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        longTermPicks: market.longTermPicks,
        morningBrief: cachedBrief,
        briefError: cachedBriefError,
        researchRunning: Boolean(researchInFlight),
        alerts,
        newlyTriggered,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to refresh intraday opportunities',
      });
    }
  });

  // Commodities (MCX Commodities, MSCI India & Mid-Small Cap) Dashboard Routes
  app.get('/api/market/msc', requireAuth, async (_req, res) => {
    try {
      const msc = await getFreshMscAnalysis(false);
      if (!cachedMscBrief && !mscResearchInFlight && Date.now() >= geminiCooldownUntil) {
        void runMscCommitteePipeline(false, false);
      }
      const filtered = buildDeskFilteredView(
        'msc_aplus',
        'Commodities',
        msc,
        cachedMscBrief,
        Boolean(mscResearchInFlight)
      );
      syncDesksIntoSignalTrackRecord([
        {
          category: 'COMMODITIES',
          signals: filtered.signals,
          quotes: msc.quotes,
          openResolutions: msc.openResolutions,
          verifiedHistory: msc.verifiedHistory,
        },
      ]);
      res.json({
        generatedAt: msc.generatedAt,
        dataSource: msc.dataSource,
        vixRegime: msc.vixRegime,
        benchmarks: msc.benchmarks || [],
        quotes: msc.quotes || [],
        signals: filtered.signals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        briefError: cachedMscBriefError,
        researchRunning: Boolean(mscResearchInFlight),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load Commodities market data',
      });
    }
  });

  app.post('/api/market/msc/refresh', requireAuth, async (_req, res) => {
    try {
      await runMscCommitteePipeline(true, true);
      const msc = await getFreshMscAnalysis(false);
      const filtered = buildDeskFilteredView(
        'msc_aplus',
        'Commodities',
        msc,
        cachedMscBrief,
        Boolean(mscResearchInFlight)
      );
      syncDesksIntoSignalTrackRecord([
        {
          category: 'COMMODITIES',
          signals: filtered.signals,
          quotes: msc.quotes,
          openResolutions: msc.openResolutions,
          verifiedHistory: msc.verifiedHistory,
        },
      ]);
      res.json({
        generatedAt: msc.generatedAt,
        dataSource: msc.dataSource,
        vixRegime: msc.vixRegime,
        benchmarks: msc.benchmarks || [],
        quotes: msc.quotes || [],
        signals: filtered.signals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        briefError: cachedMscBriefError,
        researchRunning: Boolean(mscResearchInFlight),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to refresh Commodities opportunities',
      });
    }
  });

  app.get('/api/market/msc/ticks', requireAuth, async (_req, res) => {
    try {
      const session = getIndianMarketSessionStatus();
      if (!session.isOpen && !session.mcxOpen && cachedMsc && cachedMscSessionKey === session.lastCloseKey) {
        const filteredFrozen = buildDeskFilteredView(
          'msc_aplus',
          'Commodities',
          cachedMsc,
          cachedMscBrief,
          Boolean(mscResearchInFlight)
        );
        res.json({
          generatedAt: cachedMsc.generatedAt,
          dataSource: cachedMsc.dataSource,
          marketClosed: true,
          mcxOpen: false,
          benchmarks: cachedMsc.benchmarks || [],
          quoteTicks: cachedMsc.quotes.map((q) => ({
            symbol: q.symbol,
            ltp: q.ltp,
            prevClose: Number((q as Record<string, unknown>).prevClose ?? q.ltp),
            change: q.change,
            changePct: q.changePct,
            high: q.high,
            low: q.low,
            volume: q.volume,
          })),
          signals: filteredFrozen.signals,
          rejectedSetups: filteredFrozen.rejectedSetups,
          committeeSummary: filteredFrozen.committeeSummary,
          briefError: cachedMscBriefError,
          researchRunning: Boolean(mscResearchInFlight),
        });
        return;
      }

      const tickRes = await runPythonEngine<{
        ok: boolean;
        marketOpen?: boolean;
        mcxOpen?: boolean;
        generatedAt: string;
        dataSource: string;
        benchmarks: Array<IndexQuoteOutput & { unit?: string }>;
        quoteTicks: Array<{
          symbol: string;
          ltp: number;
          prevClose: number;
          change: number;
          changePct: number;
          high: number;
          low: number;
          volume: number;
        }>;
      }>({ command: 'fetch_msc_live_ticks' }, 6000);

      if (tickRes.ok && cachedMsc) {
        if (tickRes.benchmarks?.length) {
          cachedMsc.benchmarks = mergeIndicesWithSparkline(
            cachedMsc.benchmarks || [],
            tickRes.benchmarks
          );
        }
        if (session.mcxOpen) {
          const tickMap = new Map((tickRes.quoteTicks || []).map((t) => [t.symbol, t]));
          for (const q of cachedMsc.quotes) {
            const t = tickMap.get(q.symbol);
            if (t) {
              q.ltp = t.ltp;
              q.change = t.change;
              q.changePct = t.changePct;
              q.high = t.high;
              q.low = t.low;
              if (t.volume > 0) q.volume = t.volume;
            }
          }
          for (const sig of cachedMsc.shortlistCandidates || cachedMsc.signals || []) {
            const t = tickMap.get(sig.symbol);
            if (t) {
              sig.ltp = t.ltp;
            }
          }
        }
        cachedMsc.generatedAt = tickRes.generatedAt;
        if (tickRes.dataSource) cachedMsc.dataSource = tickRes.dataSource;
        cachedMscSessionKey = session.lastCloseKey;
      }

      const filtered = cachedMsc
        ? buildDeskFilteredView(
            'msc_aplus',
            'Commodities',
            cachedMsc,
            cachedMscBrief,
            Boolean(mscResearchInFlight)
          )
        : null;

      res.json({
        generatedAt: tickRes.generatedAt,
        dataSource: tickRes.dataSource,
        marketClosed: !session.isOpen,
        mcxOpen: session.mcxOpen,
        benchmarks: cachedMsc?.benchmarks || tickRes.benchmarks || [],
        quoteTicks: tickRes.quoteTicks || [],
        signals: filtered?.signals,
        rejectedSetups: filtered?.rejectedSetups,
        committeeSummary: filtered?.committeeSummary,
        briefError: cachedMscBriefError,
        researchRunning: Boolean(mscResearchInFlight),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Commodities tick update failed',
      });
    }
  });

  // Indices (NIFTY 50, SENSEX, BANK NIFTY + F&O / Sectoral Indices) Dashboard Routes
  app.get('/api/market/indices', requireAuth, async (_req, res) => {
    try {
      const idx = await getFreshIndicesAnalysis(false);
      if (!cachedIndicesBrief && !indicesResearchInFlight && Date.now() >= geminiCooldownUntil) {
        void runIndicesCommitteePipeline(false, false);
      }
      const filtered = buildDeskFilteredView(
        'indices_aplus',
        'Indices',
        idx,
        cachedIndicesBrief,
        Boolean(indicesResearchInFlight)
      );
      syncDesksIntoSignalTrackRecord([
        {
          category: 'INDICES',
          signals: filtered.signals,
          quotes: idx.quotes,
          openResolutions: idx.openResolutions,
          verifiedHistory: idx.verifiedHistory,
        },
      ]);
      res.json({
        generatedAt: idx.generatedAt,
        dataSource: idx.dataSource,
        vixRegime: idx.vixRegime,
        benchmarks: idx.benchmarks || [],
        quotes: idx.quotes || [],
        signals: filtered.signals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        briefError: cachedIndicesBriefError,
        researchRunning: Boolean(indicesResearchInFlight),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load Indices market data',
      });
    }
  });

  app.post('/api/market/indices/refresh', requireAuth, async (_req, res) => {
    try {
      await runIndicesCommitteePipeline(true, true);
      const idx = await getFreshIndicesAnalysis(false);
      const filtered = buildDeskFilteredView(
        'indices_aplus',
        'Indices',
        idx,
        cachedIndicesBrief,
        Boolean(indicesResearchInFlight)
      );
      syncDesksIntoSignalTrackRecord([
        {
          category: 'INDICES',
          signals: filtered.signals,
          quotes: idx.quotes,
          openResolutions: idx.openResolutions,
          verifiedHistory: idx.verifiedHistory,
        },
      ]);
      res.json({
        generatedAt: idx.generatedAt,
        dataSource: idx.dataSource,
        vixRegime: idx.vixRegime,
        benchmarks: idx.benchmarks || [],
        quotes: idx.quotes || [],
        signals: filtered.signals,
        rejectedSetups: filtered.rejectedSetups,
        committeeSummary: filtered.committeeSummary,
        briefError: cachedIndicesBriefError,
        researchRunning: Boolean(indicesResearchInFlight),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to refresh Indices opportunities',
      });
    }
  });

  app.get('/api/market/indices/ticks', requireAuth, async (_req, res) => {
    try {
      const session = getIndianMarketSessionStatus();
      if (!session.isOpen && cachedIndices && cachedIndicesSessionKey === session.lastCloseKey) {
        const filteredFrozen = buildDeskFilteredView(
          'indices_aplus',
          'Indices',
          cachedIndices,
          cachedIndicesBrief,
          Boolean(indicesResearchInFlight)
        );
        res.json({
          generatedAt: cachedIndices.generatedAt,
          dataSource: cachedIndices.dataSource,
          marketClosed: true,
          benchmarks: cachedIndices.benchmarks || [],
          quoteTicks: cachedIndices.quotes.map((q) => ({
            symbol: q.symbol,
            ltp: q.ltp,
            prevClose: Number((q as Record<string, unknown>).prevClose ?? q.ltp),
            change: q.change,
            changePct: q.changePct,
            high: q.high,
            low: q.low,
            volume: q.volume,
          })),
          signals: filteredFrozen.signals,
          rejectedSetups: filteredFrozen.rejectedSetups,
          committeeSummary: filteredFrozen.committeeSummary,
          briefError: cachedIndicesBriefError,
          researchRunning: Boolean(indicesResearchInFlight),
        });
        return;
      }

      const store = readStore();
      const tickRes = await runPythonEngine<{
        ok: boolean;
        generatedAt: string;
        dataSource: string;
        benchmarks: IndexQuoteOutput[];
        quoteTicks: Array<{
          symbol: string;
          ltp: number;
          prevClose: number;
          change: number;
          changePct: number;
          high: number;
          low: number;
          volume: number;
        }>;
      }>(
        {
          command: 'fetch_indices_live_ticks',
          brokers: store.brokers,
        },
        6000
      );

      if (tickRes.ok && cachedIndices) {
        if (tickRes.benchmarks?.length) {
          cachedIndices.benchmarks = mergeIndicesWithSparkline(
            cachedIndices.benchmarks || [],
            tickRes.benchmarks
          );
        }
        const tickMap = new Map((tickRes.quoteTicks || []).map((t) => [t.symbol, t]));
        for (const q of cachedIndices.quotes) {
          const t = tickMap.get(q.symbol);
          if (t) {
            q.ltp = t.ltp;
            q.change = t.change;
            q.changePct = t.changePct;
            q.high = t.high;
            q.low = t.low;
            if (t.volume > 0) q.volume = t.volume;
          }
        }
        for (const sig of cachedIndices.shortlistCandidates || cachedIndices.signals || []) {
          const t = tickMap.get(sig.symbol);
          if (t) {
            sig.ltp = t.ltp;
          }
        }
        cachedIndices.generatedAt = tickRes.generatedAt;
        if (tickRes.dataSource) cachedIndices.dataSource = tickRes.dataSource;
        cachedIndicesSessionKey = session.lastCloseKey;
      }

      const filtered = cachedIndices
        ? buildDeskFilteredView(
            'indices_aplus',
            'Indices',
            cachedIndices,
            cachedIndicesBrief,
            Boolean(indicesResearchInFlight)
          )
        : null;

      res.json({
        generatedAt: tickRes.generatedAt,
        dataSource: tickRes.dataSource,
        marketClosed: !session.isOpen,
        benchmarks: cachedIndices?.benchmarks || tickRes.benchmarks || [],
        quoteTicks: tickRes.quoteTicks || [],
        signals: filtered?.signals,
        rejectedSetups: filtered?.rejectedSetups,
        committeeSummary: filtered?.committeeSummary,
        briefError: cachedIndicesBriefError,
        researchRunning: Boolean(indicesResearchInFlight),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Indices tick update failed',
      });
    }
  });

  // Live Instrument Search & Detail Lookup (Stocks, F&O, Commodities)
  app.get('/api/market/search', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const rawScope = String(req.query.scope || 'stocks').toLowerCase();
      const scope =
        rawScope === 'fno' || rawScope === 'commodities' ? rawScope : 'stocks';
      if (!q) {
        res.json({ results: [] });
        return;
      }
      const searchRes = await runPythonEngine<{
        ok: boolean;
        results?: Array<{
          symbol: string;
          name: string;
          exchange: string;
          sector: string;
          yahooTicker: string;
          segment: string;
          currency: string;
          unit: string;
          inWatchlist: boolean;
        }>;
      }>(
        {
          command: 'search_instruments',
          query: q,
          scope,
        },
        10000
      );
      const quoteLookup = new Map<string, { ltp: number; changePct: number }>();
      for (const item of cachedMarket?.quotes || []) {
        quoteLookup.set(String(item.symbol), {
          ltp: Number(item.ltp ?? 0),
          changePct: Number(item.changePct ?? 0),
        });
      }
      if (scope === 'fno') {
        for (const item of cachedIndices?.quotes || []) {
          quoteLookup.set(String(item.symbol), {
            ltp: Number(item.ltp ?? 0),
            changePct: Number(item.changePct ?? 0),
          });
        }
      } else if (scope === 'commodities') {
        for (const item of cachedMsc?.quotes || []) {
          quoteLookup.set(String(item.symbol), {
            ltp: Number(item.ltp ?? 0),
            changePct: Number(item.changePct ?? 0),
          });
        }
      }
      const results = (searchRes.results || []).map((r) => {
        const hit = quoteLookup.get(r.symbol);
        return hit ? { ...r, ltp: hit.ltp, changePct: hit.changePct } : r;
      });
      res.json({ results });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Instrument search failed',
      });
    }
  });

  app.get('/api/market/quote-detail', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const symbol = String(req.query.symbol || '').trim().toUpperCase();
      const yahooTicker = String(req.query.ticker || '').trim();
      const name = String(req.query.name || '').trim();
      const rawScope = String(req.query.scope || 'stocks').toLowerCase();
      const scope =
        rawScope === 'fno' || rawScope === 'commodities' ? rawScope : 'stocks';
      if (!symbol && !yahooTicker) {
        res.status(400).json({ error: 'Symbol or ticker is required.' });
        return;
      }
      const detail = await runPythonEngine<Record<string, unknown>>(
        {
          command: 'fetch_instrument_detail',
          symbol,
          yahooTicker,
          name,
          scope,
        },
        20000
      );
      if (!detail || detail.ok === false) {
        res.status(404).json({
          error: String(detail?.error || 'Could not load instrument details.'),
        });
        return;
      }
      res.json(detail);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load instrument details',
      });
    }
  });


  // User Custom Alerts CRUD
  app.get('/api/alerts', requireAuth, (req: AuthenticatedRequest, res) => {
    const store = readStore();
    res.json({
      alerts: store.alerts.filter((a) => a.userId === req.authUser!.id),
    });
  });

  app.post('/api/alerts', requireAuth, (req: AuthenticatedRequest, res) => {
    const symbol = String(req.body?.symbol || '').trim().toUpperCase();
    const side = req.body?.side === 'SELL' ? 'SELL' : 'BUY';
    const condition = String(req.body?.condition || '');
    const threshold = Number(req.body?.threshold ?? 0);

    if (!symbol || !VALID_ALERT_CONDITIONS.has(condition)) {
      res.status(400).json({ error: 'Valid stock symbol and indicator condition are required' });
      return;
    }
    if (Number.isNaN(threshold)) {
      res.status(400).json({ error: 'Threshold must be a valid number' });
      return;
    }

    const companyName = String(req.body?.companyName || symbol).slice(0, 80);
    const store = readStore();
    const newAlert: UserAlertRecord = {
      id: `alt_${crypto.randomBytes(5).toString('hex')}`,
      userId: req.authUser!.id,
      symbol,
      companyName,
      side,
      condition: condition as UserAlertRecord['condition'],
      threshold,
      active: true,
      triggered: false,
      lastMessage: `Watching ${symbol} (${condition.replace('_', ' ')})`,
      lastTriggeredAt: null,
      createdAt: new Date().toISOString(),
    };

    store.alerts.unshift(newAlert);
    writeStore(store);
    res.status(201).json({ alert: newAlert });
  });

  app.patch('/api/alerts/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const store = readStore();
    const idx = store.alerts.findIndex(
      (a) => a.id === req.params.id && a.userId === req.authUser!.id
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Alert not found' });
      return;
    }
    if (typeof req.body?.active === 'boolean') {
      store.alerts[idx].active = req.body.active;
      if (!req.body.active) {
        store.alerts[idx].triggered = false;
      }
    }
    writeStore(store);
    res.json({ alert: store.alerts[idx] });
  });

  app.delete('/api/alerts/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const store = readStore();
    const before = store.alerts.length;
    store.alerts = store.alerts.filter(
      (a) => !(a.id === req.params.id && a.userId === req.authUser!.id)
    );
    if (store.alerts.length === before) {
      res.status(404).json({ error: 'Alert not found' });
      return;
    }
    writeStore(store);
    res.json({ ok: true });
  });

  // Paper Trading Routes (user-scoped, server-authoritative market pricing)
  app.get('/api/paper-trading', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const livePriceMap = await ensurePaperMarketCaches();
      const portfolio = buildPaperPortfolioForUser(req.authUser!.id, livePriceMap);
      res.json(portfolio);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load paper trading portfolio',
      });
    }
  });

  app.post('/api/paper-trading/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const symbol = String(req.body?.symbol || '').trim().toUpperCase();
      const direction = req.body?.direction === 'SELL' ? 'SELL' : 'BUY';
      const qtyRaw = Number(req.body?.qty ?? 0);
      const investAmountRaw = Number(req.body?.investAmount ?? 0);
      const entryMode: PaperEntryMode =
        req.body?.entryMode === 'SIGNAL_ENTRY' ? 'SIGNAL_ENTRY' : 'LIVE';
      const targetMode: PaperTargetMode =
        req.body?.targetMode === 'TARGET_2'
          ? 'TARGET_2'
          : req.body?.targetMode === 'CUSTOM'
          ? 'CUSTOM'
          : 'TARGET_1';

      if (!symbol) {
        res.status(400).json({ error: 'Select a valid stock, index, or commodity symbol' });
        return;
      }

      const instrumentType: 'EQUITY' | 'FUTURES' | 'OPTION' =
        req.body?.instrumentType === 'OPTION'
          ? 'OPTION'
          : req.body?.instrumentType === 'FUTURES'
          ? 'FUTURES'
          : 'EQUITY';
      const underlyingSymbol =
        typeof req.body?.underlyingSymbol === 'string' && req.body.underlyingSymbol.trim()
          ? req.body.underlyingSymbol.trim().toUpperCase()
          : symbol;
      const optionType: 'CE' | 'PE' | undefined =
        instrumentType === 'OPTION'
          ? req.body?.optionType === 'PE'
            ? 'PE'
            : 'CE'
          : undefined;
      const optionStrike =
        instrumentType === 'OPTION' && Number(req.body?.optionStrike) > 0
          ? Number(req.body.optionStrike)
          : undefined;
      const optionDelta =
        instrumentType === 'OPTION'
          ? Math.max(0.05, Math.min(1, Number(req.body?.optionDelta) || 0.5))
          : undefined;
      const marginPct =
        instrumentType === 'FUTURES'
          ? Math.max(5, Math.min(100, Number(req.body?.marginPct) || 15))
          : undefined;

      const lookupSymbol = instrumentType === 'OPTION' ? underlyingSymbol : symbol;
      const livePriceMap = await ensurePaperMarketCaches();
      const instrument = livePriceMap.get(lookupSymbol);
      if (!instrument || instrument.ltp <= 0) {
        res.status(404).json({ error: `Live market quote unavailable for ${lookupSymbol}` });
        return;
      }

      // Evaluate any existing open positions before checking available margin
      const preCheck = buildPaperPortfolioForUser(req.authUser!.id, livePriceMap);
      const signalRef = instrument.signal;

      const entryPrice =
        instrumentType === 'OPTION' && Number(req.body?.entryPrice) > 0
          ? Number(Number(req.body.entryPrice).toFixed(2))
          : entryMode === 'SIGNAL_ENTRY' && Number(req.body?.entryPrice) > 0
          ? Number(Number(req.body.entryPrice).toFixed(2))
          : entryMode === 'SIGNAL_ENTRY' && signalRef && signalRef.entryPrice > 0
          ? Number(signalRef.entryPrice.toFixed(2))
          : Number(instrument.ltp.toFixed(2));

      const effectiveDirection: 'BUY' | 'SELL' =
        instrumentType === 'OPTION' ? 'BUY' : direction;

      const qty =
        Number.isFinite(qtyRaw) && qtyRaw >= 1
          ? Math.floor(qtyRaw)
          : Number.isFinite(investAmountRaw) && investAmountRaw > 0
          ? Math.max(1, Math.floor(investAmountRaw / Math.max(entryPrice, 0.01)))
          : 0;

      if (qty < 1 || qty > 100000) {
        res.status(400).json({ error: 'Quantity must be a whole number between 1 and 1,00,000' });
        return;
      }

      const defaultT1 =
        Number(req.body?.targetPrice1) > 0
          ? Number(Number(req.body.targetPrice1).toFixed(2))
          : signalRef && signalRef.direction === effectiveDirection && signalRef.targetPrice1 > 0
          ? signalRef.targetPrice1
          : Number((effectiveDirection === 'BUY' ? entryPrice * 1.015 : entryPrice * 0.985).toFixed(2));
      const defaultT2 =
        Number(req.body?.targetPrice2) > 0
          ? Number(Number(req.body.targetPrice2).toFixed(2))
          : signalRef && signalRef.direction === effectiveDirection && signalRef.targetPrice2 > 0
          ? signalRef.targetPrice2
          : Number((effectiveDirection === 'BUY' ? entryPrice * 1.025 : entryPrice * 0.975).toFixed(2));
      const defaultSl =
        signalRef && signalRef.direction === effectiveDirection && signalRef.stopLoss > 0
          ? signalRef.stopLoss
          : Number((effectiveDirection === 'BUY' ? entryPrice * 0.99 : entryPrice * 1.01).toFixed(2));

      const targetPrice =
        targetMode === 'TARGET_2'
          ? defaultT2
          : targetMode === 'CUSTOM' && Number(req.body?.customTargetPrice) > 0
          ? Number(Number(req.body.customTargetPrice).toFixed(2))
          : defaultT1;

      const stopLoss =
        Number(req.body?.stopLoss) > 0
          ? Number(Number(req.body.stopLoss).toFixed(2))
          : defaultSl;

      if (effectiveDirection === 'BUY') {
        if (targetPrice <= entryPrice) {
          res.status(400).json({
            error: `For BUY trades, Target (₹${targetPrice}) must be above Entry (₹${entryPrice})`,
          });
          return;
        }
        if (stopLoss >= entryPrice || stopLoss <= 0) {
          res.status(400).json({
            error: `For BUY trades, Stop Loss (₹${stopLoss}) must be below Entry (₹${entryPrice})`,
          });
          return;
        }
      } else {
        if (targetPrice >= entryPrice || targetPrice <= 0) {
          res.status(400).json({
            error: `For SELL trades, Target (₹${targetPrice}) must be below Entry (₹${entryPrice})`,
          });
          return;
        }
        if (stopLoss <= entryPrice) {
          res.status(400).json({
            error: `For SELL trades, Stop Loss (₹${stopLoss}) must be above Entry (₹${entryPrice})`,
          });
          return;
        }
      }

      const investedAmount =
        instrumentType === 'FUTURES' && marginPct
          ? Number((entryPrice * qty * (marginPct / 100)).toFixed(2))
          : Number((entryPrice * qty).toFixed(2));

      if (investedAmount > preCheck.account.availableBalance) {
        const unitCost =
          instrumentType === 'FUTURES' && marginPct
            ? entryPrice * (marginPct / 100)
            : entryPrice;
        const maxQty = Math.floor(preCheck.account.availableBalance / Math.max(unitCost, 0.01));
        res.status(400).json({
          error: `Insufficient virtual balance (need ₹${investedAmount.toLocaleString('en-IN')}, available ₹${preCheck.account.availableBalance.toLocaleString('en-IN')}). Max qty: ${maxQty}.`,
        });
        return;
      }

      const segment: PaperTradeSegment =
        req.body?.segment === 'INDEX' || instrument.segment === 'INDEX' || instrumentType !== 'EQUITY'
          ? 'INDEX'
          : req.body?.segment === 'COMMODITY' || instrument.segment === 'COMMODITY'
          ? 'COMMODITY'
          : 'STOCK';

      const displaySymbol =
        instrumentType === 'OPTION' && optionStrike && optionType
          ? `${underlyingSymbol} ${optionStrike} ${optionType}`
          : instrumentType === 'FUTURES'
          ? `${instrument.symbol} FUT`
          : instrument.symbol;
      const displayName =
        instrumentType === 'OPTION' && optionStrike && optionType
          ? `${instrument.name} (${optionStrike} ${optionType})`
          : instrumentType === 'FUTURES'
          ? `${instrument.name} (Futures · ${marginPct}% Margin)`
          : instrument.name;

      const nowIso = new Date().toISOString();
      const record: PaperTradeRecord = {
        id: `pt_${crypto.randomBytes(5).toString('hex')}`,
        userId: req.authUser!.id,
        segment,
        symbol: displaySymbol,
        name: displayName,
        direction: effectiveDirection,
        qty,
        entryMode: instrumentType === 'OPTION' ? 'LIVE' : entryMode,
        entryPrice,
        investedAmount,
        exitValue: null,
        openedLtp: instrumentType === 'OPTION' ? entryPrice : Number(instrument.ltp.toFixed(2)),
        targetMode,
        targetPrice,
        targetPrice1: Number(defaultT1.toFixed(2)),
        targetPrice2: Number(defaultT2.toFixed(2)),
        stopLoss,
        status: 'OPEN',
        exitPrice: null,
        realizedPnl: null,
        realizedPnlPct: null,
        archivedSession: false,
        signalTimeIST: signalRef?.signalTimeIST,
        openedAt: nowIso,
        openedAtIST: formatShortTimeIST(nowIso),
        closedAt: null,
        closedAtIST: null,
        instrumentType,
        underlyingSymbol: instrumentType === 'OPTION' ? underlyingSymbol : undefined,
        optionStrike,
        optionType,
        optionDelta,
        underlyingEntryPrice:
          instrumentType === 'OPTION' ? Number(instrument.ltp.toFixed(2)) : undefined,
        marginPct,
      };

      const store = readStore();
      store.paperTrades.unshift(record);
      // Retain up to 500 historical paper trades per user
      const otherUsers = store.paperTrades.filter((t) => t.userId !== req.authUser!.id);
      const thisUser = store.paperTrades
        .filter((t) => t.userId === req.authUser!.id)
        .slice(0, 500);
      store.paperTrades = [...thisUser, ...otherUsers];
      writeStore(store);

      const portfolio = buildPaperPortfolioForUser(req.authUser!.id, livePriceMap);
      res.status(201).json({
        trade: decoratePaperTrade(record, livePriceMap),
        portfolio,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to place paper order',
      });
    }
  });

  app.post('/api/paper-trading/orders/:id/close', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const livePriceMap = await ensurePaperMarketCaches();
      const store = readStore();
      const idx = store.paperTrades.findIndex(
        (t) => t.id === req.params.id && t.userId === req.authUser!.id
      );
      if (idx === -1) {
        res.status(404).json({ error: 'Paper trade not found' });
        return;
      }
      const trade = store.paperTrades[idx];
      if (trade.status !== 'OPEN') {
        const portfolio = buildPaperPortfolioForUser(req.authUser!.id, livePriceMap);
        res.json({ trade: decoratePaperTrade(trade, livePriceMap), portfolio });
        return;
      }

      const liveLtp = resolvePaperTradeLivePrice(trade, livePriceMap) || trade.entryPrice;
      const exitPrice = Number(liveLtp.toFixed(2));
      const investedAmount =
        trade.investedAmount ?? Number((trade.entryPrice * trade.qty).toFixed(2));
      const { pnl, pnlPct } = computeTradePnl(
        trade.direction,
        trade.entryPrice,
        exitPrice,
        trade.qty,
        investedAmount
      );
      const nowIso = new Date().toISOString();

      trade.status = 'CLOSED_MANUAL';
      trade.exitPrice = exitPrice;
      trade.investedAmount = investedAmount;
      trade.exitValue = Number(
        (trade.instrumentType === 'FUTURES'
          ? investedAmount + pnl
          : exitPrice * trade.qty
        ).toFixed(2)
      );
      trade.realizedPnl = pnl;
      trade.realizedPnlPct = pnlPct;
      trade.closedAt = nowIso;
      trade.closedAtIST = formatShortTimeIST(nowIso);
      writeStore(store);

      const portfolio = buildPaperPortfolioForUser(req.authUser!.id, livePriceMap);
      res.json({
        trade: decoratePaperTrade(trade, livePriceMap),
        portfolio,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to close paper trade',
      });
    }
  });

  app.delete('/api/paper-trading/orders/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const store = readStore();
      const idx = store.paperTrades.findIndex(
        (t) => t.id === req.params.id && t.userId === req.authUser!.id
      );
      if (idx === -1) {
        res.status(404).json({ error: 'Paper trade history entry not found' });
        return;
      }
      if (store.paperTrades[idx].status === 'OPEN') {
        res.status(400).json({ error: 'Close an open position before removing it from history' });
        return;
      }
      store.paperTrades.splice(idx, 1);
      writeStore(store);

      const livePriceMap = await ensurePaperMarketCaches();
      const portfolio = buildPaperPortfolioForUser(req.authUser!.id, livePriceMap);
      res.json({ portfolio });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to delete paper trade history entry',
      });
    }
  });

  app.post('/api/paper-trading/reset', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const requestedCapital = Number(req.body?.startingCapital ?? DEFAULT_PAPER_CAPITAL);
      const clearTrades = req.body?.clearTrades === true;
      if (
        !Number.isFinite(requestedCapital) ||
        requestedCapital < 50000 ||
        requestedCapital > 10000000
      ) {
        res.status(400).json({
          error: 'Virtual capital must be between ₹50,000 and ₹1,00,00,000',
        });
        return;
      }

      const livePriceMap = await ensurePaperMarketCaches();
      const store = readStore();
      const nowIso = new Date().toISOString();
      const accIdx = store.paperAccounts.findIndex((a) => a.userId === req.authUser!.id);
      if (accIdx === -1) {
        store.paperAccounts.push({
          userId: req.authUser!.id,
          startingCapital: Math.round(requestedCapital),
          updatedAt: nowIso,
        });
      } else {
        store.paperAccounts[accIdx].startingCapital = Math.round(requestedCapital);
        store.paperAccounts[accIdx].updatedAt = nowIso;
      }

      if (clearTrades) {
        store.paperTrades = store.paperTrades.filter((t) => t.userId !== req.authUser!.id);
      } else {
        // Close any still-open positions at live LTP and archive past session trades so all history remains saved
        for (const trade of store.paperTrades) {
          if (trade.userId !== req.authUser!.id) continue;
          if (trade.status === 'OPEN') {
            const liveLtp = livePriceMap.get(trade.symbol)?.ltp || trade.entryPrice;
            const exitPrice = Number(liveLtp.toFixed(2));
            const { pnl, pnlPct } = computeTradePnl(
              trade.direction,
              trade.entryPrice,
              exitPrice,
              trade.qty
            );
            trade.status = 'CLOSED_MANUAL';
            trade.exitPrice = exitPrice;
            trade.investedAmount =
              trade.investedAmount ?? Number((trade.entryPrice * trade.qty).toFixed(2));
            trade.exitValue = Number((exitPrice * trade.qty).toFixed(2));
            trade.realizedPnl = pnl;
            trade.realizedPnlPct = pnlPct;
            trade.closedAt = nowIso;
            trade.closedAtIST = formatShortTimeIST(nowIso);
          }
          trade.archivedSession = true;
        }
      }
      writeStore(store);

      const portfolio = buildPaperPortfolioForUser(req.authUser!.id, livePriceMap);
      res.json({ portfolio });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to reset paper trading account',
      });
    }
  });

  // Admin Console Routes (strictly requireAdmin)
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const store = readStore();
    res.json({
      totalUsers: store.users.length,
      activeUsers: store.users.filter((u) => u.status === 'active').length,
      totalAlerts: store.alerts.length,
      upstoxEnabled: store.brokers.upstox.enabled && Boolean(store.brokers.upstox.accessToken),
      angeloneEnabled:
        store.brokers.angelone.enabled &&
        Boolean(store.brokers.angelone.apiKey) &&
        (Boolean(store.brokers.angelone.jwtToken) ||
          (Boolean(store.brokers.angelone.clientCode) &&
            Boolean(store.brokers.angelone.mpin) &&
            Boolean(store.brokers.angelone.totpSecret))),
      dataSource: cachedMarket?.dataSource || 'Pending initialization',
      lastResearchAt: cachedBrief?.generatedAt || cachedMarket?.generatedAt || null,
      geminiStatus: cachedBrief ? 'connected' : cachedBriefError || 'pending',
      researchLog: store.researchLog,
    });
  });

  app.get('/api/admin/brokers', requireAdmin, (_req, res) => {
    const { brokers } = readStore();
    res.json({
      upstox: {
        enabled: brokers.upstox.enabled,
        apiKeyMasked: maskSecret(brokers.upstox.apiKey),
        apiSecretMasked: maskSecret(brokers.upstox.apiSecret),
        accessTokenMasked: maskSecret(brokers.upstox.accessToken),
        hasApiKey: Boolean(brokers.upstox.apiKey),
        hasAccessToken: Boolean(brokers.upstox.accessToken),
        redirectUri: brokers.upstox.redirectUri,
        lastTestedAt: brokers.upstox.lastTestedAt,
        lastStatus: brokers.upstox.lastStatus,
      },
      angelone: {
        enabled: brokers.angelone.enabled,
        apiKeyMasked: maskSecret(brokers.angelone.apiKey),
        clientCode: brokers.angelone.clientCode,
        jwtTokenMasked: maskSecret(brokers.angelone.jwtToken),
        feedTokenMasked: maskSecret(brokers.angelone.feedToken),
        totpSecretMasked: maskSecret(brokers.angelone.totpSecret),
        hasApiKey: Boolean(brokers.angelone.apiKey),
        hasMpin: Boolean(brokers.angelone.mpin),
        hasTotpSecret: Boolean(brokers.angelone.totpSecret),
        hasJwtToken: Boolean(brokers.angelone.jwtToken),
        hasFeedToken: Boolean(brokers.angelone.feedToken),
        lastTestedAt: brokers.angelone.lastTestedAt,
        lastStatus: brokers.angelone.lastStatus,
      },
    });
  });

  app.put('/api/admin/brokers/upstox', requireAdmin, (req, res) => {
    const store = readStore();
    const cur = store.brokers.upstox;
    cur.enabled = Boolean(req.body?.enabled);
    if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) {
      cur.apiKey = req.body.apiKey.trim();
    }
    if (typeof req.body?.apiSecret === 'string' && req.body.apiSecret.trim()) {
      cur.apiSecret = req.body.apiSecret.trim();
    }
    if (typeof req.body?.accessToken === 'string' && req.body.accessToken.trim()) {
      cur.accessToken = req.body.accessToken.trim();
    }
    if (typeof req.body?.redirectUri === 'string') {
      cur.redirectUri = req.body.redirectUri.trim();
    }
    cur.lastStatus = cur.enabled ? 'Saved (pending verification)' : 'Disabled';
    writeStore(store);
    cachedMarket = null;
    res.json({ ok: true, message: 'Upstox v2 API settings saved' });
  });

  app.put('/api/admin/brokers/angelone', requireAdmin, (req, res) => {
    const store = readStore();
    const cur = store.brokers.angelone;
    cur.enabled = Boolean(req.body?.enabled);
    if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) {
      cur.apiKey = req.body.apiKey.trim();
    }
    if (typeof req.body?.clientCode === 'string') {
      cur.clientCode = req.body.clientCode.trim();
    }
    if (typeof req.body?.mpin === 'string' && req.body.mpin.trim()) {
      cur.mpin = req.body.mpin.trim();
    }
    if (typeof req.body?.jwtToken === 'string' && req.body.jwtToken.trim()) {
      cur.jwtToken = req.body.jwtToken.trim();
    }
    if (typeof req.body?.feedToken === 'string' && req.body?.feedToken.trim()) {
      cur.feedToken = req.body.feedToken.trim();
    }
    if (typeof req.body?.totpSecret === 'string' && req.body.totpSecret.trim()) {
      cur.totpSecret = req.body.totpSecret.trim();
    }
    cur.lastStatus = cur.enabled
      ? cur.jwtToken
        ? 'Saved (JWT ready)'
        : 'Saved (ready to generate JWT)'
      : 'Disabled';
    writeStore(store);
    cachedMarket = null;
    res.json({ ok: true, message: 'Angel One SmartAPI settings saved' });
  });

  app.post('/api/admin/brokers/angelone/generate-session', requireAdmin, async (req, res) => {
    const store = readStore();
    const cur = store.brokers.angelone;
    if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) {
      cur.apiKey = req.body.apiKey.trim();
    }
    if (typeof req.body?.clientCode === 'string' && req.body.clientCode.trim()) {
      cur.clientCode = req.body.clientCode.trim();
    }
    if (typeof req.body?.mpin === 'string' && req.body.mpin.trim()) {
      cur.mpin = req.body.mpin.trim();
    }
    if (typeof req.body?.totpSecret === 'string' && req.body.totpSecret.trim()) {
      cur.totpSecret = req.body.totpSecret.trim();
    }
    const totpCode =
      typeof req.body?.totpCode === 'string' ? req.body.totpCode.trim() : '';

    try {
      const loginRes = await runPythonEngine<{
        ok: boolean;
        message: string;
        jwtToken?: string;
        refreshToken?: string;
        feedToken?: string;
      }>({
        command: 'angelone_login',
        config: cur,
        totpOverride: totpCode,
      });

      cur.lastTestedAt = new Date().toISOString();
      if (loginRes.ok && loginRes.jwtToken) {
        cur.jwtToken = loginRes.jwtToken;
        cur.refreshToken = loginRes.refreshToken || '';
        cur.feedToken = loginRes.feedToken || cur.feedToken;
        cur.lastStatus = loginRes.message;
        writeStore(store);
        cachedMarket = null;
        res.json({
          ok: true,
          message: `${loginRes.message} JWT & Feed Token saved automatically.`,
        });
        return;
      }

      cur.lastStatus = loginRes.message;
      writeStore(store);
      res.json({ ok: false, message: loginRes.message });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Session generation failed',
      });
    }
  });

  app.post('/api/admin/brokers/:provider/test', requireAdmin, async (req, res) => {
    const provider = req.params.provider;
    if (provider !== 'upstox' && provider !== 'angelone') {
      res.status(400).json({ ok: false, message: 'Unknown broker provider' });
      return;
    }
    const store = readStore();
    const config = store.brokers[provider];
    try {
      const testRes = await runPythonEngine<{
        ok: boolean;
        message: string;
        generatedTokens?: { jwtToken?: string; refreshToken?: string; feedToken?: string };
      }>({
        command: 'test_broker',
        provider,
        config,
      });
      if (provider === 'angelone' && testRes.generatedTokens?.jwtToken) {
        store.brokers.angelone.jwtToken = testRes.generatedTokens.jwtToken;
        store.brokers.angelone.refreshToken = testRes.generatedTokens.refreshToken || '';
        if (testRes.generatedTokens.feedToken) {
          store.brokers.angelone.feedToken = testRes.generatedTokens.feedToken;
        }
        cachedMarket = null;
      }
      config.lastTestedAt = new Date().toISOString();
      config.lastStatus = testRes.message;
      writeStore(store);
      res.json({ ok: testRes.ok, message: testRes.message });
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'Test failed' });
    }
  });

  app.get('/api/admin/users', requireAdmin, (_req, res) => {
    const store = readStore();
    res.json({ users: store.users.map(sanitizeUser) });
  });

  app.post('/api/admin/users', requireAdmin, (req, res) => {
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const role = req.body?.role === 'admin' ? 'admin' : 'user';

    if (!name || !email || !email.includes('@') || password.length < 6) {
      res.status(400).json({ error: 'Name, valid email, and password (min 6 chars) are required' });
      return;
    }

    const store = readStore();
    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }

    const created: UserRecord = {
      id: `usr_${crypto.randomBytes(5).toString('hex')}`,
      name,
      email,
      passwordHash: hashPassword(password),
      role,
      status: 'active',
      pushEnabled: true,
      emailEnabled: true,
      createdAt: new Date().toISOString(),
    };
    store.users.unshift(created);
    writeStore(store);
    res.status(201).json({ user: sanitizeUser(created) });
  });

  app.patch('/api/admin/users/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const store = readStore();
    const idx = store.users.findIndex((u) => u.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (req.body?.status === 'active' || req.body?.status === 'suspended') {
      if (store.users[idx].id === req.authUser!.id && req.body.status === 'suspended') {
        res.status(400).json({ error: 'Cannot suspend your own active admin account' });
        return;
      }
      store.users[idx].status = req.body.status;
    }
    if (req.body?.role === 'admin' || req.body?.role === 'user') {
      store.users[idx].role = req.body.role;
    }
    if (typeof req.body?.password === 'string' && req.body.password.length >= 6) {
      store.users[idx].passwordHash = hashPassword(req.body.password);
    }
    writeStore(store);
    res.json({ user: sanitizeUser(store.users[idx]) });
  });

  app.delete('/api/admin/users/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    if (req.params.id === req.authUser!.id) {
      res.status(400).json({ error: 'Cannot delete your own admin account' });
      return;
    }
    const store = readStore();
    const before = store.users.length;
    store.users = store.users.filter((u) => u.id !== req.params.id);
    if (store.users.length === before) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    store.alerts = store.alerts.filter((a) => a.userId !== req.params.id);
    writeStore(store);
    res.json({ ok: true });
  });

  app.post('/api/admin/research/run', requireAdmin, async (_req, res) => {
    await runBackgroundResearchPipeline(true, true);
    const store = readStore();
    res.json({
      ok: true,
      brief: cachedBrief,
      briefError: cachedBriefError,
      researchLog: store.researchLog,
    });
  });

  // Admin Email SMTP Configuration & Delivery Logs
  app.get('/api/admin/smtp', requireAdmin, (_req, res) => {
    const store = readStore();
    const cfg = store.smtpConfig;
    res.json({
      enabled: cfg.enabled,
      host: cfg.host,
      port: cfg.port,
      security: cfg.security,
      username: cfg.username,
      hasPassword: Boolean(cfg.password),
      passwordMasked: maskSecret(cfg.password),
      fromName: cfg.fromName,
      fromEmail: cfg.fromEmail,
      replyTo: cfg.replyTo,
      notifyNewRecommendation: cfg.notifyNewRecommendation,
      notifyAlertTriggered: cfg.notifyAlertTriggered,
      notifyRecommendationTriggered: cfg.notifyRecommendationTriggered,
      notifyMarketNews: cfg.notifyMarketNews,
      lastTestedAt: cfg.lastTestedAt,
      lastStatus: cfg.lastStatus,
      eligibleRecipients: getEligibleEmailUsers().length,
      recentLogs: store.emailLogs.slice(0, 60),
    });
  });

  app.put('/api/admin/smtp', requireAdmin, (req, res) => {
    const store = readStore();
    const cfg = store.smtpConfig;

    const enabled = Boolean(req.body?.enabled);
    const hostInput = String(req.body?.host ?? cfg.host).trim();
    if (hostInput) {
      const hostCheck = validateSmtpHost(hostInput);
      if (!hostCheck.ok) {
        res.status(400).json({ error: hostCheck.error || 'Invalid SMTP host' });
        return;
      }
      cfg.host = hostCheck.host;
    } else if (enabled) {
      res.status(400).json({ error: 'SMTP host is required when email alerts are enabled' });
      return;
    } else {
      cfg.host = '';
    }

    const rawPort = Number(req.body?.port ?? cfg.port);
    if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
      res.status(400).json({ error: 'SMTP port must be a whole number between 1 and 65535' });
      return;
    }
    cfg.port = rawPort;

    const secInput = String(req.body?.security ?? cfg.security).toLowerCase();
    const rawSecurity: SmtpSecurityMode =
      secInput === 'ssl' ? 'ssl' : secInput === 'none' ? 'none' : 'starttls';
    cfg.security = normalizeSecurityForPort(rawPort, rawSecurity);

    if (typeof req.body?.username === 'string') {
      cfg.username = stripHeaderBreaks(req.body.username);
    }
    if (typeof req.body?.password === 'string' && req.body.password.trim()) {
      cfg.password = req.body.password.trim();
    }
    if (typeof req.body?.fromName === 'string') {
      cfg.fromName = stripHeaderBreaks(req.body.fromName).slice(0, 80) || 'SignalDesk Alerts';
    }

    const fromEmailInput = stripHeaderBreaks(String(req.body?.fromEmail ?? cfg.fromEmail));
    if (fromEmailInput && !isValidEmail(fromEmailInput)) {
      res.status(400).json({ error: 'Please provide a valid From Email address' });
      return;
    }
    if (enabled && !fromEmailInput) {
      res.status(400).json({ error: 'From Email is required when email alerts are enabled' });
      return;
    }
    cfg.fromEmail = fromEmailInput;

    const replyToInput = stripHeaderBreaks(String(req.body?.replyTo ?? cfg.replyTo));
    if (replyToInput && !isValidEmail(replyToInput)) {
      res.status(400).json({ error: 'Please provide a valid Reply-To email address' });
      return;
    }
    cfg.replyTo = replyToInput;

    if (typeof req.body?.notifyNewRecommendation === 'boolean') {
      cfg.notifyNewRecommendation = req.body.notifyNewRecommendation;
    }
    if (typeof req.body?.notifyAlertTriggered === 'boolean') {
      cfg.notifyAlertTriggered = req.body.notifyAlertTriggered;
    }
    if (typeof req.body?.notifyRecommendationTriggered === 'boolean') {
      cfg.notifyRecommendationTriggered = req.body.notifyRecommendationTriggered;
    }
    if (typeof req.body?.notifyMarketNews === 'boolean') {
      cfg.notifyMarketNews = req.body.notifyMarketNews;
    }

    cfg.enabled = enabled;
    cfg.lastStatus = enabled
      ? 'Saved (click Send Test Email to verify)'
      : 'Disabled';

    writeStore(store);
    res.json({ ok: true, message: 'Email SMTP settings saved successfully' });
  });

  app.post('/api/admin/smtp/test', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const store = readStore();
    const saved = store.smtpConfig;
    const recipient = stripHeaderBreaks(
      String(req.body?.recipient || req.authUser?.email || '')
    );
    const portCandidate =
      req.body?.port !== undefined && req.body?.port !== ''
        ? Number(req.body.port)
        : saved.port;
    const secInput = String(req.body?.security ?? saved.security).toLowerCase();
    const rawSecurity: SmtpSecurityMode =
      secInput === 'ssl' ? 'ssl' : secInput === 'none' ? 'none' : 'starttls';
    const overrideHost =
      typeof req.body?.host === 'string' && req.body.host.trim()
        ? req.body.host.trim()
        : saved.host;
    const overrideUser =
      typeof req.body?.username === 'string'
        ? stripHeaderBreaks(req.body.username)
        : saved.username;
    const overridePass =
      typeof req.body?.password === 'string' && req.body.password.trim()
        ? req.body.password.trim()
        : saved.password;
    const overrideFromName =
      typeof req.body?.fromName === 'string' && req.body.fromName.trim()
        ? stripHeaderBreaks(req.body.fromName).slice(0, 80)
        : saved.fromName;
    const overrideFromEmail =
      typeof req.body?.fromEmail === 'string' && req.body.fromEmail.trim()
        ? stripHeaderBreaks(req.body.fromEmail)
        : saved.fromEmail;
    const overrideReplyTo =
      typeof req.body?.replyTo === 'string'
        ? stripHeaderBreaks(req.body.replyTo)
        : saved.replyTo;

    const testConfig = {
      ...saved,
      host: overrideHost,
      port: portCandidate,
      security: normalizeSecurityForPort(portCandidate, rawSecurity),
      username: overrideUser,
      password: overridePass,
      fromName: overrideFromName,
      fromEmail: overrideFromEmail,
      replyTo: overrideReplyTo,
    };

    const result = await sendTestSmtpEmail(testConfig, recipient);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.delete('/api/admin/smtp/logs', requireAdmin, (_req, res) => {
    const store = readStore();
    store.emailLogs = [];
    writeStore(store);
    res.json({ ok: true });
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 8001);
  const HOST = process.env.HOST || '127.0.0.1';
  app.listen(PORT, HOST, () => {
    console.log(`SignalDesk server running on http://${HOST}:${PORT}`);
    // Warm up background Python + Gemini research pipeline for immediate morning dashboard readiness
    void runBackgroundResearchPipeline(false);
    startNifty500Worker();
    // Periodic background refresh every 15 minutes
    setInterval(() => {
      void runBackgroundResearchPipeline(true);
    }, 15 * 60 * 1000);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
