import test from 'node:test';
import assert from 'node:assert/strict';
import { createNifty500Worker } from '../server/nifty500Worker.ts';

const start = '2027-01-04T13:30:00+05:30';
function batch(index: number, now: Date) {
  return {
    ok: true, status: 'OK' as const, batchIndex: index, batchCount: 10, universeSize: 500,
    attempted: 50, analyzed: 45, legacyCount: 28, missingLegacy: [],
    reasonCounts: { WATCH_CANDIDATE: 1, ANALYZED_NO_WATCH: 44, LOW_LIQUIDITY: 5 },
    candidates: [{ symbol: 'S' + index, name: 'Fixture', sector: 'Test', direction: 'BUY' as const,
      ltp: 100, score: 9, volumeSurge: 1.2, alignedTimeframes: 2,
      candleAt: new Date(now.getTime() - 15 * 60_000).toISOString(), status: 'WATCH_ONLY' as const }],
  };
}

test('covers ten batches and replaces rather than double counting on rollover', async () => {
  const now = new Date(start);
  const calls: number[] = [];
  const worker = createNifty500Worker(async i => { calls.push(i); return batch(i, now); }, () => now, () => true);
  for (let i = 0; i < 11; i++) await worker.tick();
  assert.deepEqual(calls, [0,1,2,3,4,5,6,7,8,9,0]);
  const s = worker.snapshot();
  assert.equal(s.attempted, 500);
  assert.equal(s.analyzed, 450);
  assert.equal(s.reasonCounts.LOW_LIQUIDITY, 50);
  assert.equal(s.candidates.length, 10);
});

test('failure moves to next batch without falsely claiming coverage', async () => {
  const now = new Date(start);
  const worker = createNifty500Worker(async i => { if (i === 0) throw Error('Provider down'); return batch(i, now); }, () => now, () => true);
  await worker.tick();
  assert.equal(worker.snapshot().status, 'DEGRADED');
  assert.equal(worker.snapshot().attempted, 0);
  assert.equal(worker.snapshot().nextBatchIndex, 1);
  await worker.tick();
  assert.equal(worker.snapshot().attempted, 50);
});

test('stale watch candidates expire and next IST day clears coverage', async () => {
  let now = new Date(start);
  const worker = createNifty500Worker(async i => batch(i, now), () => now, () => true);
  await worker.tick();
  assert.equal(worker.snapshot().candidates.length, 1);
  now = new Date(now.getTime() + 21 * 60_000);
  assert.equal(worker.snapshot().candidates.length, 0);
  now = new Date('2027-01-05T10:00:00+05:30');
  assert.equal(worker.snapshot().attempted, 0);
  assert.equal(worker.snapshot().nextBatchIndex, 0);
});

test('disabled and closed market do not call provider', async () => {
  let now = new Date(start);
  let enabled = false;
  let calls = 0;
  const worker = createNifty500Worker(async i => { calls++; return batch(i, now); }, () => now, () => enabled);
  await worker.tick();
  assert.equal(worker.snapshot().status, 'NOT_CONFIGURED');
  enabled = true;
  now = new Date('2027-01-04T16:00:00+05:30');
  await worker.tick();
  assert.equal(worker.snapshot().status, 'MARKET_CLOSED');
  assert.equal(calls, 0);
});

test('concurrent ticks never overlap', async () => {
  const now = new Date(start);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const worker = createNifty500Worker(async i => { calls++; await gate; return batch(i, now); }, () => now, () => true);
  const first = worker.tick();
  await worker.tick();
  assert.equal(calls, 1);
  release();
  await first;
  assert.equal(worker.snapshot().attempted, 50);
});
