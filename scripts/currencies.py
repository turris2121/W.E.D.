"""Exchange rates: daily rates against the US dollar for ~35 currencies, the broad dollar index, and real
effective exchange rates (whether a currency is expensive or cheap against its own history).

Sources (free, no API key):
  European Central Bank euro reference rates, daily since 1999 (cross rates to the US dollar computed
      from the euro rates)
  BIS bilateral US-dollar exchange rates (monthly) for currencies the ECB does not publish
  BIS effective exchange rates, broad basket, real and nominal (monthly)
  FRED: nominal broad US dollar index (Federal Reserve), daily
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import math
import time
import zipfile

ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip"
BIS = "https://stats.bis.org/api/v2/data/dataflow/BIS/{flow}/1.0/{key}"
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv"
# currency -> (ISO3 of the main country, BIS area for effective rates)
CURRENCIES = {
    "EUR": ("EA", "XM"), "JPY": ("JPN", "JP"), "GBP": ("GBR", "GB"), "CNY": ("CHN", "CN"), "CHF": ("CHE", "CH"),
    "CAD": ("CAN", "CA"), "AUD": ("AUS", "AU"), "NZD": ("NZL", "NZ"), "SEK": ("SWE", "SE"), "NOK": ("NOR", "NO"),
    "DKK": ("DNK", "DK"), "PLN": ("POL", "PL"), "CZK": ("CZE", "CZ"), "HUF": ("HUN", "HU"), "RON": ("ROU", "RO"),
    "TRY": ("TUR", "TR"), "ILS": ("ISR", "IL"), "MXN": ("MEX", "MX"), "BRL": ("BRA", "BR"), "INR": ("IND", "IN"),
    "KRW": ("KOR", "KR"), "IDR": ("IDN", "ID"), "MYR": ("MYS", "MY"), "PHP": ("PHL", "PH"), "SGD": ("SGP", "SG"),
    "THB": ("THA", "TH"), "HKD": ("HKG", "HK"), "ZAR": ("ZAF", "ZA"), "ISK": ("ISL", "IS"),
}
# not in the ECB set: monthly BIS rates (code -> (ISO3, BIS area))
EXTRA = {"ARS": ("ARG", "AR"), "SAR": ("SAU", "SA"), "RUB": ("RUS", "RU"), "VND": ("VNM", "VN"), "COP": ("COL", "CO"),
         "CLP": ("CHL", "CL"), "PEN": ("PER", "PE"), "TWD": ("TWN", "TW")}
USD_AREA = "US"


def _get(session, url, params=None, binary=False, tries=4, timeout=180):
    last = None
    for a in range(tries):
        try:
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.content if binary else r.text
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def fetch_currencies(session) -> dict:
    errors = {}
    z = zipfile.ZipFile(io.BytesIO(_get(session, ECB, binary=True)))
    rows = list(csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))))
    head = [c.strip() for c in rows[0]]
    start = (dt.date.today() - dt.timedelta(days=365 * 11)).isoformat()
    daily = {}  # currency -> {date: units per USD}
    iu = head.index("USD")
    recent = (dt.date.today() - dt.timedelta(days=800)).isoformat()
    weeks = set()  # older than ~2 years: keep only the last rate of each week (enough for 5- and 10-year changes)
    for r in rows[1:]:  # newest first
        d = r[0].strip()
        if d < start:
            continue
        if d < recent:
            wk = dt.date.fromisoformat(d).isocalendar()[:2]
            if wk in weeks:
                continue
            weeks.add(wk)
        try:
            usd = float(r[iu])
        except ValueError:
            continue
        daily.setdefault("EUR", {})[d] = round(1 / usd, 6)
        for j, cur in enumerate(head):
            if cur in CURRENCIES and cur != "EUR" and j < len(r):
                try:
                    daily.setdefault(cur, {})[d] = round(float(r[j]) / usd, 6)
                except ValueError:
                    pass
    if "JPY" not in daily:
        raise RuntimeError("ECB reference rates: no data")
    monthly = {}
    try:
        text = _get(session, BIS.format(flow="WS_XRU", key=f"M.{'+'.join(a for _, a in EXTRA.values())}..A"), {"startPeriod": "2014-01", "format": "csv"})
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE") not in (None, "", "NaN"):
                monthly.setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = float(r["OBS_VALUE"])
    except RuntimeError as e:
        errors["bis_xru"] = str(e)[:200]
    eer = {}
    try:
        areas = sorted({a for _, a in list(CURRENCIES.values()) + list(EXTRA.values())} | {USD_AREA})
        text = _get(session, BIS.format(flow="WS_EER", key=f"M.R+N.B.{'+'.join(areas)}"), {"startPeriod": "2000-01", "format": "csv"})
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE") not in (None, "", "NaN"):
                eer.setdefault(r["REF_AREA"], {}).setdefault(r["EER_TYPE"], {})[r["TIME_PERIOD"]] = float(r["OBS_VALUE"])
    except RuntimeError as e:
        errors["bis_eer"] = str(e)[:200]
    dollar = []
    try:
        text = _get(session, FRED, {"id": "DTWEXBGS", "cosd": (dt.date.today() - dt.timedelta(days=365 * 6)).isoformat()}, timeout=60)
        dollar = [[d, round(float(v), 3)] for d, v in list(csv.reader(io.StringIO(text)))[1:] if v not in ("", ".")]
    except RuntimeError as e:
        errors["fred_dollar"] = str(e)[:200]
    return {"daily": daily, "monthly": monthly, "eer": eer, "dollar": dollar, "errors": errors}


def _strength(new, old):
    """% change in the currency's value against the US dollar (positive = the currency got stronger)."""
    return round(100 * (old / new - 1), 1) if new and old else None


def _at_or_before(s: dict, key: str):
    ks = [k for k in s if k <= key]
    return s[max(ks)] if ks else None


def build_currencies(raw: dict | None, countries: list[dict]) -> dict:
    if not raw:
        return {"currencies": []}
    by_iso = {c["iso3"]: c for c in countries}
    out = []

    def eer_info(area):
        e = raw.get("eer", {}).get(area, {})
        real = e.get("R", {})
        if not real:
            return None
        ks = sorted(real)
        last = ks[-1]
        avg10 = [real[k] for k in ks if k > f"{int(last[:4]) - 10}{last[4:]}"]
        mean = sum(avg10) / len(avg10)
        return {"month": last, "value": round(real[last], 1), "vs_10y_avg": round(100 * (real[last] / mean - 1), 1),
                "y1": round(100 * (real[last] / real[f"{int(last[:4]) - 1}{last[4:]}"] - 1), 1) if real.get(f"{int(last[:4]) - 1}{last[4:]}") else None,
                "series": [[k, round(real[k], 1)] for k in ks if k >= "2010-01"]}

    for cur, (iso, area) in CURRENCIES.items():
        s = raw["daily"].get(cur)
        if not s:
            continue
        ks = sorted(s)
        last_d = ks[-1]
        d0 = dt.date.fromisoformat(last_d)
        ago = lambda days: _at_or_before(s, (d0 - dt.timedelta(days=days)).isoformat())  # noqa: E731
        rets = [math.log(s[ks[i]] / s[ks[i - 1]]) for i in range(max(1, len(ks) - 255), len(ks))]
        vol = round(100 * (sum(r * r for r in rets) / max(1, len(rets) - 1)) ** 0.5 * 252 ** 0.5, 1) if rets else None
        c = by_iso.get(iso, {})
        out.append({"code": cur, "iso3": iso, "country": "Euro area" if iso == "EA" else {"CHN": "China", "KOR": "South Korea"}.get(iso, c.get("name", iso)),
                    "flag": "🇪🇺" if iso == "EA" else c.get("flag"), "source": "ECB daily", "date": last_d, "per_usd": s[last_d],
                    "usd_value": round(1 / s[last_d], 6), "w1": _strength(s[last_d], ago(7)), "m1": _strength(s[last_d], ago(30)),
                    "ytd": _strength(s[last_d], _at_or_before(s, f"{d0.year - 1}-12-31")), "y1": _strength(s[last_d], ago(365)),
                    "y5": _strength(s[last_d], ago(365 * 5)), "y10": _strength(s[last_d], ago(3650)), "volatility_1y": vol,
                    "series": [[k, s[k]] for k in ks if k >= (d0 - dt.timedelta(days=730)).isoformat()][::3],
                    "reer": eer_info(area), "g20": ((c.get("economy") or {}).get("gdp_rank") or 999) <= 25 or iso == "EA"})
    for cur, (iso, area) in EXTRA.items():
        s = raw.get("monthly", {}).get(area)
        if not s:
            continue
        ks = sorted(s)
        last = ks[-1]
        back = lambda n: f"{int(last[:4]) - n}{last[4:]}"  # noqa: E731
        c = by_iso.get(iso, {})
        out.append({"code": cur, "iso3": iso, "country": {"RUS": "Russia", "VNM": "Vietnam", "TWN": "Taiwan"}.get(iso, c.get("name", iso)),
                    "flag": c.get("flag"), "source": "BIS monthly", "date": last, "per_usd": round(s[last], 4), "usd_value": round(1 / s[last], 6),
                    "w1": None, "m1": _strength(s[last], s.get(ks[-2]) if len(ks) > 1 else None), "ytd": _strength(s[last], s.get(f"{int(last[:4]) - 1}-12")),
                    "y1": _strength(s[last], s.get(back(1))), "y5": _strength(s[last], s.get(back(5))), "y10": _strength(s[last], s.get(back(10))),
                    "volatility_1y": None, "series": [[k, round(s[k], 4)] for k in ks if k >= back(2)], "reer": eer_info(area),
                    "g20": ((c.get("economy") or {}).get("gdp_rank") or 999) <= 25})
    out.sort(key=lambda c: (not c["g20"], c["code"]))
    dl = raw.get("dollar") or []
    dollar = None
    if dl:
        sd = dict(dl)
        last_d, last = dl[-1]
        d0 = dt.date.fromisoformat(last_d)
        ago = lambda days: _at_or_before(sd, (d0 - dt.timedelta(days=days)).isoformat())  # noqa: E731
        pct = lambda a, b: round(100 * (a / b - 1), 1) if a and b else None  # noqa: E731
        dollar = {"date": last_d, "value": last, "m1": pct(last, ago(30)), "ytd": pct(last, _at_or_before(sd, f"{d0.year - 1}-12-31")),
                  "y1": pct(last, ago(365)), "y5": pct(last, ago(365 * 5)), "series": dl[-800:][::3], "reer": eer_info(USD_AREA)}
    return {"currencies": out, "dollar": dollar, "errors": raw.get("errors", {})}
