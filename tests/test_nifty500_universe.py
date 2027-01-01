import csv
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'python'))
from nifty500_universe import IST, load_universe, scan_batches, candle_data_status

class UniverseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'constituents.csv'
        self.legacy = [{'symbol': f'TEST{i:03}', 'angelToken': str(i)} for i in range(28)]

    def fixture(self, count=500, duplicate=False):
        with self.path.open('w', newline='') as f:
            w = csv.writer(f)
            w.writerow(['Company Name', 'Industry', 'Symbol', 'Series', 'ISIN Code'])
            for i in range(count):
                sym = 'TEST000' if duplicate and i == count - 1 else f'TEST{i:03}'
                w.writerow([f'Fixture {i}', 'Fixture Industry', sym, 'EQ', f'IN{i:010}'])

    def test_500_includes_28_and_preserves_metadata(self):
        self.fixture()
        u = load_universe(self.path, self.legacy)
        self.assertEqual(len(u.instruments), 500)
        self.assertEqual(u.legacy_count, 28)
        self.assertEqual(u.missing_legacy, ())
        self.assertEqual(u.instruments[0]['angelToken'], '0')
        self.assertEqual(u.instruments[0]['upstoxKey'], 'NSE_EQ|IN0000000000')

    def test_official_reit_series_is_retained_but_not_intraday_eligible(self):
        self.fixture()
        with self.path.open() as stream:
            rows = list(csv.reader(stream))
        rows[-1] = ['Bagmane Prime Office REIT', 'Realty', 'BAGMANE', 'RR', 'INE2OVN25015']
        with self.path.open('w', newline='') as stream:
            csv.writer(stream).writerows(rows)
        universe = load_universe(self.path, self.legacy)
        self.assertEqual(len(universe.instruments), 500)
        reit = next(row for row in universe.instruments if row['symbol'] == 'BAGMANE')
        self.assertEqual(reit['series'], 'RR')
        self.assertFalse(reit['intradayEligible'])
        self.assertEqual(sum(row['intradayEligible'] for row in universe.instruments), 499)

    def test_complete_cycle_without_duplicates(self):
        self.fixture()
        u = load_universe(self.path, self.legacy)
        batches = scan_batches(u, 50)
        self.assertEqual(len(batches), 10)
        self.assertEqual(len({s['symbol'] for b in batches for s in b}), 500)
        self.assertTrue(all(s['legacy'] for s in batches[0][:28]))

    def test_incomplete_and_duplicate_fail_closed(self):
        self.fixture(499)
        with self.assertRaises(ValueError): load_universe(self.path, self.legacy)
        self.fixture(500, duplicate=True)
        with self.assertRaises(ValueError): load_universe(self.path, self.legacy)

    def test_removed_legacy_reported(self):
        self.fixture()
        u = load_universe(self.path, self.legacy + [{'symbol':'REMOVED'}])
        self.assertEqual(u.missing_legacy, ('REMOVED',))
        self.assertEqual(len(u.instruments), 500)

    def test_source_and_freshness(self):
        now = datetime(2027, 1, 1, 13, 30, tzinfo=IST)
        bars = [{'ts': (now - timedelta(minutes=15 * i)).timestamp()} for i in range(34, 0, -1)]
        kw = dict(expected_session=now.date(), now=now, max_age_minutes=30)
        self.assertEqual(candle_data_status(bars, source='YAHOO', **kw), 'VALID')
        self.assertEqual(candle_data_status(bars, source='SYNTHETIC', **kw), 'UNVERIFIED_SOURCE')
        self.assertEqual(candle_data_status(bars[:-2], source='YAHOO', min_bars=30, **kw), 'STALE_INTRADAY')
        self.assertEqual(candle_data_status(bars[:-2], source='YAHOO', **kw), 'INSUFFICIENT_BARS')
        self.assertEqual(candle_data_status(list(reversed(bars)), source='YAHOO', **kw), 'INVALID_TIMESTAMPS')

if __name__ == '__main__': unittest.main()
