"""Nifty 500 scanner foundation (no order execution or trade recommendations).

The official constituent CSV is the source of truth. The existing watchlist is
used only to retain instrument metadata and prioritise scanning, never to inflate
an official 500-stock universe or invent constituents.
"""
from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from datetime import datetime, date, timedelta, timezone
from pathlib import Path
from typing import Iterable, Mapping, Sequence

OFFICIAL_CSV_URL = 'https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv'
IST = timezone(timedelta(hours=5, minutes=30))


@dataclass(frozen=True)
class Universe:
    instruments: tuple[dict, ...]
    missing_legacy: tuple[str, ...]
    legacy_count: int


def load_universe(csv_path: str | Path, legacy: Iterable[Mapping] = ()) -> Universe:
    """Validate an official 500-row constituent file, preserving legacy metadata.

    Raise for bad/duplicate/incomplete input. If a legacy stock is no longer in
    the index, report it separately rather than silently making a 501-stock list.
    """
    legacy_map = {str(item['symbol']).strip().upper(): dict(item) for item in legacy}
    instruments = {}
    with Path(csv_path).open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream)
        headers = {h.strip().lower(): h for h in (reader.fieldnames or [])}
        required = {'symbol', 'company name', 'industry', 'series', 'isin code'}
        if not required.issubset(headers):
            raise ValueError('Invalid Nifty 500 CSV headers')
        for row in reader:
            def get(key):
                return (row.get(headers[key]) or '').strip()
            symbol = get('symbol').upper()
            isin = get('isin code').upper()
            series = get('series').upper()
            # NSE expanded equity index eligibility to listed REIT units in 2026.
            # Retain legitimate constituent series for research; only EQ feeds
            # are eligible for the existing cash-equity intraday strategy.
            if not symbol or not get('company name') or not get('industry') or not re.fullmatch(r'[A-Z0-9]{1,3}', series) or len(isin) != 12 or not isin.startswith('IN') or not isin.isalnum():
                raise ValueError(f'Invalid equity constituent: {symbol!r}')
            if symbol in instruments:
                raise ValueError(f'Duplicate constituent: {symbol}')
            item = dict(legacy_map.get(symbol, {}))
            item.update(symbol=symbol, name=get('company name'), sector=get('industry'),
                        upstoxKey=f'NSE_EQ|{isin}', isin=isin, series=series, intradayEligible=series == 'EQ', legacy=symbol in legacy_map)
            instruments[symbol] = item
    if len(instruments) != 500:
        raise ValueError(f'Expected 500 unique constituents, received {len(instruments)}')
    ordered = tuple(sorted(instruments.values(), key=lambda x: (not x['legacy'], x['symbol'])))
    missing = tuple(sorted(set(legacy_map) - set(instruments)))
    return Universe(ordered, missing, len(legacy_map) - len(missing))


def scan_batches(universe: Universe, batch_size: int = 50) -> tuple[tuple[dict, ...], ...]:
    """Plan one complete scan cycle, with every constituent exactly once."""
    if not 1 <= batch_size <= 500:
        raise ValueError('batch_size must be between 1 and 500')
    items = universe.instruments
    return tuple(items[i:i + batch_size] for i in range(0, len(items), batch_size))


def candle_data_status(candles: Sequence[Mapping], *, source: str,
                       expected_session: date, now: datetime,
                       min_bars: int = 34, max_age_minutes: int | None = None) -> str:
    """Return a data eligibility reason; never approve synthetic or stale candles.

    expected_session comes from an exchange-calendar-aware caller. For daily
    candles pass the most recent completed session and no minute-age limit.
    For live intraday candles pass the current session and an age limit.
    """
    if source not in {'UPSTOX', 'ANGEL_ONE', 'YAHOO', 'NSE_AUTHORIZED'}:
        return 'UNVERIFIED_SOURCE'
    if now.tzinfo is None:
        raise ValueError('now must be timezone-aware')
    if len(candles) < min_bars:
        return 'INSUFFICIENT_BARS'
    try:
        timestamps = [int(c['ts']) for c in candles]
        if any(b <= a for a, b in zip(timestamps, timestamps[1:])):
            return 'INVALID_TIMESTAMPS'
        last = datetime.fromtimestamp(timestamps[-1], IST)
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        return 'INVALID_TIMESTAMPS'
    if last > now:
        return 'FUTURE_DATA'
    if last.date() != expected_session:
        return 'STALE_SESSION'
    if max_age_minutes is not None and now - last > timedelta(minutes=max_age_minutes):
        return 'STALE_INTRADAY'
    return 'VALID'
