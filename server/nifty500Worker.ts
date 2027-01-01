import { runPythonEngine } from './pythonBridge.ts';

interface WatchCandidate {
  symbol: string;
  name: string;
  sector: string;
  direction: 'BUY' | 'SELL';
  ltp: number;
  score: number;
  volumeSurge: number;
  alignedTimeframes: number;
  candleAt: string;
  status: 'WATCH_ONLY';
}
interface Batch {
  ok: boolean;
  error?: string;
  status: 'OK' | 'MARKET_CLOSED';
  batchIndex: number;
  batchCount: number;
  universeSize: number;
  legacyCount?: number;
  missingLegacy?: string[];
  attempted?: number;
  analyzed?: number;
  reasonCounts?: Record<string, number>;
  candidates?: WatchCandidate[];
  scanStartedAt?: string;
}
type RunBatch = (index: number) => Promise<Batch>;

function istDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function inMarketHours(now: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return !['Sat', 'Sun'].includes(get('weekday')) && minutes >= 570 && minutes < 930;
}

export function createNifty500Worker(
  runBatch: RunBatch,
  now: () => Date = () => new Date(),
  enabled: () => boolean = () => Boolean(process.env.NIFTY500_CSV_PATH),
) {
  let session = '';
  let nextBatch = 0;
  let running = false;
  let lastError: string | null = null;
  let lastScanAt: string | null = null;
  let missingLegacy: string[] = [];
  let legacyCount: number | null = null;
  const batches = new Map<number, Batch>();

  function resetDay() {
    const day = istDay(now());
    if (day !== session) {
      session = day; nextBatch = 0; batches.clear();
      lastError = null; lastScanAt = null; missingLegacy = []; legacyCount = null;
    }
  }
  function snapshot() {
    resetDay();
    const current = now();
    const open = inMarketHours(current);
    const reasons: Record<string, number> = {};
    let attempted = 0, analyzed = 0;
    const candidates = new Map<string, WatchCandidate>();
    for (const b of batches.values()) {
      attempted += b.attempted || 0;
      analyzed += b.analyzed || 0;
      for (const [reason, count] of Object.entries(b.reasonCounts || {})) reasons[reason] = (reasons[reason] || 0) + count;
      for (const c of b.candidates || []) {
        const age = current.getTime() - Date.parse(c.candleAt);
        if (open && c.status === 'WATCH_ONLY' && Number.isFinite(age) && age >= 0 && age <= 35 * 60_000) candidates.set(c.symbol, c);
      }
    }
    const active = enabled();
    return { sessionDateIST: session, status: !active ? 'NOT_CONFIGURED' : !open ? 'MARKET_CLOSED' : running ? 'SCANNING' : lastError ? 'DEGRADED' : batches.size ? 'READY' : 'WAITING',
      universeSize: 500, batchesCovered: batches.size, batchCount: 10, nextBatchIndex: nextBatch,
      attempted, analyzed, reasonCounts: reasons, lastScanAt, lastError, legacyCount, missingLegacy,
      candidates: active ? [...candidates.values()].sort((a, b) => b.score - a.score || b.volumeSurge - a.volumeSurge) : [] };
  }
  async function tick() {
    if (running) return;
    resetDay();
    if (!enabled() || !inMarketHours(now())) return;
    running = true;
    const scanDay = session;
    const index = nextBatch;
    try {
      const batch = await runBatch(index);
      if (!batch.ok) throw new Error(batch.error || 'Scanner unavailable');
      if (batch.status === 'MARKET_CLOSED') return;
      if (batch.status !== 'OK' || batch.batchIndex !== index || batch.batchCount !== 10 || batch.universeSize !== 500 || batch.attempted !== 50) throw new Error('Invalid scanner batch response');
      if (istDay(now()) !== scanDay || !inMarketHours(now())) return;
      batches.set(index, batch);
      nextBatch = (index + 1) % 10;
      lastScanAt = now().toISOString();
      lastError = null;
      legacyCount = batch.legacyCount ?? null;
      missingLegacy = batch.missingLegacy || [];
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Scanner failed';
      // Do not retain outdated candidates from a failed refresh. Move on so a
      // single failed batch cannot starve all later constituents.
      if (istDay(now()) === scanDay) {
        batches.delete(index);
        nextBatch = (index + 1) % 10;
      }
    } finally {
      running = false;
    }
  }
  return { tick, snapshot };
}

export const nifty500Worker = createNifty500Worker(index =>
  runPythonEngine<Batch>({ command: 'scan_nifty500_batch', batchIndex: index }, 120_000)
);

export function startNifty500Worker() {
  // Separate from live ticker/dashboard requests; never overlap Python scans.
  const cycle = async () => {
    await nifty500Worker.tick();
    setTimeout(() => { void cycle(); }, 30_000);
  };
  void cycle();
}
