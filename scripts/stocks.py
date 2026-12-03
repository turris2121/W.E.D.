"""Stock market indices: daily benchmark indices (FRED) and monthly national share-price indices for
~48 countries (OECD), with returns over several horizons, drawdowns, volatility and dollar returns.

Sources (free, no API key):
  FRED (St. Louis Fed), daily: S&P 500, Dow Jones, Nasdaq Composite, Nasdaq-100, Nikkei 225, VIX
  OECD financial market statistics: monthly share price index (broad national index, 2015 = 100)
  data/raw/model.json (Econometric model source): BIS exchange rates, to convert returns into US dollars
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import math
import time

FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv"
DAILY = {"SP500": "S&P 500", "DJIA": "Dow Jones Industrial Average", "NASDAQCOM": "Nasdaq Composite",
         "NASDAQ100": "Nasdaq-100", "NIKKEI225": "Nikkei 225", "VIXCLS": "VIX (expected S&P 500 volatility)"}
OECD = "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,/.M.SHARE......."
# Best-known benchmark for each country (for labels only; the OECD series is the national broad index)
BENCH = {"USA": "S&P 500 / broad US index", "JPN": "TOPIX / Nikkei", "GBR": "FTSE All-Share", "DEU": "DAX / CDAX", "FRA": "CAC All-Tradable",
         "ITA": "FTSE MIB", "ESP": "IBEX / Madrid General", "NLD": "AEX", "CHE": "Swiss Performance Index", "CAN": "S&P/TSX",
         "AUS": "S&P/ASX All Ordinaries", "KOR": "KOSPI", "CHN": "Shanghai Composite", "IND": "BSE Sensex / Nifty", "BRA": "Bovespa",
         "MEX": "S&P/BMV IPC", "ZAF": "JSE All-Share", "TUR": "BIST 100", "IDN": "Jakarta Composite", "RUS": "MOEX Russia",
         "SWE": "OMX Stockholm", "POL": "WIG", "ARG": "Merval", "SAU": "Tadawul All Share", "EA20": "Euro area broad index"}


def _get(session, url, params=None, tries=4, timeout=120):
    last = None
    for a in range(tries):
        try:
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.text
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def fetch_stocks(session) -> dict:
    out, errors = {"daily": {}, "monthly": {}}, {}
    start = (dt.date.today() - dt.timedelta(days=365 * 6)).isoformat()
    for sid in DAILY:
        try:
            text = _get(session, FRED, {"id": sid, "cosd": start})
            rows = list(csv.reader(io.StringIO(text)))[1:]
            out["daily"][sid] = [[d, round(float(v), 2)] for d, v in rows if v not in ("", ".")]
            time.sleep(1)
        except RuntimeError as e:
            errors[sid] = str(e)[:200]
    try:
        text = _get(session, OECD, {"startPeriod": f"{dt.date.today().year - 21}-01", "format": "csv"}, timeout=240)
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE") and r.get("ADJUSTMENT", "N") in ("N", "_Z"):
                out["monthly"].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 3)
    except RuntimeError as e:
        errors["oecd"] = str(e)[:200]
    if not out["daily"] and not out["monthly"]:
        raise RuntimeError(f"stocks: no data ({errors})")
    out["errors"] = errors
    return out


def _pct(a, b):
    return round(100 * (a / b - 1), 1) if a and b else None


def _at_or_before(series: dict, key: str):
    ks = [k for k in series if k <= key]
    return series[max(ks)] if ks else None


def build_stocks(raw: dict | None, countries: list[dict], model_raw: dict | None) -> dict:
    if not raw:
        return {"daily": [], "countries": []}
    by_iso = {c["iso3"]: c for c in countries}
    daily = []
    for sid, pts in raw.get("daily", {}).items():
        if len(pts) < 30:
            continue
        s = dict(pts)
        last_d, last = pts[-1]
        d0 = dt.date.fromisoformat(last_d)
        ago = lambda days, *, d0=d0, s=s: _at_or_before(s, (d0 - dt.timedelta(days=days)).isoformat())
        ytd = _at_or_before(s, f"{d0.year - 1}-12-31")
        peak = max(v for _, v in pts)
        rets = [math.log(pts[i][1] / pts[i - 1][1]) for i in range(max(1, len(pts) - 252), len(pts)) if pts[i - 1][1]]
        vol = round(100 * (sum(r * r for r in rets) / max(1, len(rets) - 1)) ** 0.5 * 252 ** 0.5, 1) if rets else None
        daily.append({"id": sid, "name": DAILY[sid], "date": last_d, "value": last,
                      "d1": _pct(last, pts[-2][1]), "w1": _pct(last, ago(7)), "m1": _pct(last, ago(30)), "ytd": _pct(last, ytd),
                      "y1": _pct(last, ago(365)), "y5": _pct(last, ago(365 * 5)),
                      "from_peak": _pct(last, peak), "volatility_1y": vol if sid != "VIXCLS" else None,
                      "series": pts[-400:][::2] + ([pts[-1]] if (len(pts[-400:]) - 1) % 2 else [])})
    fx = (model_raw or {}).get("fx", {})
    bis = (model_raw or {}).get("bis_area", {})
    rows = []
    for area, s in raw.get("monthly", {}).items():
        if len(s) < 24:
            continue
        ks = sorted(s)
        last = ks[-1]
        y, m = int(last[:4]), int(last[5:])
        back = lambda n, *, m=m, y=y: f"{y - (n // 12) - (1 if m - n % 12 <= 0 else 0)}-{(m - n % 12 - 1) % 12 + 1:02d}"
        iso = "EA" if area == "EA20" else area
        c = by_iso.get(area, {})
        code = bis.get(iso) if iso not in ("DEU", "FRA", "ITA", "ESP", "NLD", "BEL", "AUT", "FIN", "IRL", "PRT", "GRC") else "XM"
        f = fx.get(code or (c.get("iso2") or ""), {})
        usd = lambda n, *, area=area, back=back, f=f, last=last, s=s: (_pct(s[last] / f[last], s.get(back(n)) / f[back(n)])
                         if f.get(last) and f.get(back(n)) and s.get(back(n)) else None) if area != "USA" else _pct(s[last], s.get(back(n)))
        peak_k = max(ks, key=lambda k: s[k])
        rows.append({"area": area, "name": {"EA20": "Euro area", "CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}.get(area, c.get("name", area)),
                     "flag": c.get("flag") or ("🇪🇺" if area == "EA20" else ""), "benchmark": BENCH.get(area), "month": last,
                     "m1": _pct(s[last], s.get(back(1))), "y1": _pct(s[last], s.get(back(12))), "y5": _pct(s[last], s.get(back(60))),
                     "y10": _pct(s[last], s.get(back(120))), "y20": _pct(s[last], s.get(back(240))),
                     "y1_usd": usd(12), "y5_usd": usd(60), "from_peak": _pct(s[last], s[peak_k]), "peak": peak_k,
                     "top25": ((c.get("economy") or {}).get("gdp_rank") or 999) <= 25,
                     "series": [[k, s[k]] for k in ks if k >= f"{y - 10}-01"]})
    rows.sort(key=lambda r: (not r["top25"], r["name"]))
    return {"daily": daily, "countries": rows, "errors": raw.get("errors", {})}
