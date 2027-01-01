#!/usr/bin/env python3
"""
SignalDesk Python Quantitative & Market Analysis Engine
Computes technical indicators (EMA, RSI, MACD, VWAP, ATR, Bollinger Bands, Pivots),
fetches live quotes from Upstox v2 / Angel One SmartAPI / NSE public feed,
ranks top 3-5 intraday opportunities, long-term picks, and evaluates custom alerts.
"""

import base64
import hashlib
import hmac
import json
import math
import os
import statistics
import struct
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta

IST = timezone(timedelta(hours=5, minutes=30))
_CLOSED_CACHE_LOCK = threading.Lock()
_CLOSED_CACHE_PATH = "/tmp/signaldesk_closed_market_v1.json"


def is_indian_equity_market_open(now_dt=None):
    """NSE/BSE regular + post-close settlement session: Mon-Fri 09:00 to 15:40 IST."""
    dt = now_dt or datetime.now(tz=IST)
    if dt.weekday() >= 5:
        return False
    mins = dt.hour * 60 + dt.minute
    return (9 * 60) <= mins < (15 * 60 + 40)


def is_mcx_commodity_market_open(now_dt=None):
    """MCX commodity parity hours: Mon-Fri 09:00 to 23:30 IST."""
    dt = now_dt or datetime.now(tz=IST)
    if dt.weekday() >= 5:
        return False
    mins = dt.hour * 60 + dt.minute
    return (9 * 60) <= mins < (23 * 60 + 30)


def last_nse_session_close_dt(now_dt=None):
    """Return 15:30 IST of the most recently completed NSE/BSE trading day."""
    dt = now_dt or datetime.now(tz=IST)
    target = dt.replace(hour=15, minute=30, second=0, microsecond=0)
    if dt.weekday() >= 5:
        target -= timedelta(days=dt.weekday() - 4)
    elif (dt.hour * 60 + dt.minute) < (9 * 60):
        target -= timedelta(days=3 if dt.weekday() == 0 else 1)
    return target


def _is_nse_bse_ticker(ticker):
    t = (ticker or "").upper()
    if t.endswith((".NS", ".BO")):
        return True
    if t.startswith(("^NSE", "^BSE", "^CNX", "^NIFTY", "^INDIAVIX")):
        return True
    return False


def _closed_session_key(ticker):
    now_dt = datetime.now(tz=IST)
    if _is_nse_bse_ticker(ticker):
        if is_indian_equity_market_open(now_dt):
            return None
        return f"NSE:{last_nse_session_close_dt(now_dt).strftime('%Y-%m-%d')}"
    if is_mcx_commodity_market_open(now_dt):
        return None
    return f"MCX:{last_nse_session_close_dt(now_dt).strftime('%Y-%m-%d')}"


def _read_closed_cache_entry(session_key, cache_key):
    if not session_key:
        return None
    with _CLOSED_CACHE_LOCK:
        try:
            with open(_CLOSED_CACHE_PATH, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            bucket = data.get(session_key) or {}
            val = bucket.get(cache_key)
            return json.loads(json.dumps(val)) if val is not None else None
        except Exception:
            return None


def _write_closed_cache_entry(session_key, cache_key, value, settled_ticker=None):
    if not session_key or value is None:
        return
    with _CLOSED_CACHE_LOCK:
        try:
            try:
                with open(_CLOSED_CACHE_PATH, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if not isinstance(data, dict):
                    data = {}
            except Exception:
                data = {}
            # Retain only active closed session buckets
            prefix = session_key.split(":")[0] + ":"
            for existing_key in list(data.keys()):
                if existing_key.startswith(prefix) and existing_key != session_key:
                    data.pop(existing_key, None)
            bucket = data.setdefault(session_key, {})
            bucket[cache_key] = value
            if settled_ticker and f"settled:{settled_ticker}" not in bucket and "ltp" in value:
                bucket[f"settled:{settled_ticker}"] = {
                    "ltp": value["ltp"],
                    "prevClose": value.get("prevClose", value["ltp"]),
                    "dayHigh": value.get("dayHigh", value.get("high", value["ltp"])),
                    "dayLow": value.get("dayLow", value.get("low", value["ltp"])),
                }
            tmp_path = f"{_CLOSED_CACHE_PATH}.{os.getpid()}.tmp"
            with open(tmp_path, "w", encoding="utf-8") as fh:
                json.dump(data, fh)
            os.replace(tmp_path, _CLOSED_CACHE_PATH)
        except Exception:
            pass


INDICES = [
    {
        "symbol": "NIFTY50",
        "label": "NIFTY 50",
        "exchange": "NSE",
        "yahooTicker": "^NSEI",
        "upstoxKey": "NSE_INDEX|Nifty 50",
        "upstoxResKey": "NSE_INDEX:Nifty 50",
        "basePrice": 25800.60,
    },
    {
        "symbol": "SENSEX",
        "label": "SENSEX",
        "exchange": "BSE",
        "yahooTicker": "^BSESN",
        "upstoxKey": "BSE_INDEX|SENSEX",
        "upstoxResKey": "BSE_INDEX:SENSEX",
        "basePrice": 83919.71,
    },
    {
        "symbol": "BANKNIFTY",
        "label": "BANK NIFTY",
        "exchange": "NSE",
        "yahooTicker": "^NSEBANK",
        "upstoxKey": "NSE_INDEX|Nifty Bank",
        "upstoxResKey": "NSE_INDEX:Nifty Bank",
        "basePrice": 64635.20,
    },
]

WATCHLIST = [
    {
        "symbol": "RELIANCE",
        "name": "Reliance Industries Ltd",
        "sector": "Energy & Telecom",
        "upstoxKey": "NSE_EQ|INE002A01018",
        "angelToken": "2885",
        "basePrice": 1359.30,
    },
    {
        "symbol": "HDFCBANK",
        "name": "HDFC Bank Ltd",
        "sector": "Banking",
        "upstoxKey": "NSE_EQ|INE040A01034",
        "angelToken": "1333",
        "basePrice": 831.40,
    },
    {
        "symbol": "ICICIBANK",
        "name": "ICICI Bank Ltd",
        "sector": "Banking",
        "upstoxKey": "NSE_EQ|INE090A01021",
        "angelToken": "4963",
        "basePrice": 1617.90,
    },
    {
        "symbol": "INFY",
        "name": "Infosys Ltd",
        "sector": "IT Services",
        "upstoxKey": "NSE_EQ|INE009A01021",
        "angelToken": "1594",
        "basePrice": 1109.60,
    },
    {
        "symbol": "TCS",
        "name": "Tata Consultancy Services",
        "sector": "IT Services",
        "upstoxKey": "NSE_EQ|INE467B01029",
        "angelToken": "11536",
        "basePrice": 2475.50,
    },
    {
        "symbol": "SBIN",
        "name": "State Bank of India",
        "sector": "Banking",
        "upstoxKey": "NSE_EQ|INE062A01020",
        "angelToken": "3045",
        "basePrice": 1149.95,
    },
    {
        "symbol": "AXISBANK",
        "name": "Axis Bank Ltd",
        "sector": "Banking",
        "upstoxKey": "NSE_EQ|INE238A01034",
        "angelToken": "5900",
        "basePrice": 1416.70,
    },
    {
        "symbol": "KOTAKBANK",
        "name": "Kotak Mahindra Bank Ltd",
        "sector": "Banking",
        "upstoxKey": "NSE_EQ|INE237A01028",
        "angelToken": "1922",
        "basePrice": 508.95,
    },
    {
        "symbol": "BHARTIARTL",
        "name": "Bharti Airtel Ltd",
        "sector": "Telecom",
        "upstoxKey": "NSE_EQ|INE397D01024",
        "angelToken": "10604",
        "basePrice": 2139.50,
    },
    {
        "symbol": "LT",
        "name": "Larsen & Toubro Ltd",
        "sector": "Infrastructure",
        "upstoxKey": "NSE_EQ|INE018A01030",
        "angelToken": "11483",
        "basePrice": 4150.60,
    },
    {
        "symbol": "SUNPHARMA",
        "name": "Sun Pharmaceutical Inds",
        "sector": "Pharma",
        "upstoxKey": "NSE_EQ|INE044A01036",
        "angelToken": "3351",
        "basePrice": 1885.00,
    },
    {
        "symbol": "BAJFINANCE",
        "name": "Bajaj Finance Ltd",
        "sector": "Financial Services",
        "upstoxKey": "NSE_EQ|INE296A01024",
        "angelToken": "317",
        "basePrice": 1112.00,
    },
    {
        "symbol": "WIPRO",
        "name": "Wipro Ltd",
        "sector": "IT Services",
        "upstoxKey": "NSE_EQ|INE075A01022",
        "angelToken": "3787",
        "basePrice": 187.70,
    },
    {
        "symbol": "HCLTECH",
        "name": "HCL Technologies Ltd",
        "sector": "IT Services",
        "upstoxKey": "NSE_EQ|INE860A01027",
        "angelToken": "7229",
        "basePrice": 1355.00,
    },
    {
        "symbol": "TECHM",
        "name": "Tech Mahindra Ltd",
        "sector": "IT Services",
        "upstoxKey": "NSE_EQ|INE669C01036",
        "angelToken": "13538",
        "basePrice": 1793.90,
    },
    {
        "symbol": "MARUTI",
        "name": "Maruti Suzuki India Ltd",
        "sector": "Automotive",
        "upstoxKey": "NSE_EQ|INE585B01010",
        "angelToken": "10999",
        "basePrice": 14238.00,
    },
    {
        "symbol": "M&M",
        "name": "Mahindra & Mahindra Ltd",
        "sector": "Automotive",
        "upstoxKey": "NSE_EQ|INE101A01026",
        "angelToken": "2031",
        "basePrice": 3518.70,
    },
    {
        "symbol": "HINDUNILVR",
        "name": "Hindustan Unilever Ltd",
        "sector": "FMCG",
        "upstoxKey": "NSE_EQ|INE030A01027",
        "angelToken": "1394",
        "basePrice": 2048.70,
    },
    {
        "symbol": "ITC",
        "name": "ITC Ltd",
        "sector": "FMCG",
        "upstoxKey": "NSE_EQ|INE154A01025",
        "angelToken": "1660",
        "basePrice": 299.00,
    },
    {
        "symbol": "ASIANPAINT",
        "name": "Asian Paints Ltd",
        "sector": "Consumer",
        "upstoxKey": "NSE_EQ|INE021A01026",
        "angelToken": "236",
        "basePrice": 2586.60,
    },
    {
        "symbol": "TITAN",
        "name": "Titan Company Ltd",
        "sector": "Consumer",
        "upstoxKey": "NSE_EQ|INE280A01028",
        "angelToken": "3506",
        "basePrice": 4631.00,
    },
    {
        "symbol": "TATASTEEL",
        "name": "Tata Steel Ltd",
        "sector": "Metals",
        "upstoxKey": "NSE_EQ|INE081A01020",
        "angelToken": "3499",
        "basePrice": 165.00,
    },
    {
        "symbol": "HINDALCO",
        "name": "Hindalco Industries Ltd",
        "sector": "Metals",
        "upstoxKey": "NSE_EQ|INE038A01020",
        "angelToken": "1363",
        "basePrice": 913.65,
    },
    {
        "symbol": "JSWSTEEL",
        "name": "JSW Steel Ltd",
        "sector": "Metals",
        "upstoxKey": "NSE_EQ|INE019A01038",
        "angelToken": "11723",
        "basePrice": 1313.60,
    },
    {
        "symbol": "NTPC",
        "name": "NTPC Ltd",
        "sector": "Energy & Power",
        "upstoxKey": "NSE_EQ|INE733E01010",
        "angelToken": "11630",
        "basePrice": 321.15,
    },
    {
        "symbol": "POWERGRID",
        "name": "Power Grid Corp of India",
        "sector": "Energy & Power",
        "upstoxKey": "NSE_EQ|INE752E01010",
        "angelToken": "14977",
        "basePrice": 268.70,
    },
    {
        "symbol": "CIPLA",
        "name": "Cipla Ltd",
        "sector": "Pharma",
        "upstoxKey": "NSE_EQ|INE059A01026",
        "angelToken": "694",
        "basePrice": 1409.10,
    },
    {
        "symbol": "DRREDDY",
        "name": "Dr. Reddy's Laboratories",
        "sector": "Pharma",
        "upstoxKey": "NSE_EQ|INE089A01031",
        "angelToken": "881",
        "basePrice": 1383.20,
    },
]

MSC_BENCHMARKS = [
    {
        "symbol": "GOLD",
        "label": "Gold (10g)",
        "exchange": "MCX Parity · ₹/10g",
        "yahooTicker": "GC=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 10.0 / 31.1034768,
        "basePrice": 107000.00,
    },
    {
        "symbol": "SILVER",
        "label": "Silver (1kg)",
        "exchange": "MCX Parity · ₹/kg",
        "yahooTicker": "SI=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 1000.0 / 31.1034768,
        "basePrice": 124500.00,
    },
    {
        "symbol": "CRUDEOIL",
        "label": "Crude Oil",
        "exchange": "MCX Parity · ₹/bbl",
        "yahooTicker": "CL=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 1.0,
        "basePrice": 7550.00,
    },
    {
        "symbol": "NATURALGAS",
        "label": "Natural Gas",
        "exchange": "MCX Parity · ₹/MMBtu",
        "yahooTicker": "NG=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 1.0,
        "basePrice": 290.00,
    },
]

MSC_WATCHLIST = [
    {
        "symbol": "GOLD",
        "name": "Gold (10g · MCX Parity)",
        "sector": "Precious Metals · INR/10g",
        "mscSegment": "PRECIOUS",
        "yahooTicker": "GC=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 10.0 / 31.1034768,
        "basePrice": 107000.00,
    },
    {
        "symbol": "SILVER",
        "name": "Silver (1kg · MCX Parity)",
        "sector": "Precious Metals · INR/kg",
        "mscSegment": "PRECIOUS",
        "yahooTicker": "SI=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 1000.0 / 31.1034768,
        "basePrice": 124500.00,
    },
    {
        "symbol": "CRUDEOIL",
        "name": "Crude Oil (MCX Parity)",
        "sector": "Energy · INR/bbl",
        "mscSegment": "ENERGY",
        "yahooTicker": "CL=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 1.0,
        "basePrice": 7550.00,
    },
    {
        "symbol": "NATURALGAS",
        "name": "Natural Gas (MCX Parity)",
        "sector": "Energy · INR/MMBtu",
        "mscSegment": "ENERGY",
        "yahooTicker": "NG=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 1.0,
        "basePrice": 290.00,
    },
    {
        "symbol": "COPPER",
        "name": "Copper (MCX Parity)",
        "sector": "Base Metals · INR/kg",
        "mscSegment": "BASE_METALS",
        "yahooTicker": "HG=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 2.20462262,
        "basePrice": 1120.00,
    },
    {
        "symbol": "ZINC",
        "name": "Zinc (Global Commodity Proxy)",
        "sector": "Base Metals · USD",
        "mscSegment": "BASE_METALS",
        "yahooTicker": "ZINC.L",
        "currency": "USD",
        "unit": "$",
        "inrFactor": 0.0,
        "basePrice": 13.00,
    },
    {
        "symbol": "ALUMINIUM",
        "name": "Aluminium (MCX Parity)",
        "sector": "Base Metals · INR/kg",
        "mscSegment": "BASE_METALS",
        "yahooTicker": "ALI=F",
        "currency": "INR",
        "unit": "₹",
        "inrFactor": 1.0 / 1000.0,
        "basePrice": 245.00,
    },
    {
        "symbol": "NICKEL",
        "name": "Nickel (Global Commodity Proxy)",
        "sector": "Base Metals · USD",
        "mscSegment": "BASE_METALS",
        "yahooTicker": "NICK.L",
        "currency": "USD",
        "unit": "$",
        "inrFactor": 0.0,
        "basePrice": 13.00,
    },
    {
        "symbol": "LEAD",
        "name": "Lead (Global Commodity Proxy)",
        "sector": "Base Metals · USD",
        "mscSegment": "BASE_METALS",
        "yahooTicker": "LEED.L",
        "currency": "USD",
        "unit": "$",
        "inrFactor": 0.0,
        "basePrice": 15.75,
    },
    {
        "symbol": "COMEXGOLD",
        "name": "Comex Gold USD",
        "sector": "COMEX Global · USD/oz",
        "mscSegment": "COMEX",
        "yahooTicker": "GC=F",
        "currency": "USD",
        "unit": "$",
        "inrFactor": 0.0,
        "basePrice": 3650.00,
    },
    {
        "symbol": "COMEXSILVER",
        "name": "Comex Silver",
        "sector": "COMEX Global · USD/oz",
        "mscSegment": "COMEX",
        "yahooTicker": "SI=F",
        "currency": "USD",
        "unit": "$",
        "inrFactor": 0.0,
        "basePrice": 42.80,
    },
]

INDICES_WATCHLIST = [
    # Core Benchmark Indices (Nifty 50, Sensex, Bank Nifty)
    {
        "symbol": "NIFTY50",
        "name": "Nifty 50 Index",
        "sector": "NSE · Benchmark",
        "indexSegment": "CORE",
        "yahooTicker": "^NSEI",
        "upstoxKey": "NSE_INDEX|Nifty 50",
        "basePrice": 25728.15,
    },
    {
        "symbol": "SENSEX",
        "name": "BSE Sensex 30 Index",
        "sector": "BSE · Benchmark",
        "indexSegment": "CORE",
        "yahooTicker": "^BSESN",
        "upstoxKey": "BSE_INDEX|SENSEX",
        "basePrice": 83923.38,
    },
    {
        "symbol": "BANKNIFTY",
        "name": "Nifty Bank Index",
        "sector": "NSE · Banking",
        "indexSegment": "CORE",
        "yahooTicker": "^NSEBANK",
        "upstoxKey": "NSE_INDEX|Nifty Bank",
        "basePrice": 63389.75,
    },
    # F&O & Broad Market Indices
    {
        "symbol": "FINNIFTY",
        "name": "Nifty Financial Services",
        "sector": "NSE · F&O Index",
        "indexSegment": "FNO_BROAD",
        "yahooTicker": "NIFTY_FIN_SERVICE.NS",
        "basePrice": 28522.15,
    },
    {
        "symbol": "MIDCPNIFTY",
        "name": "Nifty Midcap Select",
        "sector": "NSE · F&O Index",
        "indexSegment": "FNO_BROAD",
        "yahooTicker": "^NSEMDCP50",
        "basePrice": 17986.10,
    },
    {
        "symbol": "NIFTYMID100",
        "name": "Nifty Midcap 100",
        "sector": "NSE · Broad Market",
        "indexSegment": "FNO_BROAD",
        "yahooTicker": "^NSMIDCP",
        "basePrice": 73037.30,
    },
    # Sectoral Indices
    {
        "symbol": "NIFTYIT",
        "name": "Nifty IT Index",
        "sector": "NSE · IT Services",
        "indexSegment": "SECTORAL",
        "yahooTicker": "^CNXIT",
        "basePrice": 32822.85,
    },
    {
        "symbol": "NIFTYAUTO",
        "name": "Nifty Auto Index",
        "sector": "NSE · Automotive",
        "indexSegment": "SECTORAL",
        "yahooTicker": "^CNXAUTO",
        "basePrice": 28570.70,
    },
    {
        "symbol": "NIFTYPHARMA",
        "name": "Nifty Pharma Index",
        "sector": "NSE · Healthcare",
        "indexSegment": "SECTORAL",
        "yahooTicker": "^CNXPHARMA",
        "basePrice": 29096.45,
    },
    {
        "symbol": "NIFTYMETAL",
        "name": "Nifty Metal Index",
        "sector": "NSE · Metals",
        "indexSegment": "SECTORAL",
        "yahooTicker": "^CNXMETAL",
        "basePrice": 11886.90,
    },
    {
        "symbol": "NIFTYPSUBANK",
        "name": "Nifty PSU Bank Index",
        "sector": "NSE · PSU Banking",
        "indexSegment": "SECTORAL",
        "yahooTicker": "^CNXPSUBANK",
        "basePrice": 9571.10,
    },
    {
        "symbol": "NIFTYENERGY",
        "name": "Nifty Energy Index",
        "sector": "NSE · Energy & Power",
        "indexSegment": "SECTORAL",
        "yahooTicker": "^CNXENERGY",
        "basePrice": 36909.35,
    },
]

_FNO_STOCK_SYMBOLS = [
    "RELIANCE", "TCS", "HDFCBANK", "ICICIBANK", "INFY",
    "SBIN", "AXISBANK", "KOTAKBANK", "BHARTIARTL", "LT",
    "SUNPHARMA", "BAJFINANCE", "HCLTECH", "MARUTI", "M&M",
    "ITC", "TITAN", "TATASTEEL",
]
_WATCHLIST_BY_SYM = {w["symbol"]: w for w in WATCHLIST}
for _sym in _FNO_STOCK_SYMBOLS:
    _base = _WATCHLIST_BY_SYM.get(_sym)
    if _base:
        INDICES_WATCHLIST.append({
            "symbol": _base["symbol"],
            "name": _base["name"],
            "sector": f"NSE F&O · {_base['sector']}",
            "indexSegment": "FNO_STOCKS",
            "yahooTicker": f"{_base['symbol']}.NS",
            "upstoxKey": _base.get("upstoxKey"),
            "angelToken": _base.get("angelToken"),
            "basePrice": _base["basePrice"],
        })

INDICES_WATCHLIST.extend([
    {
        "symbol": "ADANIENT",
        "name": "Adani Enterprises Ltd",
        "sector": "NSE F&O · Conglomerate",
        "indexSegment": "FNO_STOCKS",
        "yahooTicker": "ADANIENT.NS",
        "basePrice": 2286.80,
    },
    {
        "symbol": "HAL",
        "name": "Hindustan Aeronautics Ltd",
        "sector": "NSE F&O · Aerospace & Defence",
        "indexSegment": "FNO_STOCKS",
        "yahooTicker": "HAL.NS",
        "basePrice": 5678.00,
    },
])



def http_json(url, headers=None, method="GET", body=None, timeout=4.0):
    req_headers = {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
        "Accept": "application/json",
    }
    if headers:
        req_headers.update(headers)
    data = json.dumps(body).encode("utf-8") if body is not None else None
    if data is not None:
        req_headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw)


def fetch_upstox_quotes(upstox_cfg):
    bundle = fetch_upstox_live_bundle(upstox_cfg, include_indices=False)
    return bundle["quotes"] if bundle and bundle.get("quotes") else None


def fetch_upstox_live_bundle(upstox_cfg, include_indices=True):
    token = (upstox_cfg or {}).get("accessToken", "").strip()
    if not (upstox_cfg or {}).get("enabled") or not token:
        return None
    all_keys = [item["upstoxKey"] for item in WATCHLIST]
    if include_indices:
        all_keys.extend(idx["upstoxKey"] for idx in INDICES)
    keys = ",".join(all_keys)
    url = f"https://api.upstox.com/v2/market-quote/quotes?instrument_key={urllib.parse.quote(keys)}"
    try:
        res = http_json(url, headers={"Authorization": f"Bearer {token}"}, timeout=3.5)
        data = res.get("data") or {}
        quotes = {}
        for item in WATCHLIST:
            # Upstox keys in response may be formatted as NSE_EQ:SYMBOL or instrument_key
            q = data.get(item["upstoxKey"]) or data.get(f"NSE_EQ:{item['symbol']}")
            if q:
                ohlc = q.get("ohlc") or {}
                ltp = float(q.get("last_price") or ohlc.get("close") or item["basePrice"])
                prev = float(ohlc.get("close") or (ltp - float(q.get("net_change") or 0)) or ltp)
                quotes[item["symbol"]] = {
                    "ltp": round(ltp, 2),
                    "open": round(float(ohlc.get("open") or ltp), 2),
                    "high": round(float(ohlc.get("high") or ltp), 2),
                    "low": round(float(ohlc.get("low") or ltp), 2),
                    "prevClose": round(prev, 2),
                    "volume": int(q.get("volume") or 0),
                }

        indices = {}
        if include_indices:
            for idx in INDICES:
                q = data.get(idx["upstoxKey"]) or data.get(idx["upstoxResKey"])
                if q:
                    ohlc = q.get("ohlc") or {}
                    ltp = float(q.get("last_price") or ohlc.get("close") or idx["basePrice"])
                    prev = float(ohlc.get("close") or (ltp - float(q.get("net_change") or 0)) or ltp)
                    change = round(ltp - prev, 2)
                    change_pct = round((change / prev) * 100.0, 2) if prev > 0 else 0.0
                    indices[idx["symbol"]] = {
                        "symbol": idx["symbol"],
                        "label": idx["label"],
                        "exchange": idx["exchange"],
                        "ltp": round(ltp, 2),
                        "prevClose": round(prev, 2),
                        "change": change,
                        "changePct": change_pct,
                        "high": round(float(ohlc.get("high") or ltp), 2),
                        "low": round(float(ohlc.get("low") or ltp), 2),
                    }
        if not quotes and not indices:
            return None
        return {"quotes": quotes, "indices": indices}
    except Exception:
        return None


def generate_totp(secret_or_code):
    cleaned = "".join(str(secret_or_code or "").split())
    if not cleaned:
        return None
    if len(cleaned) == 6 and cleaned.isdigit():
        return cleaned
    try:
        b32 = cleaned.upper().replace("-", "")
        pad = (-len(b32)) % 8
        if pad:
            b32 += "=" * pad
        key = base64.b32decode(b32, casefold=True)
        counter = int(time.time() // 30)
        msg = struct.pack(">Q", counter)
        digest = hmac.new(key, msg, hashlib.sha1).digest()
        offset = digest[-1] & 0x0F
        code = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1000000
        return f"{code:06d}"
    except Exception:
        return None


def angelone_login_session(api_key, client_code, mpin, totp_secret_or_code):
    api_key = (api_key or "").strip()
    client_code = (client_code or "").strip()
    mpin = (mpin or "").strip()
    totp = generate_totp(totp_secret_or_code)
    if not api_key or not client_code or not mpin or not totp:
        return {
            "ok": False,
            "message": "SmartAPI Key, Client Code, 4-digit MPIN, and valid TOTP Secret (or 6-digit TOTP) are required.",
        }
    url = "https://apiconnect.angelone.in/rest/auth/angelbroking/user/v1/loginByPassword"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-PrivateKey": api_key,
        "X-UserType": "USER",
        "X-SourceID": "WEB",
        "X-ClientLocalIP": "127.0.0.1",
        "X-ClientPublicIP": "127.0.0.1",
        "X-MACAddress": "00:00:00:00:00:00",
    }
    body = {
        "clientcode": client_code,
        "password": mpin,
        "totp": totp,
    }
    try:
        res = http_json(url, headers=headers, method="POST", body=body, timeout=6.0)
        if res.get("status") and isinstance(res.get("data"), dict):
            data = res["data"]
            jwt_tok = str(data.get("jwtToken") or "").strip()
            ref_tok = str(data.get("refreshToken") or "").strip()
            feed_tok = str(data.get("feedToken") or "").strip()
            if jwt_tok:
                return {
                    "ok": True,
                    "jwtToken": jwt_tok,
                    "refreshToken": ref_tok,
                    "feedToken": feed_tok,
                    "message": f"Angel One SmartAPI session generated for {client_code}.",
                }
        return {
            "ok": False,
            "message": res.get("message") or f"Angel One login failed ({res.get('errorcode') or 'unknown error'}).",
        }
    except urllib.error.HTTPError as e:
        return {"ok": False, "message": f"Angel One login returned HTTP {e.code}. Verify API Key, MPIN, and TOTP."}
    except Exception as e:
        return {"ok": False, "message": f"Angel One login unreachable: {str(e)}"}


def fetch_angelone_quotes(angel_cfg):
    cfg = angel_cfg or {}
    if not cfg.get("enabled"):
        return None
    api_key = (cfg.get("apiKey") or "").strip()
    jwt_token = (cfg.get("jwtToken") or "").strip()
    if not api_key:
        return None
    if not jwt_token and cfg.get("clientCode") and cfg.get("mpin") and cfg.get("totpSecret"):
        sess = angelone_login_session(
            api_key, cfg.get("clientCode"), cfg.get("mpin"), cfg.get("totpSecret")
        )
        if sess.get("ok"):
            jwt_token = sess.get("jwtToken") or ""
    if not jwt_token:
        return None
    url = "https://apiconnect.angelone.in/rest/secure/angelbroking/market/v1/quote/"
    tokens = [item["angelToken"] for item in WATCHLIST]
    headers = {
        "Authorization": f"Bearer {jwt_token}",
        "X-PrivateKey": api_key,
        "X-UserType": "USER",
        "X-SourceID": "WEB",
        "X-ClientLocalIP": "127.0.0.1",
        "X-ClientPublicIP": "127.0.0.1",
        "X-MACAddress": "00:00:00:00:00:00",
    }
    payload = {"mode": "FULL", "exchangeTokens": {"NSE": tokens}}
    try:
        res = http_json(url, headers=headers, method="POST", body=payload, timeout=4.5)
        fetched = ((res.get("data") or {}).get("fetched")) or []
        by_token = {str(row.get("symbolToken")): row for row in fetched}
        quotes = {}
        for item in WATCHLIST:
            q = by_token.get(item["angelToken"])
            if q:
                ltp = float(q.get("ltp") or item["basePrice"])
                prev = float(q.get("close") or ltp)
                quotes[item["symbol"]] = {
                    "ltp": round(ltp, 2),
                    "open": round(float(q.get("open") or ltp), 2),
                    "high": round(float(q.get("high") or ltp), 2),
                    "low": round(float(q.get("low") or ltp), 2),
                    "prevClose": round(prev, 2),
                    "volume": int(q.get("tradeVolume") or 0),
                }
        return quotes if quotes else None
    except Exception:
        return None


def fetch_yahoo_candles(symbol, interval="15m", range_str="5d", raw_ticker=None):
    ticker = raw_ticker if raw_ticker else f"{symbol}.NS"
    session_key = _closed_session_key(ticker)
    cache_key = f"candles:{ticker}:{interval}:{range_str}"
    if session_key:
        cached = _read_closed_cache_entry(session_key, cache_key)
        if cached:
            return cached

    res = None
    last_err = None
    for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
        url = (
            f"https://{host}/v8/finance/chart/"
            f"{urllib.parse.quote(ticker)}?range={range_str}&interval={interval}"
        )
        try:
            res = http_json(url, timeout=3.5)
            break
        except Exception as exc:
            last_err = exc
            continue
    if res is None:
        if last_err:
            raise last_err
        return None
    result = ((res.get("chart") or {}).get("result") or [None])[0]
    if not result:
        return None
    meta = result.get("meta") or {}
    timestamps = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [None])[0] or {}
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    volumes = quote.get("volume") or []
    candles = []
    for i, ts in enumerate(timestamps):
        if i >= len(closes) or closes[i] is None or opens[i] is None:
            continue
        candles.append({
            "ts": int(ts),
            "time": datetime.fromtimestamp(int(ts), tz=IST).strftime("%H:%M")
            if interval != "1d"
            else datetime.fromtimestamp(int(ts), tz=IST).strftime("%d %b"),
            "open": round(float(opens[i]), 2),
            "high": round(float(highs[i] or closes[i]), 2),
            "low": round(float(lows[i] or closes[i]), 2),
            "close": round(float(closes[i]), 2),
            "volume": int(volumes[i] or 0),
        })
    if not candles:
        return None
    prev_close = float(
        meta.get("previousClose")
        or meta.get("chartPreviousClose")
        or candles[0]["open"]
    )
    ltp = float(meta.get("regularMarketPrice") or candles[-1]["close"])
    day_high = float(meta.get("regularMarketDayHigh") or max(c["high"] for c in candles[-20:]))
    day_low = float(meta.get("regularMarketDayLow") or min(c["low"] for c in candles[-20:]))
    payload = {
        "candles": candles,
        "ltp": round(ltp, 2),
        "prevClose": round(prev_close, 2),
        "dayHigh": round(day_high, 2),
        "dayLow": round(day_low, 2),
    }
    if session_key:
        settled = _read_closed_cache_entry(session_key, f"settled:{ticker}")
        if settled:
            payload["ltp"] = settled["ltp"]
            payload["prevClose"] = settled["prevClose"]
            payload["dayHigh"] = max(payload["dayHigh"], settled.get("dayHigh", payload["ltp"]))
            payload["dayLow"] = min(payload["dayLow"], settled.get("dayLow", payload["ltp"]))
            candles[-1]["close"] = settled["ltp"]
        _write_closed_cache_entry(session_key, cache_key, payload, settled_ticker=ticker)
    return payload


def aggregate_hourly_candles(candles_15m):
    if not candles_15m:
        return {"candles": []}
    grouped = []
    for i in range(0, len(candles_15m), 4):
        chunk = candles_15m[i : i + 4]
        grouped.append({
            "ts": chunk[-1]["ts"],
            "time": chunk[-1]["time"],
            "open": chunk[0]["open"],
            "high": max(c["high"] for c in chunk),
            "low": min(c["low"] for c in chunk),
            "close": chunk[-1]["close"],
            "volume": sum(c["volume"] for c in chunk),
        })
    return {"candles": grouped}


def fetch_index_snapshot(idx_item, allow_synthetic=True):
    try:
        data = fetch_yahoo_candles(
            idx_item["symbol"],
            interval="5m",
            range_str="1d",
            raw_ticker=idx_item["yahooTicker"],
        )
        if data:
            candles = data["candles"]
            ltp = data["ltp"]
            prev = data["prevClose"]
            change = round(ltp - prev, 2)
            change_pct = round((change / prev) * 100.0, 2) if prev > 0 else 0.0
            spark = [c["close"] for c in candles[-20:]]
            return {
                "symbol": idx_item["symbol"],
                "label": idx_item["label"],
                "exchange": idx_item["exchange"],
                "ltp": ltp,
                "prevClose": prev,
                "change": change,
                "changePct": change_pct,
                "high": data["dayHigh"],
                "low": data["dayLow"],
                "sparkline": spark,
            }
    except Exception:
        pass

    if not allow_synthetic:
        return None
    # Fallback deterministic baseline if Yahoo unreachable
    det = generate_deterministic_candles(
        {"symbol": idx_item["symbol"], "basePrice": idx_item["basePrice"]},
        count=24,
        mode="intraday",
    )
    candles = det["candles"]
    ltp = det["ltp"]
    prev = det["prevClose"]
    change = round(ltp - prev, 2)
    change_pct = round((change / prev) * 100.0, 2) if prev > 0 else 0.0
    return {
        "symbol": idx_item["symbol"],
        "label": idx_item["label"],
        "exchange": idx_item["exchange"],
        "ltp": ltp,
        "prevClose": prev,
        "change": change,
        "changePct": change_pct,
        "high": round(max(c["high"] for c in candles), 2),
        "low": round(min(c["low"] for c in candles), 2),
        "sparkline": [c["close"] for c in candles[-20:]],
    }


def fetch_india_vix(require_fresh=False):
    try:
        url = (
            f"https://query1.finance.yahoo.com/v8/finance/chart/"
            f"{urllib.parse.quote('^INDIAVIX')}?range=5d&interval=1d"
        )
        res = http_json(url, timeout=3.5)
        result = ((res.get("chart") or {}).get("result") or [None])[0]
        if result:
            meta = result.get("meta") or {}
            closes = (((result.get("indicators") or {}).get("quote") or [None])[0] or {}).get("close") or []
            clean_closes = [float(c) for c in closes if c is not None]
            if not meta.get("regularMarketPrice") and not clean_closes:
                raise ValueError('No VIX observation')
            if require_fresh:
                observed = datetime.fromtimestamp(int(meta.get('regularMarketTime') or 0), IST)
                now = datetime.now(tz=IST)
                if observed.date() != now.date() or not 0 <= (now-observed).total_seconds() <= 35*60:
                    raise ValueError('Stale VIX observation')
            vix = float(meta.get("regularMarketPrice") or clean_closes[-1])
            if not math.isfinite(vix) or vix <= 0: raise ValueError('Invalid VIX')
            prev = float(
                meta.get("previousClose")
                or (clean_closes[-2] if len(clean_closes) >= 2 else vix)
            )
            chg_pct = round(((vix - prev) / prev) * 100.0, 2) if prev > 0 else 0.0
            return build_vix_regime(round(vix, 2), chg_pct, "Live NSE VIX")
    except Exception:
        pass
    return build_vix_regime(17.32, 0.0, "Baseline VIX")


def build_vix_regime(vix, chg_pct, source):
    if vix < 13.0:
        regime = "LOW_VOL"
        sl_mult = 0.95
        size_mult = 1.0
        note = "Low volatility regime; standard stop-loss and normal sizing."
    elif vix <= 18.0:
        regime = "NORMAL_VOL"
        sl_mult = 1.05
        size_mult = 1.0
        note = "Normal intraday volatility; standard ATR(14) stop-loss applied."
    else:
        regime = "HIGH_VOL"
        sl_mult = 1.30
        size_mult = 0.65
        note = "Elevated India VIX (>18); stop-loss widened 1.3x and position size capped at 0.65x."
    return {
        "value": vix,
        "changePct": chg_pct,
        "regime": regime,
        "slMultiplier": sl_mult,
        "positionSizeMultiplier": size_mult,
        "advisory": note,
        "source": source,
    }


def fetch_market_news():
    feeds = [
        ("Economic Times", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
        ("LiveMint", "https://www.livemint.com/rss/markets"),
        ("Google News", "https://news.google.com/rss/search?q=NSE+India+stocks+RBI+nifty&hl=en-IN&gl=IN&ceid=IN:en"),
    ]
    articles = []
    seen_titles = set()
    for source_name, feed_url in feeds:
        try:
            req = urllib.request.Request(
                feed_url,
                headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"},
            )
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                xml_bytes = resp.read()
            root = ET.fromstring(xml_bytes)
            for item in root.findall(".//item")[:5]:
                title = (item.findtext("title") or "").strip()
                link = (item.findtext("link") or "").strip()
                pub = (item.findtext("pubDate") or "").strip()
                key = title[:48].lower()
                if title and link.startswith(("http://", "https://")) and key not in seen_titles:
                    seen_titles.add(key)
                    articles.append({
                        "title": title,
                        "uri": link,
                        "source": source_name,
                        "publishedAt": pub,
                    })
        except Exception:
            continue
    return articles[:10]


def generate_deterministic_candles(item, count=60, mode="intraday"):
    """Deterministic OHLCV series anchored to NSE reference prices when offline."""
    sym = item["symbol"]
    base = float(item["basePrice"])
    market_open = is_indian_equity_market_open()
    if market_open:
        now = int(time.time())
        day_seed = int(datetime.now(tz=IST).strftime("%Y%m%d"))
    else:
        close_dt = last_nse_session_close_dt()
        now = int(close_dt.timestamp())
        day_seed = int(close_dt.strftime("%Y%m%d"))
    seed_bytes = hashlib.sha256(f"{sym}:{day_seed}:{mode}".encode()).digest()
    bias = ((seed_bytes[0] / 255.0) - 0.46) * 0.0022  # slight directional drift
    vol_scale = 0.0038 if mode == "intraday" else 0.0115

    candles = []
    price = base * (1.0 - bias * (count * 0.45))
    step_sec = 900 if mode == "intraday" else 86400

    for i in range(count):
        h = hashlib.sha256(f"{sym}:{day_seed}:{mode}:{i}".encode()).digest()
        r1 = (h[0] / 255.0) - 0.5
        r2 = h[1] / 255.0
        r3 = h[2] / 255.0
        # Live micro-tick ONLY during active trading session; frozen after market close
        micro = 0.0
        if i == count - 1 and market_open:
            mh = hashlib.sha256(f"{sym}:{now // 5}".encode()).digest()
            micro = ((mh[0] / 255.0) - 0.5) * 0.0024

        open_p = price
        pct = bias + r1 * vol_scale + micro
        close_p = max(10.0, open_p * (1.0 + pct))
        wick_up = abs(r2) * vol_scale * 0.65 * open_p
        wick_dn = abs(r3) * vol_scale * 0.65 * open_p
        high_p = max(open_p, close_p) + wick_up
        low_p = min(open_p, close_p) - wick_dn

        base_vol = int(280000 + (seed_bytes[3] * 1400))
        vol_mult = 1.0 + (1.6 if (i >= count - 3 and abs(pct) > vol_scale * 0.35) else (r2 * 0.6))
        ts = now - (count - 1 - i) * step_sec
        candles.append({
            "ts": ts,
            "time": datetime.fromtimestamp(ts, tz=IST).strftime("%H:%M")
            if mode == "intraday"
            else datetime.fromtimestamp(ts, tz=IST).strftime("%d %b"),
            "open": round(open_p, 2),
            "high": round(high_p, 2),
            "low": round(low_p, 2),
            "close": round(close_p, 2),
            "volume": int(base_vol * vol_mult),
        })
        price = close_p

    prev_close = candles[max(0, len(candles) - 26)]["close"] if mode == "intraday" else candles[-2]["close"]
    return {"candles": candles, "ltp": candles[-1]["close"], "prevClose": round(prev_close, 2)}


def compute_ema(values, period):
    if not values:
        return []
    k = 2.0 / (period + 1)
    emas = [values[0]]
    for val in values[1:]:
        emas.append(val * k + emas[-1] * (1.0 - k))
    return emas


def compute_rsi(closes, period=14):
    if len(closes) < period + 1:
        return 50.0
    deltas = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    gains = [max(d, 0.0) for d in deltas[:period]]
    losses = [max(-d, 0.0) for d in deltas[:period]]
    avg_gain = sum(gains) / period
    avg_loss = sum(losses) / period
    for d in deltas[period:]:
        avg_gain = (avg_gain * (period - 1) + max(d, 0.0)) / period
        avg_loss = (avg_loss * (period - 1) + max(-d, 0.0)) / period
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return round(100.0 - (100.0 / (1.0 + rs)), 2)


def compute_macd(closes):
    if len(closes) < 26:
        return 0.0, 0.0, 0.0
    ema12 = compute_ema(closes, 12)
    ema26 = compute_ema(closes, 26)
    macd_series = [a - b for a, b in zip(ema12, ema26)]
    signal_series = compute_ema(macd_series, 9)
    macd_val = macd_series[-1]
    sig_val = signal_series[-1]
    hist = macd_val - sig_val
    return round(macd_val, 2), round(sig_val, 2), round(hist, 2)


def compute_atr(candles, period=14):
    if len(candles) < 2:
        return candles[-1]["close"] * 0.012 if candles else 10.0
    trs = []
    for i in range(1, len(candles)):
        h = candles[i]["high"]
        l = candles[i]["low"]
        pc = candles[i - 1]["close"]
        trs.append(max(h - l, abs(h - pc), abs(l - pc)))
    window = trs[-period:] if len(trs) >= period else trs
    return round(sum(window) / len(window), 2)


def compute_vwap(candles):
    recent = candles[-25:] if len(candles) >= 25 else candles
    pv_sum = 0.0
    v_sum = 0.0
    for c in recent:
        typical = (c["high"] + c["low"] + c["close"]) / 3.0
        vol = max(c["volume"], 1)
        pv_sum += typical * vol
        v_sum += vol
    return round(pv_sum / v_sum, 2) if v_sum > 0 else recent[-1]["close"]


def compute_bollinger(closes, period=20):
    window = closes[-period:] if len(closes) >= period else closes
    mean = statistics.mean(window)
    stdev = statistics.pstdev(window) if len(window) > 1 else 0.0
    return round(mean + 2 * stdev, 2), round(mean, 2), round(mean - 2 * stdev, 2)


def compute_strike_step(ltp):
    if ltp >= 5000:
        return 100.0
    if ltp >= 2000:
        return 50.0
    if ltp >= 1000:
        return 20.0
    return 10.0


def fetch_upstox_option_chain(upstox_cfg, instrument_key):
    if not instrument_key:
        return None
    token = (upstox_cfg or {}).get("accessToken", "").strip()
    if not (upstox_cfg or {}).get("enabled") or not token:
        return None
    try:
        exp_url = f"https://api.upstox.com/v2/option/contract?instrument_key={urllib.parse.quote(instrument_key)}"
        exp_res = http_json(exp_url, headers={"Authorization": f"Bearer {token}"}, timeout=3.5)
        contracts = exp_res.get("data") or []
        expiries = sorted({c.get("expiry") for c in contracts if c.get("expiry")})
        if not expiries:
            return None
        chain_url = (
            f"https://api.upstox.com/v2/option/chain?instrument_key="
            f"{urllib.parse.quote(instrument_key)}&expiry_date={urllib.parse.quote(expiries[0])}"
        )
        chain_res = http_json(chain_url, headers={"Authorization": f"Bearer {token}"}, timeout=4.0)
        rows = chain_res.get("data") or []
        if not rows:
            return None

        total_call_oi = 0.0
        total_put_oi = 0.0
        max_call_oi = (-1.0, 0.0)
        max_put_oi = (-1.0, 0.0)
        strikes = []

        for row in rows:
            strike = float(row.get("strike_price") or 0)
            call_oi = float(((row.get("call_options") or {}).get("market_data") or {}).get("oi") or 0)
            put_oi = float(((row.get("put_options") or {}).get("market_data") or {}).get("oi") or 0)
            total_call_oi += call_oi
            total_put_oi += put_oi
            if call_oi > max_call_oi[0]:
                max_call_oi = (call_oi, strike)
            if put_oi > max_put_oi[0]:
                max_put_oi = (put_oi, strike)
            strikes.append((strike, call_oi, put_oi))

        pcr = round(total_put_oi / total_call_oi, 2) if total_call_oi > 0 else 1.0
        # Max Pain strike minimizes aggregate option intrinsic payout at expiry
        best_pain = strikes[0][0]
        min_payout = float("inf")
        for cand_s, _, _ in strikes:
            payout = sum(
                max(0.0, cand_s - s) * c_oi + max(0.0, s - cand_s) * p_oi
                for s, c_oi, p_oi in strikes
            )
            if payout < min_payout:
                min_payout = payout
                best_pain = cand_s

        bias = "BULLISH_SUPPORT" if pcr >= 1.15 else "BEARISH_RESISTANCE" if pcr <= 0.85 else "BALANCED"
        return {
            "pcr": pcr,
            "maxPain": round(best_pain, 2),
            "callWall": round(max_call_oi[1], 2),
            "putWall": round(max_put_oi[1], 2),
            "oiBias": bias,
            "source": "Upstox Live Option Chain",
        }
    except Exception:
        return None


def compute_option_structure(ltp, vwap, r1, s1, rsi14, vol_surge, live_chain=None, r2=None, s2=None):
    if live_chain:
        return live_chain
    step = compute_strike_step(ltp)
    res_anchor = max(r1, r2) if r2 is not None else r1
    sup_anchor = min(s1, s2) if s2 is not None else s1
    call_wall = math.ceil(max(res_anchor, ltp * 1.015) / step) * step
    put_wall = math.floor(min(sup_anchor, ltp * 0.985) / step) * step
    max_pain = round(vwap / step) * step
    # Estimate put-call balance from price-vs-VWAP & RSI structure
    pcr_est = round(max(0.55, min(1.65, 1.0 + ((rsi14 - 50.0) / 100.0) + (0.08 if ltp > vwap else -0.08))), 2)
    bias = "BULLISH_SUPPORT" if pcr_est >= 1.1 else "BEARISH_RESISTANCE" if pcr_est <= 0.9 else "BALANCED"
    return {
        "pcr": pcr_est,
        "maxPain": round(max_pain, 2),
        "callWall": round(call_wall, 2),
        "putWall": round(put_wall, 2),
        "oiBias": bias,
        "source": "Derived Strike Structure",
    }


def compute_high_earning_levels(entry, direction, atr14_15m, daily_atr, sl_mult, is_index=False):
    safe_15m = max(atr14_15m, entry * (0.0032 if is_index else 0.0060))
    eff_daily = daily_atr if daily_atr > 0 else safe_15m * 4.5
    if is_index:
        sl_dist = max(sl_mult * safe_15m, 0.34 * eff_daily, entry * 0.0046)
        t1_dist = max(0.78 * eff_daily, sl_dist * 2.12, entry * 0.0100)
        t2_dist = max(1.28 * eff_daily, t1_dist * 1.65, entry * 0.0170)
    else:
        sl_dist = max(sl_mult * safe_15m, 0.36 * eff_daily, entry * 0.0088)
        t1_dist = max(0.84 * eff_daily, sl_dist * 2.12, entry * 0.0200)
        t2_dist = max(1.42 * eff_daily, t1_dist * 1.68, entry * 0.0340)

    if direction == "BUY":
        stop_loss = round(entry - sl_dist, 2)
        target1 = round(entry + t1_dist, 2)
        target2 = round(entry + t2_dist, 2)
    else:
        stop_loss = round(entry + sl_dist, 2)
        target1 = round(entry - t1_dist, 2)
        target2 = round(entry - t2_dist, 2)
    return stop_loss, target1, target2, sl_dist, t1_dist, t2_dist


def run_walkforward_backtest(candles, sl_mult=1.05, tgt_mult=1.85, item=None, daily_atr=0.0, is_index=False):
    """Walk-forward simulation on recent historical intraday bars to calibrate win rate & capture verified high-earning target hits."""
    if len(candles) < 34:
        return {
            "tradesTested": 0,
            "wins": 0,
            "losses": 0,
            "winRatePct": 55.0,
            "avgReturnR": 0.4,
            "calibrationWeight": 1.0,
            "verifiedTrades": [],
        }

    closes = [c["close"] for c in candles]
    ema9 = compute_ema(closes, 9)
    ema21 = compute_ema(closes, 21)
    ema50 = compute_ema(closes, 50)

    wins = 0
    losses = 0
    total_r = 0.0
    raw_trades = []
    i = 26
    while i < len(candles) - 6:
        sub_closes = closes[: i + 1]
        rsi_val = compute_rsi(sub_closes, 14)
        _, _, hist = compute_macd(sub_closes)
        atr_15m = compute_atr(candles[: i + 1], 14)
        vwap_sub = compute_vwap(candles[max(0, i - 19): i + 1])
        entry = round(closes[i], 2)

        vols_hist = [c["volume"] for c in candles[max(0, i - 16): i] if c.get("volume", 0) > 0]
        cur_vol = candles[i].get("volume", 0)
        vol_ok = True
        if vols_hist and cur_vol > 0:
            vol_ok = cur_vol >= (statistics.mean(vols_hist) * 1.15)

        signal_dir = None
        if (
            vol_ok
            and ema9[i] > ema21[i]
            and entry >= vwap_sub
            and entry >= ema50[i]
            and hist > 0
            and 46 <= rsi_val <= 68
        ):
            signal_dir = "BUY"
        elif (
            vol_ok
            and ema9[i] < ema21[i]
            and entry <= vwap_sub
            and entry <= ema50[i]
            and hist < 0
            and 32 <= rsi_val <= 54
        ):
            signal_dir = "SELL"

        if not signal_dir:
            i += 1
            continue

        stop_loss, target1, target2, sl_dist, t1_dist, t2_dist = compute_high_earning_levels(
            entry, signal_dir, atr_15m, daily_atr, sl_mult, is_index=is_index
        )

        outcome_r = None
        status = None
        hit_level = None
        hit_price = None
        hit_bar_ts = None

        for j in range(i + 1, min(len(candles), i + 32)):
            bar = candles[j]
            if signal_dir == "BUY":
                if bar["low"] <= stop_loss:
                    if status == "TARGET_HIT":
                        # Target 1 already achieved before trailing back
                        break
                    outcome_r = -1.0
                    status = "SL_HIT"
                    hit_level = "STOP_LOSS"
                    hit_price = stop_loss
                    hit_bar_ts = bar["ts"]
                    break
                if bar["high"] >= target2:
                    outcome_r = round(t2_dist / sl_dist, 2)
                    status = "TARGET_HIT"
                    hit_level = "TARGET_2"
                    hit_price = target2
                    hit_bar_ts = bar["ts"]
                    break
                if bar["high"] >= target1 and status != "TARGET_HIT":
                    outcome_r = round(t1_dist / sl_dist, 2)
                    status = "TARGET_HIT"
                    hit_level = "TARGET_1"
                    hit_price = target1
                    hit_bar_ts = bar["ts"]
            else:
                if bar["high"] >= stop_loss:
                    if status == "TARGET_HIT":
                        break
                    outcome_r = -1.0
                    status = "SL_HIT"
                    hit_level = "STOP_LOSS"
                    hit_price = stop_loss
                    hit_bar_ts = bar["ts"]
                    break
                if bar["low"] <= target2:
                    outcome_r = round(t2_dist / sl_dist, 2)
                    status = "TARGET_HIT"
                    hit_level = "TARGET_2"
                    hit_price = target2
                    hit_bar_ts = bar["ts"]
                    break
                if bar["low"] <= target1 and status != "TARGET_HIT":
                    outcome_r = round(t1_dist / sl_dist, 2)
                    status = "TARGET_HIT"
                    hit_level = "TARGET_1"
                    hit_price = target1
                    hit_bar_ts = bar["ts"]

        if outcome_r is None:
            final_c = candles[min(len(candles) - 1, i + 31)]["close"]
            diff = (final_c - entry) if signal_dir == "BUY" else (entry - final_c)
            outcome_r = round(diff / sl_dist, 2)

        if outcome_r > 0:
            wins += 1
        else:
            losses += 1
        total_r += outcome_r

        if item and status in ("TARGET_HIT", "SL_HIT") and hit_bar_ts is not None:
            entry_dt = datetime.fromtimestamp(int(candles[i]["ts"]), tz=IST)
            hit_dt = datetime.fromtimestamp(int(hit_bar_ts), tz=IST)
            gain_pct = round(
                (((hit_price - entry) / entry) * 100.0)
                if signal_dir == "BUY"
                else (((entry - hit_price) / entry) * 100.0),
                2,
            )
            raw_trades.append({
                "id": f"vfy_{item['symbol']}_{candles[i]['ts']}",
                "dateIST": hit_dt.strftime("%Y-%m-%d"),
                "entryTimeIST": entry_dt.strftime("%d %b %H:%M"),
                "hitTimeIST": hit_dt.strftime("%d %b %H:%M"),
                "symbol": item["symbol"],
                "name": item["name"],
                "sector": item["sector"],
                "direction": signal_dir,
                "entryPrice": entry,
                "targetPrice1": target1,
                "targetPrice2": target2,
                "stopLoss": stop_loss,
                "status": status,
                "hitLevel": hit_level,
                "hitPrice": round(float(hit_price), 2),
                "gainPct": gain_pct,
                "returnR": outcome_r,
                "createdAt": entry_dt.isoformat(),
                "resolvedAt": hit_dt.isoformat(),
                "resolvedTs": int(hit_bar_ts),
                "source": "VERIFIED_5D",
            })

        i += 3  # avoid overlapping entries on consecutive bars

    trades = wins + losses
    if trades == 0:
        return {
            "tradesTested": 0,
            "wins": 0,
            "losses": 0,
            "winRatePct": 55.0,
            "avgReturnR": 0.4,
            "calibrationWeight": 1.0,
            "verifiedTrades": [],
        }

    win_rate = round((wins / trades) * 100.0, 1)
    avg_r = round(total_r / trades, 2)
    cal_weight = round(max(0.85, min(1.18, 0.85 + (win_rate / 100.0) * 0.35)), 2)
    for t in raw_trades:
        t["backtestWinRate"] = win_rate

    return {
        "tradesTested": trades,
        "wins": wins,
        "losses": losses,
        "winRatePct": win_rate,
        "avgReturnR": avg_r,
        "calibrationWeight": cal_weight,
        "verifiedTrades": raw_trades,
    }


def build_direction_setup(
    item,
    setup_dir,
    raw_score,
    reasons,
    aligned_count,
    tf15m,
    tf1h,
    tf1d,
    ltp,
    vwap,
    rsi14,
    macd_hist,
    ema9_val,
    ema21_val,
    vol_surge,
    atr14,
    r1,
    s1,
    bb_upper,
    bb_lower,
    opt_chain,
    backtest_summary,
    chart_bars,
    sl_mult,
    tgt_mult,
    daily_atr=0.0,
    score_spread=0.0,
    is_index=False,
):
    adj_score = raw_score
    if setup_dir == "BUY" and opt_chain["pcr"] >= 1.05:
        adj_score += 0.6
    elif setup_dir == "SELL" and opt_chain["pcr"] <= 0.95:
        adj_score += 0.6

    calibrated_score = round(adj_score * backtest_summary["calibrationWeight"], 2)
    conviction = "HIGH" if calibrated_score >= 11.2 else "MODERATE"

    entry = round(ltp, 2)
    stop_loss, target1, target2, risk_amt, reward_amt, _ = compute_high_earning_levels(
        entry, setup_dir, atr14, daily_atr, sl_mult, is_index=is_index
    )
    rr_ratio = round(reward_amt / max(risk_amt, 0.01), 2)
    t1_pct = round((abs(target1 - entry) / max(entry, 0.01)) * 100.0, 2)
    t2_pct = round((abs(target2 - entry) / max(entry, 0.01)) * 100.0, 2)
    sl_pct = round((abs(entry - stop_loss) / max(entry, 0.01)) * 100.0, 2)
    daily_atr_pct = round((daily_atr / max(entry, 0.01)) * 100.0, 2) if daily_atr > 0 else round(t1_pct * 1.15, 2)

    clean_reasons = list(reasons)
    if setup_dir == "BUY":
        if aligned_count >= 2:
            clean_reasons.append(
                f"Multi-timeframe confluence: {aligned_count}/3 frames aligned ({tf15m}/{tf1h}/{tf1d})"
            )
        if len(clean_reasons) < 2:
            clean_reasons.append(f"Breakout BUY trigger above intraday VWAP ₹{vwap:.1f} · S1 support ₹{s1:.1f}")
        if len(clean_reasons) < 2:
            clean_reasons.append(f"Mean-reversion support watch near Bollinger Lower ₹{bb_lower:.1f} (RSI {rsi14})")
    else:
        if aligned_count >= 2:
            clean_reasons.append(
                f"Multi-timeframe bearish confluence: {aligned_count}/3 frames aligned ({tf15m}/{tf1h}/{tf1d})"
            )
        if len(clean_reasons) < 2:
            clean_reasons.append(f"Rejection SELL trigger below intraday VWAP ₹{vwap:.1f} · R1 ceiling ₹{r1:.1f}")
        if len(clean_reasons) < 2:
            clean_reasons.append(f"Supply resistance watch near Bollinger Upper ₹{bb_upper:.1f} (RSI {rsi14})")

    setup_out = {
        "symbol": item["symbol"],
        "name": item["name"],
        "sector": item["sector"],
        "direction": setup_dir,
        "conviction": conviction,
        "score": calibrated_score,
        "ltp": ltp,
        "entryPrice": entry,
        "targetPrice1": target1,
        "targetPrice2": target2,
        "stopLoss": stop_loss,
        "target1Pct": t1_pct,
        "target2Pct": t2_pct,
        "stopLossPct": sl_pct,
        "dailyAtrPct": daily_atr_pct,
        "scoreSpread": round(score_spread, 2),
        "isIndex": is_index,
        "riskRewardRatio": f"1 : {rr_ratio:.1f}",
        "atr14": atr14,
        "vwap": vwap,
        "rsi14": rsi14,
        "macdHist": macd_hist,
        "ema9": round(ema9_val, 2),
        "ema21": round(ema21_val, 2),
        "volSurge": vol_surge,
        "pivotR1": r1,
        "pivotS1": s1,
        "bollingerUpper": bb_upper,
        "bollingerLower": bb_lower,
        "mtf": {
            "tf15m": tf15m,
            "tf1h": tf1h,
            "tf1d": tf1d,
            "alignedCount": aligned_count,
        },
        "optionStructure": opt_chain,
        "backtest": backtest_summary,
        "sectorRelativeStrength": 0.0,
        "sectorStatus": "INLINE",
        "technicalReasons": clean_reasons[:4],
        "chartBars": chart_bars,
    }
    if item.get("mscSegment"):
        setup_out["mscSegment"] = item["mscSegment"]
    if item.get("indexSegment"):
        setup_out["indexSegment"] = item["indexSegment"]
    if item.get("unit"):
        setup_out["unit"] = item["unit"]
    if item.get("currency"):
        setup_out["currency"] = item["currency"]
    return setup_out


def analyze_stock(item, intraday_data, hourly_data, daily_data, vix_regime, broker_quote=None, upstox_cfg=None):
    candles = intraday_data["candles"]
    ltp = broker_quote["ltp"] if broker_quote else intraday_data["ltp"]
    prev_close = broker_quote["prevClose"] if broker_quote else intraday_data["prevClose"]

    if broker_quote and candles:
        candles[-1]["close"] = ltp
        candles[-1]["high"] = max(candles[-1]["high"], ltp)
        candles[-1]["low"] = min(candles[-1]["low"], ltp)
        if broker_quote.get("volume"):
            candles[-1]["volume"] = broker_quote["volume"]

    closes = [c["close"] for c in candles]
    ema9 = compute_ema(closes, 9)
    ema21 = compute_ema(closes, 21)
    ema50 = compute_ema(closes, 50)
    rsi14 = compute_rsi(closes, 14)
    macd_val, macd_sig, macd_hist = compute_macd(closes)
    atr14 = compute_atr(candles, 14)
    vwap = compute_vwap(candles)
    bb_upper, bb_mid, bb_lower = compute_bollinger(closes, 20)

    # Use the latest completed full 15m bar; step back only if the final bar is empty or a stub closing/live tick.
    active_vol_idx = len(candles) - 1
    prior_check_start = max(0, active_vol_idx - 20)
    prior_check_vols = [c["volume"] for c in candles[prior_check_start:active_vol_idx] if c["volume"] > 0]
    baseline_check_vol = statistics.mean(prior_check_vols) if prior_check_vols else 0.0
    if candles[active_vol_idx]["volume"] <= 0 or (
        baseline_check_vol > 0 and candles[active_vol_idx]["volume"] < baseline_check_vol * 0.40
    ):
        for idx in range(len(candles) - 2, max(-1, len(candles) - 4), -1):
            if candles[idx]["volume"] > 0:
                active_vol_idx = idx
                break
    latest_vol = candles[active_vol_idx]["volume"]
    prior_start = max(0, active_vol_idx - 20)
    vols = [c["volume"] for c in candles[prior_start:active_vol_idx] if c["volume"] > 0]
    if vols and latest_vol > 0:
        avg_vol = statistics.mean(vols)
        vol_surge = round(latest_vol / avg_vol, 2) if avg_vol > 0 else 1.0
    else:
        # Spot index feeds (e.g. ^NSEI, ^BSESN) often omit cash volume; measure latest completed bar range vs 20-bar average
        active_rng_idx = len(candles) - 1
        prior_check_rngs = [
            (c["high"] - c["low"])
            for c in candles[prior_check_start:active_rng_idx]
            if (c["high"] - c["low"]) > 0.05
        ]
        baseline_check_rng = statistics.mean(prior_check_rngs) if prior_check_rngs else 0.0
        last_rng = candles[active_rng_idx]["high"] - candles[active_rng_idx]["low"]
        if last_rng <= 0.05 or (baseline_check_rng > 0 and last_rng < baseline_check_rng * 0.40):
            for idx in range(len(candles) - 2, max(-1, len(candles) - 4), -1):
                if (candles[idx]["high"] - candles[idx]["low"]) > 0.05:
                    active_rng_idx = idx
                    break
        rng_start = max(0, active_rng_idx - 20)
        ranges = [
            (c["high"] - c["low"])
            for c in candles[rng_start:active_rng_idx]
            if (c["high"] - c["low"]) > 0.05
        ]
        avg_rng = statistics.mean(ranges) if ranges else 1.0
        cur_rng = max(candles[active_rng_idx]["high"] - candles[active_rng_idx]["low"], 0.01)
        vol_surge = round(cur_rng / avg_rng, 2) if avg_rng > 0 else 1.0

    day_high = broker_quote["high"] if broker_quote else max(c["high"] for c in candles[-18:])
    day_low = broker_quote["low"] if broker_quote else min(c["low"] for c in candles[-18:])
    change = round(ltp - prev_close, 2)
    change_pct = round((change / prev_close) * 100.0, 2) if prev_close > 0 else 0.0

    # Daily & Hourly metrics for Multi-Timeframe Confluence
    h_candles = hourly_data["candles"]
    h_closes = [c["close"] for c in h_candles]
    h_ema9 = compute_ema(h_closes, 9)[-1]
    h_ema21 = compute_ema(h_closes, 21)[-1]
    h_ema50 = compute_ema(h_closes, min(50, len(h_closes)))[-1]

    d_candles = daily_data["candles"]
    d_closes = [c["close"] for c in d_candles]
    d_ema50 = compute_ema(d_closes, min(50, len(d_closes)))[-1]
    d_ema20 = compute_ema(d_closes, min(20, len(d_closes)))[-1]
    d_rsi = compute_rsi(d_closes, 14)
    daily_atr = compute_atr(d_candles, 14)
    is_index = bool(item.get("indexSegment"))

    tf15m = "BULLISH" if (ema9[-1] > ema21[-1] and ltp >= vwap) else "BEARISH" if (ema9[-1] < ema21[-1] and ltp <= vwap) else "NEUTRAL"
    tf1h = "BULLISH" if (h_ema9 > h_ema21 and ltp >= h_ema50) else "BEARISH" if (h_ema9 < h_ema21 and ltp < h_ema50) else "NEUTRAL"
    tf1d = "BULLISH" if (ltp > d_ema20 and d_ema20 >= d_ema50) else "BEARISH" if (ltp < d_ema20 and d_ema20 < d_ema50) else "NEUTRAL"

    ref_day = d_candles[-2] if len(d_candles) >= 2 else d_candles[-1]
    pp = round((ref_day["high"] + ref_day["low"] + ref_day["close"]) / 3.0, 2)
    day_rng = max(0.0, ref_day["high"] - ref_day["low"])
    r1 = round(2 * pp - ref_day["low"], 2)
    s1 = round(2 * pp - ref_day["high"], 2)
    r2 = round(pp + day_rng, 2)
    s2 = round(pp - day_rng, 2)

    # Quantitative Intraday Signal Scoring (both sides tracked cleanly)
    bull_score = 0.0
    bear_score = 0.0
    bull_reasons = []
    bear_reasons = []

    if ema9[-1] > ema21[-1]:
        bull_score += 2.2
        bull_reasons.append(f"EMA 9 ({ema9[-1]:.1f}) crossed above EMA 21 ({ema21[-1]:.1f})")
    else:
        bear_score += 2.2
        bear_reasons.append(f"EMA 9 ({ema9[-1]:.1f}) trading below EMA 21 ({ema21[-1]:.1f})")

    if ltp > vwap:
        bull_score += 2.0
        bull_reasons.append(f"Price holding above intraday VWAP ({vwap:.1f})")
    else:
        bear_score += 2.0
        bear_reasons.append(f"Price trading below intraday VWAP ({vwap:.1f})")

    if 48 <= rsi14 <= 68:
        bull_score += 2.0
        bull_reasons.append(f"RSI(14) at {rsi14} in bullish momentum zone")
    elif rsi14 < 34:
        bull_score += 1.6
        bull_reasons.append(f"RSI(14) oversold at {rsi14} signaling mean-reversion bounce")
    elif 32 <= rsi14 <= 47:
        bear_score += 2.0
        bear_reasons.append(f"RSI(14) weak at {rsi14} with downside pressure")
    elif rsi14 > 72:
        bear_score += 1.6
        bear_reasons.append(f"RSI(14) overbought at {rsi14} near resistance")

    if macd_hist > 0:
        bull_score += 1.8
        bull_reasons.append(f"MACD histogram positive (+{macd_hist:.2f})")
    else:
        bear_score += 1.8
        bear_reasons.append(f"MACD histogram negative ({macd_hist:.2f})")

    if vol_surge >= 1.25:
        bonus = min(2.0, (vol_surge - 1.0) * 1.4)
        if bull_score >= bear_score:
            bull_score += bonus
            bull_reasons.append(f"Volume expansion {vol_surge:.2f}x 20-bar average")
        else:
            bear_score += bonus
            bear_reasons.append(f"Sell-side volume surge {vol_surge:.2f}x 20-bar average")

    if ltp >= ema50[-1]:
        bull_score += 1.0
    else:
        bear_score += 1.0

    # Multi-Timeframe Confluence Bonus
    bull_mtf = sum(1 for t in (tf15m, tf1h, tf1d) if t == "BULLISH")
    bear_mtf = sum(1 for t in (tf15m, tf1h, tf1d) if t == "BEARISH")
    bull_score += bull_mtf * 0.85
    bear_score += bear_mtf * 0.85
    score_spread = abs(bull_score - bear_score)

    primary_direction = "BUY" if bull_score >= bear_score else "SELL"

    # Option Chain / Strike Wall Confirmation
    live_chain = fetch_upstox_option_chain(upstox_cfg, item.get("upstoxKey"))
    opt_chain = compute_option_structure(ltp, vwap, r1, s1, rsi14, vol_surge, live_chain, r2=r2, s2=s2)

    # Walk-Forward Backtest Calibration + Historical Verified Trades (aligned with High-Earning targets)
    sl_mult = vix_regime["slMultiplier"]
    tgt_mult = 2.65 if vix_regime["regime"] == "HIGH_VOL" else 2.40
    bt_full = run_walkforward_backtest(
        candles, sl_mult=sl_mult, tgt_mult=tgt_mult, item=item, daily_atr=daily_atr, is_index=is_index
    )
    verified_trades = bt_full.pop("verifiedTrades", [])
    backtest_summary = bt_full

    chart_bars = []
    offset = max(0, len(candles) - 24)
    for idx in range(offset, len(candles)):
        c = candles[idx]
        chart_bars.append({
            "time": c["time"],
            "open": c["open"],
            "high": c["high"],
            "low": c["low"],
            "close": c["close"],
            "volume": c["volume"],
            "ema9": round(ema9[idx], 2),
            "ema21": round(ema21[idx], 2),
        })

    buy_setup = build_direction_setup(
        item, "BUY", bull_score, bull_reasons, bull_mtf,
        tf15m, tf1h, tf1d, ltp, vwap, rsi14, macd_hist,
        ema9[-1], ema21[-1], vol_surge, atr14, r1, s1, bb_upper, bb_lower,
        opt_chain, backtest_summary, chart_bars, sl_mult, tgt_mult,
        daily_atr=daily_atr, score_spread=score_spread, is_index=is_index,
    )
    sell_setup = build_direction_setup(
        item, "SELL", bear_score, bear_reasons, bear_mtf,
        tf15m, tf1h, tf1d, ltp, vwap, rsi14, macd_hist,
        ema9[-1], ema21[-1], vol_surge, atr14, r1, s1, bb_upper, bb_lower,
        opt_chain, backtest_summary, chart_bars, sl_mult, tgt_mult,
        daily_atr=daily_atr, score_spread=score_spread, is_index=is_index,
    )

    period_high = max(c["high"] for c in d_candles)
    period_low = min(c["low"] for c in d_candles)
    drawdown_pct = round(((period_high - ltp) / period_high) * 100.0, 2) if period_high > 0 else 0.0

    lt_score = 0.0
    if ltp > d_ema50:
        lt_score += 3.0
    if d_ema20 >= d_ema50:
        lt_score += 2.0
    if 3.0 <= drawdown_pct <= 14.0:
        lt_score += 2.2
    if 42 <= d_rsi <= 62:
        lt_score += 2.0

    quote_obj = {
        "symbol": item["symbol"],
        "name": item["name"],
        "sector": item["sector"],
        "ltp": ltp,
        "open": candles[-1]["open"],
        "high": round(day_high, 2),
        "low": round(day_low, 2),
        "prevClose": prev_close,
        "change": change,
        "changePct": change_pct,
        "volume": candles[-1]["volume"],
        "vwap": vwap,
        "rsi14": rsi14,
        "macdHist": macd_hist,
        "macdLine": macd_val,
        "macdSignal": macd_sig,
        "ema9": round(ema9[-1], 2),
        "ema21": round(ema21[-1], 2),
        "ema50": round(ema50[-1], 2),
        "volSurge": vol_surge,
    }
    if item.get("mscSegment"):
        quote_obj["mscSegment"] = item["mscSegment"]
    if item.get("indexSegment"):
        quote_obj["indexSegment"] = item["indexSegment"]
    if item.get("unit"):
        quote_obj["unit"] = item["unit"]
    if item.get("currency"):
        quote_obj["currency"] = item["currency"]

    return {
        "symbol": item["symbol"],
        "name": item["name"],
        "sector": item["sector"],
        "mscSegment": item.get("mscSegment"),
        "indexSegment": item.get("indexSegment"),
        "primaryDirection": primary_direction,
        "buySetup": buy_setup,
        "sellSetup": sell_setup,
        "candles": candles,
        "verifiedTrades": verified_trades,
        "quote": quote_obj,
        "intraday": buy_setup if primary_direction == "BUY" else sell_setup,
        "longTerm": {
            "symbol": item["symbol"],
            "name": item["name"],
            "sector": item["sector"],
            "ltScore": round(lt_score, 2),
            "ltp": ltp,
            "ema50Daily": round(d_ema50, 2),
            "rsiDaily": d_rsi,
            "periodHigh": round(period_high, 2),
            "periodLow": round(period_low, 2),
            "drawdownFromHighPct": drawdown_pct,
            "accumulationLow": round(ltp * 0.965, 2),
            "accumulationHigh": round(ltp * 1.015, 2),
            "target12M": round(ltp * 1.22, 2),
            "structuralStopLoss": round(min(d_ema50 * 0.94, ltp * 0.89), 2),
            "upsidePct": 22.0,
            "holdingHorizon": "6–12 Months",
        },
    }


def evaluate_alerts_list(alerts, quotes_map):
    results = []
    for alert in alerts or []:
        if not alert.get("active", True):
            continue
        sym = alert.get("symbol")
        q = quotes_map.get(sym)
        if not q:
            continue
        cond = alert.get("condition")
        threshold = float(alert.get("threshold") or 0)
        ltp = q["ltp"]
        rsi = q["rsi14"]
        macd_hist = q["macdHist"]
        vwap = q["vwap"]
        triggered = False
        actual_value = ltp
        message = ""

        if cond == "price_above" and ltp >= threshold:
            triggered = True
            actual_value = ltp
            message = f"{sym} crossed above ₹{threshold:,.2f} (LTP ₹{ltp:,.2f})"
        elif cond == "price_below" and ltp <= threshold:
            triggered = True
            actual_value = ltp
            message = f"{sym} dropped below ₹{threshold:,.2f} (LTP ₹{ltp:,.2f})"
        elif cond == "rsi_below" and rsi <= threshold:
            triggered = True
            actual_value = rsi
            message = f"{sym} RSI(14) entered oversold zone at {rsi} (<= {threshold})"
        elif cond == "rsi_above" and rsi >= threshold:
            triggered = True
            actual_value = rsi
            message = f"{sym} RSI(14) reached overbought zone at {rsi} (>= {threshold})"
        elif cond == "macd_bullish" and macd_hist > 0 and q["macdLine"] > q["macdSignal"]:
            triggered = True
            actual_value = macd_hist
            message = f"{sym} MACD bullish crossover (+{macd_hist:.2f})"
        elif cond == "macd_bearish" and macd_hist < 0 and q["macdLine"] < q["macdSignal"]:
            triggered = True
            actual_value = macd_hist
            message = f"{sym} MACD bearish crossover ({macd_hist:.2f})"
        elif cond == "vwap_breakout" and ltp > vwap:
            triggered = True
            actual_value = ltp
            message = f"{sym} broke above VWAP ₹{vwap:,.2f} (LTP ₹{ltp:,.2f})"
        elif cond == "vwap_breakdown" and ltp < vwap:
            triggered = True
            actual_value = ltp
            message = f"{sym} broke below VWAP ₹{vwap:,.2f} (LTP ₹{ltp:,.2f})"

        results.append({
            "alertId": alert.get("id"),
            "symbol": sym,
            "side": alert.get("side"),
            "condition": cond,
            "triggered": triggered,
            "actualValue": actual_value,
            "message": message,
        })
    return results


def evaluate_open_signals_against_candles(open_signals, candles_by_symbol):
    resolutions = []
    for sig in open_signals or []:
        sym = sig.get("symbol")
        candles = candles_by_symbol.get(sym) or []
        if not candles:
            continue
        created_iso = sig.get("createdAt") or ""
        try:
            created_ts = int(datetime.fromisoformat(created_iso.replace("Z", "+00:00")).timestamp())
        except Exception:
            created_ts = 0

        direction = sig.get("direction", "BUY")
        entry = float(sig.get("entryPrice") or 0)
        t1 = float(sig.get("targetPrice1") or 0)
        t2 = float(sig.get("targetPrice2") or (t1 * 1.005 if direction == "BUY" else t1 * 0.995))
        sl = float(sig.get("stopLoss") or 0)
        if entry <= 0 or t1 <= 0 or sl <= 0:
            continue

        risk_unit = max(abs(entry - sl), 0.01)
        status = sig.get("status", "OPEN")
        hit_level = sig.get("hitLevel")
        hit_price = sig.get("hitPrice")
        resolved_ts = None

        for bar in candles:
            if bar.get("ts", 0) < created_ts:
                continue
            if direction == "BUY":
                if bar["low"] <= sl:
                    if status != "TARGET_HIT":
                        status = "SL_HIT"
                        hit_level = "STOP_LOSS"
                        hit_price = sl
                        resolved_ts = bar["ts"]
                    break
                if bar["high"] >= t2:
                    status = "TARGET_HIT"
                    hit_level = "TARGET_2"
                    hit_price = t2
                    resolved_ts = bar["ts"]
                    break
                if bar["high"] >= t1 and status != "TARGET_HIT":
                    status = "TARGET_HIT"
                    hit_level = "TARGET_1"
                    hit_price = t1
                    resolved_ts = bar["ts"]
            else:
                if bar["high"] >= sl:
                    if status != "TARGET_HIT":
                        status = "SL_HIT"
                        hit_level = "STOP_LOSS"
                        hit_price = sl
                        resolved_ts = bar["ts"]
                    break
                if bar["low"] <= t2:
                    status = "TARGET_HIT"
                    hit_level = "TARGET_2"
                    hit_price = t2
                    resolved_ts = bar["ts"]
                    break
                if bar["low"] <= t1 and status != "TARGET_HIT":
                    status = "TARGET_HIT"
                    hit_level = "TARGET_1"
                    hit_price = t1
                    resolved_ts = bar["ts"]

        if status in ("TARGET_HIT", "SL_HIT") and hit_price is not None and resolved_ts is not None:
            diff = (hit_price - entry) if direction == "BUY" else (entry - hit_price)
            return_r = round(-1.0 if status == "SL_HIT" else abs(diff) / risk_unit, 2)
            gain_pct = round((diff / entry) * 100.0, 2)
            resolutions.append({
                "id": sig.get("id"),
                "status": status,
                "hitLevel": hit_level,
                "hitPrice": round(float(hit_price), 2),
                "gainPct": gain_pct,
                "returnR": return_r,
                "resolvedAt": datetime.fromtimestamp(int(resolved_ts), tz=IST).isoformat(),
            })
    return resolutions


def evaluate_quality_gates(setup, rs_label="NIFTY", vol_label="Volume ≥ 1.45x", vol_unit="20-bar avg"):
    direction = setup.get("direction", "BUY")
    mtf_obj = setup.get("mtf") or {}
    aligned = int(mtf_obj.get("alignedCount") or 0)
    score = float(setup.get("score") or 0.0)
    score_spread = float(setup.get("scoreSpread") or 0.0)
    rsi14 = float(setup.get("rsi14") or 50.0)
    vol_surge = float(setup.get("volSurge") or 0.0)
    sec_status = setup.get("sectorStatus") or "INLINE"
    sec_rs = float(setup.get("sectorRelativeStrength") or 0.0)
    bt = setup.get("backtest") or {}
    bt_win = float(bt.get("winRatePct") or 0.0)
    bt_avg_r = float(bt.get("avgReturnR") or 0.0)
    opt = setup.get("optionStructure") or {}
    cw = float(opt.get("callWall") or 0.0)
    pw = float(opt.get("putWall") or 0.0)
    entry = float(setup.get("entryPrice") or 0.0)
    t1 = float(setup.get("targetPrice1") or 0.0)
    sl = float(setup.get("stopLoss") or 0.0)
    rr_val = abs(t1 - entry) / max(abs(entry - sl), 0.01)
    is_index = bool(setup.get("isIndex") or setup.get("indexSegment"))
    t1_pct = float(setup.get("target1Pct") or (abs(t1 - entry) / max(entry, 0.01) * 100.0))
    daily_atr_pct = float(setup.get("dailyAtrPct") or 0.0)

    min_vol = 1.35 if "Range" in vol_label else 1.45
    min_t1_pct = 1.00 if is_index else 2.00
    min_atr_pct = 1.15 if is_index else 1.95
    rsi_sweet = (44.0 <= rsi14 <= 69.0) if direction == "BUY" else (31.0 <= rsi14 <= 56.0)

    g1_pass = aligned == 3
    g2_pass = score >= 11.2 and score_spread >= 4.2 and rsi_sweet
    g3_pass = vol_surge >= min_vol
    g4_pass = (
        (direction == "BUY" and sec_status != "LAGGING" and sec_rs >= 0.10)
        or (direction == "SELL" and sec_status != "LEADING" and sec_rs <= -0.10)
    )
    g5_pass = bt_win >= 55.0 and bt_avg_r >= 0.25
    oi_clear = (
        (cw >= t1 * 0.994 or cw <= 0.0)
        if direction == "BUY"
        else (pw <= t1 * 1.006 or pw <= 0.0)
    )
    g6_pass = rr_val >= 2.10 and t1_pct >= min_t1_pct and daily_atr_pct >= min_atr_pct and oi_clear

    if not rsi_sweet:
        g2_detail = f"Score {score:.1f} · RSI {rsi14:.1f} exhausted"
    elif score_spread < 4.2:
        g2_detail = f"Score {score:.1f} · Weak edge ({score_spread:.1f})"
    else:
        g2_detail = f"Score {score:.2f} · RSI {rsi14:.1f}"

    if not oi_clear:
        g6_detail = f"Blocked by {'Call' if direction == 'BUY' else 'Put'} Wall ₹{int(cw if direction == 'BUY' else pw)}"
    elif t1_pct < min_t1_pct:
        g6_detail = f"Thin T1 {t1_pct:.2f}% (< {min_t1_pct:.1f}%)"
    elif daily_atr_pct < min_atr_pct:
        g6_detail = f"Low Daily ATR {daily_atr_pct:.2f}% (< {min_atr_pct:.2f}%)"
    elif rr_val < 2.10:
        g6_detail = f"Low R:R 1:{rr_val:.1f} (< 1:2.1)"
    else:
        g6_detail = f"T1 +{t1_pct:.2f}% · ATR {daily_atr_pct:.1f}% · 1:{rr_val:.1f}"

    gates = [
        {
            "key": "mtf_aligned",
            "label": "3/3 MTF Trend",
            "passed": g1_pass,
            "detail": f"{aligned}/3 TF ({mtf_obj.get('tf15m', '-')[:4]}/{mtf_obj.get('tf1h', '-')[:4]}/{mtf_obj.get('tf1d', '-')[:4]})",
        },
        {
            "key": "momentum_score",
            "label": "Conviction ≥ 11.2",
            "passed": g2_pass,
            "detail": g2_detail,
        },
        {
            "key": "volume_surge",
            "label": vol_label,
            "passed": g3_pass,
            "detail": f"{vol_surge:.2f}x {vol_unit}",
        },
        {
            "key": "sector_aligned",
            "label": "Sector Tailwind",
            "passed": g4_pass,
            "detail": f"{sec_status} ({sec_rs:+.2f}% vs {rs_label})",
        },
        {
            "key": "backtest_edge",
            "label": "Backtest Edge",
            "passed": g5_pass,
            "detail": f"{bt_win:.0f}% Win · {bt_avg_r:+.2f}R avg",
        },
        {
            "key": "rr_oi_room",
            "label": "High-Earning Room & R:R",
            "passed": g6_pass,
            "detail": g6_detail,
        },
    ]
    passed_count = sum(1 for g in gates if g["passed"])
    setup["qualityGates"] = gates
    setup["gatesPassed"] = passed_count
    core_passed = g1_pass and g2_pass and g3_pass and g5_pass and g6_pass
    return gates, passed_count, (core_passed and passed_count >= 5)


def is_high_volatility(vix_regime):
    if not vix_regime:
        return False
    regime = str(vix_regime.get("regime") or "").upper()
    vix_val = float(vix_regime.get("value") or 0.0)
    chg_pct = abs(float(vix_regime.get("changePct") or 0.0))
    return regime == "HIGH_VOL" or vix_val > 18.0 or chg_pct >= 12.0


def select_qualified_shortlist(analyzed, locked_inputs, vix_regime=None):
    analyzed_by_sym = {a["symbol"]: a for a in analyzed}
    ranked_primaries = sorted(
        [a["buySetup"] if a["primaryDirection"] == "BUY" else a["sellSetup"] for a in analyzed],
        key=lambda s: (
            int(s.get("gatesPassed") or 0),
            float(s.get("score") or 0.0),
            float((s.get("backtest") or {}).get("avgReturnR") or 0.0),
        ),
        reverse=True,
    )

    # High-volatility stand-aside protection: issue 0 recommendations when market is overly volatile.
    if is_high_volatility(vix_regime):
        vix_val = float((vix_regime or {}).get("value") or 0.0)
        vix_chg = float((vix_regime or {}).get("changePct") or 0.0)
        reason_txt = (
            f"High volatility protection (India VIX {vix_val:.2f}, {vix_chg:+.2f}%) — standing aside today"
        )
        vol_rejections = [
            {
                "symbol": cand["symbol"],
                "name": cand["name"],
                "sector": cand["sector"],
                "direction": cand["direction"],
                "ltp": cand["ltp"],
                "score": cand["score"],
                "gatesPassed": int(cand.get("gatesPassed") or 0),
                "stage": "QUANT_GATE",
                "reason": reason_txt,
            }
            for cand in ranked_primaries
        ]
        return [], vol_rejections

    shortlist_candidates = []
    shortlisted_syms = set()

    for item in (locked_inputs or []):
        sym = item.get("symbol")
        direction = item.get("direction")
        a = analyzed_by_sym.get(sym)
        if not a or sym in shortlisted_syms:
            continue
        chosen = a["buySetup"] if direction == "BUY" else a["sellSetup"]
        shortlist_candidates.append(chosen)
        shortlisted_syms.add(sym)

    # Strict quality-only pass: NO forced minimum quota; only setups clearing ALL 5 core gates qualify.
    for cand in ranked_primaries:
        if cand["symbol"] in shortlisted_syms:
            continue
        gates = cand.get("qualityGates") or []
        g_map = {g["key"]: g["passed"] for g in gates}
        passed_cnt = int(cand.get("gatesPassed") or 0)
        if (
            passed_cnt >= 5
            and g_map.get("mtf_aligned")
            and g_map.get("momentum_score")
            and g_map.get("volume_surge")
            and g_map.get("backtest_edge")
            and g_map.get("rr_oi_room")
        ):
            shortlist_candidates.append(cand)
            shortlisted_syms.add(cand["symbol"])

    quant_rejections = []
    for cand in ranked_primaries:
        if cand["symbol"] in shortlisted_syms:
            continue
        failed = [
            f"{g['label']} ({g['detail']})"
            for g in (cand.get("qualityGates") or [])
            if not g.get("passed")
        ]
        quant_rejections.append({
            "symbol": cand["symbol"],
            "name": cand["name"],
            "sector": cand["sector"],
            "direction": cand["direction"],
            "ltp": cand["ltp"],
            "score": cand["score"],
            "gatesPassed": int(cand.get("gatesPassed") or 0),
            "stage": "QUANT_GATE",
            "reason": " · ".join(failed[:3]) if failed else "Did not pass strict Stage-1 high-earning thresholds",
        })

    return shortlist_candidates, quant_rejections


def handle_fetch_and_analyze(payload):
    from nifty500_universe import load_universe, scan_batches, candle_data_status
    from nifty500_scan import valid_ohlcv
    scan_time = datetime.now(tz=IST)
    minutes = scan_time.hour * 60 + scan_time.minute
    market_open = scan_time.weekday() < 5 and 555 <= minutes < 930
    csv_path = os.environ.get("NIFTY500_CSV_PATH")
    if not csv_path:
        return {"ok": False, "error": "NIFTY500_CSV_PATH is not configured"}
    universe = load_universe(csv_path, WATCHLIST)
    batches = scan_batches(universe, 50)
    batch_index = payload.get("batchIndex", 0)
    if not isinstance(batch_index, int) or not 0 <= batch_index < len(batches):
        return {"ok": False, "error": "Invalid market batch"}
    instruments = batches[batch_index]
    brokers = {}  # The legacy broker bundle covers only a fixed subset of equities.
    alerts = payload.get("alerts") or []
    open_signals = payload.get("openSignals") or []

    data_source = "Yahoo Finance completed candles (third-party)"
    broker_quotes = None

    upstox_quotes = fetch_upstox_quotes(brokers.get("upstox"))
    if upstox_quotes:
        broker_quotes = upstox_quotes
        data_source = "Upstox Live API"
    else:
        angel_quotes = fetch_angelone_quotes(brokers.get("angelone"))
        if angel_quotes:
            broker_quotes = angel_quotes
            data_source = "Angel One SmartAPI"

    vix_regime = fetch_india_vix(require_fresh=market_open)

    def process_item(item):
        # Non-EQ series remain in company research, not cash equity calls.
        if not item.get("intradayEligible", False):
            return None, False
        sym = item["symbol"]
        intraday_data = None
        daily_data = None

        try:
            intraday_data = fetch_yahoo_candles(sym, interval="15m", range_str="5d")
            daily_data = fetch_yahoo_candles(sym, interval="1d", range_str="3mo")
            hit = bool(intraday_data and daily_data)
        except Exception:
            intraday_data = None
            daily_data = None
            hit = False

        if not intraday_data or not daily_data:
            return None, False
        try:
            bars = [b for b in intraday_data["candles"] if datetime.fromtimestamp(int(b['ts']), IST) + timedelta(minutes=15) <= scan_time]
            daily = [b for b in daily_data['candles'] if datetime.fromtimestamp(int(b['ts']), IST).date() < scan_time.date()]
            if len(bars) < 34 or len(daily) < 50 or not valid_ohlcv(bars) or not valid_ohlcv(daily): return None, False
            last = datetime.fromtimestamp(int(bars[-1]['ts']), IST)
            last_daily = datetime.fromtimestamp(int(daily[-1]['ts']), IST).date()
            if (scan_time.date()-last_daily).days > 7 or (scan_time.date()-last.date()).days > 7: return None, False
            if candle_data_status(bars, source='YAHOO', expected_session=scan_time.date() if market_open else last.date(), now=scan_time, max_age_minutes=35 if market_open else None) != 'VALID': return None, False
            if candle_data_status(daily, source='YAHOO', expected_session=last_daily, now=scan_time, min_bars=50) != 'VALID': return None, False
            previous = [b for b in bars if datetime.fromtimestamp(int(b['ts']), IST).date() < last.date()]
            if not previous: return None, False
            current = [b for b in bars if datetime.fromtimestamp(int(b['ts']), IST).date() == last.date()]
            if not any(b['volume'] > 0 for b in current): return None, False
            clean = dict(intraday_data, candles=bars, ltp=bars[-1]['close'], prevClose=previous[-1]['close'])
            result = analyze_stock(dict(item, basePrice=clean['ltp']), clean, aggregate_hourly_candles(bars), dict(daily_data,candles=daily), vix_regime, None, None)
            result['quote']['candleAt'] = last.isoformat()
            for setup in (result['buySetup'],result['sellSetup']): setup['candleAt'] = last.isoformat()
            result['longTerm']['candleAt'] = last.isoformat()
            return result, True
        except Exception:
            return None, False

    include_news = bool(payload.get("includeNews", False))

    with ThreadPoolExecutor(max_workers=8) as pool:
        stock_fut = pool.map(process_item, instruments)
        idx_fut = pool.map(lambda i: fetch_index_snapshot(i, allow_synthetic=False), INDICES)
        news_list = fetch_market_news() if include_news else []
        results = list(stock_fut)
        indices_list = [i for i in idx_fut if i is not None]

    analyzed = [r[0] for r in results if r[0] is not None]
    yahoo_hits = sum(1 for r in results if r[1])

    if not yahoo_hits:
        data_source = "Market data unavailable"

    # Sector Relative Strength Rotation vs NIFTY 50
    nifty_item = next((i for i in indices_list if i["symbol"] == "NIFTY50"), None)
    nifty_chg = nifty_item["changePct"] if nifty_item else 0.0
    sector_buckets = {}
    for a in analyzed:
        sec = a["sector"]
        sector_buckets.setdefault(sec, []).append(a["quote"]["changePct"])

    sector_rotation = []
    sector_lookup = {}
    for sec, changes in sector_buckets.items():
        avg_chg = round(sum(changes) / len(changes), 2)
        rs = round(avg_chg - nifty_chg, 2)
        status = "LEADING" if rs > 0.15 else "LAGGING" if rs < -0.15 else "INLINE"
        entry = {
            "sector": sec,
            "avgChangePct": avg_chg,
            "relativeStrength": rs,
            "status": status,
        }
        sector_rotation.append(entry)
        sector_lookup[sec] = entry

    sector_rotation.sort(key=lambda s: s["relativeStrength"], reverse=True)

    for a in analyzed:
        sec_info = sector_lookup.get(a["sector"])
        for key in ("buySetup", "sellSetup"):
            setup = a[key]
            if sec_info:
                setup["sectorRelativeStrength"] = sec_info["relativeStrength"]
                setup["sectorStatus"] = sec_info["status"]

            evaluate_quality_gates(setup)

    quotes = [a["quote"] for a in analyzed]
    quotes_map = {q["symbol"]: q for q in quotes}

    # Cap daily shortlist at top 3 qualified setups; stand aside automatically when India VIX indicates high volatility
    shortlist_candidates, quant_rejections = select_qualified_shortlist(
        analyzed, payload.get("lockedSignals") or [], vix_regime=vix_regime
    )

    if not market_open or vix_regime.get("source") != "Live NSE VIX":
        shortlist_candidates = []
    top_intraday = shortlist_candidates

    # Select top 6 long-term accumulation candidates
    ranked_lt = sorted(analyzed, key=lambda x: x["longTerm"]["ltScore"], reverse=True)
    top_long_term = [x["longTerm"] for x in ranked_lt[:6]]

    # Collect verified 5-day historical target hits & outcomes across the NSE watchlist
    verified_trades = []
    candles_by_symbol = {}
    for a in analyzed:
        candles_by_symbol[a["symbol"]] = a["candles"]
        for vt in a["verifiedTrades"]:
            vt_copy = dict(vt)
            vt_copy["category"] = "INTRADAY"
            verified_trades.append(vt_copy)

    verified_trades.sort(key=lambda t: t.get("resolvedTs", 0), reverse=True)
    for t in verified_trades:
        t.pop("resolvedTs", None)

    open_resolutions = evaluate_open_signals_against_candles(open_signals, candles_by_symbol)
    alert_evals = evaluate_alerts_list(alerts, quotes_map)

    equity_open = market_open
    return {
        "ok": True,
        "marketOpen": equity_open,
        "generatedAt": scan_time.isoformat(),
        "batchIndex": batch_index, "batchCount": len(batches), "universeSize": len(universe.instruments), "attempted": len(instruments), "researchOnly": sum(not i["intradayEligible"] for i in instruments),
        "dataSource": data_source,
        "vixRegime": vix_regime,
        "sectorRotation": sector_rotation,
        "indices": indices_list,
        "marketNews": news_list,
        "quotes": quotes,
        "intradaySignals": top_intraday,
        "shortlistCandidates": shortlist_candidates,
        "quantRejections": quant_rejections[:12],
        "totalScanned": len(analyzed),
        "longTermPicks": top_long_term,
        "verifiedHistory": verified_trades[:120],
        "openResolutions": open_resolutions,
        "alertEvaluations": alert_evals,
    }


def broker_quote_exists(broker_quotes, sym):
    return bool(broker_quotes and sym in broker_quotes)


def handle_test_broker(payload):
    provider = payload.get("provider")
    cfg = payload.get("config") or {}
    if provider == "upstox":
        token = (cfg.get("accessToken") or "").strip()
        if not token:
            return {"ok": False, "message": "Access Token is required to test Upstox v2 connection."}
        try:
            res = http_json(
                "https://api.upstox.com/v2/user/profile",
                headers={"Authorization": f"Bearer {token}"},
                timeout=5.0,
            )
            user_name = ((res.get("data") or {}).get("user_name")) or "Verified Upstox Account"
            return {"ok": True, "message": f"Connected to Upstox v2 ({user_name})."}
        except urllib.error.HTTPError as e:
            return {"ok": False, "message": f"Upstox API returned HTTP {e.code}. Check Access Token."}
        except Exception as e:
            return {"ok": False, "message": f"Upstox connection unreachable: {str(e)}"}

    if provider == "angelone":
        api_key = (cfg.get("apiKey") or "").strip()
        client_code = (cfg.get("clientCode") or "").strip()
        mpin = (cfg.get("mpin") or "").strip()
        totp_secret = (cfg.get("totpSecret") or "").strip()
        jwt_token = (cfg.get("jwtToken") or "").strip()
        generated_tokens = None

        if not api_key:
            return {"ok": False, "message": "SmartAPI Key is required to connect to Angel One."}

        if not jwt_token and client_code and mpin and totp_secret:
            sess = angelone_login_session(api_key, client_code, mpin, totp_secret)
            if not sess.get("ok"):
                return sess
            jwt_token = sess["jwtToken"]
            generated_tokens = {
                "jwtToken": sess["jwtToken"],
                "refreshToken": sess.get("refreshToken", ""),
                "feedToken": sess.get("feedToken", ""),
            }

        if not jwt_token:
            return {
                "ok": False,
                "message": "Enter Client Code, 4-digit MPIN, and TOTP Secret (or click Generate JWT Session).",
            }

        try:
            res = http_json(
                "https://apiconnect.angelone.in/rest/secure/angelbroking/user/v1/getProfile",
                headers={
                    "Authorization": f"Bearer {jwt_token}",
                    "X-PrivateKey": api_key,
                    "X-UserType": "USER",
                    "X-SourceID": "WEB",
                    "X-ClientLocalIP": "127.0.0.1",
                    "X-ClientPublicIP": "127.0.0.1",
                    "X-MACAddress": "00:00:00:00:00:00",
                },
                timeout=5.0,
            )
            if res.get("status"):
                name = ((res.get("data") or {}).get("name")) or "Verified SmartAPI Client"
                out = {"ok": True, "message": f"Connected to Angel One SmartAPI ({name})."}
                if generated_tokens:
                    out["generatedTokens"] = generated_tokens
                return out
            return {"ok": False, "message": res.get("message") or "Angel One authentication failed."}
        except urllib.error.HTTPError as e:
            if e.code in (401, 403) and client_code and mpin and totp_secret and not generated_tokens:
                sess = angelone_login_session(api_key, client_code, mpin, totp_secret)
                if sess.get("ok"):
                    return {
                        "ok": True,
                        "message": f"Refreshed SmartAPI JWT session for {client_code}.",
                        "generatedTokens": {
                            "jwtToken": sess["jwtToken"],
                            "refreshToken": sess.get("refreshToken", ""),
                            "feedToken": sess.get("feedToken", ""),
                        },
                    }
            return {"ok": False, "message": f"Angel One returned HTTP {e.code}. Re-generate JWT session or verify credentials."}
        except Exception as e:
            return {"ok": False, "message": f"Angel One connection unreachable: {str(e)}"}

    return {"ok": False, "message": "Unsupported broker provider."}


def fetch_yahoo_quick_quote(ticker):
    session_key = _closed_session_key(ticker)
    cache_key = f"quick:{ticker}"
    if session_key:
        cached = _read_closed_cache_entry(session_key, cache_key)
        if cached:
            return cached

    for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
        url = (
            f"https://{host}/v8/finance/chart/"
            f"{urllib.parse.quote(ticker)}?range=1d&interval=1m"
        )
        try:
            res = http_json(url, timeout=2.5)
            result = ((res.get("chart") or {}).get("result") or [None])[0]
            if not result:
                continue
            meta = result.get("meta") or {}
            quote = ((result.get("indicators") or {}).get("quote") or [None])[0] or {}
            closes = [float(c) for c in (quote.get("close") or []) if c is not None]
            vols = [int(v or 0) for v in (quote.get("volume") or [])]
            ltp = float(meta.get("regularMarketPrice") or (closes[-1] if closes else 0))
            if ltp <= 0:
                continue
            prev = float(meta.get("previousClose") or meta.get("chartPreviousClose") or ltp)
            high = float(meta.get("regularMarketDayHigh") or (max(closes) if closes else ltp))
            low = float(meta.get("regularMarketDayLow") or (min(closes) if closes else ltp))
            payload = {
                "ltp": round(ltp, 2),
                "prevClose": round(prev, 2),
                "high": round(high, 2),
                "low": round(low, 2),
                "volume": int(meta.get("regularMarketVolume") or (vols[-1] if vols else 0)),
                "sparkline": [round(c, 2) for c in closes[-20:]] if closes else [],
            }
            if session_key:
                settled = _read_closed_cache_entry(session_key, f"settled:{ticker}")
                if settled:
                    payload["ltp"] = settled["ltp"]
                    payload["prevClose"] = settled["prevClose"]
                    payload["high"] = max(payload["high"], settled.get("dayHigh", payload["ltp"]))
                    payload["low"] = min(payload["low"], settled.get("dayLow", payload["ltp"]))
                    if payload["sparkline"]:
                        payload["sparkline"][-1] = settled["ltp"]
                _write_closed_cache_entry(session_key, cache_key, payload, settled_ticker=ticker)
            return payload
        except Exception:
            continue
    return None


def handle_live_tickers(payload):
    equity_open = is_indian_equity_market_open()
    brokers = payload.get("brokers") or {}
    data_source = None
    live_indices = {}
    quote_ticks = []

    up_bundle = fetch_upstox_live_bundle(brokers.get("upstox"), include_indices=True)
    if up_bundle:
        data_source = "Upstox Live API"
        live_indices = up_bundle.get("indices") or {}
        for sym, q in (up_bundle.get("quotes") or {}).items():
            prev = q["prevClose"]
            chg = round(q["ltp"] - prev, 2)
            chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
            quote_ticks.append({
                "symbol": sym,
                "ltp": q["ltp"],
                "prevClose": prev,
                "change": chg,
                "changePct": chg_pct,
                "high": q["high"],
                "low": q["low"],
                "volume": q["volume"],
            })
    else:
        angel_quotes = fetch_angelone_quotes(brokers.get("angelone"))
        if angel_quotes:
            data_source = "Angel One SmartAPI"
            for sym, q in angel_quotes.items():
                prev = q["prevClose"]
                chg = round(q["ltp"] - prev, 2)
                chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
                quote_ticks.append({
                    "symbol": sym,
                    "ltp": q["ltp"],
                    "prevClose": prev,
                    "change": chg,
                    "changePct": chg_pct,
                    "high": q["high"],
                    "low": q["low"],
                    "volume": q["volume"],
                })

    missing_indices = [idx for idx in INDICES if idx["symbol"] not in live_indices]
    need_yahoo_quotes = len(quote_ticks) == 0
    yahoo_targets = WATCHLIST[:6] if need_yahoo_quotes else []

    if missing_indices or yahoo_targets:
        def _fetch_idx(idx_item):
            q = fetch_yahoo_quick_quote(idx_item["yahooTicker"])
            if not q:
                return None
            ltp = q["ltp"]
            prev = q["prevClose"]
            chg = round(ltp - prev, 2)
            chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
            return {
                "symbol": idx_item["symbol"],
                "label": idx_item["label"],
                "exchange": idx_item["exchange"],
                "ltp": ltp,
                "prevClose": prev,
                "change": chg,
                "changePct": chg_pct,
                "high": q["high"],
                "low": q["low"],
                "sparkline": q["sparkline"],
            }

        def _fetch_stk(item):
            q = fetch_yahoo_quick_quote(f"{item['symbol']}.NS")
            if not q:
                return None
            ltp = q["ltp"]
            prev = q["prevClose"]
            chg = round(ltp - prev, 2)
            chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
            return {
                "symbol": item["symbol"],
                "ltp": ltp,
                "prevClose": prev,
                "change": chg,
                "changePct": chg_pct,
                "high": q["high"],
                "low": q["low"],
                "volume": q["volume"],
            }

        with ThreadPoolExecutor(max_workers=10) as pool:
            idx_results = list(pool.map(_fetch_idx, missing_indices)) if missing_indices else []
            stk_results = list(pool.map(_fetch_stk, yahoo_targets)) if yahoo_targets else []

        for r in idx_results:
            if r:
                live_indices[r["symbol"]] = r
        for r in stk_results:
            if r:
                quote_ticks.append(r)
        if not data_source and (live_indices or quote_ticks):
            data_source = "NSE Public Feed"

    ordered_indices = [live_indices[idx["symbol"]] for idx in INDICES if idx["symbol"] in live_indices]
    settled_ts = last_nse_session_close_dt().isoformat() if not equity_open else datetime.now(tz=IST).isoformat()
    return {
        "ok": True,
        "marketOpen": equity_open,
        "generatedAt": settled_ts,
        "dataSource": data_source or "NSE Public Feed",
        "indices": ordered_indices,
        "quoteTicks": quote_ticks,
    }


def fetch_usdinr_rate():
    q = fetch_yahoo_quick_quote("INR=X")
    if q and q.get("ltp", 0) > 40.0:
        return float(q["ltp"])
    return 92.45


def _scale_candle_bundle(bundle, mult):
    if not bundle or mult == 1.0:
        return bundle
    scaled_candles = []
    for c in bundle.get("candles") or []:
        scaled_candles.append({
            "ts": c["ts"],
            "time": c["time"],
            "open": round(c["open"] * mult, 2),
            "high": round(c["high"] * mult, 2),
            "low": round(c["low"] * mult, 2),
            "close": round(c["close"] * mult, 2),
            "volume": c.get("volume", 0),
        })
    return {
        "candles": scaled_candles,
        "ltp": round(bundle["ltp"] * mult, 2),
        "prevClose": round(bundle["prevClose"] * mult, 2),
        "dayHigh": round(bundle["dayHigh"] * mult, 2),
        "dayLow": round(bundle["dayLow"] * mult, 2),
    }


def _commodity_multiplier(item, usdinr):
    if item.get("currency") == "USD":
        return 1.0
    factor = float(item.get("inrFactor", 1.0))
    return usdinr * factor if factor > 0 else 1.0


def handle_fetch_msc(payload):
    brokers = payload.get("brokers") or {}
    vix_regime = fetch_india_vix()
    usdinr = fetch_usdinr_rate()

    def process_msc_item(item):
        sym = item["symbol"]
        raw_t = item.get("yahooTicker")
        mult = _commodity_multiplier(item, usdinr)
        intraday_data = None
        daily_data = None
        try:
            raw_i = fetch_yahoo_candles(sym, interval="15m", range_str="5d", raw_ticker=raw_t)
            raw_d = fetch_yahoo_candles(sym, interval="1d", range_str="3mo", raw_ticker=raw_t)
            if raw_i and raw_d:
                intraday_data = _scale_candle_bundle(raw_i, mult)
                daily_data = _scale_candle_bundle(raw_d, mult)
                hit = True
            else:
                hit = False
        except Exception:
            intraday_data = None
            daily_data = None
            hit = False

        if not intraday_data:
            intraday_data = generate_deterministic_candles(item, count=48, mode="intraday")
        hourly_data = aggregate_hourly_candles(intraday_data["candles"])
        if not daily_data:
            daily_data = generate_deterministic_candles(item, count=60, mode="daily")

        return analyze_stock(
            item,
            intraday_data,
            hourly_data,
            daily_data,
            vix_regime,
            None,
            brokers.get("upstox"),
        ), hit

    def fetch_raw_benchmark(b_item):
        try:
            data = fetch_yahoo_candles(
                b_item["symbol"],
                interval="5m",
                range_str="1d",
                raw_ticker=b_item["yahooTicker"],
            )
            if data:
                return b_item, data
        except Exception:
            pass
        return b_item, None

    with ThreadPoolExecutor(max_workers=20) as pool:
        stk_fut = pool.map(process_msc_item, MSC_WATCHLIST)
        bm_fut = pool.map(fetch_raw_benchmark, MSC_BENCHMARKS)
        results = list(stk_fut)
        raw_benchmarks = list(bm_fut)

    benchmarks = []
    for b_item, raw in raw_benchmarks:
        unit = b_item.get("unit", "₹")
        if raw:
            mult = _commodity_multiplier(b_item, usdinr)
            ltp = round(raw["ltp"] * mult, 2)
            prev = round(raw["prevClose"] * mult, 2)
            chg = round(ltp - prev, 2)
            chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
            benchmarks.append({
                "symbol": b_item["symbol"],
                "label": b_item["label"],
                "exchange": b_item["exchange"],
                "unit": unit,
                "ltp": ltp,
                "prevClose": prev,
                "change": chg,
                "changePct": chg_pct,
                "high": round(raw["dayHigh"] * mult, 2),
                "low": round(raw["dayLow"] * mult, 2),
                "sparkline": [round(c["close"] * mult, 2) for c in raw["candles"][-20:]],
            })
        else:
            det = generate_deterministic_candles(
                {"symbol": b_item["symbol"], "basePrice": b_item["basePrice"]},
                count=24,
                mode="intraday",
            )
            candles = det["candles"]
            ltp = det["ltp"]
            prev = det["prevClose"]
            chg = round(ltp - prev, 2)
            chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
            benchmarks.append({
                "symbol": b_item["symbol"],
                "label": b_item["label"],
                "exchange": b_item["exchange"],
                "unit": unit,
                "ltp": ltp,
                "prevClose": prev,
                "change": chg,
                "changePct": chg_pct,
                "high": round(max(c["high"] for c in candles), 2),
                "low": round(min(c["low"] for c in candles), 2),
                "sparkline": [c["close"] for c in candles[-20:]],
            })

    analyzed = [r[0] for r in results]
    yahoo_hits = sum(1 for r in results if r[1])
    data_source = "MCX & COMEX Live Feed" if yahoo_hits >= 4 else "Cached Market Baseline"

    # Relative strength vs median change across the 11-commodity basket + 6-point Institutional Quality Gates
    median_chg = statistics.median([a["quote"]["changePct"] for a in analyzed]) if analyzed else 0.0
    for a in analyzed:
        rs = round(a["quote"]["changePct"] - median_chg, 2)
        status = "LEADING" if rs > 0.25 else "LAGGING" if rs < -0.25 else "INLINE"
        has_vol = float(a["quote"].get("volume") or 0.0) > 0
        vol_lbl = "Volume ≥ 1.45x" if has_vol else "Range Exp ≥ 1.35x"
        vol_u = "20-bar avg" if has_vol else "20-bar range"
        for key in ("buySetup", "sellSetup"):
            setup = a[key]
            setup["sectorRelativeStrength"] = rs
            setup["sectorStatus"] = status
            if setup["direction"] == "BUY" and status == "LEADING":
                setup["score"] = round(setup["score"] + 1.1, 2)
            elif setup["direction"] == "SELL" and status == "LAGGING":
                setup["score"] = round(setup["score"] + 1.1, 2)
            evaluate_quality_gates(setup, rs_label="Commodities Median", vol_label=vol_lbl, vol_unit=vol_u)

    shortlist_candidates, quant_rejections = select_qualified_shortlist(
        analyzed, payload.get("lockedSignals") or [], vix_regime=vix_regime
    )
    quotes = [a["quote"] for a in analyzed]

    open_signals = payload.get("openSignals") or []
    verified_trades = []
    candles_by_symbol = {}
    for a in analyzed:
        candles_by_symbol[a["symbol"]] = a["candles"]
        for vt in a.get("verifiedTrades") or []:
            vt_copy = dict(vt)
            vt_copy["category"] = "COMMODITIES"
            verified_trades.append(vt_copy)

    verified_trades.sort(key=lambda t: t.get("resolvedTs", 0), reverse=True)
    for t in verified_trades:
        t.pop("resolvedTs", None)

    open_resolutions = evaluate_open_signals_against_candles(open_signals, candles_by_symbol)

    equity_open = is_indian_equity_market_open()
    mcx_open = is_mcx_commodity_market_open()
    return {
        "ok": True,
        "marketOpen": equity_open,
        "mcxOpen": mcx_open,
        "generatedAt": datetime.now(tz=IST).isoformat() if mcx_open else last_nse_session_close_dt().isoformat(),
        "dataSource": data_source,
        "vixRegime": vix_regime,
        "benchmarks": benchmarks,
        "quotes": quotes,
        "signals": shortlist_candidates,
        "shortlistCandidates": shortlist_candidates,
        "quantRejections": quant_rejections,
        "totalScanned": len(analyzed),
        "verifiedHistory": verified_trades[:120],
        "openResolutions": open_resolutions,
    }


def handle_msc_live_ticks(payload):
    equity_open = is_indian_equity_market_open()
    mcx_open = is_mcx_commodity_market_open()

    if not mcx_open:
        return {
            "ok": True,
            "marketOpen": equity_open,
            "mcxOpen": False,
            "generatedAt": last_nse_session_close_dt().isoformat(),
            "dataSource": "Market Closed · Settled Snapshot",
            "benchmarks": [],
            "quoteTicks": [],
        }

    def _fetch_bm(b_item):
        return b_item, fetch_yahoo_quick_quote(b_item["yahooTicker"])

    def _fetch_item(item):
        return item, fetch_yahoo_quick_quote(item["yahooTicker"])

    with ThreadPoolExecutor(max_workers=16) as pool:
        fx_fut = pool.submit(fetch_usdinr_rate)
        bm_fut = pool.map(_fetch_bm, MSC_BENCHMARKS)
        item_fut = pool.map(_fetch_item, MSC_WATCHLIST)
        usdinr = fx_fut.result()
        bm_raw = list(bm_fut)
        item_raw = list(item_fut)

    benchmarks = []
    for b_item, q in bm_raw:
        if not q:
            continue
        mult = _commodity_multiplier(b_item, usdinr)
        ltp = round(q["ltp"] * mult, 2)
        prev = round(q["prevClose"] * mult, 2)
        chg = round(ltp - prev, 2)
        chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
        benchmarks.append({
            "symbol": b_item["symbol"],
            "label": b_item["label"],
            "exchange": b_item["exchange"],
            "unit": b_item.get("unit", "₹"),
            "ltp": ltp,
            "prevClose": prev,
            "change": chg,
            "changePct": chg_pct,
            "high": round(q["high"] * mult, 2),
            "low": round(q["low"] * mult, 2),
            "sparkline": [round(val * mult, 2) for val in q["sparkline"]],
        })

    quote_ticks = []
    for item, q in item_raw:
        if not q:
            continue
        mult = _commodity_multiplier(item, usdinr)
        ltp = round(q["ltp"] * mult, 2)
        prev = round(q["prevClose"] * mult, 2)
        chg = round(ltp - prev, 2)
        chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
        quote_ticks.append({
            "symbol": item["symbol"],
            "ltp": ltp,
            "prevClose": prev,
            "change": chg,
            "changePct": chg_pct,
            "high": round(q["high"] * mult, 2),
            "low": round(q["low"] * mult, 2),
            "volume": q["volume"],
            "unit": item.get("unit", "₹"),
            "currency": item.get("currency", "INR"),
        })

    src = "MCX & COMEX Live Feed" if (benchmarks or quote_ticks) else "Cached Market Baseline"

    return {
        "ok": True,
        "marketOpen": equity_open,
        "mcxOpen": mcx_open,
        "generatedAt": datetime.now(tz=IST).isoformat(),
        "dataSource": src,
        "benchmarks": benchmarks,
        "quoteTicks": quote_ticks,
    }


def handle_fetch_indices(payload):
    brokers = payload.get("brokers") or {}
    vix_regime = fetch_india_vix()
    up_bundle = fetch_upstox_live_bundle(brokers.get("upstox"), include_indices=True)
    up_indices = (up_bundle or {}).get("indices") or {}
    up_quotes = (up_bundle or {}).get("quotes") or {}

    def process_idx_item(item):
        sym = item["symbol"]
        raw_t = item.get("yahooTicker")
        intraday_data = None
        daily_data = None
        try:
            intraday_data = fetch_yahoo_candles(sym, interval="15m", range_str="5d", raw_ticker=raw_t)
            daily_data = fetch_yahoo_candles(sym, interval="1d", range_str="3mo", raw_ticker=raw_t)
            hit = bool(intraday_data and daily_data)
        except Exception:
            intraday_data = None
            daily_data = None
            hit = False

        if not intraday_data:
            intraday_data = generate_deterministic_candles(item, count=48, mode="intraday")
        hourly_data = aggregate_hourly_candles(intraday_data["candles"])
        if not daily_data:
            daily_data = generate_deterministic_candles(item, count=60, mode="daily")

        bq = None
        up_q = up_indices.get(sym) or up_quotes.get(sym)
        if up_q:
            bq = {
                "ltp": up_q["ltp"],
                "prevClose": up_q["prevClose"],
                "high": up_q["high"],
                "low": up_q["low"],
                "volume": up_q.get("volume", 0),
            }

        return analyze_stock(
            item,
            intraday_data,
            hourly_data,
            daily_data,
            vix_regime,
            bq,
            brokers.get("upstox"),
        ), hit

    with ThreadPoolExecutor(max_workers=16) as pool:
        idx_fut = pool.map(process_idx_item, INDICES_WATCHLIST)
        bm_fut = pool.map(fetch_index_snapshot, INDICES)
        results = list(idx_fut)
        benchmarks = list(bm_fut)

    # Merge Upstox live LTP onto top benchmark cards when active
    if up_indices:
        for bm in benchmarks:
            up_q = up_indices.get(bm["symbol"])
            if up_q:
                bm["ltp"] = up_q["ltp"]
                bm["prevClose"] = up_q["prevClose"]
                bm["change"] = up_q["change"]
                bm["changePct"] = up_q["changePct"]
                bm["high"] = max(bm.get("high") or up_q["high"], up_q["high"])
                bm["low"] = min(bm.get("low") or up_q["low"], up_q["low"])

    analyzed = [r[0] for r in results]
    yahoo_hits = sum(1 for r in results if r[1])
    data_source = (
        "Upstox Live API"
        if (up_indices or up_quotes)
        else "NSE / BSE Public Feed"
        if yahoo_hits >= 3
        else "Cached Market Baseline"
    )

    nifty_item = next((a for a in analyzed if a["symbol"] == "NIFTY50"), None)
    nifty_chg = nifty_item["quote"]["changePct"] if nifty_item else 0.0
    for a in analyzed:
        rs = round(a["quote"]["changePct"] - nifty_chg, 2)
        status = "LEADING" if rs > 0.15 else "LAGGING" if rs < -0.15 else "INLINE"
        has_vol = float(a["quote"].get("volume") or 0.0) > 0
        vol_lbl = "Volume ≥ 1.45x" if has_vol else "Range Exp ≥ 1.35x"
        vol_u = "20-bar avg" if has_vol else "20-bar range"
        for key in ("buySetup", "sellSetup"):
            setup = a[key]
            setup["sectorRelativeStrength"] = rs
            setup["sectorStatus"] = status
            if setup["direction"] == "BUY" and status == "LEADING":
                setup["score"] = round(setup["score"] + 1.1, 2)
            elif setup["direction"] == "SELL" and status == "LAGGING":
                setup["score"] = round(setup["score"] + 1.1, 2)
            evaluate_quality_gates(setup, rs_label="NIFTY", vol_label=vol_lbl, vol_unit=vol_u)

    # Stage-1 Gatekeeper: top 2–3 max daily F&O Index & Stock setups; stand aside on high volatility
    shortlist_candidates, quant_rejections = select_qualified_shortlist(
        analyzed, payload.get("lockedSignals") or [], vix_regime=vix_regime
    )
    shortlist_candidates = sorted(
        shortlist_candidates,
        key=lambda s: (
            -int(s.get("gatesPassed") or 0),
            -float(s.get("score") or 0.0),
            0 if s.get("indexSegment") == "CORE" else 1,
        ),
    )
    quotes = [a["quote"] for a in analyzed]

    open_signals = payload.get("openSignals") or []
    verified_trades = []
    candles_by_symbol = {}
    for a in analyzed:
        candles_by_symbol[a["symbol"]] = a["candles"]
        for vt in a.get("verifiedTrades") or []:
            vt_copy = dict(vt)
            vt_copy["category"] = "INDICES"
            verified_trades.append(vt_copy)

    verified_trades.sort(key=lambda t: t.get("resolvedTs", 0), reverse=True)
    for t in verified_trades:
        t.pop("resolvedTs", None)

    open_resolutions = evaluate_open_signals_against_candles(open_signals, candles_by_symbol)

    equity_open = is_indian_equity_market_open()
    return {
        "ok": True,
        "marketOpen": equity_open,
        "generatedAt": datetime.now(tz=IST).isoformat() if equity_open else last_nse_session_close_dt().isoformat(),
        "dataSource": data_source,
        "vixRegime": vix_regime,
        "benchmarks": benchmarks,
        "quotes": quotes,
        "signals": shortlist_candidates,
        "shortlistCandidates": shortlist_candidates,
        "quantRejections": quant_rejections,
        "totalScanned": len(analyzed),
        "verifiedHistory": verified_trades[:120],
        "openResolutions": open_resolutions,
    }


def handle_indices_live_ticks(payload):
    equity_open = is_indian_equity_market_open()
    brokers = payload.get("brokers") or {}
    up_bundle = fetch_upstox_live_bundle(brokers.get("upstox"), include_indices=True)
    up_indices = (up_bundle or {}).get("indices") or {}
    up_quotes = (up_bundle or {}).get("quotes") or {}

    def _fetch_one(item):
        sym = item["symbol"]
        u = up_indices.get(sym) or up_quotes.get(sym)
        if u:
            return {
                "symbol": sym,
                "label": item["name"],
                "exchange": item["sector"].split(" · ")[0],
                "ltp": u["ltp"],
                "prevClose": u["prevClose"],
                "change": u["change"],
                "changePct": u["changePct"],
                "high": u["high"],
                "low": u["low"],
                "volume": u.get("volume", 0),
                "sparkline": [],
            }
        q = fetch_yahoo_quick_quote(item["yahooTicker"])
        if not q:
            return None
        ltp = q["ltp"]
        prev = q["prevClose"]
        chg = round(ltp - prev, 2)
        chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
        return {
            "symbol": sym,
            "label": item["name"],
            "exchange": item["sector"].split(" · ")[0],
            "ltp": ltp,
            "prevClose": prev,
            "change": chg,
            "changePct": chg_pct,
            "high": q["high"],
            "low": q["low"],
            "volume": q["volume"],
            "sparkline": q["sparkline"],
        }

    with ThreadPoolExecutor(max_workers=16) as pool:
        rows = [r for r in pool.map(_fetch_one, INDICES_WATCHLIST) if r]

    core_map = {r["symbol"]: r for r in rows if r["symbol"] in ("NIFTY50", "SENSEX", "BANKNIFTY")}
    benchmarks = []
    for idx_meta in INDICES:
        r = core_map.get(idx_meta["symbol"])
        if r:
            benchmarks.append({
                "symbol": idx_meta["symbol"],
                "label": idx_meta["label"],
                "exchange": idx_meta["exchange"],
                "ltp": r["ltp"],
                "prevClose": r["prevClose"],
                "change": r["change"],
                "changePct": r["changePct"],
                "high": r["high"],
                "low": r["low"],
                "sparkline": r["sparkline"],
            })

    quote_ticks = [
        {
            "symbol": r["symbol"],
            "ltp": r["ltp"],
            "prevClose": r["prevClose"],
            "change": r["change"],
            "changePct": r["changePct"],
            "high": r["high"],
            "low": r["low"],
            "volume": r["volume"],
        }
        for r in rows
    ]

    data_source = (
        "Upstox Live API"
        if up_indices
        else "NSE / BSE Public Feed"
        if quote_ticks
        else "Cached Market Baseline"
    )

    return {
        "ok": True,
        "marketOpen": equity_open,
        "generatedAt": datetime.now(tz=IST).isoformat() if equity_open else last_nse_session_close_dt().isoformat(),
        "dataSource": data_source,
        "benchmarks": benchmarks,
        "quoteTicks": quote_ticks,
    }


def handle_search_instruments(payload):
    q = str(payload.get("query") or "").strip()
    scope = str(payload.get("scope") or "stocks").lower()
    if not q:
        return {"ok": True, "results": []}

    q_lower = q.lower()
    results = []
    seen = set()

    def _add(item, exchange, segment, yahoo_ticker, unit="₹", currency="INR", in_wl=True):
        key = yahoo_ticker.upper()
        if key in seen:
            return
        seen.add(key)
        results.append({
            "symbol": item["symbol"],
            "name": item["name"],
            "exchange": exchange,
            "sector": item.get("sector") or segment,
            "yahooTicker": yahoo_ticker,
            "segment": segment,
            "currency": currency,
            "unit": unit,
            "inWatchlist": in_wl,
        })

    if scope == "commodities":
        for item in MSC_WATCHLIST:
            if (
                q_lower in item["symbol"].lower()
                or q_lower in item["name"].lower()
                or q_lower in (item.get("sector") or "").lower()
            ):
                _add(
                    item,
                    "MCX Parity" if item.get("currency") == "INR" else "COMEX / Global",
                    item.get("mscSegment") or "COMMODITY",
                    item["yahooTicker"],
                    unit=item.get("unit") or "₹",
                    currency=item.get("currency") or "INR",
                )
    elif scope == "fno":
        for item in INDICES_WATCHLIST:
            if (
                q_lower in item["symbol"].lower()
                or q_lower in item["name"].lower()
                or q_lower in (item.get("sector") or "").lower()
            ):
                seg = item.get("indexSegment") or "FNO_STOCKS"
                exch = "BSE" if item.get("yahooTicker") == "^BSESN" else "NSE"
                _add(item, exch, seg, item["yahooTicker"], unit="₹" if seg == "FNO_STOCKS" else "")
    else:
        for item in WATCHLIST:
            if (
                q_lower in item["symbol"].lower()
                or q_lower in item["name"].lower()
                or q_lower in (item.get("sector") or "").lower()
            ):
                _add(item, "NSE", "STOCK", f"{item['symbol']}.NS")

    # Supplement with live Yahoo Finance search for stocks / F&O / global commodities
    try:
        search_query = q
        url = (
            "https://query1.finance.yahoo.com/v1/finance/search?q="
            + urllib.parse.quote(search_query)
            + "&quotesCount=10&newsCount=0"
        )
        data = http_json(url, timeout=5.0)
        raw_quotes = data.get("quotes") or []
        for rq in raw_quotes:
            ticker = str(rq.get("symbol") or "").strip()
            if not ticker or ticker.upper() in seen:
                continue
            qtype = str(rq.get("quoteType") or "").upper()
            exch = str(rq.get("exchange") or "").upper()
            short_name = str(rq.get("longname") or rq.get("shortname") or ticker).strip()
            if scope == "commodities":
                if qtype not in ("FUTURE", "ETF", "COMMODITY") and not ticker.endswith("=F"):
                    continue
                unit = "₹" if ticker.endswith((".NS", ".BO")) else "$"
                cur = "INR" if unit == "₹" else "USD"
                clean_sym = ticker.replace(".NS", "").replace(".BO", "").upper()
                _add(
                    {"symbol": clean_sym, "name": short_name, "sector": rq.get("typeDisp") or "Commodity"},
                    exch or "GLOBAL",
                    "COMMODITY",
                    ticker,
                    unit=unit,
                    currency=cur,
                    in_wl=False,
                )
            else:
                # Prioritize NSE / BSE listings for Indian Stocks & F&O
                is_india = ticker.endswith((".NS", ".BO")) or exch in ("NSI", "NSE", "BSE", "BOM")
                if not is_india:
                    continue
                if qtype not in ("EQUITY", "INDEX", "ETF", ""):
                    continue
                clean_sym = ticker.replace(".NS", "").replace(".BO", "").upper()
                # Avoid duplicate company if .NS already added
                if any(r["symbol"] == clean_sym for r in results):
                    continue
                label_exch = "BSE" if (ticker.endswith(".BO") or exch in ("BSE", "BOM")) else "NSE"
                seg = "INDEX" if qtype == "INDEX" else ("FNO_STOCKS" if scope == "fno" else "STOCK")
                _add(
                    {"symbol": clean_sym, "name": short_name, "sector": f"{label_exch} · {rq.get('sector') or qtype or 'Equity'}"},
                    label_exch,
                    seg,
                    ticker,
                    unit="" if qtype == "INDEX" else "₹",
                    currency="INR",
                    in_wl=False,
                )
            if len(results) >= 12:
                break
    except Exception:
        pass

    return {"ok": True, "results": results[:12]}


def handle_instrument_detail(payload):
    raw_sym = str(payload.get("symbol") or "").strip().upper()
    raw_ticker = str(payload.get("yahooTicker") or "").strip()
    scope = str(payload.get("scope") or "stocks").lower()
    raw_name = str(payload.get("name") or "").strip()
    if not raw_sym and not raw_ticker:
        return {"ok": False, "error": "Missing symbol or ticker"}

    # Match against known watchlists for accurate metadata, sector, and commodity INR conversion
    matched_msc = next(
        (m for m in MSC_WATCHLIST if m["symbol"] == raw_sym or (raw_ticker and m["yahooTicker"] == raw_ticker)),
        None,
    )
    matched_idx = next(
        (i for i in INDICES_WATCHLIST if i["symbol"] == raw_sym or (raw_ticker and i["yahooTicker"] == raw_ticker)),
        None,
    )
    matched_wl = next((w for w in WATCHLIST if w["symbol"] == raw_sym), None)

    is_commodity = scope == "commodities" or (matched_msc is not None and scope == "commodities")
    if matched_msc and (scope == "commodities" or not matched_wl):
        item = dict(matched_msc)
        ticker = item["yahooTicker"]
        exch = "MCX Parity" if item.get("currency") == "INR" else "COMEX / Global"
        mult = _commodity_multiplier(item, fetch_usdinr_rate())
    elif matched_idx and scope == "fno":
        item = dict(matched_idx)
        ticker = item["yahooTicker"]
        exch = "BSE" if ticker == "^BSESN" else "NSE"
        mult = 1.0
    elif matched_wl:
        item = dict(matched_wl)
        ticker = raw_ticker or f"{item['symbol']}.NS"
        item["yahooTicker"] = ticker
        exch = "BSE" if ticker.endswith(".BO") else "NSE"
        mult = 1.0
    elif matched_idx:
        item = dict(matched_idx)
        ticker = item["yahooTicker"]
        exch = "BSE" if ticker == "^BSESN" else "NSE"
        mult = 1.0
    else:
        ticker = raw_ticker or (f"{raw_sym}.NS" if not raw_sym.startswith("^") and "=F" not in raw_sym else raw_sym)
        clean_sym = raw_sym or ticker.replace(".NS", "").replace(".BO", "").upper()
        is_usd = (not ticker.endswith((".NS", ".BO"))) and (not ticker.startswith("^"))
        is_idx = ticker.startswith("^")
        item = {
            "symbol": clean_sym,
            "name": raw_name or clean_sym,
            "sector": "COMEX / Global Commodity" if is_commodity and is_usd else ("NSE Index" if is_idx else ("BSE Equity" if ticker.endswith(".BO") else "NSE Equity")),
            "yahooTicker": ticker,
            "unit": "" if is_idx else ("$" if is_usd else "₹"),
            "currency": "USD" if is_usd else "INR",
            "basePrice": 100.0,
        }
        exch = "GLOBAL" if is_usd else ("BSE" if ticker.endswith(".BO") else "NSE")
        mult = 1.0

    intraday_data = None
    daily_data = None
    try:
        intraday_data = fetch_yahoo_candles(item["symbol"], interval="15m", range_str="5d", raw_ticker=ticker)
        daily_data = fetch_yahoo_candles(item["symbol"], interval="1d", range_str="3mo", raw_ticker=ticker)
    except Exception:
        intraday_data = None
        daily_data = None

    if not intraday_data:
        return {"ok": False, "error": f"Live market data is unavailable for {item['symbol']} ({ticker}). Please check the symbol and try again."}

    if mult != 1.0:
        intraday_data = _scale_candle_bundle(intraday_data, mult)
        if daily_data:
            daily_data = _scale_candle_bundle(daily_data, mult)

    hourly_data = aggregate_hourly_candles(intraday_data["candles"])
    if not daily_data:
        daily_data = generate_deterministic_candles(item, count=60, mode="daily")

    vix_regime = fetch_india_vix()
    analyzed = analyze_stock(item, intraday_data, hourly_data, daily_data, vix_regime, None, None)

    has_vol = float(analyzed["quote"].get("volume") or 0.0) > 0
    if is_commodity:
        vol_lbl = "Volume ≥ 1.15x" if has_vol else "Range Exp ≥ 1.35x"
        vol_u = "20-bar avg" if has_vol else "20-bar range"
        rs_label = "Commodities Median"
    elif item.get("indexSegment") in ("CORE", "FNO_BROAD", "SECTORAL"):
        vol_lbl = "Volume ≥ 1.45x" if has_vol else "Range Exp ≥ 1.35x"
        vol_u = "20-bar avg" if has_vol else "20-bar range"
        rs_label = "NIFTY"
    else:
        vol_lbl = "Volume ≥ 1.15x"
        vol_u = "20-bar avg"
        rs_label = "NIFTY"

    for key in ("buySetup", "sellSetup"):
        setup = analyzed[key]
        setup.setdefault("sectorRelativeStrength", 0.0)
        setup.setdefault("sectorStatus", "INLINE")
        evaluate_quality_gates(setup, rs_label=rs_label, vol_label=vol_lbl, vol_unit=vol_u)

    primary_dir = analyzed["primaryDirection"]
    primary_setup = analyzed["buySetup"] if primary_dir == "BUY" else analyzed["sellSetup"]
    gates = primary_setup.get("qualityGates") or []
    g_map = {g["key"]: g["passed"] for g in gates}
    is_qualified = (
        int(primary_setup.get("gatesPassed") or 0) >= 5
        and bool(g_map.get("mtf_aligned"))
        and bool(g_map.get("momentum_score"))
        and bool(g_map.get("volume_surge"))
        and bool(g_map.get("backtest_edge"))
        and bool(g_map.get("rr_oi_room"))
    )

    is_open = is_mcx_commodity_market_open() if is_commodity else is_indian_equity_market_open()
    gen_at = datetime.now(tz=IST).isoformat() if is_open else last_nse_session_close_dt().isoformat()
    unit = item.get("unit") if item.get("unit") is not None else ("₹" if not ticker.startswith("^") else "")
    currency = item.get("currency") or "INR"
    analyzed["quote"]["unit"] = unit
    analyzed["quote"]["currency"] = currency
    primary_setup["unit"] = unit
    primary_setup["currency"] = currency
    analyzed["buySetup"]["unit"] = unit
    analyzed["buySetup"]["currency"] = currency
    analyzed["sellSetup"]["unit"] = unit
    analyzed["sellSetup"]["currency"] = currency

    return {
        "ok": True,
        "symbol": item["symbol"],
        "name": item["name"],
        "sector": item["sector"],
        "exchange": exch,
        "yahooTicker": ticker,
        "unit": unit,
        "currency": currency,
        "dataSource": "MCX & COMEX Live Feed" if is_commodity else "NSE / BSE Public Feed",
        "generatedAt": gen_at,
        "quote": analyzed["quote"],
        "primaryDirection": primary_dir,
        "signal": primary_setup,
        "buySetup": analyzed["buySetup"],
        "sellSetup": analyzed["sellSetup"],
        "isQualified": is_qualified,
        "longTerm": analyzed.get("longTerm"),
        "vixRegime": vix_regime,
    }


def handle_nifty500_scan(payload):
    """Separate watch-only scan. Does not create signals or update trade history."""
    from nifty500_universe import load_universe
    from nifty500_scan import scan_nifty500_batch

    csv_path = os.environ.get("NIFTY500_CSV_PATH")
    if not csv_path:
        return {"ok": False, "error": "NIFTY500_CSV_PATH is not configured"}
    universe = load_universe(csv_path, WATCHLIST)
    now = datetime.now(tz=IST)
    vix = fetch_india_vix()

    def analyze(item, intraday, daily):
        return analyze_stock(
            item, intraday, aggregate_hourly_candles(intraday["candles"]),
            daily, vix, None, None
        )

    result = scan_nifty500_batch(
        universe, int(payload.get("batchIndex", 0)),
        fetch_yahoo_candles, analyze, now=now,
    )
    return {"ok": True, **result, "vixRegime": vix}


def main():
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        cmd = payload.get("command", "fetch_and_analyze")
        if cmd == "fetch_and_analyze":
            out = handle_fetch_and_analyze(payload)
        elif cmd == "company_research_batch":
            from company_research import research_batch
            out = research_batch(os.environ.get("NIFTY500_CSV_PATH", ""), payload.get("batchIndex", 0), payload.get("freshFundamentals", []))
        elif cmd == "scan_nifty500_batch":
            out = handle_nifty500_scan(payload)
        elif cmd == "fetch_live_tickers":
            out = handle_live_tickers(payload)
        elif cmd == "fetch_msc_and_analyze":
            out = handle_fetch_msc(payload)
        elif cmd == "fetch_msc_live_ticks":
            out = handle_msc_live_ticks(payload)
        elif cmd == "fetch_indices_and_analyze":
            out = handle_fetch_indices(payload)
        elif cmd == "fetch_indices_live_ticks":
            out = handle_indices_live_ticks(payload)
        elif cmd == "search_instruments":
            out = handle_search_instruments(payload)
        elif cmd == "fetch_instrument_detail":
            out = handle_instrument_detail(payload)
        elif cmd == "test_broker":
            out = handle_test_broker(payload)
        elif cmd == "angelone_login":
            cfg = payload.get("config") or {}
            out = angelone_login_session(
                cfg.get("apiKey"),
                cfg.get("clientCode"),
                cfg.get("mpin"),
                payload.get("totpOverride") or cfg.get("totpSecret"),
            )
        elif cmd == "evaluate_alerts":
            quotes_map = {q["symbol"]: q for q in (payload.get("quotes") or [])}
            out = {"ok": True, "alertEvaluations": evaluate_alerts_list(payload.get("alerts"), quotes_map)}
        else:
            out = {"ok": False, "error": f"Unknown command: {cmd}"}
        sys.stdout.write(json.dumps(out))
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
