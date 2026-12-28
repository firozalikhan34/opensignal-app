import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: 'admin' | 'user';
  status: 'active' | 'suspended';
  pushEnabled: boolean;
  emailEnabled?: boolean;
  createdAt: string;
}

export type SmtpSecurityMode = 'starttls' | 'ssl' | 'none';

export interface SmtpConfig {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurityMode;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  notifyNewRecommendation: boolean;
  notifyAlertTriggered: boolean;
  notifyRecommendationTriggered: boolean;
  notifyMarketNews: boolean;
  lastTestedAt: string | null;
  lastStatus: string | null;
}

export type EmailEventType =
  | 'NEW_RECOMMENDATION'
  | 'ALERT_TRIGGERED'
  | 'RECOMMENDATION_TRIGGERED'
  | 'MARKET_NEWS'
  | 'TEST';

export interface EmailLogRecord {
  id: string;
  timestamp: string;
  eventType: EmailEventType;
  recipient: string;
  subject: string;
  status: 'SENT' | 'FAILED';
  error?: string;
}

export interface UpstoxBrokerConfig {
  enabled: boolean;
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  redirectUri: string;
  lastTestedAt: string | null;
  lastStatus: string | null;
}

export interface AngelOneBrokerConfig {
  enabled: boolean;
  apiKey: string;
  clientCode: string;
  mpin: string;
  jwtToken: string;
  refreshToken: string;
  feedToken: string;
  totpSecret: string;
  lastTestedAt: string | null;
  lastStatus: string | null;
}

export interface BrokerConfigs {
  upstox: UpstoxBrokerConfig;
  angelone: AngelOneBrokerConfig;
}

export interface UserAlertRecord {
  id: string;
  userId: string;
  symbol: string;
  companyName: string;
  side: 'BUY' | 'SELL';
  condition:
    | 'price_above'
    | 'price_below'
    | 'rsi_below'
    | 'rsi_above'
    | 'macd_bullish'
    | 'macd_bearish'
    | 'vwap_breakout'
    | 'vwap_breakdown';
  threshold: number;
  active: boolean;
  triggered: boolean;
  lastMessage: string;
  lastTriggeredAt: string | null;
  createdAt: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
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
  groundingSources: GroundingSource[];
  generatedAt: string;
  engineStatus: 'gemini_live' | 'python_technical_only';
  engineNote?: string;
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

export type SignalOutcomeCategory = 'INTRADAY' | 'INDICES' | 'COMMODITIES';

export interface SignalOutcomeRecord {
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

export interface DeskCommitteeReview {
  marketBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL_VOLATILE';
  standAside: boolean;
  committeeVerdict: string;
  approvedSetups: Array<{
    symbol: string;
    grade: 'A+' | 'A';
    thesis: string;
    invalidationRule: string;
  }>;
  rejectedByAi: Array<{
    symbol: string;
    direction: 'BUY' | 'SELL';
    reason: string;
  }>;
  generatedAt: string;
  engineStatus: 'gemini_live' | 'python_technical_only';
}

export type SignalScope = 'intraday' | 'intraday_aplus' | 'msc' | 'msc_aplus' | 'indices' | 'indices_aplus';

export interface LockedSignalRecord {
  id: string;
  scope: SignalScope;
  dateIST: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  conviction: 'HIGH' | 'MODERATE';
  score: number;
  entryPrice: number;
  targetPrice1: number;
  targetPrice2: number;
  stopLoss: number;
  riskRewardRatio: string;
  generatedAt: string;
  signalTimeIST: string;
}

export type PaperTradeSegment = 'STOCK' | 'INDEX' | 'COMMODITY';
export type PaperTargetMode = 'TARGET_1' | 'TARGET_2' | 'CUSTOM';
export type PaperEntryMode = 'LIVE' | 'SIGNAL_ENTRY';
export type PaperTradeStatus = 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'CLOSED_MANUAL';

export interface PaperAccountRecord {
  userId: string;
  startingCapital: number;
  updatedAt: string;
}

export interface PaperTradeRecord {
  id: string;
  userId: string;
  segment: PaperTradeSegment;
  symbol: string;
  name: string;
  direction: 'BUY' | 'SELL';
  qty: number;
  entryMode: PaperEntryMode;
  entryPrice: number;
  investedAmount?: number;
  exitValue?: number | null;
  openedLtp: number;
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
  instrumentType?: 'EQUITY' | 'FUTURES' | 'OPTION';
  underlyingSymbol?: string;
  optionStrike?: number;
  optionType?: 'CE' | 'PE';
  optionDelta?: number;
  underlyingEntryPrice?: number;
  marginPct?: number;
}

export interface StoreData {
  users: UserRecord[];
  brokers: BrokerConfigs;
  smtpConfig: SmtpConfig;
  emailLogs: EmailLogRecord[];
  emailedEventKeys: string[];
  alerts: UserAlertRecord[];
  signalHistory: SignalOutcomeRecord[];
  lockedSignals: LockedSignalRecord[];
  paperAccounts: PaperAccountRecord[];
  paperTrades: PaperTradeRecord[];
  researchLog: Array<{
    id: string;
    timestamp: string;
    dataSource: string;
    signalCount: number;
    marketBias: string;
    note: string;
  }>;
}

export function createDefaultSmtpConfig(): SmtpConfig {
  return {
    enabled: false,
    host: '',
    port: 587,
    security: 'starttls',
    username: '',
    password: '',
    fromName: 'SignalDesk Alerts',
    fromEmail: '',
    replyTo: '',
    notifyNewRecommendation: true,
    notifyAlertTriggered: true,
    notifyRecommendationTriggered: true,
    notifyMarketNews: true,
    lastTestedAt: null,
    lastStatus: 'Not configured',
  };
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function createInitialStore(): StoreData {
  const adminPass = process.env.ADMIN_DEMO_PASSWORD || 'Admin@2026!';
  const userPass = process.env.USER_DEMO_PASSWORD || 'Trader@2026!';
  const now = new Date().toISOString();

  return {
    users: [
      {
        id: 'usr_admin_1',
        name: 'System Administrator',
        email: 'admin@signaldesk.in',
        passwordHash: hashPassword(adminPass),
        role: 'admin',
        status: 'active',
        pushEnabled: true,
        emailEnabled: true,
        createdAt: now,
      },
      {
        id: 'usr_trader_1',
        name: 'Aarav Mehta',
        email: 'trader@signaldesk.in',
        passwordHash: hashPassword(userPass),
        role: 'user',
        status: 'active',
        pushEnabled: true,
        emailEnabled: true,
        createdAt: now,
      },
    ],
    brokers: {
      upstox: {
        enabled: false,
        apiKey: '',
        apiSecret: '',
        accessToken: '',
        redirectUri: '',
        lastTestedAt: null,
        lastStatus: 'Not configured',
      },
      angelone: {
        enabled: false,
        apiKey: '',
        clientCode: '',
        mpin: '',
        jwtToken: '',
        refreshToken: '',
        feedToken: '',
        totpSecret: '',
        lastTestedAt: null,
        lastStatus: 'Not configured',
      },
    },
    smtpConfig: createDefaultSmtpConfig(),
    emailLogs: [],
    emailedEventKeys: [],
    alerts: [
      {
        id: 'alt_seed_1',
        userId: 'usr_trader_1',
        symbol: 'RELIANCE',
        companyName: 'Reliance Industries Ltd',
        side: 'BUY',
        condition: 'vwap_breakout',
        threshold: 0,
        active: true,
        triggered: false,
        lastMessage: 'Monitoring intraday VWAP breakout',
        lastTriggeredAt: null,
        createdAt: now,
      },
      {
        id: 'alt_seed_2',
        userId: 'usr_trader_1',
        symbol: 'HDFCBANK',
        companyName: 'HDFC Bank Ltd',
        side: 'SELL',
        condition: 'rsi_above',
        threshold: 70,
        active: true,
        triggered: false,
        lastMessage: 'Monitoring RSI(14) >= 70 overbought threshold',
        lastTriggeredAt: null,
        createdAt: now,
      },
    ],
    signalHistory: [],
    lockedSignals: [],
    paperAccounts: [],
    paperTrades: [],
    researchLog: [],
  };
}

let cachedStore: StoreData | null = null;

export function readStore(): StoreData {
  if (cachedStore) return cachedStore;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const initial = createInitialStore();
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    cachedStore = initial;
    return initial;
  }
  const raw = fs.readFileSync(STORE_PATH, 'utf8');
  const parsed = JSON.parse(raw) as StoreData;
  if (!Array.isArray(parsed.signalHistory)) {
    parsed.signalHistory = [];
  }
  if (!Array.isArray(parsed.lockedSignals)) {
    parsed.lockedSignals = [];
  }
  if (!Array.isArray(parsed.paperAccounts)) {
    parsed.paperAccounts = [];
  }
  if (!Array.isArray(parsed.paperTrades)) {
    parsed.paperTrades = [];
  }
  if (!parsed.smtpConfig) {
    parsed.smtpConfig = createDefaultSmtpConfig();
  } else {
    parsed.smtpConfig = { ...createDefaultSmtpConfig(), ...parsed.smtpConfig };
  }
  if (!Array.isArray(parsed.emailLogs)) {
    parsed.emailLogs = [];
  }
  if (!Array.isArray(parsed.emailedEventKeys)) {
    parsed.emailedEventKeys = [];
  }
  if (Array.isArray(parsed.users)) {
    for (const u of parsed.users) {
      if (typeof u.emailEnabled !== 'boolean') {
        u.emailEnabled = true;
      }
    }
  }
  if (parsed.brokers?.angelone) {
    parsed.brokers.angelone.mpin = parsed.brokers.angelone.mpin || '';
    parsed.brokers.angelone.refreshToken = parsed.brokers.angelone.refreshToken || '';
  }
  cachedStore = parsed;
  return cachedStore;
}

export function writeStore(next: StoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  cachedStore = next;
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 6) return '••••••';
  return `${value.slice(0, 2)}••••••${value.slice(-4)}`;
}
