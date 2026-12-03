"""Connect the dashboard: one table of per-country indicators taken from every tab's built output,
plus the cross-links between tabs. Feeds Country 360, the search, related links and the
Connections explorer (site/connect.js).

Reads only the built files in site/data/*.json (never the raw caches), so it does not depend on how
each source is fetched. A missing or malformed file just means fewer indicators. Run last in
fetch_all.py, or on its own: python scripts/connect.py
"""
from __future__ import annotations

import json
import math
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
    "y10": ("10-year bond yield", "%", "bonds", "government", None, "OECD", 2, False),
    "term_spread": ("Yield curve slope (10y − 3m)", "points", "bonds", "government", None, "OECD", 2, False),
    "infl_m": ("Inflation, latest month", "%", "inflation", "government", None, "BIS", 1, False),
    "infl_core": ("Core inflation (excl. food and energy)", "%", "inflation", "government", None, "OECD", 1, False),
    "infl_trend": ("Inflation trend, last 3 months", "points", "inflation", "government", None, "BIS", 1, False),
    "infl_gap": ("Inflation vs central-bank target", "points", "inflation", "government", None, "BIS / central banks", 1, False),
    "infl_fc": ("Inflation forecast, next year", "%", "inflation", "government", None, "IMF", 1, False),
    "infl_cum5": ("Price rise over 5 years", "%", "inflation", "government", None, "World Bank", 0, True),
    "real_y10": ("Real 10-year bond yield", "%", "bonds", "government", None, "OECD / BIS", 2, False),
    "spread_us": ("10-year yield vs US Treasuries", "points", "bonds", "government", None, "OECD", 2, False),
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
    "pp_mean_day": ("Average income or spending", "US$ per person a day (PPP)", "purchasing", "society", "higher", "World Bank PIP", 1, True),
    "pp_q1_day": ("Poorest 20%: income or spending", "US$ per person a day (PPP)", "purchasing", "society", "higher", "World Bank PIP", 1, True),
    "palma": ("Richest 10% vs poorest 40%", "ratio", "purchasing", "society", "lower", "World Bank PIP", 2, False),
    "kept_avg": ("Average worker's take-home share", "% of gross pay", "purchasing", "society", None, "OECD Taxing Wages", 1, False),
    "gini_cut": ("Inequality removed by taxes & transfers", "%", "purchasing", "society", "higher", "OECD IDD", 0, False),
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
    "fx_after_vote": ("Currency 3 months after the last election", "%", "elecfx", "model", None, "BIS / W.E.D. model", 1, False),
    "gov_score": ("Government's left-right score", "0 = far left, 10 = far right", "elecfx", "model", None, "Wikidata / ParlGov", 1, False),
    "gov_right": ("Government's side", "left / right", "elecfx", "model", None, "Wikidata / ParlGov", 0, False),
    "streak_now": ("Years the current side has governed", "years", "elecfx", "model", None, "Wikidata", 1, False),
    "swings_30y": ("Left-right swings since 1994", "swings", "elecfx", "model", None, "Wikidata / ParlGov", 0, False),
    "swing_last": ("Last election swung to the other side", "yes / no", "elecfx", "model", None, "Wikidata / ParlGov", 0, False),
    "gov_family": ("Governing party family", "family", "elecfx", "model", None, "Wikidata / ParlGov", 0, False),
    "gov_populist": ("Populist government", "yes / no", "elecfx", "model", None, "Wikidata", 0, False),
    "fx_after_swing": ("Currency 3 months after swings (average)", "%", "elecfx", "model", None, "BIS / W.E.D. model", 1, False),
    "growth_fc": ("Growth forecast, next 4 quarters", "% annualised", "forecast", "model", "higher", "W.E.D. model", 1, False),
    "rec_prob": ("Recession probability, next year", "%", "recession", "model", "lower", "W.E.D. model", 0, False),
}
# Categorical indicators (0/1 codes) and their labels; everything else is numeric
FAMILIES = ["Social democratic", "Conservative", "Christian democratic", "Liberal", "Nationalist-populist right", "Populist or radical left",
            "Green", "Centrist or big tent"]  # same order as scripts/elecfx.py
CATEGORIES = {"gov_right": {"0": "Left side", "1": "Right side"}, "swing_last": {"0": "Same side stayed", "1": "Swung"},
              "gov_family": {str(i): f for i, f in enumerate(FAMILIES)}, "gov_populist": {"0": "Not populist", "1": "Populist (left or right)"}}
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
        if iso and v is not None and isinstance(v, (int, float)) and not math.isnan(v):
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

    def purchasing(d):
        for c in d["countries"]:
            iso = c["iso3"]
            add("pp_mean_day", iso, c.get("mean_day"), c.get("year"))
            add("pp_q1_day", iso, (c.get("q_day") or [None])[0], c.get("year"))
            add("palma", iso, c.get("palma"), c.get("year"))
            add("kept_avg", iso, ((c.get("tax") or {}).get("average") or {}).get("kept"), (c.get("tax") or {}).get("year"))
            add("gini_cut", iso, (c.get("redistribution") or {}).get("gini_cut"), (c.get("redistribution") or {}).get("year"))
            link(iso, "purchasing")

    def elecfx_(d):
        last = {}
        for e in d.get("events", []):
            if not e.get("excluded") and (e.get("path") or {}).get("3") is not None:
                last[e["iso3"]] = e
        for iso, e in last.items():
            add("fx_after_vote", iso, e["path"]["3"], e["date"])
        import datetime as _dt
        today = _dt.date.today().isoformat()
        ev_by = {}
        for e in d.get("events", []):
            ev_by.setdefault(e["iso3"], []).append(e)
        for iso, t in d.get("timelines", {}).items():
            link(iso, "elecfx")
            terms = [x for x in t.get("terms", []) if x.get("start")]
            if not terms:
                continue
            cur = terms[-1]
            add("gov_score", iso, cur.get("score"), cur["start"][:4])
            fam = cur.get("family")
            if fam in FAMILIES:
                add("gov_family", iso, FAMILIES.index(fam), cur["start"][:4])
                vals[iso]["gov_family"].append(cur.get("party"))
                add("gov_populist", iso, 1 if fam in ("Nationalist-populist right", "Populist or radical left") else 0, cur["start"][:4])
                vals[iso]["gov_populist"].append(cur.get("party"))
            side = next((x["side"] for x in reversed(terms) if x.get("side") is not None), None)  # own coding; caretakers skipped
            if cur.get("side") in ("left", "right"):
                add("gov_right", iso, 1 if cur["side"] == "right" else 0, cur["start"][:4])
            if side:  # run of the current side (centre/unscored caretakers in between do not break it)
                start = today
                for x in sorted(terms, key=lambda x: x["start"], reverse=True):
                    if x.get("side") == side:
                        start = x["start"]
                    elif x.get("side") is None:
                        continue
                    else:
                        break
                add("streak_now", iso, (_dt.date.fromisoformat(today) - _dt.date.fromisoformat(start)).days / 365.25, start[:4])
            es = sorted(ev_by.get(iso, []), key=lambda e: e["date"])
            if es:
                add("swings_30y", iso, sum(1 for e in es if e.get("swing")), es[-1]["date"][:4])
                add("swing_last", iso, 1 if es[-1].get("swing") else 0, es[-1]["date"][:7])
                mv = [e["path"]["3"] for e in es if e.get("swing") and not e.get("excluded") and (e.get("path") or {}).get("3") is not None]
                if len(mv) >= 2:
                    add("fx_after_swing", iso, sum(mv) / len(mv), max(e["date"] for e in es if e.get("swing"))[:4])

    def inflation_(d):
        import datetime as _dt
        nxt = str(_dt.date.today().year + 1)
        for c in d.get("countries", []):
            iso = c["iso3"]
            if iso == "EA":
                continue
            add("infl_m", iso, c.get("value"), c.get("month"))
            add("infl_core", iso, ((c.get("parts") or {}).get("core") or {}).get("value"), ((c.get("parts") or {}).get("core") or {}).get("month"))
            add("infl_trend", iso, c.get("trend"), c.get("month"))
            add("infl_gap", iso, c.get("gap"), c.get("month"))
            link(iso, "inflation")
        for c in d.get("annual", []):
            add("infl_cum5", c["iso3"], c.get("cum5"), c.get("year"))
            add("infl_fc", c["iso3"], (c.get("imf") or {}).get(nxt), nxt)
            link(c["iso3"], "inflation")

    def bonds_(d):
        for c in d.get("countries", []):
            if c.get("stale") or c["iso3"] == "EA20":
                continue
            iso = c["iso3"]
            add("y10", iso, c.get("y10"), c.get("month"))
            add("term_spread", iso, c.get("term"), c.get("month"))
            add("real_y10", iso, c.get("real10"), c.get("month"))
            add("spread_us", iso, c.get("spread_us"), c.get("month"))
            link(iso, "bonds")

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
                     ("society", society), ("purchasing", purchasing), ("elecfx", elecfx_), ("bonds", bonds_), ("inflation", inflation_), ("model", model), ("earnings", earnings)):
        safe(name, fn)

    inds = [{"id": k, "label": v[0], "unit": v[1], "tab": v[2], "bundle": v[3], "better": v[4], "source": v[5],
             "decimals": v[6], "log": v[7], "n": sum(1 for x in vals.values() if k in x),
             **({"kind": "cat", "cats": CATEGORIES[k]} if k in CATEGORIES else {"kind": "num"})} for k, v in IND.items()]
    inds = [i for i in inds if i["n"]]
    return {"indicators": inds, "values": vals, "links": links, "euro_area": EURO_AREA, "log": log}


def build(out: Path = OUT) -> dict:
    ind = build_indicators()
    (out / "indicators.json").write_text(json.dumps(ind, ensure_ascii=False, separators=(",", ":")))
    return ind


# ---------------------------------------------------------------------------------------------
# Signals: rule-based insights that combine several tabs. Thresholds in one place, easy to tune.
# ---------------------------------------------------------------------------------------------
TH = {
    "commodity_move": 10,      # % in a month
    "divergence_commodity": 20, "divergence_fx": 5,   # % over a year, opposite directions
    "fx_stress": -10,          # currency % vs US$ this year
    "stock_correction": -10,   # % below peak
    "stock_month": -5,         # % in a month
    "fear_greed": 25,          # crypto Fear & Greed below this = fear
    "recession": 30,           # % probability
    "cheap_fx": -15, "strong_stocks": 15,
    "interest_revenue": 10,    # % of revenue spent on interest
    "chokepoint": -30, "gscpi": 1.0,
    "election_days": 183, "distrust_gap": 10,
}
# Commodity → exporters' currencies (same map as site/connect.js) and → Key materials label (producers)
COMMODITY_FX = {
    "Crude oil, Brent": ["NOK", "CAD", "SAR", "COP"], "Crude oil, WTI": ["CAD", "NOK"], "Crude oil, Dubai": ["SAR", "NOK"],
    "Natural gas, Europe": ["NOK"], "Liquefied natural gas, Japan": ["AUD"], "Coal, Australian": ["AUD", "IDR"], "Coal, South African": ["ZAR"],
    "Copper": ["CLP", "PEN"], "Iron ore, cfr spot": ["AUD", "BRL"], "Nickel": ["IDR"], "Tin": ["IDR"], "Gold": ["ZAR", "AUD"], "Silver": ["MXN", "PEN"],
    "Platinum": ["ZAR"], "Soybeans": ["BRL", "ARS"], "Soybean oil": ["ARS", "BRL"], "Soybean meal": ["ARS", "BRL"], "Maize": ["BRL", "ARS"],
    "Wheat, US HRW": ["AUD", "CAD", "RUB"], "Rice, Thai 5%": ["THB"], "Rice, Viet Namese 5%": ["VND"], "Coffee, Arabica": ["BRL", "COP"],
    "Coffee, Robusta": ["VND", "BRL"], "Palm oil": ["MYR", "IDR"], "Rubber, RSS3": ["THB", "MYR"], "Rubber, TSR20": ["THB", "IDR"], "Sugar, world": ["BRL", "THB"],
}
COMMODITY_MAT = {"Copper": "Copper", "Aluminum": "Aluminium", "Iron ore, cfr spot": "Iron ore", "Nickel": "Nickel", "Tin": "Tin", "Gold": "Gold",
                 "Silver": "Silver", "Platinum": "Platinum", "Phosphate rock": "Phosphate rock", "Potassium chloride": "Potash",
                 "Coffee, Arabica": "Coffee", "Coffee, Robusta": "Coffee", "Cocoa": "Cocoa", "Tea, avg 3 auctions": "Tea", "Palm oil": "Palm oil",
                 "Soybeans": "Soybeans", "Maize": "Maize", "Wheat, US HRW": "Wheat", "Wheat, US SRW": "Wheat", "Rice, Thai 5%": "Rice",
                 "Rice, Viet Namese 5%": "Rice", "Sugar, world": "Sugar cane", "Rubber, RSS3": "Natural rubber", "Rubber, TSR20": "Natural rubber"}
OIL_IMPORTERS = ["IND", "JPN", "KOR", "CHN", "DEU"]
# Short "who feels it" notes for commodities without a producer table in Key materials
COMMODITY_NOTE = {"Natural gas": "Raises heating and power bills where gas sets electricity prices; exporters such as the US, Qatar, Norway and Australia gain",
                  "Coal": "Matters most for coal-heavy power systems (China, India, Indonesia, South Africa) and exporters (Australia, Indonesia)",
                  "Liquefied natural gas": "Asian importers (Japan, Korea, China) pay more for power and heating"}
DAILY_TO_MONTHLY = {"Brent crude oil": "Crude oil, Brent", "WTI crude oil": "Crude oil, WTI", "US natural gas (Henry Hub)": "Natural gas, US"}


def _pct(v, d=1, sign=True):
    return "—" if v is None else (f"{v:+.{d}f}%" if sign else f"{v:.{d}f}%")


def build_signals(ind: dict) -> list[dict]:
    V, names = ind["values"], {}
    C = _load("countries") or []
    for c in C:
        names[c["iso3"]] = c["name"]
    nm = lambda iso: names.get(iso, iso)
    val = lambda iso, k: (V.get(iso, {}).get(k) or [None])[0]
    fx = {c["code"]: c for c in (_load("currencies") or {}).get("currencies", [])}
    fx_iso = {c["code"]: (c["iso3"] if c["iso3"] != "EA" else "DEU") for c in fx.values()}
    cmd = _load("commodities") or {}
    items = {i["name"]: i for g in cmd.get("groups", []) for i in g["items"]}
    mat = {i["label"]: i for i in (_load("materials") or {}).get("items", [])}
    out: list[dict] = []

    def sig(sid, sev, title, body, evidence, tags, size):
        out.append({"id": sid, "severity": sev, "title": title, "body": body, "evidence": evidence, "tags": sorted(set(tags)), "size": round(abs(size or 0), 1)})

    def fx_ev(code, key="m1", label=None):
        c = fx.get(code)
        if not c or c.get(key) is None:
            return None
        return {"label": f"{c['code']} vs US$ {label or {'m1': '1 month', 'y1': '1 year', 'ytd': 'this year'}[key]}", "value": _pct(c[key]), "tab": "currencies", "sub": code}

    # 1. Commodity shock (daily series first, then monthly averages); one signal per commodity family
    seen = set()
    moves = [(d["m1"], DAILY_TO_MONTHLY.get(d["name"], d["name"]), d["name"], d["value"], d["unit"], d["date"], True) for d in cmd.get("daily", []) if d.get("m1") is not None]
    moves += [(i["m1"], i["name"], i["name"], i["price"], i["unit"], i["month"], False) for i in items.values() if i.get("m1") is not None]
    for m1, key, label, price, unit, when, daily in sorted(moves, key=lambda x: -abs(x[0])):
        fam = key.split(",")[0]
        if abs(m1) < TH["commodity_move"] or fam in seen:
            continue
        seen.add(fam)
        up = m1 > 0
        ev = [{"label": f"{label}{' (daily)' if daily else ''}, 1 month", "value": f"{_pct(m1)} to {price:,.2f} {unit}", "tab": "commodities", "sub": key}]
        ev += [e for e in (fx_ev(c) for c in COMMODITY_FX.get(key, [])) if e]
        prod = mat.get(COMMODITY_MAT.get(key, ""))
        tags = [fx_iso[c] for c in COMMODITY_FX.get(key, []) if c in fx_iso]
        if fam == "Crude oil":
            who = f"{'Hurts' if up else 'Helps'} oil importers ({', '.join(nm(i) for i in OIL_IMPORTERS)}) and {'helps' if up else 'squeezes'} exporters"
            tags += OIL_IMPORTERS
        elif prod:
            top = prod["top"][:3]
            who = "Main producers: " + ", ".join(f"{t['name']} {t['share']:.0f}%" for t in top)
            tags += [t["iso3"] for t in top]
            ev.append({"label": f"Who produces {prod['label'].lower()}", "value": f"top 3 = {prod['top3_share']:.0f}% of the world", "tab": "materials", "sub": top[0]["iso3"]})
        else:
            who = next((v for k, v in COMMODITY_NOTE.items() if key.startswith(k)), "Importers and exporters feel it in their trade bills")
        cur = COMMODITY_FX.get(key)
        fxnote = ""
        if cur:
            mv = [(c, fx[c]["m1"]) for c in cur if c in fx and fx[c].get("m1") is not None]
            same = [c for c, v in mv if (v > 0) == up and abs(v) >= 1]
            fxnote = (f" Exporters' currencies {'followed' if len(same) * 2 >= len(mv) else 'mostly did not follow'}: "
                      + ", ".join(f"{c} {_pct(v)}" for c, v in mv) + ".") if mv else ""
            dol = (_load("currencies") or {}).get("dollar") or {}
            if mv and dol.get("m1") is not None and abs(dol["m1"]) >= 1:
                fxnote += (f" The dollar itself {'rose' if dol['m1'] > 0 else 'fell'} {abs(dol['m1']):.1f}% against all currencies that month, "
                           f"so part of these moves is the dollar, not {key.split(',')[0].lower()}.")
        sig(f"commodity:{fam}:{'up' if up else 'down'}", 3 if abs(m1) >= 25 else 2 if abs(m1) >= 15 else 1,
            f"{label} {'up' if up else 'down'} {abs(m1):.0f}% in a month",
            f"{who}.{fxnote}", ev, tags, m1)
        if len([o for o in out if o["id"].startswith("commodity:")]) >= 4:
            break

    # 2. Commodity vs exporter currency divergence over a year
    div = []
    for key, curs in COMMODITY_FX.items():
        i = items.get(key)
        if not i or i.get("y1") is None or abs(i["y1"]) < TH["divergence_commodity"]:
            continue
        for c in curs:
            f = fx.get(c)
            if f and f.get("y1") is not None and (f["y1"] <= -TH["divergence_fx"] if i["y1"] > 0 else f["y1"] >= TH["divergence_fx"]):
                div.append((abs(i["y1"] - f["y1"]), key, i, c, f))
    used = set()
    for gap, key, i, c, f in sorted(div, key=lambda x: -x[0]):
        if (key.split(",")[0], c) in used or len(used) >= 3:
            continue
        used.add((key.split(",")[0], c))
        sig(f"divergence:{key}:{c}", 1, f"{key} {_pct(i['y1'], 0)} in a year, yet the {c} {_pct(f['y1'], 0)}",
            f"Normally the currency of a big exporter rises with its commodity. When it does not, something else dominates: "
            f"interest rates, politics or capital flows. Worth a look at {nm(fx_iso.get(c, ''))}'s central bank and debt.",
            [{"label": f"{key}, 1 year", "value": _pct(i["y1"]), "tab": "commodities", "sub": key}, fx_ev(c, "y1")], [fx_iso.get(c, "")], gap)

    # 3. Currency stress with inflation
    cbs = {iso: b for b in (_load("central_banks") or []) for iso in b.get("countries", [])}
    for code, c in fx.items():
        if c.get("ytd") is None or c["ytd"] > TH["fx_stress"] or code == "EUR":
            continue
        iso = c["iso3"]
        b = cbs.get(iso)
        infl = b["cpi"] if b else val(iso, "inflation")
        target = b.get("target") if b else None
        hot = infl is not None and (infl > (target or 3) or (b and b.get("real_rate", 1) < 0))
        ev = [fx_ev(code, "ytd")]
        if infl is not None:
            ev.append({"label": "Inflation" + (f" (target {target}%)" if target else ""), "value": f"{infl:.1f}%", "tab": "banks" if b else "countries", "sub": b["area"] if b else ""})
        if c.get("reer"):
            ev.append({"label": "Real value vs 10-yr average", "value": _pct(c["reer"]["vs_10y_avg"], 0), "tab": "currencies", "sub": code})
        sig(f"fxstress:{code}", 2 if hot else 1, f"{c['country']}'s {code} down {abs(c['ytd']):.0f}% against the dollar this year",
            ("Imports (fuel, machinery, food) get dearer, which pushes inflation up; inflation is already "
             f"{'above target' if target else 'elevated'}." if hot else
             "A weaker currency makes imports dearer but exports cheaper; inflation is not yet the problem.")
            + (" In real terms the currency is still above its 10-year average, so part of the fall is a correction." if c.get("reer") and c["reer"]["vs_10y_avg"] > 5 else ""),
            [e for e in ev if e], [iso if iso != "EA" else "DEU"], c["ytd"])

    # 4. Market stress: correction in US indices + crypto fear
    st = {d["id"]: d for d in (_load("stocks") or {}).get("daily", [])}
    cr = _load("crypto") or {}
    fng = (cr.get("fng") or [[None, None, None]])[0]
    worst = min((d for d in st.values() if d["id"] != "VIXCLS" and d.get("from_peak") is not None), key=lambda d: d["from_peak"], default=None)
    vix = st.get("VIXCLS", {}).get("value")
    if worst and (worst["from_peak"] <= TH["stock_correction"] or (vix or 0) > 25 or (st.get("SP500", {}).get("m1") or 0) <= TH["stock_month"]):
        fear = fng[1] is not None and fng[1] < TH["fear_greed"]
        ev = [{"label": f"{d['name']} below its peak", "value": _pct(d["from_peak"]), "tab": "stocks", "sub": ""} for d in sorted(st.values(), key=lambda d: d.get("from_peak") or 0)[:3] if d["id"] != "VIXCLS"]
        if vix:
            ev.append({"label": "VIX (expected volatility)", "value": f"{vix:.1f}", "tab": "stocks", "sub": ""})
        if fng[1] is not None:
            ev.append({"label": "Crypto Fear & Greed", "value": f"{fng[1]} ({fng[2]})", "tab": "crypto", "sub": ""})
        sig("markets:stress", 2 if fear and worst["from_peak"] <= TH["stock_correction"] else 1,
            f"{worst['name']} {abs(worst['from_peak']):.0f}% below its peak" + (" and crypto in extreme fear" if fear and fng[1] < 20 else ""),
            ("A fall of 10% or more is called a correction. " if worst["from_peak"] <= TH["stock_correction"] else "")
            + (f"The VIX at {vix:.0f} is {'above' if vix > 25 else 'below'} the 25 line that usually marks stress. " if vix else "")
            + ("Crypto sentiment is in fear too, so investors are cutting risk across markets." if fear else ""), ev, ["USA"], worst["from_peak"])

    # 5. Recession cluster
    for iso, v in V.items():
        p = (v.get("rec_prob") or [None])[0]
        if p is None or p < TH["recession"]:
            continue
        why = []
        if (v.get("term_spread") or [1])[0] < 0:
            why.append(f"inverted yield curve ({v['term_spread'][0]:+.2f})")
        if (v.get("house_yoy") or [1])[0] < 0:
            why.append(f"real house prices {v['house_yoy'][0]:+.1f}%")
        if why:
            sig(f"recession:{iso}", 3 if p >= 50 else 2, f"Recession risk in {nm(iso)}: {p:.0f}%", "Several warning signs line up: " + ", ".join(why) + ".",
                [{"label": "Recession probability", "value": f"{p:.0f}%", "tab": "recession", "sub": iso}], [iso], p)

    # 6. Housing squeeze: real house prices falling while the policy rate went up
    sq = [(iso, v["house_yoy"][0], v["rate_chg_12m"][0]) for iso, v in V.items()
          if v.get("house_yoy") and v.get("rate_chg_12m") and v["house_yoy"][0] < 0 and v["rate_chg_12m"][0] > 0]
    if sq:
        sq.sort(key=lambda x: x[1])
        sig("housing:squeeze", 2 if sq[0][1] <= -5 else 1, f"House prices falling while rates rise in {len(sq)} countries",
            "Higher borrowing costs cut what buyers can pay. Biggest real falls: " + ", ".join(f"{nm(i)} {h:+.1f}% (rate +{r:.2f})" for i, h, r in sq[:5]) + ".",
            [{"label": f"{nm(i)} real house prices, 1 year", "value": _pct(h), "tab": "housing", "sub": i} for i, h, r in sq[:4]], [i for i, _, _ in sq], sq[0][1])

    # 7. Cheap currency, strong stock market
    for iso, v in V.items():
        g, s1 = (v.get("reer_gap") or [None])[0], (v.get("stocks_y1") or [None])[0]
        if g is not None and s1 is not None and g <= TH["cheap_fx"] and s1 >= TH["strong_stocks"] and iso not in ind.get("euro_area", []):
            su = (v.get("stocks_y1_usd") or [None])[0]
            code = ind["links"].get(iso, {}).get("currencies", "")
            sig(f"cheapfx:{iso}", 1, f"{nm(iso)}: cheap currency, strong stock market",
                f"The {code} is {abs(g):.0f}% below its 10-year average after inflation, and stocks are up {s1:.0f}% in a year"
                + (f" ({su:+.0f}% for a dollar investor)" if su is not None else "") + ". A cheap currency boosts exporters' profits in local money.",
                [{"label": "Currency real value vs 10-yr avg", "value": _pct(g, 0), "tab": "currencies", "sub": code},
                 {"label": "Stock market, 1 year", "value": _pct(s1, 0), "tab": "stocks", "sub": iso}], [iso], s1 - g)

    # 8. Fiscal strain: interest takes a big share of revenue and debt keeps rising
    fis = {c["iso3"]: c for c in (_load("fiscal") or {}).get("countries", [])}
    fs = [(iso, v["int_rev"][0]) for iso, v in V.items() if v.get("int_rev") and v["int_rev"][0] >= TH["interest_revenue"]
          and fis.get(iso, {}).get("debt") is not None and fis[iso]["debt"] > (fis[iso].get("debt_prev") or 1e9)]
    if fs:
        fs.sort(key=lambda x: -x[1])
        sig("fiscal:strain", 2 if fs[0][1] >= 20 else 1, f"Interest eats over {TH['interest_revenue']}% of revenue in {len(fs)} big economies, and debt is still rising",
            "Every peso, real or dollar spent on interest cannot go to schools, health or investment: "
            + ", ".join(f"{nm(i)} {r:.0f}% (debt {fis[i]['debt']:.0f}% of GDP)" for i, r in fs[:5]) + ".",
            [{"label": f"{nm(i)} interest / revenue", "value": f"{r:.0f}%", "tab": "fiscal", "sub": i} for i, r in fs[:4]], [i for i, _ in fs], fs[0][1])

    # 9. Supply chains
    sup = _load("supply") or {}
    gl = sup.get("gscpi_latest")
    if gl and gl[1] is not None and float(gl[1]) >= TH["gscpi"]:
        sig("supply:gscpi", 1, f"Supply-chain pressure above normal ({float(gl[1]):.2f})",
            "The New York Fed index is in standard deviations from normal; above 1 means slower, dearer shipping and inputs, which feeds goods inflation "
            f"(the 2021 peak was {float(sup['gscpi_peak'][1]):.1f}).", [{"label": f"GSCPI {gl[0]}", "value": f"{float(gl[1]):.2f}", "tab": "supply", "sub": ""}], [], float(gl[1]))
    for ch in sup.get("chokepoints", []):
        if ch.get("vs_1y_pct") is not None and ch["vs_1y_pct"] <= TH["chokepoint"]:
            sig(f"supply:{ch['id']}", 2, f"Traffic through the {ch['name']} down {abs(ch['vs_1y_pct']):.0f}% on a year ago",
                "Ships diverting around a chokepoint add days and costs to deliveries.", [{"label": ch["name"] + ", transits vs 1 year ago", "value": _pct(ch["vs_1y_pct"], 0), "tab": "supply", "sub": ""}], [], ch["vs_1y_pct"])

    # 10. Elections soon where distrust runs above what conditions predict
    import datetime as _dt
    today = _dt.date.today()
    for c in C:
        e = (c.get("politics") or {}).get("next_election") or {}
        d = str(e.get("date") or "")
        if e.get("date_precision") not in ("day", "month") or len(d) < 7:
            continue
        try:
            when = _dt.date.fromisoformat(d if len(d) == 10 else d + "-01")
        except ValueError:
            continue
        gap = val(c["iso3"], "distrust_gap")
        days = (when - today).days
        if 0 <= days <= TH["election_days"] and gap is not None and gap >= TH["distrust_gap"]:
            sig(f"election:{c['iso3']}:{d}", 2, f"{c['name']} votes in {days // 30 + 1 if days >= 30 else days} {'month' if days >= 30 else 'day'}{'s' if (days // 30 + 1 if days >= 30 else days) != 1 else ''}, with distrust {gap:.0f} points above what conditions predict",
                f"{e.get('name', 'The election')} ({d}). People distrust the government more than unemployment, inflation and corruption explain, a setting where challengers and protest votes tend to do well.",
                [{"label": "Distrust gap", "value": f"+{gap:.0f} points", "tab": "mood", "sub": c["iso3"]}, {"label": "Election", "value": d, "tab": "elections", "sub": ""}], [c["iso3"]], gap)

    out.sort(key=lambda x: (-x["severity"], -x["size"]))
    return out[:12]


def build_all(out: Path = OUT) -> dict:
    ind = build(out)
    prev = {}
    try:
        prev = {s["id"]: s.get("since") for s in json.loads((out / "signals.json").read_text()).get("signals", [])}
    except Exception:  # noqa: BLE001, S110 - no previous signals file: start fresh
        pass
    import datetime as _dt
    today = _dt.date.today().isoformat()
    sigs = build_signals(ind)
    for s_ in sigs:
        s_["since"] = prev.get(s_["id"]) or today
        s_["new"] = s_["id"] not in prev
    (out / "signals.json").write_text(json.dumps({"as_of": today, "signals": sigs}, ensure_ascii=False, separators=(",", ":")))
    ind["signals"] = len(sigs)
    return ind


if __name__ == "__main__":
    res = build_all()
    print(f"{len(res['indicators'])} indicators, {len(res['values'])} countries, problems: {res['log'] or 'none'}")
    for i in res["indicators"]:
        print(f"  {i['id']:18s} n={i['n']:3d}  {i['label']}")
    for x in json.loads((OUT / "signals.json").read_text())["signals"]:
        print(f"[{x['severity']}]{' NEW' if x['new'] else ''} {x['title']}\n     {x['body']}\n     " + " | ".join(f"{e['label']}: {e['value']} (#{e['tab']}/{e['sub']})" for e in x["evidence"]))
    for iso in sys.argv[1:]:
        print(iso, json.dumps(res["values"].get(iso), ensure_ascii=False)[:900])
        print("   links:", res["links"].get(iso))
