"""Independent, bounded company evidence collection. No synthetic facts or trade calls."""
import json
import math
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from email.utils import parsedate_to_datetime
from nifty500_universe import load_universe, scan_batches


def fetch(url, timeout=5):
    req = urllib.request.Request(url, headers={'User-Agent': 'SuperSignal research/1.0'})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return response.read(2_000_000)


def company_news(item, now, read=fetch):
    name = re.sub(r'\s+(limited|ltd\.?|inc\.?)$', '', item['name'], flags=re.I).strip()
    query = urllib.parse.urlencode({'q': f'"{name}" India (results OR earnings OR order OR shares OR announcement) when:7d', 'hl': 'en-IN', 'gl': 'IN', 'ceid': 'IN:en'})
    root = ET.fromstring(read('https://news.google.com/rss/search?' + query))
    if root.tag != 'rss':
        raise ValueError('Unexpected news feed')
    articles, seen = [], set()
    for row in root.findall('.//item')[:30]:
        title, url = (row.findtext('title') or '').strip(), (row.findtext('link') or '').strip()
        source = (row.findtext('source') or '').strip()
        try:
            date = parsedate_to_datetime(row.findtext('pubDate') or '').astimezone(timezone.utc)
        except (ValueError, TypeError, OverflowError):
            continue
        if not title or not url.startswith('https://') or not source or date > now or now-date > timedelta(days=7):
            continue
        key = re.sub(r'\W+', ' ', title.lower()).strip()
        if key in seen or url in seen: continue
        seen.update((key,url))
        articles.append({'symbol': item['symbol'], 'title': title, 'uri': url, 'source': source, 'publishedAt': date.isoformat()})
    return sorted(articles, key=lambda a: a['publishedAt'], reverse=True)[:8]


METRICS = ('quarterlyTotalRevenue', 'quarterlyNetIncome', 'quarterlyDilutedEPS')


def company_fundamentals(item, now, read=fetch):
    ticker = item['symbol'] + '.NS'
    query = urllib.parse.urlencode({'symbol': ticker, 'type': ','.join(METRICS), 'period1': int((now-timedelta(days=730)).timestamp()), 'period2': int(now.timestamp()), 'merge': 'false'})
    url = 'https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/' + urllib.parse.quote(ticker, safe='') + '?' + query
    data = json.loads(read(url))['timeseries']
    if data.get('error') or not isinstance(data.get('result'), list):
        raise ValueError('Fundamental provider unavailable')
    metrics = {}
    for row in data['result']:
        for key in METRICS:
            values = {}
            for point in row.get(key, []):
                try:
                    period = datetime.strptime(point['asOfDate'], '%Y-%m-%d').date()
                    value = point['reportedValue']['raw']
                    currency = point.get('currencyCode', '');
                    if isinstance(value, bool) or not isinstance(value, (int,float)) or not math.isfinite(value) or period > now.date() or not re.fullmatch('[A-Z]{3}', currency): continue
                    values[period.isoformat()] = (value, currency)
                except (KeyError, ValueError, TypeError): continue
            if values: metrics[key] = [{'period': d, 'value': values[d][0], 'currency': values[d][1]} for d in sorted(values, reverse=True)[:8]]
    if not metrics: raise ValueError('No reported fundamentals returned')
    return {'source': 'Yahoo Finance reported financials (third-party)', 'uri': 'https://finance.yahoo.com/quote/' + urllib.parse.quote(ticker, safe='') + '/financials/', 'metrics': metrics, 'fetchedAt': now.isoformat()}


def research_batch(csv_path, batch_index, fresh_fundamentals, *, now=None, news=company_news, fundamentals=company_fundamentals):
    now = now or datetime.now(timezone.utc)
    universe = load_universe(csv_path)
    batches = scan_batches(universe, 10)
    if not isinstance(batch_index, int) or not 0 <= batch_index < len(batches): raise ValueError('Invalid research batch')
    fresh = set(fresh_fundamentals or [])
    def process(item):
        row = {'symbol': item['symbol'], 'name': item['name'], 'checkedAt': now.isoformat(), 'news': [], 'newsStatus': 'UNAVAILABLE', 'fundamentalsStatus': 'NOT_DUE'}
        try:
            row['news'] = news(item, now)
            row['newsStatus'] = 'OK'
        except Exception: pass
        if item['symbol'] not in fresh:
            try:
                row['fundamentals'] = fundamentals(item, now)
                row['fundamentalsStatus'] = 'OK'
            except Exception: row['fundamentalsStatus'] = 'UNAVAILABLE'
        return row
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(pool.map(process, batches[batch_index]))
    return {'ok': True, 'batchIndex': batch_index, 'batchCount': len(batches), 'universeSize': len(universe.instruments), 'rows': rows}
