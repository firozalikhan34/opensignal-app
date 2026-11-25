import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { GroundingSource, MorningBrief } from './storage.ts';

export interface SignalSummaryInput {
  symbol: string;
  name: string;
  sector: string;
  direction: 'BUY' | 'SELL';
  ltp: number;
  rsi14: number;
  macdHist: number;
  vwap: number;
  volSurge: number;
  mtfAligned?: number;
  backtestWinRate?: number;
  pcr?: number;
  sectorStatus?: string;
}

export interface LongTermInput {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  drawdownFromHighPct: number;
}

export interface IndexSummaryInput {
  label: string;
  ltp: number;
  changePct: number;
}

export interface MarketNewsInput {
  title: string;
  uri: string;
  source: string;
  publishedAt: string;
}

export interface VixInput {
  value: number;
  regime: string;
  advisory: string;
}

export interface SectorInput {
  sector: string;
  avgChangePct: number;
  relativeStrength: number;
  status: string;
}

export interface GeminiResearchResult {
  brief: MorningBrief | null;
  error: string | null;
  isRateLimited?: boolean;
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model response did not contain a valid JSON object');
  }
  return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

function formatGeminiError(err: unknown): { message: string; isRateLimited: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || raw.includes('quota')) {
    return {
      message:
        'Gemini API quota limit reached (429 RESOURCE_EXHAUSTED). Wait for quota reset or select a billing-enabled API key in Settings > Secrets. Live market prices and Python technical signals remain active.',
      isRateLimited: true,
    };
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return {
      message:
        'Gemini API key is invalid or unauthorized. Verify GEMINI_API_KEY in Settings > Secrets.',
      isRateLimited: false,
    };
  }
  return { message: raw.slice(0, 220), isRateLimited: false };
}

export async function generateMorningResearch(
  intradaySignals: SignalSummaryInput[],
  longTermPicks: LongTermInput[],
  indices: IndexSummaryInput[] = [],
  marketNews: MarketNewsInput[] = [],
  vixRegime?: VixInput,
  sectorRotation: SectorInput[] = []
): Promise<GeminiResearchResult> {
  const ai = getAiClient();
  if (!ai) {
    return {
      brief: null,
      error:
        'GEMINI_API_KEY is not configured in Settings > Secrets. Add it to enable AI market news synthesis.',
      isRateLimited: false,
    };
  }

  const indexList = indices
    .map((i) => `${i.label}: ${i.ltp.toLocaleString('en-IN')} (${i.changePct >= 0 ? '+' : ''}${i.changePct}%)`)
    .join(' | ');

  const sectorBlock = sectorRotation
    .slice(0, 5)
    .map((s) => `${s.sector}: ${s.avgChangePct >= 0 ? '+' : ''}${s.avgChangePct}% (RS ${s.relativeStrength >= 0 ? '+' : ''}${s.relativeStrength}%, ${s.status})`)
    .join(' | ');

  const newsBlock =
    marketNews.length > 0
      ? marketNews.map((n, idx) => `${idx + 1}. [${n.source}] ${n.title}`).join('\n')
      : 'No live RSS headlines fetched; evaluate using index momentum and stock technicals.';

  const intradayList = intradaySignals
    .map(
      (s) =>
        `${s.symbol} (${s.name}, ${s.sector}) — Python Signal: ${s.direction}, LTP: ₹${s.ltp}, RSI14: ${s.rsi14}, MACD Hist: ${s.macdHist}, VWAP: ₹${s.vwap}, Vol Surge: ${s.volSurge}x, MTF: ${s.mtfAligned ?? 2}/3, PCR: ${s.pcr ?? 1.0}, Backtest WinRate: ${s.backtestWinRate ?? 55}%, Sector: ${s.sectorStatus ?? 'INLINE'}`
    )
    .join('\n');

  const ltList = longTermPicks
    .map(
      (p) =>
        `${p.symbol} (${p.name}, ${p.sector}) — LTP: ₹${p.ltp}, Drawdown from 3M High: ${p.drawdownFromHighPct}%`
    )
    .join('\n');

  const prompt = `You are an institutional Indian equity market research analyst preparing the intraday Morning Research Brief for NSE/BSE traders.

Live Benchmark Indices:
${indexList || 'NIFTY 50, SENSEX, BANK NIFTY'}

India VIX Volatility Regime:
${vixRegime ? `VIX ${vixRegime.value} (${vixRegime.regime}) — ${vixRegime.advisory}` : 'Normal Volatility'}

Sector Relative Strength Rotation vs NIFTY 50:
${sectorBlock || 'Balanced across sectors'}

Latest Indian Market News Headlines:
${newsBlock}

Top Intraday Technical Candidates (ranked by Python multi-factor engine):
${intradayList}

Top Long-Term Accumulation Candidates:
${ltList}

Return ONLY a valid JSON object matching this exact structure:
{
  "headline": "Concise 8-12 word morning market summary headline",
  "marketBias": "BULLISH" | "BEARISH" | "NEUTRAL_VOLATILE",
  "niftyOutlook": "2 sentences summarizing index tone (NIFTY/SENSEX/Bank Nifty), VIX volatility regime, and intraday expectation",
  "globalCues": "1-2 sentences synthesizing the headlines above, sector rotation leaders/laggards, and institutional cues",
  "volatilityWarning": "1 clear risk management note for capital protection during today's session",
  "keyCatalysts": [
    "Catalyst bullet 1",
    "Catalyst bullet 2",
    "Catalyst bullet 3"
  ],
  "signalInsights": {
    "SYMBOL": {
      "newsCatalyst": "1 concise sentence linking news/sector factor to the stock",
      "macroFactor": "Short label like Sector Tailwind / Rate Sensitivity / Earnings Momentum",
      "riskNote": "1 concise risk note",
      "sentimentScore": 0.45,
      "sentimentLabel": "BULLISH" | "BEARISH" | "NEUTRAL",
      "eventRisk": "LOW" | "ELEVATED" | "HIGH_EVENT_RISK",
      "eventReason": "Short 5-8 word note on earnings/RBI/regulatory event risk"
    }
  },
  "longTermThemes": {
    "SYMBOL": "1-2 sentence fundamental & sector thesis for 6-12 month holding"
  }
}`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    });

    const text = response.text || '';
    const parsed = extractJsonObject(text);

    const groundingSources: GroundingSource[] = [];
    const seen = new Set<string>();
    for (const article of marketNews) {
      if (article.uri && !seen.has(article.uri)) {
        try {
          const parsedUrl = new URL(article.uri);
          if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
            seen.add(article.uri);
            groundingSources.push({
              title: `${article.source}: ${article.title}`,
              uri: article.uri,
            });
          }
        } catch {
          // Ignore malformed URLs
        }
      }
    }

    const rawBias = String(parsed.marketBias || 'NEUTRAL_VOLATILE').toUpperCase();
    const marketBias: MorningBrief['marketBias'] =
      rawBias === 'BULLISH' || rawBias === 'BEARISH' ? rawBias : 'NEUTRAL_VOLATILE';

    const brief: MorningBrief = {
      headline: String(parsed.headline || 'Indian Equities Morning Research Brief'),
      marketBias,
      niftyOutlook: String(parsed.niftyOutlook || ''),
      globalCues: String(parsed.globalCues || ''),
      volatilityWarning: String(parsed.volatilityWarning || ''),
      keyCatalysts: Array.isArray(parsed.keyCatalysts)
        ? parsed.keyCatalysts.map((c) => String(c)).slice(0, 4)
        : [],
      signalInsights: (parsed.signalInsights as MorningBrief['signalInsights']) || {},
      longTermThemes: (parsed.longTermThemes as MorningBrief['longTermThemes']) || {},
      groundingSources: groundingSources.slice(0, 6),
      generatedAt: new Date().toISOString(),
      engineStatus: 'gemini_live',
    };

    return { brief, error: null, isRateLimited: false };
  } catch (err) {
    const formatted = formatGeminiError(err);
    return {
      brief: null,
      error: formatted.message,
      isRateLimited: formatted.isRateLimited,
    };
  }
}
