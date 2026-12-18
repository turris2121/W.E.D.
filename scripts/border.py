"""Border crossings: trucks and trains entering the US from Mexico, and the value of what Mexico sends, by port.

Sources:
  BTS Border Crossing/Entry Data (data.bts.gov, Socrata, no key)   trucks and trains entering the US, by port, monthly
  US Census Bureau, International Trade API, port level (key CENSUS_KEY, as for the Trade tab)
                                                                    US general imports from Mexico by port, monthly;
                                                                    land value = total - air - vessel (truck + rail + pipeline)
  BTS TransBorder Freight raw data (bts.gov)                       value by truck and by rail, by port. bts.gov refuses
                                                                    automated downloads from some networks; each run only
                                                                    records whether the page answers (meta "transborder").

Output: site/data/border.json, read by site/border.js (Indicators bundle, "Border crossings" group).
Trucks are counted entering the US, loaded or empty. Census values follow the US port of entry, which is the
same 4-digit code BTS uses. Months come out about 5-8 weeks after they end and are revised.
"""
from __future__ import annotations

import datetime as dt
import os

import trade  # scripts/trade.py: CENSUS_KEY and number parsing

BTS = "https://data.bts.gov/resource/keg4-3bc2.json"
BTS_KEY = os.environ.get("BTS_KEY", "").strip()  # optional Socrata app token: higher request limits
TOKEN_NOTE: list[str] = []
CENSUS_PORTS = "https://api.census.gov/data/timeseries/intltrade/imports/porths"
TRANSBORDER_PAGE = "https://www.bts.gov/topics/transborder-raw-data"
MEXICO = "2010"   # Census country code
FIRST_YEAR = 2021

# The 22 US-Mexico ports where BTS counted trucks since 2021 (code, name, state). Trains cross at the ones in RAIL.
PORTS = [
    ("2304", "Laredo", "TX"), ("2506", "Otay Mesa", "CA"), ("2305", "Hidalgo/Pharr", "TX"), ("2401", "Ysleta", "TX"),
    ("2507", "Calexico East", "CA"), ("2604", "Nogales", "AZ"), ("2301", "Brownsville", "TX"), ("2303", "Eagle Pass", "TX"),
    ("2408", "Santa Teresa", "NM"), ("2402", "El Paso", "TX"), ("2302", "Del Rio", "TX"), ("2505", "Tecate", "CA"),
    ("2309", "Progreso", "TX"), ("2608", "San Luis", "AZ"), ("2310", "Roma", "TX"), ("2307", "Rio Grande City", "TX"),
    ("2601", "Douglas", "AZ"), ("2406", "Columbus", "NM"), ("2404", "Tornillo", "TX"), ("2403", "Presidio", "TX"),
    ("2603", "Naco", "AZ"), ("2602", "Lukeville", "AZ"),
]
RAIL = {"2304", "2303", "2402", "2301", "2604", "2507", "2506"}


def _bts(session) -> dict:
    """{port: {month: [trucks, trains]}} from BTS."""
    codes = ",".join(f"'{c}'" for c, _, _ in PORTS)
    params = {"$select": "port_code,measure,date,value",
              "$where": f"border='US-Mexico Border' AND measure in('Trucks','Trains') AND port_code in({codes})"
                        f" AND date>='{FIRST_YEAR}-01-01'",
              "$limit": 50000, "$order": "date"}
    try:
        r = session.get(BTS, params=params, timeout=120, headers={"X-App-Token": BTS_KEY} if BTS_KEY else None)
        if BTS_KEY and r.status_code in (401, 403):  # token rejected: the data are public, so read them without it
            TOKEN_NOTE.append(f"BTS_KEY rejected (HTTP {r.status_code}); read without it")
            r = session.get(BTS, params=params, timeout=120)
        r.raise_for_status()
    except Exception as e:  # noqa: BLE001 - the token never appears in errors (they end up in meta.json)
        raise RuntimeError(("BTS: " + str(e)).replace(BTS_KEY, "***") if BTS_KEY else "BTS: " + str(e)) from None
    out: dict = {}
    for x in r.json():
        cell = out.setdefault(x["port_code"], {}).setdefault(x["date"][:7], [0, 0])
        cell[0 if x["measure"] == "Trucks" else 1] += int(float(x["value"]))
    if not out.get("2304"):
        raise RuntimeError("BTS returned no Laredo trucks")
    return out


def _census_port(session, port: str) -> list[dict]:
    """Census rows for one port, imports from Mexico. The key never appears in errors."""
    key = trade.CENSUS_KEY
    params = {"get": "PORT_NAME,GEN_VAL_MO,AIR_VAL_MO,VES_VAL_MO", "CTY_CODE": MEXICO, "PORT": port,
              "time": f"from {FIRST_YEAR}-01", "key": key}
    try:
        r = session.get(CENSUS_PORTS, params=params, timeout=180)
        if r.status_code == 204:
            return []
        if "invalid_key" in r.url or "missing_key" in r.url:
            raise RuntimeError("Census rejected CENSUS_KEY")
        r.raise_for_status()
        rows = r.json()
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(("Census port " + port + ": " + str(e)).replace(key, "***")[:300]) from None
    head = rows[0]
    return [dict(zip(head, x)) for x in rows[1:]]


def _census(session) -> dict:
    """{port: {month: [total, land]}} in US$."""
    if not trade.CENSUS_KEY:
        raise RuntimeError("CENSUS_KEY not set")
    out: dict = {}
    for code, _, _ in PORTS:
        for r in _census_port(session, code):
            tot = trade._f(r.get("GEN_VAL_MO")) or 0.0
            land = tot - (trade._f(r.get("AIR_VAL_MO")) or 0.0) - (trade._f(r.get("VES_VAL_MO")) or 0.0)
            cell = out.setdefault(code, {}).setdefault(r["time"][:7], [0.0, 0.0])
            cell[0] += tot
            cell[1] += land
    if not out.get("2304"):
        raise RuntimeError("Census returned no value for Laredo")
    return out


def _transborder_status(session) -> str:
    """Does bts.gov let this network read the TransBorder raw-data page? (value by truck and by rail)."""
    try:
        r = session.get(TRANSBORDER_PAGE, timeout=60)
        return f"HTTP {r.status_code}" + (" (has .zip links)" if ".zip" in r.text else "")
    except Exception as e:  # noqa: BLE001
        return "error: " + str(e)[:120]


def fetch_border(session) -> dict:
    raw = {"bts": _bts(session), "transborder": _transborder_status(session)}
    if TOKEN_NOTE:
        raw["bts_note"] = TOKEN_NOTE[-1]
    try:
        raw["census"] = _census(session)
    except Exception as e:  # noqa: BLE001  - counts still publish without values
        raw["census"], raw["census_error"] = {}, str(e)[:300]
    return raw


def build_border(raw: dict, fetched_at: str) -> dict:
    months = sorted({m for p in raw["bts"].values() for m in p} | {m for p in raw["census"].values() for m in p})
    ports = []
    for code, name, state in PORTS:
        b, c = raw["bts"].get(code, {}), raw["census"].get(code, {})
        ports.append({
            "code": code, "name": name, "state": state, "rail": code in RAIL,
            "trucks": [b.get(m, [None, None])[0] for m in months],
            "trains": [b.get(m, [None, None])[1] for m in months],
            "value": [round(c[m][1]) if m in c else None for m in months],  # land value, US$
        })
    last = lambda key: max((m for m, i in zip(months, range(len(months)))  # noqa: E731
                            if any(p[key][i] is not None for p in ports)), default=None)
    return {
        "updated": fetched_at, "months": months, "ports": ports,
        "last": {"counts": last("trucks"), "value": last("value")},
        "value_kind": "land",  # truck + rail (+ pipeline): Census does not split land modes
        "transborder": raw.get("transborder"), "census_error": raw.get("census_error"),
        "bts_note": raw.get("bts_note"),
    }
