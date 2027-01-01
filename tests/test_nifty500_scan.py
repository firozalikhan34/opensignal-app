import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'python'))
from nifty500_universe import IST, Universe
from nifty500_scan import scan_nifty500_batch

class ScannerTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2027, 1, 4, 13, 30, tzinfo=IST)
        self.u = Universe(tuple({'symbol': f'S{i}', 'name': f'S{i}', 'sector': 'Test'} for i in range(500)), (), 28)
        def bar(t, volume=1000000):
            return dict(ts=int(t.timestamp()), open=100, high=105, low=99, close=102, volume=volume)
        prior = self.now.replace(day=1, hour=9, minute=15)
        today = self.now.replace(hour=9, minute=15)
        self.intra = [bar(prior + timedelta(minutes=15*i)) for i in range(25)] + [bar(today + timedelta(minutes=15*i)) for i in range(18)]
        self.daily = [bar(prior - timedelta(days=i)) for i in range(60, -1, -1)]
        self.calls = []
    def fetch(self, symbol, interval, range_str):
        return {'candles': self.intra if interval == '15m' else self.daily}
    def analyze(self, item, intra, daily):
        self.calls.append(item['symbol'])
        assert intra['candles'][-1]['ts'] <= (self.now - timedelta(minutes=15)).timestamp()
        return {'primaryDirection':'BUY','buySetup': {'mtf': {'alignedCount':2}, 'score':9, 'volSurge':1.2}}
    def run_scan(self, fetch=None, index=0, now=None):
        return scan_nifty500_batch(self.u, index, fetch or self.fetch, self.analyze, now=now or self.now, workers=1)
    def test_batch_coverage_and_watch_only(self):
        r = self.run_scan(index=9)
        self.assertEqual(r['attempted'], 50)
        self.assertEqual(r['analyzed'], 50)
        self.assertEqual(len(r['candidates']), 50)
        self.assertTrue(all(c['status']=='WATCH_ONLY' for c in r['candidates']))
        self.assertEqual(self.calls[0], 'S450')
    def test_missing_data_no_fallback(self):
        r = self.run_scan(fetch=lambda *a, **k: None)
        self.assertEqual(r['reasonCounts'], {'DATA_UNAVAILABLE':50})
        self.assertEqual(self.calls, [])
    def test_stale_intraday_rejected(self):
        self.intra = self.intra[:25]
        r = self.run_scan()
        self.assertEqual(r['analyzed'], 0)
        self.assertEqual(self.calls, [])
    def test_low_liquidity_rejected(self):
        for b in self.daily: b['volume'] = 1
        self.assertEqual(self.run_scan()['reasonCounts'], {'LOW_LIQUIDITY':50})
    def test_market_closed(self):
        self.assertEqual(self.run_scan(now=self.now.replace(hour=16))['status'], 'MARKET_CLOSED')
    def test_bad_ohlcv(self):
        self.intra[0]['high']=0
        self.assertEqual(self.run_scan()['reasonCounts'], {'INVALID_OHLCV':50})
    def test_invalid_batch(self):
        with self.assertRaises(ValueError): self.run_scan(index=10)

if __name__ == '__main__': unittest.main()
