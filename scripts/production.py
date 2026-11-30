"""Production: what the 25 largest economies make and how GDP is used.

Sources (free, no API key):
  World Bank API (national accounts, UN/OECD data; ILO modelled employment)
      value added by sector (% of GDP), manufacturing value added in US$ (and the world total,
      for each country's share of world manufacturing), GDP by expenditure (% of GDP),
      medium/high-tech share of manufacturing, employment by sector, output per worker
  OECD SDMX (short-term indicators)  monthly industrial and manufacturing production volume,
      seasonally adjusted (OECD members plus some partners; China is not covered)
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import time

N = 25
WB = "https://api.worldbank.org/v2/country/{iso}/indicator/{ind}"
WB_IND = {
    # value added by sector, % of GDP
    "agri": "NV.AGR.TOTL.ZS", "industry": "NV.IND.TOTL.ZS", "manuf": "NV.IND.MANF.ZS", "services": "NV.SRV.TOTL.ZS",
    "manuf_usd": "NV.IND.MANF.CD", "hitech": "NV.MNF.TECH.ZS.UN",
    # GDP by expenditure, % of GDP
    "consumption": "NE.CON.PRVT.ZS", "government": "NE.CON.GOVT.ZS", "investment": "NE.GDI.TOTL.ZS",
    "exports": "NE.EXP.GNFS.ZS", "imports": "NE.IMP.GNFS.ZS",
    # jobs and productivity
    "emp_agri": "SL.AGR.EMPL.ZS", "emp_ind": "SL.IND.EMPL.ZS", "emp_serv": "SL.SRV.EMPL.ZS",
    "output_per_worker": "SL.GDP.PCAP.EM.KD", "growth": "NY.GDP.MKTP.KD.ZG",
}
OECD_IP = ("https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_INDSERV,/"
           "{areas}.M.PRVM.IX.BTE+C.Y....")


def _get(session, url, params=None, as_json=True, tries=4, timeout=120, pause=0.0):
    last = None
    for a in range(tries):
        try:
            if pause:
                time.sleep(pause)
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return json.loads(r.content.decode("utf-8-sig")) if as_json else r.text
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(4 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def top_economies(countries: list[dict], n: int) -> list[str]:
    ranked = sorted((c for c in countries if (c.get("economy") or {}).get("gdp_rank")), key=lambda c: c["economy"]["gdp_rank"])
    return [c["iso3"] for c in ranked[:n]]


def fetch_production(session, top: list[str]) -> dict:
    year = dt.date.today().year
    codes = ";".join(top + ["WLD"])
    wb, errors = {}, {}
    for key, ind in WB_IND.items():
        try:
            data = _get(session, WB.format(iso=codes, ind=ind), {"format": "json", "date": f"2000:{year}", "per_page": 2000}, pause=2.5)
            for r in (data[1] if isinstance(data, list) and len(data) > 1 and data[1] else []):
                iso = r.get("countryiso3code") or r["country"]["id"]
                if r.get("value") is not None:
                    wb.setdefault(iso, {}).setdefault(key, {})[r["date"]] = round(r["value"], 3 if abs(r["value"]) < 1e6 else 0)
        except Exception as e:  # noqa: BLE001
            errors[f"wb:{key}"] = str(e)[:200]
    ip = {}
    try:
        text = _get(session, OECD_IP.format(areas="+".join(top)), {"startPeriod": f"{year - 6}-01", "format": "csv"}, as_json=False, timeout=180)
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE"):
                k = "industry" if r["ACTIVITY"] == "BTE" else "manufacturing"
                ip.setdefault(r["REF_AREA"], {}).setdefault(k, []).append([r["TIME_PERIOD"], round(float(r["OBS_VALUE"]), 2)])
        for d in ip.values():
            for s in d.values():
                s.sort()
    except Exception as e:  # noqa: BLE001
        errors["oecd_ip"] = str(e)[:200]
    if not wb.get("WLD") or not any(k in wb.get(top[0], {}) for k in ("industry", "manuf")):
        raise RuntimeError(f"production: World Bank data missing ({errors})")
    return {"wb": wb, "ip": ip, "errors": errors}


def _latest(d):
    if not d:
        return None
    y = max(d, key=int)
    return {"value": d[y], "year": int(y)}


def _at(d, year):
    return d.get(str(year)) if d else None


def build_production(raw: dict, countries: list[dict]) -> dict:
    by_iso = {c["iso3"]: c for c in countries}
    wb, ip = raw["wb"], raw.get("ip", {})
    world_m = wb.get("WLD", {}).get("manuf_usd", {})
    out = []
    for iso in top_economies(countries, N):
        c, w = by_iso.get(iso, {}), wb.get(iso, {})
        L = lambda k: _latest(w.get(k))  # noqa: E731
        m_usd = w.get("manuf_usd", {})
        share = {y: round(100 * v / world_m[y], 2) for y, v in m_usd.items() if world_m.get(y)}
        sh_latest = _latest(share)
        sh_2005 = _at(share, 2005)
        # industrial production: year-on-year % change of the latest month, and the last 36 months indexed
        prod = {}
        for k in ("industry", "manufacturing"):
            s = ip.get(iso, {}).get(k) or []
            stale = s and int(s[-1][0][:4]) < dt.date.today().year - 1  # e.g. Russia stopped publishing in 2022
            if len(s) >= 13 and not stale:
                d = dict(s)
                last_p, last_v = s[-1]
                prev = d.get(f"{int(last_p[:4]) - 1}{last_p[4:]}")
                prod[k] = {"period": last_p, "index": last_v, "yoy": round(100 * (last_v / prev - 1), 1) if prev else None,
                           "series": s[-48:]}
        out.append({
            "iso3": iso, "name": {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}.get(iso, c.get("name", iso)),
            "flag": c.get("flag"), "gdp_rank": (c.get("economy") or {}).get("gdp_rank"), "gdp_usd": (c.get("economy") or {}).get("gdp_usd"),
            "sectors": {k: L(k) for k in ("agri", "industry", "manuf", "services")},
            "manuf_usd": L("manuf_usd"), "world_manuf_share": sh_latest, "world_manuf_share_2005": sh_2005,
            "manuf_share_series": sorted([int(y), v] for y, v in share.items()),
            "manuf_gdp_series": sorted([int(y), v] for y, v in (w.get("manuf") or {}).items()),
            "hitech": L("hitech"),
            "expenditure": {k: L(k) for k in ("consumption", "government", "investment", "exports", "imports")},
            "jobs": {k: L(k) for k in ("emp_agri", "emp_ind", "emp_serv")},
            "output_per_worker": L("output_per_worker"), "growth": L("growth"),
            "growth_series": sorted([int(y), v] for y, v in (w.get("growth") or {}).items())[-12:],
            "production": prod,
        })
    return {"countries": out, "world_manuf_usd": _latest(world_m), "errors": raw.get("errors", {})}
