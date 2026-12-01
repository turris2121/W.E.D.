"""Inflation by country: monthly consumer-price inflation for ~60 economies (BIS), what drives it (food, energy,
core, services, goods; OECD where current), annual inflation and 5-year price rise for ~190 countries (World Bank),
IMF forecasts and the gap to central-bank targets.

Sources (free, no API key):
  BIS long consumer prices: year-on-year % change, monthly
  OECD prices database: CPI by expenditure group (national methodology), monthly
  World Bank: inflation, consumer prices (annual %), FP.CPI.TOTL.ZG
  IMF World Economic Outlook via DataMapper: inflation forecasts (PCPIPCH)
  site/data/central_banks.json (Central banks tab): inflation targets
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import time

BIS = "https://stats.bis.org/api/v2/data/dataflow/BIS/WS_LONG_CPI/1.0/M..771"
OECD = ("https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,/"
        ".M.N.CPI.PA._T+CP01+CP045_0722+_TXCP01_NRG+SERV+GD.N.GY")
WB = "https://api.worldbank.org/v2/country/all/indicator/FP.CPI.TOTL.ZG"
IMF = "https://www.imf.org/external/datamapper/api/v1/PCPIPCH"
PARTS = {"CP01": "food", "CP045_0722": "energy", "_TXCP01_NRG": "core", "SERV": "services", "GD": "goods"}


# Official inflation targets of other inflation-targeting central banks (point target or midpoint of the band),
# from each bank's published mandate; the 13 banks in the Central banks tab come from central_banks.json.
EXTRA_TARGETS = {"SWE": (2.0, "Riksbank"), "NOR": (2.0, "Norges Bank"), "POL": (2.5, "NBP"), "CZE": (2.0, "CNB"), "HUN": (3.0, "MNB"),
                 "CHL": (3.0, "Banco Central de Chile"), "COL": (3.0, "Banco de la República"), "PER": (2.0, "BCRP"), "ISR": (2.0, "Bank of Israel"),
                 "NZL": (2.0, "RBNZ"), "TUR": (5.0, "CBRT (medium-term target)"), "PHL": (3.0, "BSP")}


def _get(session, url, params=None, tries=4, timeout=180):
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
            time.sleep(8 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def fetch_inflation(session) -> dict:
    errors, out = {}, {"bis": {}, "oecd": {}, "wb": {}, "imf": {}}
    for r in csv.DictReader(io.StringIO(_get(session, BIS, {"startPeriod": "2000-01", "format": "csv"}, timeout=300))):
        if r.get("OBS_VALUE") not in (None, "", "NaN"):
            out["bis"].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 2)
    if len(out["bis"]) < 30:
        raise RuntimeError(f"inflation: BIS returned only {len(out['bis'])} areas")
    try:
        for r in csv.DictReader(io.StringIO(_get(session, OECD, {"startPeriod": "2015-01", "format": "csv"}, timeout=300))):
            if r.get("OBS_VALUE"):
                k = "headline" if r["EXPENDITURE"] == "_T" else PARTS.get(r["EXPENDITURE"])
                if k:
                    out["oecd"].setdefault(r["REF_AREA"], {}).setdefault(k, {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 2)
    except RuntimeError as e:
        errors["oecd"] = str(e)[:200]
    try:
        js = json.loads(_get(session, WB, {"format": "json", "per_page": 20000, "date": f"{dt.date.today().year - 16}:{dt.date.today().year}"}, timeout=120))
        for row in js[1] or []:
            if row.get("value") is not None and row.get("countryiso3code"):
                out["wb"].setdefault(row["countryiso3code"], {})[row["date"]] = round(float(row["value"]), 2)
    except (RuntimeError, ValueError, IndexError) as e:
        errors["worldbank"] = str(e)[:200]
    try:
        vals = json.loads(_get(session, IMF, timeout=120))["values"]["PCPIPCH"]
        y = dt.date.today().year
        for iso, s in vals.items():
            out["imf"][iso] = {k: round(float(v), 2) for k, v in s.items() if y - 1 <= int(k) <= y + 2 and v is not None}
    except (RuntimeError, ValueError, KeyError) as e:
        errors["imf"] = str(e)[:200]
    out["errors"] = errors
    return out


def _back(month: str, n: int) -> str:
    y, m = int(month[:4]), int(month[5:7])
    t = y * 12 + m - 1 - n
    return f"{t // 12}-{t % 12 + 1:02d}"


def _months_between(a: str, b: str) -> int:
    return (int(b[:4]) * 12 + int(b[5:7])) - (int(a[:4]) * 12 + int(a[5:7]))


def build_inflation(raw: dict | None, countries: list[dict], banks: list[dict]) -> dict:
    if not raw:
        return {"countries": []}
    by3 = {c["iso3"]: c for c in countries}
    by2 = {c.get("iso2"): c for c in countries if c.get("iso2")}
    targets = {}
    for iso, (t, nm) in EXTRA_TARGETS.items():
        targets[iso] = {"target": t, "bank": nm, "area": None}
    for b in banks or []:
        for iso in b.get("countries", []):
            targets[iso] = {"target": b.get("target"), "bank": b.get("short") or b.get("name"), "area": b.get("area")}
    y = dt.date.today().year
    rows = []
    for area, s in raw.get("bis", {}).items():
        if area == "XM":
            iso, name, flag = "EA", "Euro area", "🇪🇺"
        else:
            c = by2.get(area)
            if not c:
                continue
            iso, name, flag = c["iso3"], c["name"], c.get("flag")
        ks = sorted(s)
        last = ks[-1]
        if last < _back(dt.date.today().strftime("%Y-%m"), 9):
            continue  # series no longer updated
        v = s[last]
        since21 = {k: s[k] for k in ks if k >= "2021-01"}
        peak_k = max(since21, key=since21.get) if since21 else None
        ten = [s[k] for k in ks if k > _back(last, 120)]
        row = {"iso3": iso, "name": name, "flag": flag, "month": last, "value": v,
               "m3": s.get(_back(last, 3)), "y1": s.get(_back(last, 12)), "avg10": round(sum(ten) / len(ten), 2) if ten else None,
               "peak": since21.get(peak_k), "peak_month": peak_k,
               "top25": iso == "EA" or (((by3.get(iso) or {}).get("economy") or {}).get("gdp_rank") or 999) <= 25,
               "series": [[k, s[k]] for k in ks if k >= "2010-01"]}
        row["trend"] = round(v - row["m3"], 2) if row["m3"] is not None else None
        # what drives it (OECD national CPI by expenditure group), only if current
        o = raw.get("oecd", {}).get("EA20" if iso == "EA" else iso, {})
        parts = {}
        for k in PARTS.values():
            ps = o.get(k, {})
            if ps:
                lk = max(ps)
                if _months_between(lk, last) <= 3:
                    parts[k] = {"value": ps[lk], "month": lk, "y1": ps.get(_back(lk, 12))}
        if parts:
            row["parts"] = parts
            if "core" in o:
                row["core_series"] = [[k, o["core"][k]] for k in sorted(o["core"]) if k >= "2015-01"]
        t = targets.get(iso if iso != "EA" else "DEU")
        if t and t.get("target") is not None:
            row["target"], row["bank"], row["bank_area"] = t["target"], t["bank"], t["area"]
            row["gap"] = round(v - t["target"], 2)
        f = raw.get("imf", {}).get("EURO" if iso == "EA" else iso, {})
        row["imf"] = {k: f[k] for k in (str(y), str(y + 1)) if k in f}
        rows.append(row)
    # annual, all countries (World Bank), with the 5-year price rise and IMF forecasts
    annual = []
    for iso, s in raw.get("wb", {}).items():
        c = by3.get(iso)
        if not c or not s:
            continue
        ly = max(s)
        five = [s.get(str(int(ly) - k)) for k in range(5)]
        cum = None
        if all(x is not None for x in five):
            p = 1.0
            for x in five:
                p *= 1 + x / 100
            cum = round(100 * (p - 1), 1)
        f = raw.get("imf", {}).get(iso, {})
        annual.append({"iso3": iso, "name": c["name"], "flag": c.get("flag"), "year": ly, "value": s[ly], "cum5": cum, "stale": int(ly) < y - 3,
                       "imf": {k: f[k] for k in (str(y), str(y + 1)) if k in f},
                       "top25": (((c.get("economy") or {}).get("gdp_rank")) or 999) <= 25,
                       "series": [[k, s[k]] for k in sorted(s)]})
    annual.sort(key=lambda r: r["name"])
    rows.sort(key=lambda r: (not r["top25"], r["name"]))
    live = [r["value"] for r in rows if r["iso3"] != "EA"]
    live.sort()
    med = live[len(live) // 2] if live else None
    return {"countries": rows, "annual": annual, "median": med, "year": y, "errors": raw.get("errors", {})}
