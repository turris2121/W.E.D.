"""Per-country time-series bundles for the "One country over time" mode of the Connections explorer.

Collects the long monthly and quarterly series the dashboard already downloads (no new sources) into one small
file per country: site/data/ts/<ISO3>.json, plus site/data/ts/index.json listing what each country has.
Values are kept as published; the browser computes changes. Kinds:
  growth a rate that is already a change over a year (inflation, GDP growth): used as it is, never differenced again
  rate   a percentage level that changes in points (interest rates, unemployment, credit gap)
  index  a price or index level that changes in percent (stocks, house prices, trade-weighted currency, oil)
  fxusd  local currency units per US dollar (a fall means the currency got stronger)
"""
from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data" / "raw", ROOT / "site" / "data"

META = {
    "infl": ("Inflation (consumer prices, y/y)", "%", "growth", "BIS"),
    "policy": ("Central bank rate", "%", "rate", "BIS"),
    "unemp": ("Unemployment rate", "%", "rate", "OECD / national"),
    "gdp": ("GDP growth (y/y)", "%", "growth", "OECD quarterly accounts"),
    "y10": ("10-year bond yield", "%", "rate", "OECD"),
    "y3m": ("3-month interest rate", "%", "rate", "OECD"),
    "credit_gap": ("Credit-to-GDP gap", "points", "rate", "BIS"),
    "partner": ("Trading partners' growth", "%", "growth", "OECD / W.E.D. model"),
    "fx_usd": ("Currency vs US$ (units per dollar)", "per US$", "fxusd", "BIS"),
    "neer": ("Currency, trade-weighted", "index", "index", "BIS"),
    "reer": ("Currency, real (inflation-adjusted)", "index", "index", "BIS"),
    "stocks": ("Stock market index", "index", "index", "OECD"),
    "house": ("Real house prices", "index", "index", "BIS / OECD"),
    "brent": ("Oil price (Brent, world)", "US$/barrel", "index", "World Bank"),
    "us10y": ("US 10-year yield (world)", "%", "rate", "OECD"),
    "us_policy": ("US Fed rate (world)", "%", "rate", "BIS"),
}
GLOBAL = ("brent", "us10y", "us_policy")


def _load(path: Path):
    try:
        d = json.loads(path.read_text())
        return d.get("data", d) if isinstance(d, dict) and "fetched_at" in d else d
    except Exception:  # noqa: BLE001
        return None


def build(out: Path = OUT) -> dict:
    countries = _load(OUT / "countries.json") or []
    iso2 = {c["iso3"]: c.get("iso2") for c in countries}
    names = {c["iso3"]: c["name"] for c in countries}
    S: dict[str, dict[str, dict]] = {}

    def put(iso, sid, period, v):
        if iso and v not in (None, "") and v == v:  # noqa: PLR0124 - NaN check; v may be a string
            S.setdefault(iso, {}).setdefault(sid, {})[period] = round(float(v), 4)

    # quarterly model panel (19 G20 economies)
    for f in sorted((OUT / "model").glob("*.csv")):
        if f.stem == "panel":
            continue
        for r in csv.DictReader(f.open()):
            q, iso = r["quarter"], r["country"]
            for sid, col in (("gdp", "gdp_growth_yoy"), ("policy", "policy_rate"), ("unemp", "unemployment_rate"), ("credit_gap", "credit_to_gdp_gap"),
                             ("partner", "partner_gdp_growth")):
                put(iso, sid, q, r.get(col))
    # monthly: inflation (BIS), currency (BIS), bonds (OECD), stocks (OECD)
    inv2 = {v: k for k, v in iso2.items() if v}
    infl = (_load(RAW / "inflation.json") or {}).get("bis", {})
    for a, s in infl.items():
        for k, v in s.items():
            put(inv2.get(a), "infl", k, v)
    ef = (_load(RAW / "elecfx.json") or {}).get("monthly", {})
    for key, sid in (("neer", "neer"), ("usd", "fx_usd")):
        for a, s in ef.get(key, {}).items():
            for k, v in s.items():
                put(inv2.get(a), sid, k, v)
    bonds = _load(OUT / "bonds.json") or {}
    for c in bonds.get("countries", []):
        if c.get("stale") or c["iso3"] == "EA20":
            continue
        for k, a, b in c.get("series", []):
            put(c["iso3"], "y10", k, a)
            put(c["iso3"], "y3m", k, b)
    st = (_load(RAW / "stocks.json") or {}).get("monthly", {})
    for a, s in st.items():
        if a != "EA20":
            for k, v in s.items():
                put(a, "stocks", k, v)
    fx = _load(OUT / "currencies.json") or {}
    for c in fx.get("currencies", []):
        if c.get("reer") and c["iso3"] != "EA":
            for k, v in c["reer"]["series"]:
                put(c["iso3"], "reer", k, v)
    ho = _load(OUT / "housing.json") or {}
    for c in ho.get("countries", []):
        for k, v in c.get("real_series") or []:
            put(c["iso3"], "house", k, v)
    # policy rate monthly from the Central banks history where the model has none
    cb = _load(OUT / "central_banks.json") or []
    for b in cb:
        hist = (b.get("history") or {}).get("rates") if isinstance(b.get("history"), dict) else None
        for iso in b.get("countries", []):
            if iso in S and "policy" in S[iso]:
                continue
            for k, v in hist or []:
                put(iso, "policy", k, v)
    # world drivers, added to every country
    glob = {}
    br = ((_load(RAW / "commodities.json") or {}).get("prices", {}).get("Crude oil, Brent") or {}).get("points", {})
    glob["brent"] = {k: v for k, v in br.items()}
    glob["us10y"] = dict(S.get("USA", {}).get("y10", {}))
    glob["us_policy"] = dict(S.get("USA", {}).get("policy", {}))
    # recession quarters from the model (for shading)
    rec = {}
    for c in (_load(OUT / "model.json") or {}).get("countries", []):
        r = (c.get("recession") or {}).get("recessions")
        if r:
            rec[c["iso3"]] = r
    (out / "ts").mkdir(parents=True, exist_ok=True)
    index = {}
    for iso, ser in S.items():
        own = {k: v for k, v in ser.items() if len(v) >= 24}
        if len(own) < 2:
            continue
        for g in GLOBAL:
            if g not in own and glob.get(g) and not (iso == "USA" and g != "brent"):
                own[g] = glob[g]
        series = {sid: sorted(v.items()) for sid, v in own.items()}
        meta = []
        for sid, pts in series.items():
            lab, unit, kind, src = META[sid]
            meta.append({"id": sid, "label": lab, "unit": unit, "kind": kind, "source": src, "freq": "Q" if "Q" in pts[0][0] else "M",
                         "first": pts[0][0], "last": pts[-1][0], "n": len(pts), "world": sid in GLOBAL})
        (out / "ts" / f"{iso}.json").write_text(json.dumps({"iso3": iso, "series": series, "recessions": rec.get(iso, [])}, separators=(",", ":")))
        index[iso] = {"name": names.get(iso, iso), "series": meta}
    (out / "ts" / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")))
    return {"countries": len(index), "files": len(index)}


if __name__ == "__main__":
    r = build()
    idx = json.loads((OUT / "ts" / "index.json").read_text())
    print(r)
    for iso in ("MEX", "USA", "DEU", "JPN", "BRA", "TUR", "KOR"):
        print(iso, [(m["id"], m["freq"], m["first"], m["last"]) for m in idx.get(iso, {}).get("series", [])])
