"""Bond yields: government bond yields for ~44 countries (10-year and 3-month, monthly), full yield curves for the
largest markets (daily), real yields, spreads and the yield curve as a recession signal.

Sources (free, no API key):
  OECD financial market statistics: long-term (10-year) and 3-month interest rates, monthly, ~44 countries
  BIS consumer prices (year-on-year), to turn yields into real yields
  FRED (St. Louis Fed): US Treasury yields by maturity (daily), 10-year inflation-indexed (TIPS) yield,
      10-year minus 3-month spread since 1982 and NBER recession months
  ECB: euro-area yield curve (AAA-rated government bonds, spot rates by maturity, daily)
  Japan Ministry of Finance: JGB yields by maturity (daily)
  Bank of England: gilt yields (5, 10, 20 years, daily); Bank of Canada: benchmark bond yields (daily)
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import math
import time

OECD = ("https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,/.M.IRLT+IR3TIB.......")
BIS_CPI = "https://stats.bis.org/api/v2/data/dataflow/BIS/WS_LONG_CPI/1.0/M.{areas}.771"
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv"
ECB_YC = "https://data-api.ecb.europa.eu/service/data/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.{keys}"
MOF_ALL = "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv"
MOF_NOW = "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv"
BOE = "https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp"
BOC = "https://www.bankofcanada.ca/valet/observations/{ids}/json"
US_SERIES = {"DGS3MO": 0.25, "DGS1": 1, "DGS2": 2, "DGS5": 5, "DGS10": 10, "DGS20": 20, "DGS30": 30}
EA_KEYS = {"SR_3M": 0.25, "SR_1Y": 1, "SR_2Y": 2, "SR_5Y": 5, "SR_10Y": 10, "SR_20Y": 20, "SR_30Y": 30}
BOE_SERIES = {"IUDSNPY": 5, "IUDMNPY": 10, "IUDLNPY": 20}
BOC_SERIES = {"BD.CDN.2YR.DQ.YLD": 2, "BD.CDN.3YR.DQ.YLD": 3, "BD.CDN.5YR.DQ.YLD": 5, "BD.CDN.7YR.DQ.YLD": 7, "BD.CDN.10YR.DQ.YLD": 10, "BD.CDN.LONG.DQ.YLD": 30}
JGB_MATS = [1, 2, 3, 5, 7, 10, 15, 20, 30, 40]


def _get(session, url, params=None, tries=4, timeout=180, binary=False):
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


def _fred(session, sid, start):
    text = _get(session, FRED, {"id": sid, "cosd": start}, timeout=90)
    return {d: float(v) for d, v in list(csv.reader(io.StringIO(text)))[1:] if v not in ("", ".")}


def fetch_bonds(session, countries: list[dict]) -> dict:
    errors, out = {}, {"monthly": {}, "cpi": {}, "curves": {}, "us": {}}
    today = dt.date.today()
    start_d = (today - dt.timedelta(days=400)).isoformat()
    # 1) OECD monthly 10-year and 3-month rates
    text = _get(session, OECD, {"startPeriod": "2000-01", "format": "csv"}, timeout=240)
    for r in csv.DictReader(io.StringIO(text)):
        if r.get("OBS_VALUE"):
            k = "y10" if r["MEASURE"] == "IRLT" else "y3m"
            out["monthly"].setdefault(r["REF_AREA"], {}).setdefault(k, {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 3)
    if len(out["monthly"]) < 20:
        raise RuntimeError(f"bonds: OECD returned only {len(out['monthly'])} areas")
    # 2) inflation for real yields (BIS, by ISO2; euro area = XM)
    iso2 = {c["iso3"]: c.get("iso2") for c in countries}
    areas = sorted({iso2.get(a) for a in out["monthly"] if iso2.get(a)} | {"XM"})
    try:
        for r in csv.DictReader(io.StringIO(_get(session, BIS_CPI.format(areas="+".join(areas)), {"startPeriod": "2018-01", "format": "csv"}, timeout=240))):
            if r.get("OBS_VALUE") not in (None, "", "NaN"):
                out["cpi"].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 2)
    except RuntimeError as e:
        errors["bis_cpi"] = str(e)[:200]
    # 3) curves: United States (FRED)
    try:
        us = {}
        for sid in list(US_SERIES) + ["DFII10"]:
            us[sid] = _fred(session, sid, start_d)
            time.sleep(0.5)
        out["curves"]["USA"] = {"mats": US_SERIES, "daily": {sid: us[sid] for sid in US_SERIES}, "source": "US Treasury via FRED"}
        out["us"]["tips10"] = us["DFII10"]
        out["us"]["t10y3m"] = _fred(session, "T10Y3MM", "1982-01-01")
        out["us"]["rec"] = _fred(session, "USREC", "1982-01-01")
    except RuntimeError as e:
        errors["fred"] = str(e)[:200]
    # euro area AAA curve (ECB)
    try:
        text = _get(session, ECB_YC.format(keys="+".join(EA_KEYS)), {"format": "csvdata", "startPeriod": start_d}, timeout=120)
        daily = {}
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE"):
                daily.setdefault(r["DATA_TYPE_FM"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 3)
        out["curves"]["EA"] = {"mats": EA_KEYS, "daily": daily, "source": "ECB, AAA-rated euro-area government bonds"}
    except RuntimeError as e:
        errors["ecb"] = str(e)[:200]
    # Japan (Ministry of Finance): history file + current month
    try:
        daily = {}
        for url in (MOF_ALL, MOF_NOW):
            raw = _get(session, url, timeout=120, binary=True).decode("utf-8", "replace")
            rows = list(csv.reader(io.StringIO(raw)))
            hi = next(i for i, r in enumerate(rows) if r and r[0].strip() == "Date")
            head = [h.strip() for h in rows[hi]]
            for r in rows[hi + 1:]:
                if not r or not r[0][:4].isdigit():
                    continue
                d = r[0].replace("/", "-")
                d = "-".join(f"{int(p):02d}" if i else p for i, p in enumerate(d.split("-")))
                if d < start_d:
                    continue
                for j, h in enumerate(head[1:], start=1):
                    m = h.rstrip("Y")
                    if m.isdigit() and int(m) in JGB_MATS and j < len(r):
                        try:
                            daily.setdefault(h, {})[d] = float(r[j])
                        except ValueError:
                            pass
        out["curves"]["JPN"] = {"mats": {f"{m}Y": m for m in JGB_MATS}, "daily": daily, "source": "Japan Ministry of Finance"}
    except Exception as e:  # noqa: BLE001
        errors["mof"] = str(e)[:200]
    # United Kingdom (Bank of England)
    try:
        f = dt.date.fromisoformat(start_d).strftime("%d/%b/%Y")
        text = _get(session, BOE, {"csv.x": "yes", "Datefrom": f, "Dateto": "now", "SeriesCodes": ",".join(BOE_SERIES), "CSVF": "TN",
                                   "UsingCodes": "Y", "VPD": "Y", "VFD": "N"}, timeout=120)
        daily = {}
        for r in csv.DictReader(io.StringIO(text)):
            d = dt.datetime.strptime(r["DATE"].strip(), "%d %b %Y").date().isoformat()
            for k in BOE_SERIES:
                if r.get(k):
                    daily.setdefault(k, {})[d] = float(r[k])
        out["curves"]["GBR"] = {"mats": BOE_SERIES, "daily": daily, "source": "Bank of England (gilts)"}
    except Exception as e:  # noqa: BLE001
        errors["boe"] = str(e)[:200]
    # Canada (Bank of Canada Valet)
    try:
        js = json.loads(_get(session, BOC.format(ids=",".join(BOC_SERIES)), {"start_date": start_d}, timeout=120))
        daily = {}
        for o in js.get("observations", []):
            for k in BOC_SERIES:
                v = (o.get(k) or {}).get("v")
                if v not in (None, ""):
                    daily.setdefault(k, {})[o["d"]] = float(v)
        out["curves"]["CAN"] = {"mats": BOC_SERIES, "daily": daily, "source": "Bank of Canada"}
    except Exception as e:  # noqa: BLE001
        errors["boc"] = str(e)[:200]
    out["errors"] = errors
    return out


# ----------------------------------------------------------------------------------------------- build
def _at(series: dict, date: str):
    """Last value on or before `date`."""
    ks = [k for k in series if k <= date]
    return series[max(ks)] if ks else None


def _back(month: str, n: int) -> str:
    y, m = int(month[:4]), int(month[5:7])
    t = y * 12 + m - 1 - n
    return f"{t // 12}-{t % 12 + 1:02d}"


def build_bonds(raw: dict | None, countries: list[dict]) -> dict:
    if not raw:
        return {"countries": []}
    by = {c["iso3"]: c for c in countries}
    M, cpi = raw["monthly"], raw.get("cpi", {})
    us10 = M.get("USA", {}).get("y10", {})
    de10 = M.get("DEU", {}).get("y10", {})
    rows = []
    for area, s in M.items():
        y10, y3m = s.get("y10", {}), s.get("y3m", {})
        if not y10:
            continue
        last = max(y10)
        c = by.get(area, {})
        iso2 = "XM" if area == "EA20" else c.get("iso2")
        infl_s = cpi.get(iso2 or "", {})
        infl_k = max((k for k in infl_s if k <= last), default=None)
        infl = infl_s.get(infl_k) if infl_k else None
        v3 = y3m.get(last) if y3m.get(last) is not None else (y3m.get(max(y3m)) if y3m else None)
        term = round(y10[last] - v3, 2) if v3 is not None else None
        months24 = [_back(last, k) for k in range(24)]
        inv = sum(1 for k in months24 if y10.get(k) is not None and y3m.get(k) is not None and y10[k] < y3m[k])
        last10 = [y10[k] for k in y10 if k > _back(last, 120)]
        rows.append({
            "iso3": area, "name": "Euro area" if area == "EA20" else c.get("name", area), "flag": "🇪🇺" if area == "EA20" else c.get("flag"),
            "top25": bool(((c.get("economy") or {}).get("gdp_rank") or 999) <= 25) or area == "EA20",
            "month": last, "stale": last < _back(dt.date.today().strftime("%Y-%m"), 7), "y10": y10[last], "y3m": v3, "term": term, "inverted_months_24": inv,
            "chg_1y": round(y10[last] - y10[_back(last, 12)], 2) if y10.get(_back(last, 12)) is not None else None,
            "chg_5y": round(y10[last] - y10[_back(last, 60)], 2) if y10.get(_back(last, 60)) is not None else None,
            "hi_10y": max(last10), "lo_10y": min(last10),
            "inflation": infl, "inflation_month": infl_k, "real10": round(y10[last] - infl, 2) if infl is not None else None,
            "spread_us": round(y10[last] - us10[last], 2) if us10.get(last) is not None and area != "USA" else None,
            "spread_de": round(y10[last] - de10[last], 2) if de10.get(last) is not None and area not in ("DEU",) else None,
            "series": [[k, y10[k], y3m.get(k)] for k in sorted(y10) if k >= "2005-01"],
        })
    rows.sort(key=lambda r: (not r["top25"], r["name"]))
    # yield curves: today, a month ago, a year ago
    curves = {}
    names = {"USA": "United States", "EA": "Euro area (AAA)", "JPN": "Japan", "GBR": "United Kingdom", "CAN": "Canada"}
    for key, cv in raw.get("curves", {}).items():
        daily = cv.get("daily", {})
        dates = sorted({d for s in daily.values() for d in s})
        if not dates:
            continue
        d0 = dates[-1]
        snap = lambda d: [[m, _at(daily.get(k, {}), d)] for k, m in sorted(cv["mats"].items(), key=lambda x: x[1]) if daily.get(k)]  # noqa: E731
        ago = lambda days: (dt.date.fromisoformat(d0) - dt.timedelta(days=days)).isoformat()  # noqa: E731
        mats = sorted(cv["mats"].items(), key=lambda x: x[1])
        k10 = next((k for k, m in mats if m == 10), None)
        kshort = mats[0][0]
        curves[key] = {"name": names.get(key, key), "source": cv["source"], "date": d0, "today": snap(d0), "month_ago": snap(ago(30)), "year_ago": snap(ago(365)),
                       "ten": [[d, daily[k10][d]] for d in sorted(daily.get(k10, {}))][::2] if k10 else [],
                       "short": [[d, daily[kshort][d]] for d in sorted(daily.get(kshort, {}))][::2], "short_label": f"{mats[0][1]:g}-year" if mats[0][1] >= 1 else "3-month"}
    us = raw.get("us", {})
    t = us.get("t10y3m", {})
    rec = us.get("rec", {})
    us_hist = [[k[:7], round(v, 2), int(rec.get(k, 0))] for k, v in sorted(t.items())]
    # did inversions precede recessions? first inverted month of each episode and months to the next recession start
    # inversion episodes (inverted months less than 12 months apart belong to the same episode)
    rec_starts = [k[:7] for k, v in sorted(rec.items()) if v == 1 and rec.get(_back(k[:7], 1) + "-01", 0) == 0]
    inv = [k for k, v, _ in us_hist if v < 0]
    episodes = []
    for k in inv:
        if episodes and (int(k[:4]) * 12 + int(k[5:7])) - (int(episodes[-1]["end"][:4]) * 12 + int(episodes[-1]["end"][5:7])) <= 12:
            episodes[-1]["end"] = k
            episodes[-1]["months"] += 1
        else:
            episodes.append({"start": k, "end": k, "months": 1})
    for e in episodes:
        nxt = next((r for r in rec_starts if r >= e["start"]), None)
        lead = (int(nxt[:4]) - int(e["start"][:4])) * 12 + int(nxt[5:7]) - int(e["start"][5:7]) if nxt else None
        ok = lead is not None and lead <= 30
        e["recession"], e["lead_months"] = (nxt, lead) if ok else (None, None)
    tips = us.get("tips10", {})
    return {"countries": rows, "curves": curves, "us_spread": us_hist, "inversions": episodes,
            "tips10": [[d, tips[d]] for d in sorted(tips)][::2], "errors": raw.get("errors", {})}
