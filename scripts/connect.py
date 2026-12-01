"""Connect the dashboard: one table of per-country indicators taken from every tab's built output,
plus the cross-links between tabs. Feeds Country 360, the search, related links and the
Connections explorer (site/connect.js).

Reads only the built files in site/data/*.json (never the raw caches), so it does not depend on how
each source is fetched. A missing or malformed file just means fewer indicators. Run last in
fetch_all.py, or on its own: python scripts/connect.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data"

# id: (label, unit, tab, bundle, better, source, decimals, log scale in the explorer)
IND = {
    # Government
    "gdp_growth": ("GDP growth", "%", "countries", "government", "higher", "World Bank", 1, False),
    "inflation": ("Inflation", "%", "countries", "government", None, "World Bank", 1, False),
    "gdp_pc": ("GDP per person", "US$", "countries", "government", "higher", "World Bank", 0, True),
    "debt": ("Government debt", "% of GDP", "fiscal", "government", "lower", "IMF", 0, False),
    "balance": ("Budget balance", "% of GDP", "fiscal", "government", "higher", "IMF", 1, False),
    "int_rev": ("Interest bill", "% of revenue", "fiscal", "government", "lower", "IMF", 1, False),
    "y10": ("10-year bond yield", "%", "debt", "government", None, "OECD / national sources", 2, False),
    "term_spread": ("Term spread (10y − 3m)", "points", "debt", "government", None, "OECD", 2, False),
    "policy_rate": ("Central bank rate", "%", "banks", "government", None, "BIS", 2, False),
    "real_rate": ("Real central bank rate", "%", "banks", "government", None, "BIS", 2, False),
    "rate_chg_12m": ("Rate change, 12 months", "points", "banks", "government", None, "BIS", 2, False),
    "tax_total": ("Tax revenue", "% of GDP", "taxes", "government", None, "OECD / IMF", 1, False),
    "top_pit": ("Top income-tax rate", "%", "taxes", "government", None, "OECD / national", 1, False),
    "trade_balance": ("Trade balance (goods)", "% of GDP", "trade", "government", None, "UN Comtrade", 1, False),
    "exports_gdp": ("Goods exports", "% of GDP", "trade", "government", None, "UN Comtrade", 1, False),
    "fx_ytd": ("Currency vs US$, this year", "%", "currencies", "government", "higher", "ECB / BIS", 1, False),
    "fx_y1": ("Currency vs US$, 1 year", "%", "currencies", "government", "higher", "ECB / BIS", 1, False),
    "reer_gap": ("Currency real value vs 10-yr avg", "%", "currencies", "government", None, "BIS", 0, False),
    "npl": ("Bank bad loans", "% of loans", "banking", "government", "lower", "IMF FSI", 1, False),
    "bank_capital": ("Bank capital", "% of risk assets", "banking", "government", "higher", "IMF FSI", 1, False),
    # Industry
    "clean_share": ("Clean electricity", "% of power", "energy", "industry", "higher", "Ember", 0, False),
    "wind_solar": ("Wind + solar", "% of power", "energy", "industry", "higher", "Ember", 0, False),
    "coal_share": ("Coal power", "% of power", "energy", "industry", "lower", "Ember", 0, False),
    "carbon_int": ("Carbon intensity of power", "gCO₂/kWh", "energy", "industry", "lower", "Ember", 0, False),
    "construction_gw": ("Power plants under construction", "GW", "grid", "industry", None, "Global Energy Monitor", 1, True),
    "internet_users": ("Internet users", "% of people", "internet", "industry", "higher", "ITU", 0, False),
    "fixed_bb": ("Fixed broadband", "per 100 people", "internet", "industry", "higher", "ITU", 1, False),
    "manuf_gdp": ("Manufacturing", "% of GDP", "production", "industry", None, "World Bank", 1, False),
    "world_manuf": ("Share of world manufacturing", "%", "production", "industry", "higher", "World Bank / UN", 1, True),
    "stocks_y1": ("Stock market, 1 year", "%", "stocks", "industry", "higher", "OECD", 0, False),
    "stocks_y1_usd": ("Stock market, 1 year in US$", "%", "stocks", "industry", "higher", "OECD / BIS", 0, False),
    "stocks_from_peak": ("Stocks below their peak", "%", "stocks", "industry", "higher", "OECD", 0, False),
    "material_top": ("Largest world share in a key material", "%", "materials", "industry", None, "USGS / FAO", 0, False),
    "supply_dep": ("Highest import dependence on one supplier", "%", "supply", "industry", "lower", "UN Comtrade", 0, False),
    # Society
    "unemployment": ("Unemployment", "%", "labour", "society", "lower", "ILO", 1, False),
    "youth_unemp": ("Youth unemployment", "%", "labour", "society", "lower", "ILO", 1, False),
    "kcal": ("Food supply", "kcal per person/day", "food", "society", "higher", "FAO", 0, False),
    "cereal_dep": ("Cereal import dependency", "%", "food", "society", "lower", "FAO", 0, False),
    "life_exp": ("Life expectancy", "years", "health", "society", "higher", "WHO", 1, False),
    "health_spend": ("Health spending", "% of GDP", "health", "society", None, "WHO", 1, False),
    "oop_share": ("Paid out of pocket for health", "% of health spending", "health", "society", "lower", "WHO", 0, False),
    "house_yoy": ("Real house prices, 1 year", "%", "housing", "society", None, "BIS / OECD", 1, False),
    "house_5y": ("Real house prices, 5 years", "%", "housing", "society", None, "BIS / OECD", 0, False),
    "insurance": ("Insurance spending", "US$ per person", "costs", "society", None, "Swiss Re / OECD", 0, True),
    "distrust": ("Distrust of government", "%", "mood", "society", "lower", "Gallup / WVS", 0, False),
    "distrust_gap": ("Distrust vs what conditions predict", "points", "mood", "society", "lower", "W.E.D. model", 0, False),
    "corruption": ("Control of corruption", "score −2.5…2.5", "mood", "society", "higher", "World Bank WGI", 2, False),
    "school_years": ("Expected years of school", "years", "education", "society", "higher", "World Bank HCI", 1, False),
    "learning_poverty": ("Learning poverty", "% of 10-year-olds", "education", "society", "lower", "World Bank / UNESCO", 0, False),
    "happiness": ("Life evaluation", "0–10", "happiness", "society", "higher", "World Happiness Report", 2, False),
    "suicide": ("Suicide rate", "per 100,000", "unhappiness", "society", "lower", "WHO", 1, False),
    "homicide": ("Homicide rate", "per 100,000", "unhappiness", "society", "lower", "UNODC", 1, True),
    # Econometric model
    "growth_fc": ("Growth forecast, next 4 quarters", "% annualised", "forecast", "model", "higher", "W.E.D. model", 1, False),
    "rec_prob": ("Recession probability, next year", "%", "recession", "model", "lower", "W.E.D. model", 0, False),
}
EURO_AREA = ["AUT", "BEL", "BGR", "HRV", "CYP", "EST", "FIN", "FRA", "DEU", "GRC", "IRL", "ITA", "LVA", "LTU", "LUX", "MLT",
             "NLD", "PRT", "SVK", "SVN", "ESP"]


def _load(name):
    try:
        return json.loads((OUT / f"{name}.json").read_text())
    except Exception:  # noqa: BLE001
        return None


def _v(x):
    """value/year from {value, year} dicts, [year, value] lists or plain numbers"""
    if isinstance(x, dict):
        return x.get("value"), x.get("year") or x.get("period")
    if isinstance(x, (list, tuple)) and len(x) == 2:
        return x[1], x[0]
    return x, None


def build_indicators() -> dict:
    vals: dict[str, dict] = {}
    links: dict[str, dict] = {}
    log = []

    def add(iid, iso, v, year=None):
        if iso and v is not None and isinstance(v, (int, float)) and v == v:
            vals.setdefault(iso, {})[iid] = [round(float(v), 4), str(year)[:7] if year else None]

    def link(iso, tab, sub=None):
        if iso:
            links.setdefault(iso, {})[tab] = sub if sub is not None else iso

    def safe(name, fn):
        d = _load(name)
        if d is None:
            log.append(f"{name}: missing")
            return
        try:
            fn(d)
        except Exception as e:  # noqa: BLE001
            log.append(f"{name}: {type(e).__name__} {e}")

    def countries(d):
        for c in d:
            e, iso = c.get("economy") or {}, c["iso3"]
            add("gdp_growth", iso, e.get("gdp_growth"), e.get("gdp_growth_year"))
            add("inflation", iso, e.get("inflation"), e.get("inflation_year"))
            add("gdp_pc", iso, e.get("gdp_per_capita"), e.get("gdp_per_capita_year"))
            link(iso, "elections", "")

    def fiscal(d):
        for c in d["countries"]:
            iso, y = c["iso3"], c.get("year")
            add("debt", iso, c.get("debt"), y)
            add("balance", iso, c.get("balance"), y)
            if c.get("interest") is not None and c.get("revenue"):
                add("int_rev", iso, 100 * c["interest"] / c["revenue"], y)
            link(iso, "fiscal")

    def debt(d):
        for c in d["countries"]:
            iso = c["iso3"]
            if c.get("y10"):
                v, y = _v(c["y10"][-1] if isinstance(c["y10"][0], list) else c["y10"])
                add("y10", iso, v, y)
            add("term_spread", iso, c.get("term_spread"))
            link(iso, "debt")

    def banks(d):
        for b in d:
            for iso in b.get("countries") or []:
                add("policy_rate", iso, b.get("rate"), b.get("rate_period"))
                add("real_rate", iso, b.get("real_rate"), b.get("cpi_period"))
                add("rate_chg_12m", iso, b.get("rate_change_12m"), b.get("rate_period"))
                link(iso, "banks", b["area"])

    def taxes(d):
        for c in d["countries"]:
            add("tax_total", c["iso3"], c.get("total"), c.get("year"))
            add("top_pit", c["iso3"], *_v(c.get("top_pit")))
            link(c["iso3"], "taxes")

    def trade(d):
        for c in d["economies"]:
            if c.get("gdp_usd"):
                add("trade_balance", c["iso3"], 100 * c["balance"] / c["gdp_usd"], c.get("year"))
                add("exports_gdp", c["iso3"], 100 * c["exports"] / c["gdp_usd"], c.get("year"))
            link(c["iso3"], "trade")

    def currencies(d):
        for c in d["currencies"]:
            isos = EURO_AREA if c["code"] == "EUR" else [c["iso3"]]
            for iso in isos:
                add("fx_ytd", iso, c.get("ytd"), c.get("date"))
                add("fx_y1", iso, c.get("y1"), c.get("date"))
                if c.get("reer"):
                    add("reer_gap", iso, c["reer"].get("vs_10y_avg"), c["reer"].get("month"))
                link(iso, "currencies", c["code"])

    def banking(d):
        for c in d:
            f = c.get("fsi_latest") or {}
            add("npl", c["iso3"], *_v(f.get("npl")))
            add("bank_capital", c["iso3"], *_v(f.get("capital_rwa")))
            link(c["iso3"], "banking")

    def power(d):
        for c in d["countries"]:
            iso, y = c["iso3"], c.get("el_year")
            add("clean_share", iso, c.get("clean_share"), y)
            add("wind_solar", iso, c.get("wind_solar_share"), y)
            add("coal_share", iso, c.get("coal_share"), y)
            add("carbon_int", iso, c.get("intensity"), y)
            link(iso, "energy")

    def grid(d):
        for c in d["countries"]:
            add("construction_gw", c["iso3"], c.get("construction_gw"), d.get("checked"))
            link(c["iso3"], "grid")

    def internet(d):
        for c in d["countries"]:
            add("internet_users", c["iso3"], *_v(c.get("users")))
            add("fixed_bb", c["iso3"], *_v(c.get("fixed_bb")))
            link(c["iso3"], "internet")

    def production(d):
        for c in d["countries"]:
            add("manuf_gdp", c["iso3"], *_v((c.get("sectors") or {}).get("manuf")))
            add("world_manuf", c["iso3"], *_v(c.get("world_manuf_share")))
            link(c["iso3"], "production")

    def stocks(d):
        areas = {c["area"]: c for c in d["countries"]}
        for area, c in areas.items():
            isos = [area] if area != "EA20" else [i for i in EURO_AREA if i not in areas]
            for iso in isos:
                add("stocks_y1", iso, c.get("y1"), c.get("month"))
                add("stocks_y1_usd", iso, c.get("y1_usd"), c.get("month"))
                add("stocks_from_peak", iso, c.get("from_peak"), c.get("month"))
                link(iso, "stocks", area)

    def materials(d):
        for iso, items in d.get("by_country", {}).items():
            if items:
                top = max(items, key=lambda x: x.get("share") or 0)
                add("material_top", iso, top.get("share"), top.get("year"))
                vals[iso]["material_top"].append(top.get("item"))
                link(iso, "materials")

    def supply(d):
        for c in d["dependence"]:
            m = c.get("max_dependence") or {}
            add("supply_dep", c["iso3"], min(100.0, m.get("top_share") or 0) if m else None, c.get("year"))
            if m and c["iso3"] in vals and "supply_dep" in vals[c["iso3"]]:
                vals[c["iso3"]]["supply_dep"].append(f"{m.get('good')} from {m.get('top')}")
            link(c["iso3"], "supply")

    def labour(d):
        for c in d["countries"]:
            add("unemployment", c["iso3"], c.get("harmonised"), c.get("harmonised_year"))
            add("youth_unemp", c["iso3"], c.get("youth"), c.get("harmonised_year"))
            link(c["iso3"], "labour")

    def food(d):
        for c in d["countries"]:
            add("kcal", c["iso3"], c.get("kcal"), d.get("year"))
            add("cereal_dep", c["iso3"], c.get("cereal_dependency"), d.get("year"))
            link(c["iso3"], "food")

    def health(d):
        for c in d["countries"]:
            for iid, k in (("life_exp", "life_exp"), ("health_spend", "spend_gdp"), ("oop_share", "oop_share")):
                v = c.get(k)
                add(iid, c["iso3"], *(_v(v) if isinstance(v, dict) else (v, None)))
            link(c["iso3"], "health")

    def housing(d):
        for c in d["countries"]:
            add("house_yoy", c["iso3"], c.get("real_yoy"), c.get("last_q"))
            add("house_5y", c["iso3"], c.get("real_5y"), c.get("last_q"))
            link(c["iso3"], "housing")

    def society(d):
        for c in d["countries"]:
            iso, m, h, u, e = c["iso3"], c.get("mood") or {}, c.get("happiness") or {}, c.get("unhappiness") or {}, c.get("education") or {}
            add("insurance", iso, *_v((c.get("costs") or {}).get("ins_density_total")))
            add("distrust", iso, m.get("distrust"), m.get("distrust_year"))
            add("distrust_gap", iso, m.get("gap"), m.get("distrust_year"))
            add("corruption", iso, *_v(m.get("corruption")))
            add("school_years", iso, *_v(e.get("expected_years")))
            add("learning_poverty", iso, *_v(e.get("learning_poverty")))
            add("happiness", iso, *_v(h.get("ladder")))
            add("suicide", iso, *_v(u.get("suicide")))
            add("homicide", iso, *_v(u.get("homicide")))
            for t in ("costs", "mood", "education", "happiness", "unhappiness"):
                link(iso, t)

    def model(d):
        for c in d["countries"]:
            iso = c["iso3"]
            if iso == "EA":
                continue
            g = ((c.get("forecast") or {}).get("g") or {})
            if g.get("mean"):
                add("growth_fc", iso, sum(g["mean"][:4]) / len(g["mean"][:4]), (g.get("quarters") or [None])[0])
            r = c.get("recession") or {}
            if r.get("prob") is not None:
                add("rec_prob", iso, 100 * r["prob"], r.get("q"))
            for t in ("forecast", "recession", "scenario"):
                link(iso, t)

    def earnings(d):
        for c in d["companies"]:
            pass  # company-level, used by search only (site reads earnings.json directly)
        link("USA", "earnings", "")

    for name, fn in (("countries", countries), ("fiscal", fiscal), ("debt", debt), ("central_banks", banks), ("taxes", taxes),
                     ("trade", trade), ("currencies", currencies), ("banking", banking), ("power", power), ("grid", grid),
                     ("internet", internet), ("production", production), ("stocks", stocks), ("materials", materials),
                     ("supply", supply), ("labour", labour), ("food", food), ("health", health), ("housing", housing),
                     ("society", society), ("model", model), ("earnings", earnings)):
        safe(name, fn)

    inds = [{"id": k, "label": v[0], "unit": v[1], "tab": v[2], "bundle": v[3], "better": v[4], "source": v[5],
             "decimals": v[6], "log": v[7], "n": sum(1 for x in vals.values() if k in x)} for k, v in IND.items()]
    inds = [i for i in inds if i["n"]]
    return {"indicators": inds, "values": vals, "links": links, "euro_area": EURO_AREA, "log": log}


def build(out: Path = OUT) -> dict:
    ind = build_indicators()
    (out / "indicators.json").write_text(json.dumps(ind, ensure_ascii=False, separators=(",", ":")))
    return ind


if __name__ == "__main__":
    res = build()
    print(f"{len(res['indicators'])} indicators, {len(res['values'])} countries, problems: {res['log'] or 'none'}")
    for i in res["indicators"]:
        print(f"  {i['id']:18s} n={i['n']:3d}  {i['label']}")
    for iso in sys.argv[1:] or ["MEX", "JPN", "DEU"]:
        print(iso, json.dumps(res["values"].get(iso), ensure_ascii=False)[:900])
        print("   links:", res["links"].get(iso))
