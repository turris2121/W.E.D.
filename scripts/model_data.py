"""Long quarterly history for the Econometric model bundle: G20 economies with quarterly GDP since 2000.

Sources (free, no API key):
  OECD Quarterly National Accounts (G20 real GDP growth, q/q and y/y)
  OECD monthly harmonised unemployment (OECD members and the euro area)
  OECD financial market statistics: 10-year and 3-month interest rates
  OECD Economic Outlook (latest edition): GDP growth, inflation, unemployment projections
  BIS: consumer price inflation (year on year), central bank policy rates, US-dollar exchange rates,
       credit-to-GDP gap
  World Bank commodity prices ("Pink Sheet"): Brent oil, monthly
  IMF DataMapper (World Economic Outlook): growth, inflation, unemployment projections
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import re
import tempfile
import time

# ISO3 -> BIS area (euro members share the euro-area policy rate and exchange rate)
AREAS = {"USA": "US", "CHN": "CN", "JPN": "JP", "DEU": "DE", "IND": "IN", "GBR": "GB", "FRA": "FR", "ITA": "IT",
         "CAN": "CA", "BRA": "BR", "KOR": "KR", "AUS": "AU", "MEX": "MX", "IDN": "ID", "TUR": "TR", "SAU": "SA",
         "ARG": "AR", "ZAF": "ZA", "EA": "XM"}
EURO = {"DEU", "FRA", "ITA", "EA"}
START = 2000
QNA = ("https://sdmx.oecd.org/public/rest/data/OECD.SDD.NAD,DSD_NAMAIN1@DF_QNA_EXPENDITURE_GROWTH_G20,/"
       "Q.Y.{areas}.S1.S1.B1GQ._Z._Z._Z.PC.L.G1+GY.T0102")
UNE = "https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,DSD_LFS@DF_IALFS_UNE_M,/{areas}..._Z.Y._T.Y_GE15..M"
FIN = "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,/{areas}.M.IRLT+IR3TIB......."
EO = "https://sdmx.oecd.org/public/rest/data/OECD.ECO.MAD,DSD_EO@DF_EO,/{areas}.GDPV_ANNPCT+CPI_YTYPCT+UNR.A"
BIS = "https://stats.bis.org/api/v2/data/dataflow/BIS/{flow}/{ver}/{key}"
IMF = "https://www.imf.org/external/datamapper/api/v1/{ind}"
WB_PAGE = "https://www.worldbank.org/en/research/commodity-markets"


def _get(session, url, params=None, tries=4, timeout=240, binary=False):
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


def _csv(text):
    return list(csv.DictReader(io.StringIO(text)))


def _oecd_area(iso):
    return "EA20" if iso == "EA" else iso


def fetch_model(session) -> dict:
    year = dt.date.today().year
    out = {"gdp": {}, "gdp_yoy": {}, "cpi": {}, "policy": {}, "fx": {}, "credit_gap": {}, "unemp": {}, "y10": {}, "y3m": {},
           "brent": {}, "eo": {}, "imf": {}}
    errors = {}
    bis_iso = {v: k for k, v in AREAS.items() if k not in EURO or k == "EA"}

    # core: quarterly GDP (the model cannot run without it)
    for r in _csv(_get(session, QNA.format(areas="+".join(AREAS)), {"startPeriod": f"{START}-Q1", "format": "csv"})):
        if r.get("OBS_VALUE"):
            k = "gdp" if r["TRANSFORMATION"] == "G1" else "gdp_yoy"
            out[k].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 3)
    if len(out["gdp"]) < 10:
        raise RuntimeError(f"OECD quarterly GDP: only {len(out['gdp'])} areas")

    def bis(name, flow, ver, key, target, by_bis=None, start=f"{START - 1}-01"):
        try:
            for r in _csv(_get(session, BIS.format(flow=flow, ver=ver, key=key), {"startPeriod": start, "format": "csv"})):
                code = r.get("REF_AREA") or r.get("BORROWERS_CTY")
                if r.get("OBS_VALUE") not in (None, "", "NaN") and code:
                    target.setdefault(code, {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 4)
        except RuntimeError as e:
            errors[name] = str(e)[:200]

    codes = "+".join(sorted(set(AREAS.values())))
    bis("cpi", "WS_LONG_CPI", "1.0", f"M.{codes}.771", out["cpi"])
    bis("policy", "WS_CBPOL", "1.0", f"M.{codes}", out["policy"])
    bis("fx", "WS_XRU", "1.0", f"M.{codes}..A", out["fx"])
    bis("credit_gap", "WS_CREDIT_GAP", "1.0", f"Q.{codes}.P.A.C", out["credit_gap"], start=f"{START - 1}-Q1")

    oecd_areas = "+".join(_oecd_area(i) for i in AREAS)
    try:
        for r in _csv(_get(session, UNE.format(areas=oecd_areas), {"startPeriod": f"{START}-01", "format": "csv"})):
            if r.get("OBS_VALUE"):
                out["unemp"].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 2)
    except RuntimeError as e:
        errors["unemployment"] = str(e)[:200]
    try:
        for r in _csv(_get(session, FIN.format(areas=oecd_areas), {"startPeriod": f"{START}-01", "format": "csv"})):
            if r.get("OBS_VALUE"):
                out["y10" if r["MEASURE"] == "IRLT" else "y3m"].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 3)
    except RuntimeError as e:
        errors["yields"] = str(e)[:200]
    try:
        for r in _csv(_get(session, EO.format(areas=oecd_areas), {"startPeriod": year - 3, "format": "csv"})):
            if r.get("OBS_VALUE"):
                out["eo"].setdefault(r["REF_AREA"], {}).setdefault(r["MEASURE"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 2)
    except RuntimeError as e:
        errors["oecd_outlook"] = str(e)[:200]
    import json
    for key, ind in (("growth", "NGDP_RPCH"), ("inflation", "PCPIPCH"), ("unemp", "LUR")):
        try:
            vals = json.loads(_get(session, IMF.format(ind=ind))).get("values", {}).get(ind, {})
            for iso in AREAS:
                code = "EURO" if iso == "EA" else iso
                if code in vals:
                    out["imf"].setdefault(iso, {})[key] = {y: round(v, 2) for y, v in vals[code].items() if v is not None and year - 3 <= int(y) <= year + 6}
        except Exception as e:  # noqa: BLE001
            errors[f"imf:{key}"] = str(e)[:200]
    try:
        out["brent"] = _brent(session)
    except Exception as e:  # noqa: BLE001
        errors["brent"] = str(e)[:200]
    out["errors"] = errors
    out["bis_area"] = AREAS
    return out


def _brent(session) -> dict:
    import openpyxl
    page = _get(session, WB_PAGE, timeout=60)
    m = re.search(r'https?://[^"]+CMO-Historical-Data-Monthly\.xlsx', page)
    if not m:
        raise RuntimeError("World Bank commodity page: monthly Excel link not found")
    tmp = tempfile.NamedTemporaryFile(suffix=".xlsx")
    tmp.write(_get(session, m.group(0), binary=True))
    tmp.flush()
    rows = list(openpyxl.load_workbook(tmp.name, read_only=True, data_only=True)["Monthly Prices"].iter_rows(values_only=True))
    hi = next(i for i, r in enumerate(rows) if r and any(str(c or "").startswith("Crude oil, Brent") for c in r))
    j = [str(c or "").strip() for c in rows[hi]].index(next(str(c).strip() for c in rows[hi] if str(c or "").startswith("Crude oil, Brent")))
    out = {}
    for r in rows[hi + 2:]:
        mm = re.fullmatch(r"(\d{4})M(\d{2})", str(r[0] or ""))
        if mm and int(mm.group(1)) >= START - 1 and isinstance(r[j], (int, float)):
            out[f"{mm.group(1)}-{mm.group(2)}"] = round(float(r[j]), 2)
    if not out:
        raise RuntimeError("Pink Sheet: no Brent values")
    return out
