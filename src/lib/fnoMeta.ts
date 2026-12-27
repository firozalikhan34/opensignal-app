import type { OptionStructure } from '../types';

export interface FnoContractMeta {
  symbol: string;
  exchange: 'NSE' | 'BSE';
  isIndex: boolean;
  lotSize: number;
  strikeStep: number;
  marginPct: number; // Indicative SPAN + Exposure margin % for Futures
  hasActiveFnoContract: boolean;
}

const FNO_REGISTRY: Record<string, FnoContractMeta> = {
  // Core & F&O Indices (indicative NSE/BSE lot sizes & strike intervals)
  NIFTY50: {
    symbol: 'NIFTY50',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 75,
    strikeStep: 50,
    marginPct: 12,
    hasActiveFnoContract: true,
  },
  SENSEX: {
    symbol: 'SENSEX',
    exchange: 'BSE',
    isIndex: true,
    lotSize: 20,
    strikeStep: 100,
    marginPct: 12,
    hasActiveFnoContract: true,
  },
  BANKNIFTY: {
    symbol: 'BANKNIFTY',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 30,
    strikeStep: 100,
    marginPct: 13,
    hasActiveFnoContract: true,
  },
  FINNIFTY: {
    symbol: 'FINNIFTY',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 65,
    strikeStep: 50,
    marginPct: 13,
    hasActiveFnoContract: true,
  },
  MIDCPNIFTY: {
    symbol: 'MIDCPNIFTY',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 120,
    strikeStep: 25,
    marginPct: 14,
    hasActiveFnoContract: true,
  },
  NIFTYMID100: {
    symbol: 'NIFTYMID100',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 50,
    strikeStep: 100,
    marginPct: 15,
    hasActiveFnoContract: false,
  },
  // Sectoral Indices (reference sizing for tracking)
  NIFTYIT: {
    symbol: 'NIFTYIT',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 25,
    strikeStep: 100,
    marginPct: 15,
    hasActiveFnoContract: false,
  },
  NIFTYAUTO: {
    symbol: 'NIFTYAUTO',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 25,
    strikeStep: 100,
    marginPct: 15,
    hasActiveFnoContract: false,
  },
  NIFTYPHARMA: {
    symbol: 'NIFTYPHARMA',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 25,
    strikeStep: 100,
    marginPct: 15,
    hasActiveFnoContract: false,
  },
  NIFTYMETAL: {
    symbol: 'NIFTYMETAL',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 50,
    strikeStep: 50,
    marginPct: 16,
    hasActiveFnoContract: false,
  },
  NIFTYPSUBANK: {
    symbol: 'NIFTYPSUBANK',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 50,
    strikeStep: 50,
    marginPct: 16,
    hasActiveFnoContract: false,
  },
  NIFTYENERGY: {
    symbol: 'NIFTYENERGY',
    exchange: 'NSE',
    isIndex: true,
    lotSize: 25,
    strikeStep: 100,
    marginPct: 15,
    hasActiveFnoContract: false,
  },

  // Flagship NSE F&O Stocks (indicative NSE lot sizes & strike intervals)
  RELIANCE: { symbol: 'RELIANCE', exchange: 'NSE', isIndex: false, lotSize: 500, strikeStep: 10, marginPct: 18, hasActiveFnoContract: true },
  TCS: { symbol: 'TCS', exchange: 'NSE', isIndex: false, lotSize: 175, strikeStep: 20, marginPct: 17, hasActiveFnoContract: true },
  HDFCBANK: { symbol: 'HDFCBANK', exchange: 'NSE', isIndex: false, lotSize: 550, strikeStep: 10, marginPct: 17, hasActiveFnoContract: true },
  ICICIBANK: { symbol: 'ICICIBANK', exchange: 'NSE', isIndex: false, lotSize: 700, strikeStep: 10, marginPct: 17, hasActiveFnoContract: true },
  INFY: { symbol: 'INFY', exchange: 'NSE', isIndex: false, lotSize: 400, strikeStep: 10, marginPct: 17, hasActiveFnoContract: true },
  SBIN: { symbol: 'SBIN', exchange: 'NSE', isIndex: false, lotSize: 750, strikeStep: 10, marginPct: 19, hasActiveFnoContract: true },
  AXISBANK: { symbol: 'AXISBANK', exchange: 'NSE', isIndex: false, lotSize: 625, strikeStep: 10, marginPct: 18, hasActiveFnoContract: true },
  KOTAKBANK: { symbol: 'KOTAKBANK', exchange: 'NSE', isIndex: false, lotSize: 400, strikeStep: 10, marginPct: 17, hasActiveFnoContract: true },
  BHARTIARTL: { symbol: 'BHARTIARTL', exchange: 'NSE', isIndex: false, lotSize: 475, strikeStep: 20, marginPct: 18, hasActiveFnoContract: true },
  LT: { symbol: 'LT', exchange: 'NSE', isIndex: false, lotSize: 150, strikeStep: 50, marginPct: 18, hasActiveFnoContract: true },
  SUNPHARMA: { symbol: 'SUNPHARMA', exchange: 'NSE', isIndex: false, lotSize: 350, strikeStep: 20, marginPct: 18, hasActiveFnoContract: true },
  BAJFINANCE: { symbol: 'BAJFINANCE', exchange: 'NSE', isIndex: false, lotSize: 125, strikeStep: 10, marginPct: 20, hasActiveFnoContract: true },
  HCLTECH: { symbol: 'HCLTECH', exchange: 'NSE', isIndex: false, lotSize: 350, strikeStep: 10, marginPct: 18, hasActiveFnoContract: true },
  MARUTI: { symbol: 'MARUTI', exchange: 'NSE', isIndex: false, lotSize: 50, strikeStep: 100, marginPct: 18, hasActiveFnoContract: true },
  'M&M': { symbol: 'M&M', exchange: 'NSE', isIndex: false, lotSize: 200, strikeStep: 50, marginPct: 19, hasActiveFnoContract: true },
  ITC: { symbol: 'ITC', exchange: 'NSE', isIndex: false, lotSize: 1600, strikeStep: 2.5, marginPct: 16, hasActiveFnoContract: true },
  TITAN: { symbol: 'TITAN', exchange: 'NSE', isIndex: false, lotSize: 175, strikeStep: 50, marginPct: 18, hasActiveFnoContract: true },
  TATASTEEL: { symbol: 'TATASTEEL', exchange: 'NSE', isIndex: false, lotSize: 5500, strikeStep: 2.5, marginPct: 22, hasActiveFnoContract: true },
  ADANIENT: { symbol: 'ADANIENT', exchange: 'NSE', isIndex: false, lotSize: 300, strikeStep: 50, marginPct: 28, hasActiveFnoContract: true },
  HAL: { symbol: 'HAL', exchange: 'NSE', isIndex: false, lotSize: 150, strikeStep: 50, marginPct: 22, hasActiveFnoContract: true },
};

export function hasFnoMeta(symbol: string): boolean {
  return Boolean(FNO_REGISTRY[symbol.toUpperCase()]);
}

export function getFnoMeta(symbol: string, spotPrice = 1000): FnoContractMeta {
  const key = symbol.toUpperCase();
  if (FNO_REGISTRY[key]) {
    return FNO_REGISTRY[key];
  }
  // Fallback estimate for searched NSE stocks not explicitly listed above
  const safePrice = Math.max(spotPrice, 10);
  const strikeStep =
    safePrice >= 10000 ? 100 : safePrice >= 3000 ? 50 : safePrice >= 1000 ? 20 : safePrice >= 300 ? 10 : 5;
  const approxContractVal = 650000; // Target ~₹6.5L NSE contract size
  const estLot = Math.max(25, Math.round(approxContractVal / safePrice / 25) * 25);
  return {
    symbol: key,
    exchange: 'NSE',
    isIndex: false,
    lotSize: estLot,
    strikeStep,
    marginPct: 20,
    hasActiveFnoContract: false,
  };
}

export interface StrikeSuggestion {
  moneyness: 'ITM' | 'ATM' | 'OTM';
  label: string;
  strike: number;
  contractLabel: string;
  delta: number;
  estPremium: number;
  estT1GainPerUnit: number;
  estT2GainPerUnit: number;
  estSlLossPerUnit: number;
  riskProfile: string;
}

export interface StrikeMatrix {
  optionType: 'CE' | 'PE';
  atmStrike: number;
  strikes: StrikeSuggestion[];
  optionStructure?: OptionStructure;
}

function roundToStep(price: number, step: number): number {
  const rounded = Math.round(price / step) * step;
  return step < 1 || !Number.isInteger(step) ? Number(rounded.toFixed(1)) : rounded;
}

export function suggestOptionStrikes(
  spotPrice: number,
  direction: 'BUY' | 'SELL',
  meta: FnoContractMeta,
  entryPrice: number,
  target1: number,
  target2: number,
  stopLoss: number,
  optionStructure?: OptionStructure
): StrikeMatrix {
  const optionType: 'CE' | 'PE' = direction === 'BUY' ? 'CE' : 'PE';
  const atmStrike = roundToStep(spotPrice, meta.strikeStep);
  const step = meta.strikeStep;

  const itmStrike = direction === 'BUY' ? atmStrike - step : atmStrike + step;
  const otmStrike = direction === 'BUY' ? atmStrike + step : atmStrike - step;

  // Indicative weekly/monthly ATM premium heuristic based on index vs stock volatility
  const baseAtmPct = meta.isIndex ? 0.0085 : 0.022;
  const baseAtmPrem = Math.max(meta.isIndex ? 45 : 8, Number((spotPrice * baseAtmPct).toFixed(1)));

  const t1Move = Math.abs(target1 - entryPrice);
  const t2Move = Math.abs(target2 - entryPrice);
  const slMove = Math.abs(entryPrice - stopLoss);

  const specs: Array<{
    moneyness: 'ITM' | 'ATM' | 'OTM';
    label: string;
    strike: number;
    delta: number;
    premFactor: number;
    riskProfile: string;
  }> = [
    {
      moneyness: 'ITM',
      label: '1-Step ITM',
      strike: itmStrike,
      delta: 0.65,
      premFactor: 1.55,
      riskProfile: 'Higher delta · Lower theta decay',
    },
    {
      moneyness: 'ATM',
      label: 'ATM (Recommended)',
      strike: atmStrike,
      delta: 0.5,
      premFactor: 1.0,
      riskProfile: 'Best liquidity · Balanced R:R',
    },
    {
      moneyness: 'OTM',
      label: '1-Step Near-OTM',
      strike: otmStrike,
      delta: 0.35,
      premFactor: 0.58,
      riskProfile: 'Lower premium · Needs sharp move',
    },
  ];

  const strikes: StrikeSuggestion[] = specs.map((sp) => {
    const estPremium = Number(Math.max(2, baseAtmPrem * sp.premFactor).toFixed(1));
    const estT1GainPerUnit = Number((t1Move * sp.delta).toFixed(2));
    const estT2GainPerUnit = Number((t2Move * sp.delta).toFixed(2));
    const estSlLossPerUnit = Number(Math.min(estPremium, slMove * sp.delta).toFixed(2));
    const strikeStr = Number.isInteger(sp.strike) ? String(sp.strike) : sp.strike.toFixed(1);
    return {
      moneyness: sp.moneyness,
      label: sp.label,
      strike: sp.strike,
      contractLabel: `${meta.symbol} ${strikeStr} ${optionType}`,
      delta: sp.delta,
      estPremium,
      estT1GainPerUnit,
      estT2GainPerUnit,
      estSlLossPerUnit,
      riskProfile: sp.riskProfile,
    };
  });

  return {
    optionType,
    atmStrike,
    strikes,
    optionStructure,
  };
}

export interface FnoChargesBreakdown {
  buyTurnover: number;
  sellTurnover: number;
  totalTurnover: number;
  brokerage: number;
  stt: number;
  exchangeCharges: number;
  sebiCharges: number;
  stampDuty: number;
  gst: number;
  totalCharges: number;
  breakevenPoints: number;
}

export function estimateFnoCharges(
  mode: 'FUTURES' | 'OPTIONS',
  exchange: 'NSE' | 'BSE',
  buyPrice: number,
  sellPrice: number,
  qty: number
): FnoChargesBreakdown {
  const buyTurnover = Math.max(0, buyPrice * qty);
  const sellTurnover = Math.max(0, sellPrice * qty);
  const totalTurnover = buyTurnover + sellTurnover;

  const brokerage = 40; // ₹20 buy + ₹20 sell flat discount brokerage
  const stt = mode === 'OPTIONS' ? sellTurnover * 0.001 : sellTurnover * 0.0002;
  const exchRate =
    mode === 'OPTIONS'
      ? exchange === 'BSE'
        ? 0.000325
        : 0.0003503
      : exchange === 'BSE'
      ? 0.000005
      : 0.0000173;
  const exchangeCharges = totalTurnover * exchRate;
  const sebiCharges = totalTurnover * 0.000001; // ₹10 per crore
  const stampDuty = mode === 'OPTIONS' ? buyTurnover * 0.00003 : buyTurnover * 0.00002;
  const gst = (brokerage + exchangeCharges + sebiCharges) * 0.18;

  const totalCharges = brokerage + stt + exchangeCharges + sebiCharges + stampDuty + gst;
  const breakevenPoints = qty > 0 ? totalCharges / qty : 0;

  return {
    buyTurnover,
    sellTurnover,
    totalTurnover,
    brokerage,
    stt,
    exchangeCharges,
    sebiCharges,
    stampDuty,
    gst,
    totalCharges,
    breakevenPoints,
  };
}
