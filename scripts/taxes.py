"""Taxes of the 25 largest economies: how much is collected, from what, and how much falls on
income, wealth and inheritance.

Sources (free, no API key):
  OECD Global Revenue Statistics (general government, % of GDP, by tax category; ~130 countries,
      not India, Russia or Saudi Arabia)
  OECD Taxing Wages: top statutory personal income tax rate (combined central + sub-central; OECD members)
  Corporate income tax rates: reused from the Fiscal policy tab's raw data (OECD Corporate Tax Statistics)
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import time

N = 25
RS = ("https://sdmx.oecd.org/public/rest/data/OECD.CTP.TPS,DSD_REV_COMP_GLOBAL@DF_RSGLOBAL,/"
      "{areas}.TAX_REV.S13.{cats}._T.PT_B1GQ.A")
PIT = "https://sdmx.oecd.org/public/rest/data/OECD.CTP.TPS,DSD_TAX_PIT@DF_PIT_TOP_EARN_THRESH,/all"
CATS = {
    "_T": "total", "T_1100": "personal_income", "T_1200": "corporate", "T_2000": "social_security", "T_3000": "payroll",
    "T_4000": "property", "T_4100": "real_estate", "T_4200": "net_wealth", "T_4300": "inheritance",
    "T_4400": "financial_transactions", "T_5000": "goods_services", "T_5111": "vat", "T_5121": "excises",
    "T_5123": "customs", "T_6000": "other",
}


def _get(session, url, params=None, tries=4, timeout=240):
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


def top_economies(countries: list[dict], n: int) -> list[str]:
    ranked = sorted((c for c in countries if (c.get("economy") or {}).get("gdp_rank")), key=lambda c: c["economy"]["gdp_rank"])
    return [c["iso3"] for c in ranked[:n]]


def fetch_taxes(session, top: list[str]) -> dict:
    year = dt.date.today().year
    rs = {}
    text = _get(session, RS.format(areas="+".join(top), cats="+".join(CATS)), {"startPeriod": year - 8, "format": "csv"})
    for r in csv.DictReader(io.StringIO(text)):
        if r.get("OBS_VALUE"):
            rs.setdefault(r["REF_AREA"], {}).setdefault(CATS[r["STANDARD_REVENUE"]], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 3)
    if not rs:
        raise RuntimeError("OECD Global Revenue Statistics returned nothing")
    pit = {}
    try:
        text = _get(session, PIT, {"startPeriod": year - 3, "format": "csvfilewithlabels"})
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("Measure") == "Top statutory personal income tax rate" and r.get("OBS_VALUE") and r["REF_AREA"] in top:
                y = int(r["TIME_PERIOD"])
                if r["REF_AREA"] not in pit or y > pit[r["REF_AREA"]]["year"]:
                    pit[r["REF_AREA"]] = {"value": round(float(r["OBS_VALUE"]), 2), "year": y}
    except RuntimeError as e:
        print(f"    taxes: top PIT rates unavailable ({e})", flush=True)
    return {"rs": rs, "pit": pit}


def build_taxes(raw: dict | None, countries: list[dict], fiscal_raw: dict | None) -> dict:
    raw = raw or {"rs": {}, "pit": {}}
    by_iso = {c["iso3"]: c for c in countries}
    cit = (fiscal_raw or {}).get("cit", {})
    out = []
    for iso in top_economies(countries, N):
        c, r = by_iso.get(iso, {}), raw["rs"].get(iso, {})
        tot = r.get("total", {})
        year = max(tot, key=int) if tot else None
        g = lambda k, *, r=r, year=year: (r.get(k) or {}).get(year) if year else None
        mix = {k: g(k) for k in CATS.values() if k != "total"}
        out.append({
            "iso3": iso, "name": {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}.get(iso, c.get("name", iso)),
            "flag": c.get("flag"), "gdp_rank": (c.get("economy") or {}).get("gdp_rank"), "year": int(year) if year else None,
            "total": g("total"), "mix": mix,
            "total_series": sorted([int(y), v] for y, v in tot.items()),
            "top_pit": raw["pit"].get(iso), "cit": cit.get(iso),
            "wealth_taxes": round(sum(v for v in (mix.get("net_wealth"), mix.get("inheritance")) if v), 3) if year else None,
        })
    return {"countries": out}
