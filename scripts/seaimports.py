"""US imports from Mexico that arrive by ship: monthly value and weight, by HS chapter.

Source: US Census Bureau, International Trade API (key CENSUS_KEY, the same one the Trade tab uses).
Output: site/data/ussea.json. No tab here uses it: the boats page of the IE.T. repository reads it
(https://turris2121.github.io/IE.T./barcos.html), so that the key stays only in this repository.

Value is customs value in US$ of general imports; weight is shipping weight (Census gives kg, stored as tonnes).
Country of origin is Mexico, whatever port the ship left from. Months come out about five weeks later and are revised.
"""
from __future__ import annotations

import datetime as dt

import trade  # scripts/trade.py: the Census call, which keeps the key out of error messages

MEXICO = "2010"  # Census country code
FIRST_YEARS = 2  # full calendar years before the current one
TOLERANCE = 0.005


def _number(v) -> float:
    return trade._f(v) or 0.0


def fetch_ussea(session) -> dict:
    if not trade.CENSUS_KEY:
        raise RuntimeError("CENSUS_KEY not set")
    ask = {"CTY_CODE": MEXICO, "time": f"from {dt.date.today().year - FIRST_YEARS}-01"}
    total, products, names = {}, {}, {}
    for r in trade._census(session, {"get": "CTY_NAME,VES_VAL_MO,VES_WGT_MO", **ask}):
        if "MEXICO" not in (r.get("CTY_NAME") or "").upper():
            raise RuntimeError(f"Census country {MEXICO} is not Mexico")
        total[r["time"][:7]] = [_number(r["VES_VAL_MO"]), _number(r["VES_WGT_MO"])]
    for r in trade._census(session, {"get": "I_COMMODITY,I_COMMODITY_SDESC,VES_VAL_MO,VES_WGT_MO", "COMM_LVL": "HS2", **ask}):
        code, month = r["I_COMMODITY"], r["time"][:7]
        names[code] = (r.get("I_COMMODITY_SDESC") or "").strip()
        cell = products.setdefault(code, {}).setdefault(month, [0.0, 0.0])
        cell[0] += _number(r["VES_VAL_MO"])
        cell[1] += _number(r["VES_WGT_MO"])
    if not total or not products:
        raise RuntimeError("Census returned no sea imports from Mexico")
    for month, (value, weight) in total.items():
        for i, whole in enumerate((value, weight)):
            parts = sum(p[month][i] for p in products.values() if month in p)
            if abs(parts - whole) > TOLERANCE * whole:
                raise RuntimeError(f"Census {month}: the products do not add up to the total ({parts:.0f} vs {whole:.0f})")
    return {"total": total, "products": products, "names": names}


def build_ussea(raw: dict, fetched_at: str) -> dict:
    """Whole US$ and whole tonnes, one value per month in the order of "months"."""
    months = sorted(raw["total"])
    both = lambda by: {"usd": [round(by.get(m, [0, 0])[0]) for m in months], "t": [round(by.get(m, [0, 0])[1] / 1000) for m in months]}
    return {"source": "US Census Bureau, International Trade API (general imports, vessel)", "origin": "MEX", "fetched_at": fetched_at,
            "months": months, "total": both(raw["total"]),
            "products": {c: {"name": raw["names"].get(c, ""), **both(p)} for c, p in sorted(raw["products"].items()) if any(v[0] for v in p.values())}}
