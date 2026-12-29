import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { DeskCommitteeReview, GroundingSource, MorningBrief } from './storage.ts';

export interface SignalSummaryInput {
  symbol: string;
  name: string;
  sector: string;
  direction: 'BUY' | 'SELL';
  ltp: number;
  entryPrice: number;
  targetPrice1: number;
  targetPrice2?: number;
  stopLoss: number;
  target1Pct?: number;
  target2Pct?: number;
  dailyAtrPct?: number;
  riskRewardRatio: string;
  score: number;
  gatesPassed: number;
  failedGates: string[];
  rsi14: number;
  macdHist: number;
  vwap: number;
  volSurge: number;
  mtfAligned?: number;
  backtestWinRate?: number;
  pcr?: number;
  callWall?: number;
  putWall?: number;
  sectorStatus?: string;
  sectorRelativeStrength?: number;
  isLockedToday?: boolean;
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

function withGeminiTimeout<T>(promise: Promise<T>, ms = 30000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Gemini request timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function formatGeminiError(err: unknown): { message: string; isRateLimited: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || raw.includes('quota')) {
    return {
      message:
        'Gemini API quota limit reached (429 RESOURCE_EXHAUSTED). Wait for quota reset or select a billing-enabled API key in Settings > Secrets. Quantitative quality gates remain active.',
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
  shortlistCandidates: SignalSummaryInput[],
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
        'GEMINI_API_KEY is not configured in Settings > Secrets. Add it to activate the AI Trade Committee gatekeeper.',
      isRateLimited: false,
    };
  }

  const indexList = indices
    .map(
      (i) =>
        `${i.label}: ${i.ltp.toLocaleString('en-IN')} (${i.changePct >= 0 ? '+' : ''}${i.changePct}%)`
    )
    .join(' | ');

  const sectorBlock = sectorRotation
    .slice(0, 5)
    .map(
      (s) =>
        `${s.sector}: ${s.avgChangePct >= 0 ? '+' : ''}${s.avgChangePct}% (RS ${
          s.relativeStrength >= 0 ? '+' : ''
        }${s.relativeStrength}%, ${s.status})`
    )
    .join(' | ');

  const newsBlock =
    marketNews.length > 0
      ? marketNews.map((n, idx) => `${idx + 1}. [${n.source}] ${n.title}`).join('\n')
      : 'No live RSS headlines fetched; rely strictly on index tone, VIX regime, and quantitative structure.';

  const candidateList =
    shortlistCandidates.length > 0
      ? shortlistCandidates
          .map(
            (s) =>
              `${s.symbol} (${s.name}, ${s.sector}) — Side: ${s.direction}${
                s.isLockedToday ? ' [ALREADY_LOCKED_TODAY]' : ''
              }, Score: ${s.score}, Gates: ${s.gatesPassed}/6${
                s.failedGates.length ? ` (Missed: ${s.failedGates.join(', ')})` : ''
              }, LTP: ₹${s.ltp}, Entry: ₹${s.entryPrice}, T1: ₹${s.targetPrice1}${
                s.target1Pct ? ` (+${s.target1Pct.toFixed(2)}%)` : ''
              }, T2: ₹${s.targetPrice2 ?? s.targetPrice1}${
                s.target2Pct ? ` (+${s.target2Pct.toFixed(2)}%)` : ''
              }, SL: ₹${s.stopLoss}, DailyATR: ${
                s.dailyAtrPct ? `${s.dailyAtrPct.toFixed(2)}%` : 'N/A'
              }, R:R ${s.riskRewardRatio}, RSI14: ${s.rsi14}, MACD Hist: ${
                s.macdHist
              }, VWAP: ₹${s.vwap}, Vol Surge: ${s.volSurge}x, MTF: ${
                s.mtfAligned ?? 0
              }/3, PCR: ${s.pcr ?? 1.0}, CallWall: ₹${s.callWall ?? 0}, PutWall: ₹${
                s.putWall ?? 0
              }, Backtest Win: ${s.backtestWinRate ?? 55}%, Sector: ${
                s.sectorStatus ?? 'INLINE'
              } (${(s.sectorRelativeStrength ?? 0) >= 0 ? '+' : ''}${
                s.sectorRelativeStrength ?? 0
              }%)`
          )
          .join('\n')
      : '0 candidates passed the strict Stage-1 6-point quantitative filter today.';

  const ltList = longTermPicks
    .map(
      (p) =>
        `${p.symbol} (${p.name}, ${p.sector}) — LTP: ₹${p.ltp}, Drawdown from 3M High: ${p.drawdownFromHighPct}%`
    )
    .join('\n');

  const prompt = `You are the Chief Investment Risk Committee for an institutional Indian equity desk.
Your mandate is QUALITY OVER QUANTITY — no bulk noise and NO thin 1–2 point scalps. However, traders rely on at least 1–2 actionable, highest-conviction setups per active session when the Stage-1 shortlist contains viable candidates. Decide based on target expansion, technical alignment, market regime, VIX, options walls, backtest edge, and news/event risks which setups deserve approval.

Rules for your AI Rejection Committee review:
1. Review every candidate in the Stage-1 Quantitative Shortlist below. When the shortlist has viable setups, approve the top 1–2 highest-conviction setups (or more if clearly exceptional) — do NOT unnecessarily veto every candidate. Reserve standAside=true with approvedSetups=[] ONLY for extreme crash/panic/event-shock days or when the Stage-1 shortlist is empty.
2. Never invent new symbols outside the Quantitative Shortlist below.
3. Any candidate marked [ALREADY_LOCKED_TODAY] should remain in approvedSetups unless an acute HIGH_EVENT_RISK news shock occurred.
4. Prefer setups with clean T1/T2 expansion, clear Call Wall / Put Wall room, healthy RSI, and positive/acceptable backtest edge; downgrade/reject clearly inferior or trapped setups while ensuring the best 1–2 viable setups pass on normal trading days.
5. For every approved setup, assign grade A+ (5–6/6 gates and strong expansion) or A (best available high-conviction setup), and write a crisp 2-sentence institutional thesis AND a specific invalidationRule (price/VWAP/time condition that voids the trade).
6. For every rejected candidate from the shortlist, give a concise institutional reason why it was rejected.

Live Benchmark Indices:
${indexList || 'NIFTY 50, SENSEX, BANK NIFTY'}

India VIX Volatility Regime:
${vixRegime ? `VIX ${vixRegime.value} (${vixRegime.regime}) — ${vixRegime.advisory}` : 'Normal Volatility'}

Sector Relative Strength vs NIFTY 50:
${sectorBlock || 'Balanced across sectors'}

Latest Indian Market News Headlines:
${newsBlock}

Stage-1 Quantitative Shortlist (${shortlistCandidates.length} candidates passing core quant score & R:R/OI gates):
${candidateList}

Long-Term Accumulation Candidates:
${ltList}`;

  try {
    const response = await withGeminiTimeout(
      ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'Act as a disciplined Indian equities risk committee prioritizing quality over bulk noise while approving the top 1–2 highest-conviction viable setups on normal sessions (reserve standAside=true for extreme shock days or empty shortlists).',
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            marketBias: { type: Type.STRING },
            standAside: { type: Type.BOOLEAN },
            committeeVerdict: { type: Type.STRING },
            niftyOutlook: { type: Type.STRING },
            globalCues: { type: Type.STRING },
            volatilityWarning: { type: Type.STRING },
            keyCatalysts: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            approvedSetups: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  symbol: { type: Type.STRING },
                  grade: { type: Type.STRING },
                  thesis: { type: Type.STRING },
                  invalidationRule: { type: Type.STRING },
                },
                required: ['symbol', 'grade', 'thesis', 'invalidationRule'],
              },
            },
            rejectedByAi: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  symbol: { type: Type.STRING },
                  direction: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['symbol', 'direction', 'reason'],
              },
            },
            signalInsightsList: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  symbol: { type: Type.STRING },
                  newsCatalyst: { type: Type.STRING },
                  macroFactor: { type: Type.STRING },
                  riskNote: { type: Type.STRING },
                  sentimentScore: { type: Type.NUMBER },
                  sentimentLabel: { type: Type.STRING },
                  eventRisk: { type: Type.STRING },
                  eventReason: { type: Type.STRING },
                },
                required: [
                  'symbol',
                  'newsCatalyst',
                  'macroFactor',
                  'riskNote',
                  'sentimentScore',
                  'sentimentLabel',
                  'eventRisk',
                ],
              },
            },
            longTermThemesList: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  symbol: { type: Type.STRING },
                  theme: { type: Type.STRING },
                },
                required: ['symbol', 'theme'],
              },
            },
          },
          required: [
            'headline',
            'marketBias',
            'standAside',
            'committeeVerdict',
            'niftyOutlook',
            'globalCues',
            'volatilityWarning',
            'keyCatalysts',
            'approvedSetups',
            'rejectedByAi',
            'signalInsightsList',
            'longTermThemesList',
          ],
        },
      },
    }), 30000);

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText) as {
      headline?: string;
      marketBias?: string;
      standAside?: boolean;
      committeeVerdict?: string;
      niftyOutlook?: string;
      globalCues?: string;
      volatilityWarning?: string;
      keyCatalysts?: string[];
      approvedSetups?: Array<{
        symbol: string;
        grade: string;
        thesis: string;
        invalidationRule: string;
      }>;
      rejectedByAi?: Array<{
        symbol: string;
        direction: string;
        reason: string;
      }>;
      signalInsightsList?: Array<{
        symbol: string;
        newsCatalyst: string;
        macroFactor: string;
        riskNote: string;
        sentimentScore?: number;
        sentimentLabel?: string;
        eventRisk?: string;
        eventReason?: string;
      }>;
      longTermThemesList?: Array<{
        symbol: string;
        theme: string;
      }>;
    };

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

    const validSymbols = new Set(shortlistCandidates.map((c) => c.symbol));
    const candidateDirMap = new Map(shortlistCandidates.map((c) => [c.symbol, c.direction]));

    const approvedSetups: NonNullable<MorningBrief['approvedSetups']> = [];
    const seenApproved = new Set<string>();
    for (const item of parsed.approvedSetups || []) {
      const sym = String(item.symbol || '').trim().toUpperCase();
      if (!validSymbols.has(sym) || seenApproved.has(sym)) continue;
      seenApproved.add(sym);
      approvedSetups.push({
        symbol: sym,
        grade: String(item.grade || '').toUpperCase().includes('A+') ? 'A+' : 'A',
        thesis: String(item.thesis || '').trim(),
        invalidationRule: String(item.invalidationRule || '').trim(),
      });
    }

    const standAside = Boolean(parsed.standAside) || approvedSetups.length === 0;
    const rejectedByAi: NonNullable<MorningBrief['rejectedByAi']> = [];
    for (const r of parsed.rejectedByAi || []) {
      const sym = String(r.symbol || '').trim().toUpperCase();
      if (!sym || seenApproved.has(sym)) continue;
      const dir =
        candidateDirMap.get(sym) ||
        (String(r.direction || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY');
      rejectedByAi.push({
        symbol: sym,
        direction: dir,
        reason: String(r.reason || 'Vetoed by AI Risk Committee').trim(),
      });
    }

    // Ensure any shortlist candidate not in approvedSetups & not yet in rejectedByAi is recorded cleanly
    for (const cand of shortlistCandidates) {
      if (!seenApproved.has(cand.symbol) && !rejectedByAi.some((x) => x.symbol === cand.symbol)) {
        rejectedByAi.push({
          symbol: cand.symbol,
          direction: cand.direction,
          reason: standAside
            ? 'Session stand-aside posture — avoided lower-conviction entries'
            : 'Excluded by AI Committee in favor of higher-conviction setups',
        });
      }
    }

    const signalInsights: MorningBrief['signalInsights'] = {};
    for (const ins of parsed.signalInsightsList || []) {
      const sym = String(ins.symbol || '').trim().toUpperCase();
      if (!sym) continue;
      const rawSent = String(ins.sentimentLabel || 'NEUTRAL').toUpperCase();
      const rawRisk = String(ins.eventRisk || 'LOW').toUpperCase();
      signalInsights[sym] = {
        newsCatalyst: String(ins.newsCatalyst || ''),
        macroFactor: String(ins.macroFactor || ''),
        riskNote: String(ins.riskNote || ''),
        sentimentScore:
          typeof ins.sentimentScore === 'number' ? Number(ins.sentimentScore.toFixed(2)) : 0,
        sentimentLabel:
          rawSent === 'BULLISH' || rawSent === 'BEARISH' ? rawSent : 'NEUTRAL',
        eventRisk:
          rawRisk === 'HIGH_EVENT_RISK' || rawRisk === 'ELEVATED' ? rawRisk : 'LOW',
        eventReason: ins.eventReason ? String(ins.eventReason) : undefined,
      };
    }

    const longTermThemes: Record<string, string> = {};
    for (const lt of parsed.longTermThemesList || []) {
      const sym = String(lt.symbol || '').trim().toUpperCase();
      if (sym && lt.theme) {
        longTermThemes[sym] = String(lt.theme);
      }
    }

    const brief: MorningBrief = {
      headline: String(parsed.headline || 'Indian Equities AI Committee Brief'),
      marketBias,
      niftyOutlook: String(parsed.niftyOutlook || ''),
      globalCues: String(parsed.globalCues || ''),
      volatilityWarning: String(parsed.volatilityWarning || ''),
      keyCatalysts: Array.isArray(parsed.keyCatalysts)
        ? parsed.keyCatalysts.map((c) => String(c)).slice(0, 4)
        : [],
      signalInsights,
      longTermThemes,
      groundingSources: groundingSources.slice(0, 6),
      generatedAt: new Date().toISOString(),
      engineStatus: 'gemini_live',
      committeeVerdict: String(parsed.committeeVerdict || '').trim(),
      standAside,
      approvedSetups: standAside ? [] : approvedSetups,
      rejectedByAi,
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

export async function generateDeskCommitteeReview(
  deskTitle: string,
  deskScopeNote: string,
  shortlistCandidates: SignalSummaryInput[],
  benchmarks: IndexSummaryInput[] = [],
  marketNews: MarketNewsInput[] = [],
  vixRegime?: VixInput
): Promise<{
  review: DeskCommitteeReview | null;
  error: string | null;
  isRateLimited?: boolean;
}> {
  if (shortlistCandidates.length === 0) {
    return {
      review: {
        marketBias: 'NEUTRAL_VOLATILE',
        standAside: true,
        committeeVerdict: `Stand aside on ${deskTitle}: zero instruments cleared the Stage-1 quantitative quality gates.`,
        approvedSetups: [],
        rejectedByAi: [],
        generatedAt: new Date().toISOString(),
        engineStatus: 'python_technical_only',
      },
      error: null,
      isRateLimited: false,
    };
  }

  const ai = getAiClient();
  if (!ai) {
    return {
      review: null,
      error:
        'GEMINI_API_KEY is not configured in Settings > Secrets. Quantitative quality gates remain active.',
      isRateLimited: false,
    };
  }

  const benchmarkLine = benchmarks
    .map(
      (b) =>
        `${b.label}: ${b.ltp.toLocaleString('en-IN')} (${b.changePct >= 0 ? '+' : ''}${b.changePct}%)`
    )
    .join(' | ');

  const newsBlock =
    marketNews.length > 0
      ? marketNews
          .slice(0, 8)
          .map((n, idx) => `${idx + 1}. [${n.source}] ${n.title}`)
          .join('\n')
      : 'No live RSS headlines available; evaluate strictly using quantitative gates, benchmark tone, and VIX regime.';

  const candidateList = shortlistCandidates
    .map(
      (s) =>
        `${s.symbol} (${s.name}, ${s.sector}) — Side: ${s.direction}${
          s.isLockedToday ? ' [ALREADY_LOCKED_TODAY]' : ''
        }, Score: ${s.score}, Gates: ${s.gatesPassed}/6${
          s.failedGates.length ? ` (Missed: ${s.failedGates.join(', ')})` : ''
        }, LTP: ${s.ltp}, Entry: ${s.entryPrice}, T1: ${s.targetPrice1}${
          s.target1Pct ? ` (+${s.target1Pct.toFixed(2)}%)` : ''
        }, T2: ${s.targetPrice2 ?? s.targetPrice1}${
          s.target2Pct ? ` (+${s.target2Pct.toFixed(2)}%)` : ''
        }, SL: ${s.stopLoss}, DailyATR: ${
          s.dailyAtrPct ? `${s.dailyAtrPct.toFixed(2)}%` : 'N/A'
        }, R:R ${s.riskRewardRatio}, RSI14: ${s.rsi14}, MACD Hist: ${
          s.macdHist
        }, VWAP: ${s.vwap}, Participation/Vol: ${s.volSurge}x, MTF: ${
          s.mtfAligned ?? 0
        }/3, PCR: ${s.pcr ?? 1.0}, CallWall: ${s.callWall ?? 0}, PutWall: ${
          s.putWall ?? 0
        }, Backtest Win: ${s.backtestWinRate ?? 55}%, RS Status: ${
          s.sectorStatus ?? 'INLINE'
        } (${(s.sectorRelativeStrength ?? 0) >= 0 ? '+' : ''}${
          s.sectorRelativeStrength ?? 0
        }%)`
    )
    .join('\n');

  const prompt = `You are the Chief Risk Committee for the ${deskTitle} desk (${deskScopeNote}).
Your mandate is QUALITY OVER QUANTITY — NEVER issue bulk consecutive trades ("ek ke bad ek trade nhi") and NEVER issue thin-margin scalps. However, traders expect at least 1–2 top-conviction, actionable setups per active day when the Stage-1 shortlist contains viable candidates.

Rules:
1. Review every candidate in the Stage-1 Quantitative Shortlist below. When viable candidates exist, approve the top 1–2 highest-conviction setups (or more if clearly exceptional) rather than setting standAside=true unnecessarily. Reserve standAside=true with approvedSetups=[] ONLY for extreme crash/event-shock days or an empty shortlist.
2. Never invent symbols outside the Quantitative Shortlist below.
3. Any candidate marked [ALREADY_LOCKED_TODAY] should stay in approvedSetups unless an acute HIGH_EVENT_RISK shock occurred.
4. Reject correlated/redundant noise, thin-margin targets, or clearly trapped setups; prioritize the cleanest 1–2 setups with strong structure, room before Call/Put Wall, and sensible R:R.
5. For every approved setup, assign grade A+ or A, a concise 2-sentence institutional thesis, and a concrete invalidationRule.
6. For every rejected candidate from the shortlist, give a concise institutional disqualification reason.

Benchmarks:
${benchmarkLine || 'Live Indian benchmarks'}

India VIX Regime:
${vixRegime ? `VIX ${vixRegime.value} (${vixRegime.regime}) — ${vixRegime.advisory}` : 'Normal Volatility'}

Market News Headlines:
${newsBlock}

Stage-1 Quantitative Shortlist (${shortlistCandidates.length} candidates):
${candidateList}`;

  try {
    const response = await withGeminiTimeout(
      ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction: `Act as a disciplined institutional risk committee for ${deskTitle}. Avoid bulk noise, while approving the top 1–2 viable setups on normal sessions (reserve standAside=true for extreme shock days or empty shortlists).`,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            marketBias: { type: Type.STRING },
            standAside: { type: Type.BOOLEAN },
            committeeVerdict: { type: Type.STRING },
            approvedSetups: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  symbol: { type: Type.STRING },
                  grade: { type: Type.STRING },
                  thesis: { type: Type.STRING },
                  invalidationRule: { type: Type.STRING },
                },
                required: ['symbol', 'grade', 'thesis', 'invalidationRule'],
              },
            },
            rejectedByAi: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  symbol: { type: Type.STRING },
                  direction: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['symbol', 'direction', 'reason'],
              },
            },
          },
          required: ['marketBias', 'standAside', 'committeeVerdict', 'approvedSetups', 'rejectedByAi'],
        },
      },
    }), 30000);

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      marketBias?: string;
      standAside?: boolean;
      committeeVerdict?: string;
      approvedSetups?: Array<{
        symbol: string;
        grade: string;
        thesis: string;
        invalidationRule: string;
      }>;
      rejectedByAi?: Array<{
        symbol: string;
        direction: string;
        reason: string;
      }>;
    };

    const rawBias = String(parsed.marketBias || 'NEUTRAL_VOLATILE').toUpperCase();
    const marketBias: DeskCommitteeReview['marketBias'] =
      rawBias === 'BULLISH' || rawBias === 'BEARISH' ? rawBias : 'NEUTRAL_VOLATILE';

    const validSymbols = new Set(shortlistCandidates.map((c) => c.symbol));
    const candidateDirMap = new Map(shortlistCandidates.map((c) => [c.symbol, c.direction]));

    const approvedSetups: DeskCommitteeReview['approvedSetups'] = [];
    const seenApproved = new Set<string>();
    for (const item of parsed.approvedSetups || []) {
      const sym = String(item.symbol || '').trim().toUpperCase();
      if (!validSymbols.has(sym) || seenApproved.has(sym)) continue;
      seenApproved.add(sym);
      approvedSetups.push({
        symbol: sym,
        grade: String(item.grade || '').toUpperCase().includes('A+') ? 'A+' : 'A',
        thesis: String(item.thesis || '').trim(),
        invalidationRule: String(item.invalidationRule || '').trim(),
      });
    }

    const standAside = Boolean(parsed.standAside) || approvedSetups.length === 0;
    const rejectedByAi: DeskCommitteeReview['rejectedByAi'] = [];
    for (const r of parsed.rejectedByAi || []) {
      const sym = String(r.symbol || '').trim().toUpperCase();
      if (!sym || seenApproved.has(sym)) continue;
      const dir =
        candidateDirMap.get(sym) ||
        (String(r.direction || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY');
      rejectedByAi.push({
        symbol: sym,
        direction: dir,
        reason: String(r.reason || 'Vetoed by AI Risk Committee').trim(),
      });
    }

    for (const cand of shortlistCandidates) {
      if (!seenApproved.has(cand.symbol) && !rejectedByAi.some((x) => x.symbol === cand.symbol)) {
        rejectedByAi.push({
          symbol: cand.symbol,
          direction: cand.direction,
          reason: standAside
            ? 'Session stand-aside posture — avoided lower-conviction entries'
            : 'Excluded by AI Risk Committee after confluence & risk review',
        });
      }
    }

    return {
      review: {
        marketBias,
        standAside,
        committeeVerdict: String(parsed.committeeVerdict || '').trim(),
        approvedSetups: standAside ? [] : approvedSetups,
        rejectedByAi,
        generatedAt: new Date().toISOString(),
        engineStatus: 'gemini_live',
      },
      error: null,
      isRateLimited: false,
    };
  } catch (err) {
    const formatted = formatGeminiError(err);
    return {
      review: null,
      error: formatted.message,
      isRateLimited: formatted.isRateLimited,
    };
  }
}
