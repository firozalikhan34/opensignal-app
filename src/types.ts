export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'user';
  status: 'active' | 'suspended';
  pushEnabled: boolean;
  emailEnabled?: boolean;
  createdAt: string;
}

export interface MarketQuote {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  change: number;
  changePct: number;
  volume: number;
  vwap: number;
  rsi14: number;
  macdHist: number;
  macdLine: number;
  macdSignal: number;
  ema9: number;
  ema21: number;
  ema50: number;
  volSurge: number;
}

export interface ChartBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ema9: number;
  ema21: number;
}

export interface MtfConfluence {
  tf15m: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  tf1h: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  tf1d: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  alignedCount: number;
}

export interface OptionStructure {
  pcr: number;
  maxPain: number;
  callWall: number;
  putWall: number;
  oiBias: 'BULLISH_SUPPORT' | 'BEARISH_RESISTANCE' | 'BALANCED';
  source: string;
}

export interface BacktestStats {
  tradesTested: number;
  wins: number;
  losses: number;
  winRatePct: number;
  avgReturnR: number;
  calibrationWeight: number;
}

export interface QualityGateItem {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface RejectedSetupItem {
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

export interface IntradaySignal {
  symbol: string;
  name: string;
  sector: string;
  direction: 'BUY' | 'SELL';
  conviction: 'HIGH' | 'MODERATE';
  score: number;
  ltp: number;
  entryPrice: number;
  targetPrice1: number;
  targetPrice2: number;
  stopLoss: number;
  target1Pct?: number;
  target2Pct?: number;
  stopLossPct?: number;
  dailyAtrPct?: number;
  riskRewardRatio: string;
  atr14: number;
  vwap: number;
  rsi14: number;
  macdHist: number;
  ema9: number;
  ema21: number;
  volSurge: number;
  pivotR1: number;
  pivotS1: number;
  bollingerUpper: number;
  bollingerLower: number;
  mtf?: MtfConfluence;
  optionStructure?: OptionStructure;
  backtest?: BacktestStats;
  sectorRelativeStrength?: number;
  sectorStatus?: 'LEADING' | 'LAGGING' | 'INLINE';
  qualityGates?: QualityGateItem[];
  gatesPassed?: number;
  aiGrade?: 'A+' | 'A' | 'QUANT_ONLY';
  aiThesis?: string;
  invalidationRule?: string;
  generatedAt?: string;
  signalTimeIST?: string;
  candleAt?: string;
  technicalReasons: string[];
  chartBars: ChartBar[];
}

export interface LongTermPick {
  symbol: string;
  name: string;
  sector: string;
  ltScore: number;
  ltp: number;
  ema50Daily: number;
  rsiDaily: number;
  periodHigh: number;
  periodLow: number;
  drawdownFromHighPct: number;
  accumulationLow: number;
  accumulationHigh: number;
  target12M: number;
  structuralStopLoss: number;
  upsidePct: number;
  holdingHorizon: string;
}

export interface MorningBrief {
  headline: string;
  marketBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL_VOLATILE';
  niftyOutlook: string;
  globalCues: string;
  volatilityWarning: string;
  keyCatalysts: string[];
  signalInsights: Record<
    string,
    {
      newsCatalyst: string;
      macroFactor: string;
      riskNote: string;
      sentimentScore?: number;
      sentimentLabel?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
      eventRisk?: 'LOW' | 'ELEVATED' | 'HIGH_EVENT_RISK';
      eventReason?: string;
    }
  >;
  longTermThemes: Record<string, string>;
  groundingSources: Array<{ title: string; uri: string }>;
  generatedAt: string;
  engineStatus: 'gemini_live' | 'python_technical_only';
  committeeVerdict?: string;
  standAside?: boolean;
  approvedSetups?: Array<{
    symbol: string;
    grade: 'A+' | 'A';
    thesis: string;
    invalidationRule: string;
  }>;
  rejectedByAi?: Array<{
    symbol: string;
    direction: 'BUY' | 'SELL';
    reason: string;
  }>;
}

export type AlertCondition =
  | 'price_above'
  | 'price_below'
  | 'rsi_below'
  | 'rsi_above'
  | 'macd_bullish'
  | 'macd_bearish'
  | 'vwap_breakout'
  | 'vwap_breakdown';

export interface UserAlert {
  id: string;
  userId: string;
  symbol: string;
  companyName: string;
  side: 'BUY' | 'SELL';
  condition: AlertCondition;
  threshold: number;
  active: boolean;
  triggered: boolean;
  lastMessage: string;
  lastTriggeredAt: string | null;
  createdAt: string;
}

export interface IndexQuote {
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

export interface MarketNewsItem {
  title: string;
  uri: string;
  source: string;
  publishedAt: string;
}

export interface VixRegime {
  value: number;
  changePct: number;
  regime: 'LOW_VOL' | 'NORMAL_VOL' | 'HIGH_VOL';
  slMultiplier: number;
  positionSizeMultiplier: number;
  advisory: string;
  source: string;
}

export interface SectorRotationItem {
  sector: string;
  avgChangePct: number;
  relativeStrength: number;
  status: 'LEADING' | 'LAGGING' | 'INLINE';
}

export type SignalOutcomeCategory = 'INTRADAY' | 'INDICES' | 'COMMODITIES';

export interface SignalOutcomeItem {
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
  score?: number;
  conviction?: 'HIGH' | 'MODERATE';
  status: 'OPEN' | 'TARGET_HIT' | 'SL_HIT';
  hitLevel?: 'TARGET_1' | 'TARGET_2' | 'STOP_LOSS' | null;
  hitPrice: number | null;
  gainPct?: number | null;
  returnR: number | null;
  createdAt: string;
  resolvedAt: string | null;
  source?: 'LIVE' | 'VERIFIED_5D';
}

export interface SignalTrackRecord {
  history: SignalOutcomeItem[];
  verifiedHistory?: SignalOutcomeItem[];
  summary: {
    totalTracked: number;
    resolvedCount: number;
    targetHits: number;
    target1Hits?: number;
    target2Hits?: number;
    slHits: number;
    winRatePct: number | null;
    netR: number;
    buyTargetHits?: number;
    sellTargetHits?: number;
    verifiedTargetHits?: number;
  };
}

export type MscSegment = 'PRECIOUS' | 'ENERGY' | 'BASE_METALS' | 'COMEX';

export interface MscBenchmark extends IndexQuote {
  unit?: string;
}

export interface MscQuote extends MarketQuote {
  mscSegment?: MscSegment;
  unit?: string;
  currency?: string;
}

export interface MscSignal extends IntradaySignal {
  mscSegment?: MscSegment;
  unit?: string;
  currency?: string;
}

export interface CommitteeSummary {
  mode: 'AI_AND_QUANT' | 'QUANT_ONLY';
  totalScanned: number;
  shortlistedCount: number;
  approvedCount: number;
  standAside: boolean;
  verdict: string;
}

export interface MscDashboardPayload {
  generatedAt: string;
  dataSource: string;
  vixRegime?: VixRegime;
  benchmarks: MscBenchmark[];
  quotes: MscQuote[];
  signals: MscSignal[];
  rejectedSetups?: RejectedSetupItem[];
  committeeSummary?: CommitteeSummary;
  briefError?: string | null;
  researchRunning?: boolean;
}

export type IndexSegment = 'CORE' | 'FNO_BROAD' | 'SECTORAL' | 'FNO_STOCKS';

export interface IndexMarketQuote extends MarketQuote {
  indexSegment?: IndexSegment;
}

export interface IndexSignal extends IntradaySignal {
  indexSegment?: IndexSegment;
}

export interface IndicesDashboardPayload {
  generatedAt: string;
  dataSource: string;
  vixRegime?: VixRegime;
  benchmarks: IndexQuote[];
  quotes: IndexMarketQuote[];
  signals: IndexSignal[];
  rejectedSetups?: RejectedSetupItem[];
  committeeSummary?: CommitteeSummary;
  briefError?: string | null;
  researchRunning?: boolean;
}

export type SignalAvailability = 'READY' | 'WAITING' | 'UNAVAILABLE' | 'MARKET_CLOSED';

export interface DashboardPayload {
  marketClosed?: boolean;
  signalAvailability?: SignalAvailability;
  generatedAt: string;
  dataSource: string;
  vixRegime?: VixRegime;
  sectorRotation?: SectorRotationItem[];
  signalTrackRecord?: SignalTrackRecord;
  indices: IndexQuote[];
  marketNews: MarketNewsItem[];
  quotes: MarketQuote[];
  intradaySignals: IntradaySignal[];
  rejectedSetups?: RejectedSetupItem[];
  committeeSummary?: CommitteeSummary;
  longTermPicks: LongTermPick[];
  morningBrief: MorningBrief | null;
  briefError: string | null;
  researchRunning: boolean;
  alerts: UserAlert[];
  newlyTriggered: UserAlert[];
}

export interface BrokerOverview {
  upstox: {
    enabled: boolean;
    apiKeyMasked: string;
    apiSecretMasked: string;
    accessTokenMasked: string;
    hasApiKey: boolean;
    hasAccessToken: boolean;
    redirectUri: string;
    lastTestedAt: string | null;
    lastStatus: string | null;
  };
  angelone: {
    enabled: boolean;
    apiKeyMasked: string;
    clientCode: string;
    jwtTokenMasked: string;
    feedTokenMasked: string;
    totpSecretMasked: string;
    hasApiKey: boolean;
    hasMpin: boolean;
    hasTotpSecret: boolean;
    hasJwtToken: boolean;
    hasFeedToken: boolean;
    lastTestedAt: string | null;
    lastStatus: string | null;
  };
}

export interface AdminOverview {
  totalUsers: number;
  activeUsers: number;
  totalAlerts: number;
  upstoxEnabled: boolean;
  angeloneEnabled: boolean;
  dataSource: string;
  lastResearchAt: string | null;
  geminiStatus: string;
  equityEngine?: { marketScan: {status:string; attempted:number; analyzed:number; universeSize:number; batchesCovered:number; lastScanAt:string|null; error:string|null}; companyResearch: {status:string; companiesChecked:number; fundamentalsAvailable:number; newsAvailable:number; lastRun:string|null; error:string|null} };
  researchLog: Array<{
    id: string;
    timestamp: string;
    dataSource: string;
    signalCount: number;
    marketBias: string;
    note: string;
  }>;
}

export type SmtpSecurityMode = 'starttls' | 'ssl' | 'none';

export type EmailEventType =
  | 'NEW_RECOMMENDATION'
  | 'ALERT_TRIGGERED'
  | 'RECOMMENDATION_TRIGGERED'
  | 'MARKET_NEWS'
  | 'TEST';

export interface EmailLogItem {
  id: string;
  timestamp: string;
  eventType: EmailEventType;
  recipient: string;
  subject: string;
  status: 'SENT' | 'FAILED';
  error?: string;
}

export interface SmtpOverview {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurityMode;
  username: string;
  hasPassword: boolean;
  passwordMasked: string;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  notifyNewRecommendation: boolean;
  notifyAlertTriggered: boolean;
  notifyRecommendationTriggered: boolean;
  notifyMarketNews: boolean;
  lastTestedAt: string | null;
  lastStatus: string | null;
  eligibleRecipients: number;
  recentLogs: EmailLogItem[];
}

export type PaperTradeSegment = 'STOCK' | 'INDEX' | 'COMMODITY';
export type PaperTargetMode = 'TARGET_1' | 'TARGET_2' | 'CUSTOM';
export type PaperEntryMode = 'LIVE' | 'SIGNAL_ENTRY';
export type PaperTradeStatus = 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'CLOSED_MANUAL';

export interface PaperTradeItem {
  id: string;
  userId: string;
  segment: PaperTradeSegment;
  symbol: string;
  name: string;
  direction: 'BUY' | 'SELL';
  qty: number;
  entryMode: PaperEntryMode;
  entryPrice: number;
  investedAmount: number;
  exitValue: number | null;
  targetMode: PaperTargetMode;
  targetPrice: number;
  targetPrice1: number;
  targetPrice2: number;
  stopLoss: number;
  status: PaperTradeStatus;
  exitPrice: number | null;
  realizedPnl: number | null;
  realizedPnlPct: number | null;
  archivedSession?: boolean;
  signalTimeIST?: string;
  openedAt: string;
  openedAtIST: string;
  closedAt: string | null;
  closedAtIST: string | null;
  livePrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  investedValue: number;
  currentValue: number;
  instrumentType?: 'EQUITY' | 'FUTURES' | 'OPTION';
  underlyingSymbol?: string;
  optionStrike?: number;
  optionType?: 'CE' | 'PE';
  optionDelta?: number;
  underlyingEntryPrice?: number;
  marginPct?: number;
}

export interface PaperPortfolioPayload {
  account: {
    startingCapital: number;
    availableBalance: number;
    usedMargin: number;
    realizedPnl: number;
    unrealizedPnl: number;
    totalEquity: number;
    openCount: number;
    closedCount: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
  };
  historySummary: {
    totalClosedTrades: number;
    totalInvestedAmount: number;
    cumulativeRealizedPnl: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
  };
  openTrades: PaperTradeItem[];
  closedTrades: PaperTradeItem[];
  autoResolved: PaperTradeItem[];
  updatedAt: string;
}

export type InstrumentSearchScope = 'stocks' | 'fno' | 'commodities';

export interface InstrumentSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  sector: string;
  yahooTicker: string;
  segment: string;
  currency: string;
  unit: string;
  inWatchlist: boolean;
  ltp?: number;
  changePct?: number;
}

export interface InstrumentDetailPayload {
  symbol: string;
  name: string;
  sector: string;
  exchange: string;
  yahooTicker: string;
  unit: string;
  currency: string;
  dataSource: string;
  generatedAt: string;
  quote: MarketQuote & { unit?: string; currency?: string; indexSegment?: IndexSegment; mscSegment?: MscSegment };
  primaryDirection: 'BUY' | 'SELL';
  signal: IntradaySignal & { unit?: string; currency?: string; indexSegment?: IndexSegment; mscSegment?: MscSegment };
  buySetup: IntradaySignal & { unit?: string; currency?: string };
  sellSetup: IntradaySignal & { unit?: string; currency?: string };
  isQualified: boolean;
  longTerm?: LongTermPick;
  vixRegime?: VixRegime;
}


