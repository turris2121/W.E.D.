"""Internet connectivity: how people connect (mobile vs fixed lines, and which fixed technology),
how much data they use, and the submarine cables that link countries to the world.

Sources (free, no API key):
  World Bank API (ITU data): internet users, fixed broadband and mobile subscriptions per 100 people,
      secure servers, for countries and regional aggregates (e.g. Sub-Saharan Africa)
  OECD broadband database: fixed broadband by technology (fibre, cable, DSL, fixed wireless,
      satellite), mobile data used per subscription, 5G subscriptions, advertised speeds (OECD members)
  TeleGeography Submarine Cable Map (public API): cables and the countries where they land
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import time

WB = "https://api.worldbank.org/v2/country/{iso}/indicator/{ind}"
WB_IND = {"users": "IT.NET.USER.ZS", "fixed_bb": "IT.NET.BBND.P2", "mobile": "IT.CEL.SETS.P2", "servers": "IT.NET.SECR.P6"}
REGIONS = {"WLD": "World", "HIC": "High income", "NAC": "North America", "ECS": "Europe & Central Asia", "EAS": "East Asia & Pacific",
           "LCN": "Latin America & Caribbean", "MEA": "Middle East & North Africa", "SAS": "South Asia", "SSF": "Sub-Saharan Africa",
           "LIC": "Low income"}
AFRICA = ["NGA", "ZAF", "EGY", "DZA", "ETH", "KEN", "MAR", "AGO", "GHA", "TZA", "CIV", "SEN", "RWA", "COD"]
OECD_BB = "https://sdmx.oecd.org/public/rest/data/OECD.STI.DEP,DSD_BB_DATABASE@DF_BB_TEL_DATABASE,/{areas}......"
CABLES = "https://www.submarinecablemap.com/api/v3/cable/{id}.json"
CABLE_LIST = "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json"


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


def fetch_internet(session, top: list[str], prev: dict | None = None) -> dict:
    year = dt.date.today().year
    isos = list(dict.fromkeys(top + AFRICA))
    out, errors = {"wb": {}, "oecd": {}, "cables": {}}, {}
    for key, ind in WB_IND.items():
        try:
            d = _get(session, WB.format(iso=";".join(isos + list(REGIONS)), ind=ind),
                     {"format": "json", "date": f"2005:{year}", "per_page": 2000}, pause=2.5)
            for r in (d[1] if isinstance(d, list) and len(d) > 1 and d[1] else []):
                code = r.get("countryiso3code") or r["country"]["id"]
                if r.get("value") is not None:
                    out["wb"].setdefault(code, {}).setdefault(key, {})[r["date"]] = round(r["value"], 2)
        except RuntimeError as e:
            errors[f"wb:{key}"] = str(e)[:200]
    try:
        text = _get(session, OECD_BB.format(areas="+".join(isos)), {"startPeriod": year - 3, "format": "csvfilewithlabels"}, as_json=False, timeout=240)
        for r in csv.DictReader(io.StringIO(text)):
            if not r.get("OBS_VALUE"):
                continue
            k = (r["Network type"], r["Measure"], r["Network access mode"], r["Network speed"], r["Unit of measure"], r["Frequency of observation"])
            out["oecd"].setdefault(r["REF_AREA"], {}).setdefault("|".join(k), {})[r["TIME_PERIOD"]] = float(r["OBS_VALUE"])
    except RuntimeError as e:
        errors["oecd"] = str(e)[:200]
    # submarine cables: reuse the previous cache for cables already fetched (they rarely change)
    cached = (prev or {}).get("cables", {})
    try:
        ids = sorted({f["properties"]["id"] for f in _get(session, CABLE_LIST)["features"]})
        for cid in ids:
            if cid in cached and not cached[cid].get("is_planned"):
                out["cables"][cid] = cached[cid]
                continue
            try:
                c = _get(session, CABLES.format(id=cid), pause=0.25, tries=2)
            except RuntimeError:
                continue
            out["cables"][cid] = {"name": c.get("name"), "rfs_year": c.get("rfs_year"), "is_planned": c.get("is_planned"),
                                  "length": c.get("length"), "owners": c.get("owners"),
                                  "countries": sorted({lp.get("country") for lp in c.get("landing_points", []) if lp.get("country")})}
    except RuntimeError as e:
        errors["cables"] = str(e)[:200]
        out["cables"] = cached
    if not out["wb"]:
        raise RuntimeError(f"internet: World Bank returned nothing ({errors})")
    out["errors"] = errors
    return out


def _latest(d):
    if not d:
        return None
    y = max(d)
    return {"value": d[y], "year": int(y[:4])}


def _oecd_pick(o: dict, net, measure, mode, unit, speed="Not applicable"):
    best = None
    for k, series in o.items():
        nt, ms, md, sp, un, _fq = k.split("|")
        if nt == net and ms == measure and md == mode and un == unit and sp == speed:
            p = max(series)
            if best is None or p > best[0]:
                best = (p, series[p])
    return {"period": best[0], "value": round(best[1], 2)} if best else None


def build_internet(raw: dict | None, countries: list[dict], top: list[str]) -> dict:
    if not raw:
        return {"countries": [], "regions": []}
    by_iso = {c["iso3"]: c for c in countries}
    name_iso = {c["name"].lower(): c["iso3"] for c in countries}
    name_iso.update({"united states": "USA", "china": "CHN", "russia": "RUS", "south korea": "KOR", "korea, rep.": "KOR",
                     "congo, dem. rep.": "COD", "congo, rep.": "COG", "egypt": "EGY", "egypt, arab rep.": "EGY", "turkey": "TUR",
                     "türkiye": "TUR", "vietnam": "VNM", "viet nam": "VNM", "iran": "IRN", "côte d'ivoire": "CIV", "cote d'ivoire": "CIV",
                     "united kingdom": "GBR", "netherlands": "NLD", "tanzania": "TZA", "gambia, the": "GMB", "bahamas, the": "BHS", "yemen, rep.": "YEM",
                     "venezuela, rb": "VEN", "hong kong, china": "HKG", "taiwan": "TWN", "macao, china": "MAC"})
    this_year = dt.date.today().year
    cab = {}
    for c in raw.get("cables", {}).values():
        for n in c.get("countries", []):
            iso = name_iso.get(n.lower())
            if not iso:
                continue
            d = cab.setdefault(iso, {"in_service": 0, "planned": 0, "recent": 0, "names": []})
            if c.get("is_planned"):
                d["planned"] += 1
            else:
                d["in_service"] += 1
                if (c.get("rfs_year") or 0) >= this_year - 5:
                    d["recent"] += 1
            d["names"].append([c.get("name"), c.get("rfs_year"), bool(c.get("is_planned"))])
    for d in cab.values():
        d["names"] = sorted(d["names"], key=lambda x: -(x[1] or 0))[:8]
    wb, oe = raw.get("wb", {}), raw.get("oecd", {})

    def rec(iso, name, flag=None, group=None):
        w, o = wb.get(iso, {}), oe.get(iso, {})
        tech = {}
        for mode in ("Fibre/LAN", "Cable", "DSL", "Fixed wireless access", "Satellite", "Other technologies"):
            v = _oecd_pick(o, "Fixed broadband", "Subscriptions", mode, "Percentage of fixed broadband subscriptions")
            if v:
                tech[mode] = v["value"]
        return {"iso3": iso, "name": name, "flag": flag, "group": group,
                "users": _latest(w.get("users")), "fixed_bb": _latest(w.get("fixed_bb")), "mobile": _latest(w.get("mobile")),
                "servers": _latest(w.get("servers")),
                "users_series": sorted([int(y), v] for y, v in (w.get("users") or {}).items()),
                "fixed_series": sorted([int(y), v] for y, v in (w.get("fixed_bb") or {}).items()),
                "fixed_tech": tech,
                "mobile_gb_month": _oecd_pick(o, "Mobile broadband", "Data usage", "Mobile cellular", "Gigabits per subscription per month")
                                   or _oecd_pick(o, "Mobile broadband", "Data usage", "Total", "Gigabits per subscription per month"),
                "fixed_gb_month": _oecd_pick(o, "Fixed broadband", "Data usage", "Not applicable", "Gigabits per subscription per month")
                                  or _oecd_pick(o, "Fixed broadband", "Data usage", "Total", "Gigabits per subscription per month"),
                "g5_per100": _oecd_pick(o, "Mobile broadband", "Subscriptions", "5G mobile", "Per 100 inhabitants"),
                "gigabit_plans": _oecd_pick(o, "Fixed broadband", "Advertised speeds", "Not applicable", "Percentage of advertised fixed broadband plans", "More than 1 Gbps"),
                "cables": cab.get(iso)}

    regions = [rec(code, name) for code, name in REGIONS.items() if code in wb]
    ctry = []
    for iso in list(dict.fromkeys(top + AFRICA)):
        c = by_iso.get(iso, {})
        ctry.append(rec(iso, {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye", "COD": "DR Congo", "CIV": "Côte d'Ivoire"}.get(iso, c.get("name", iso)),
                        c.get("flag"), "Africa" if iso in AFRICA else "Largest economies"))
    return {"regions": regions, "countries": ctry, "cables_total": sum(1 for c in raw.get("cables", {}).values() if not c.get("is_planned")),
            "cables_planned": sum(1 for c in raw.get("cables", {}).values() if c.get("is_planned")), "errors": raw.get("errors", {})}
