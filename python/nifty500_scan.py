"""Watch-only batch scanner: no synthetic inputs or order execution."""
from __future__ import annotations

import math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from statistics import median

from nifty500_universe import IST, candle_data_status, scan_batches


def valid_ohlcv(bars):
    try:
        for b in bars:
            o, h, l, c, v = (float(b[k]) for k in ('open', 'high', 'low', 'close', 'volume'))
            if not all(math.isfinite(x) for x in (o, h, l, c, v)) or l <= 0 or h < max(o, c, l) or l > min(o, c) or v < 0:
                return False
        return True
    except (KeyError, TypeError, ValueError):
        return False


def scan_nifty500_batch(universe, batch_index, fetch_candles, analyze, *, now=None,
                       min_turnover=50_000_000, workers=8):
    """Scan all members of one 50-stock batch; analysis is observation only.

    fetch_candles must provide genuine provider candles, never generated baselines.
    analyze receives (item, intraday, daily), using the existing quant engine.
    """
    now = now or datetime.now(IST)
    batches = scan_batches(universe, 50)
    if not isinstance(batch_index, int) or not 0 <= batch_index < len(batches):
        raise ValueError('Invalid batch index')
    if now.tzinfo is None or min_turnover < 0 or not 1 <= workers <= 12:
        raise ValueError('Invalid scanner configuration')
    now = now.astimezone(IST)
    minutes = now.hour * 60 + now.minute
    if now.weekday() >= 5 or not 570 <= minutes < 930:
        return {'status': 'MARKET_CLOSED', 'batchIndex': batch_index, 'batchCount': len(batches), 'universeSize': len(universe.instruments)}

    def process(item):
        symbol = item['symbol']
        if not item.get('intradayEligible', item.get('series','EQ') == 'EQ'):
            return 'NON_EQ_RESEARCH_ONLY', None
        try:
            intraday = fetch_candles(symbol, interval='15m', range_str='5d')
            daily = fetch_candles(symbol, interval='1d', range_str='3mo')
            if not intraday or not daily:
                return 'DATA_UNAVAILABLE', None
            raw = intraday['candles']
            # Use only bars completed at the start of this scan.
            bars = [b for b in raw if datetime.fromtimestamp(int(b['ts']), IST) + timedelta(minutes=15) <= now]
            status = candle_data_status(bars, source='YAHOO', expected_session=now.date(), now=now, max_age_minutes=35)
            if status != 'VALID':
                return status, None
            daily_bars = daily['candles']
            completed = [b for b in daily_bars if datetime.fromtimestamp(int(b['ts']), IST).date() < now.date()]
            if len(completed) < 50:
                return 'INSUFFICIENT_DAILY_BARS', None
            latest_day = datetime.fromtimestamp(int(completed[-1]['ts']), IST).date()
            if (now.date() - latest_day).days > 4:
                return 'STALE_DAILY_DATA', None
            if not valid_ohlcv(bars) or not valid_ohlcv(daily_bars):
                return 'INVALID_OHLCV', None
            if candle_data_status(completed, source='YAHOO', expected_session=latest_day, now=now, min_bars=50) != 'VALID':
                return 'INVALID_DAILY_TIMESTAMPS', None
            if any(datetime.fromtimestamp(int(b['ts']), IST) > now for b in daily_bars):
                return 'FUTURE_DATA', None
            turnover = median(float(b['close']) * float(b['volume']) for b in completed[-20:])
            if turnover < min_turnover:
                return 'LOW_LIQUIDITY', None
            if not any(float(b['volume']) > 0 for b in bars if datetime.fromtimestamp(int(b['ts']), IST).date() == now.date()):
                return 'NO_SESSION_VOLUME', None
            previous = [b for b in bars if datetime.fromtimestamp(int(b['ts']), IST).date() < now.date()]
            if not previous:
                return 'MISSING_PREVIOUS_SESSION', None
            clean = dict(intraday, candles=bars, ltp=bars[-1]['close'], prevClose=previous[-1]['close'])
            result = analyze(item, clean, daily)
            signal = result['buySetup'] if result['primaryDirection'] == 'BUY' else result['sellSetup']
            aligned = int((signal.get('mtf') or {}).get('alignedCount') or 0)
            score = float(signal.get('score') or 0)
            volume = float(signal.get('volSurge') or 0)
            if not all(math.isfinite(x) for x in (score, volume)):
                return 'INVALID_ANALYSIS', None
            if aligned < 2 or score < 8 or volume < 1.1:
                return 'ANALYZED_NO_WATCH', None
            return 'WATCH_CANDIDATE', {
                'symbol': symbol, 'name': item['name'], 'sector': item['sector'],
                'direction': result['primaryDirection'], 'ltp': clean['ltp'],
                'score': score, 'volumeSurge': volume, 'alignedTimeframes': aligned,
                'medianDailyTurnoverINR': round(turnover),
                'candleAt': datetime.fromtimestamp(int(bars[-1]['ts']), IST).isoformat(),
                'source': 'YAHOO_CANDLES', 'status': 'WATCH_ONLY',
            }
        except Exception:
            return 'DATA_OR_ANALYSIS_ERROR', None

    batch = batches[batch_index]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(process, batch))
    counts = Counter(status for status, _ in results)
    candidates = sorted((c for _, c in results if c is not None), key=lambda c: (c['score'], c['volumeSurge']), reverse=True)
    return {'status': 'OK', 'batchIndex': batch_index, 'batchCount': len(batches),
            'universeSize': len(universe.instruments), 'legacyCount': universe.legacy_count,
            'missingLegacy': list(universe.missing_legacy), 'attempted': len(batch),
            'analyzed': counts['WATCH_CANDIDATE'] + counts['ANALYZED_NO_WATCH'],
            'reasonCounts': dict(counts), 'candidates': candidates,
            'scanStartedAt': now.isoformat(), 'minTurnoverINR': min_turnover}
