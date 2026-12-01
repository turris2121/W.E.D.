"""Purchasing power by economic class, before and after tax.

Sources (free, no API key):
  World Bank Poverty and Inequality Platform (PIP): mean income or consumption per person and the share
      of it going to each tenth of the population, from household surveys, in 2021 PPP dollars a day
      (~170 countries). Income surveys usually measure income after taxes and transfers; consumption
      surveys measure what households spend.
  OECD Taxing Wages: gross earnings and net income after income tax, social contributions and cash
      benefits, for a low (67% of the average wage), average and high (167%) earner, in PPP dollars.
  OECD Income Distribution Database (IDD): inequality (Gini) and poverty before and after taxes and
      transfers, average household income and taxes paid.
"""
from __future__ import annotations

import csv
import io
import json
import time

PIP = "https://api.worldbank.org/pip/v1/pip"
TW = "https://sdmx.oecd.org/public/rest/data/OECD.CTP.TPS,DSD_TAX_WAGES_COMP@DF_TW_COMP,/all"
IDD = "https://sdmx.oecd.org/public/rest/data/OECD.WISE.INE,DSD_WISE_IDD@DF_IDD,/all"
# World Bank poverty lines (2021 PPP $ a day) and a common "middle class" band used by the Brookings
# Institution / World Bank (about $12 to $120 a day per person)
BANDS = [("Extreme poor", 0, 3.0), ("Poor", 3.0, 8.3), ("Vulnerable", 8.3, 12.0), ("Middle class", 12.0, 120.0), ("Rich", 120.0, 1e9)]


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


def fetch_purchasing(session, start_year: int) -> dict:
    errors = {}
    pip = {}
    rows = json.loads(_get(session, PIP, {"country": "all", "year": "all", "fill_gaps": "false", "format": "json"}))
    for r in rows:
        if r.get("reporting_level") != "national" or r.get("mean") is None or r.get("decile1") is None:
            continue
        k = r["country_code"]
        rec = {"year": r["reporting_year"], "welfare": r["welfare_type"], "mean": r["mean"], "median": r.get("median"), "gini": r.get("gini"),
               "deciles": [r[f"decile{i}"] for i in range(1, 11)], "survey": r.get("survey_acronym"), "name": r.get("country_name")}
        pip.setdefault(k, []).append(rec)
    if not pip:
        raise RuntimeError("PIP: no survey data")
    tw = []
    try:
        for r in csv.DictReader(io.StringIO(_get(session, TW, {"startPeriod": start_year - 3, "format": "csv"}))):
            if r.get("OBS_VALUE") in (None, ""):
                continue
            tw.append([r["REF_AREA"], r["TIME_PERIOD"], r["MEASURE"], r["UNIT_MEASURE"], r["HOUSEHOLD_TYPE"], r["INCOME_PRINCIPAL"], r["INCOME_SPOUSE"], float(r["OBS_VALUE"])])
    except RuntimeError as e:
        errors["taxing_wages"] = str(e)[:200]
    idd = []
    keep = {"INC_MRKT_GINI", "INC_DISP_GINI", "PR_INC_MRKT", "PR_INC_DISP", "INC_DISP", "TAC", "TRRC", "PPP_PRC"}
    try:
        for r in csv.DictReader(io.StringIO(_get(session, IDD, {"startPeriod": start_year - 12, "format": "csv"}))):
            if r.get("OBS_VALUE") in (None, "") or r["MEASURE"] not in keep or r.get("AGE") not in ("_T", "_Z", ""):
                continue
            if r["MEASURE"].startswith("PR_") and r.get("POVERTY_LINE") != "PL_50":
                continue
            if r["MEASURE"] in ("INC_DISP", "TAC", "TRRC") and (r.get("STATISTICAL_OPERATION") != "MEAN" or r.get("UNIT_MEASURE") != "XDC_HH_EQ" or r.get("PRICE_BASE") not in ("V", "")):
                continue
            idd.append([r["REF_AREA"], r["TIME_PERIOD"], r["MEASURE"], r.get("DEFINITION", ""), float(r["OBS_VALUE"])])
    except RuntimeError as e:
        errors["idd"] = str(e)[:200]
    return {"pip": pip, "tw": tw, "idd": idd, "errors": errors}


def _classes(mean: float, deciles: list[float]) -> dict:
    """Average $ a day per person in each fifth (and the top/bottom tenth) from decile shares."""
    d = [mean * 10 * s for s in deciles]  # mean of each tenth
    q = [(d[2 * i] + d[2 * i + 1]) / 2 for i in range(5)]
    bands = {}
    for name, lo, hi in BANDS:  # share of people whose tenth's average falls in the band (approximation)
        bands[name] = 10 * sum(1 for v in d if lo <= v < hi)
    return {"decile_day": [round(v, 2) for v in d], "q_day": [round(v, 2) for v in q], "top10_day": round(d[9], 2), "bottom10_day": round(d[0], 2),
            "palma": round(deciles[9] / sum(deciles[:4]), 2) if sum(deciles[:4]) else None, "bands": bands}


def build_purchasing(raw: dict | None, countries: list[dict]) -> dict:
    if not raw:
        return {"countries": []}
    by_iso = {c["iso3"]: c for c in countries}
    out = {}
    for iso, recs in raw.get("pip", {}).items():
        recs = sorted(recs, key=lambda r: r["year"])
        last = recs[-1]
        c = by_iso.get(iso, {})
        rank = (c.get("economy") or {}).get("gdp_rank")
        out[iso] = {"iso3": iso, "name": c.get("name") or last.get("name") or iso, "flag": c.get("flag"), "top25": bool(rank and rank <= 25),
                    "year": last["year"], "welfare": last["welfare"], "survey": last.get("survey"), "mean_day": round(last["mean"], 2),
                    "median_day": round(last["median"], 2) if last.get("median") else None, "gini": round(100 * last["gini"], 1) if last.get("gini") else None,
                    **_classes(last["mean"], last["deciles"]),
                    "trend": [[r["year"], round(r["mean"], 2)] for r in recs if r["year"] >= last["year"] - 20 and r["welfare"] == last["welfare"]]}
    # OECD Taxing Wages: latest year with data, PPP dollars a year
    tw = raw.get("tw", [])
    years = sorted({r[1] for r in tw})
    for y in reversed(years):
        got = {}
        for area, yr, m, unit, hh, inc, sp, v in tw:
            if yr != y:
                continue
            if m in ("GEBT", "NIAT") and unit == "USD_PPP":
                if hh == "S_C0" and sp == "_Z":
                    got.setdefault(area, {})[f"{m}_{inc}"] = v
                elif hh == "C_C2" and inc == "AW100" and sp == "NOEARN_UNEMP":
                    got.setdefault(area, {})[f"{m}_FAM"] = v
            if m == "AV_TW" and hh == "S_C0" and inc == "AW100" and sp == "_Z":
                got.setdefault(area, {})["wedge"] = v
        if got:
            for area, g in got.items():
                rec = out.setdefault(area, {"iso3": area, "name": (by_iso.get(area) or {}).get("name", area), "flag": (by_iso.get(area) or {}).get("flag"),
                                            "top25": bool(((by_iso.get(area) or {}).get("economy") or {}).get("gdp_rank", 999) or 999) <= 25})
                lv = {}
                for key, lab in (("AW67", "low"), ("AW100", "average"), ("AW167", "high"), ("FAM", "family")):
                    gr, ne = g.get(f"GEBT_{key}"), g.get(f"NIAT_{key}")
                    if gr and ne is not None:
                        lv[lab] = {"gross": round(gr), "net": round(ne), "kept": round(100 * ne / gr, 1)}
                if lv:
                    rec["tax"] = {"year": y, **lv, "wedge": round(g["wedge"], 1) if g.get("wedge") is not None else None}
            break
    # OECD IDD: latest year per country (current definition preferred)
    idd = {}
    for area, yr, m, defin, v in raw.get("idd", []):
        cur = idd.setdefault(area, {}).get(m)
        if cur is None or (yr, defin == "D_CUR") > (cur[0], cur[2]):
            idd[area][m] = (yr, v, defin == "D_CUR")
    for area, g in idd.items():
        if "INC_DISP_GINI" not in g or "INC_MRKT_GINI" not in g:
            continue
        gm, gd = g["INC_MRKT_GINI"][1], g["INC_DISP_GINI"][1]
        rd = {"year": g["INC_DISP_GINI"][0], "gini_market": round(100 * gm, 1), "gini_disp": round(100 * gd, 1),
              "gini_cut": round(100 * (1 - gd / gm), 0) if gm else None}
        if "PR_INC_MRKT" in g and "PR_INC_DISP" in g:
            rd["pov_market"], rd["pov_disp"] = round(g["PR_INC_MRKT"][1], 1), round(g["PR_INC_DISP"][1], 1)  # already in %
        inc, tac, ppp = g.get("INC_DISP"), g.get("TAC"), g.get("PPP_PRC")
        if inc and ppp and ppp[1]:
            rd["disp_usd"] = round(inc[1] / ppp[1])
            rd["disp_year"] = inc[0]
        if inc and tac and tac[0] == inc[0] and inc[1] + abs(tac[1]):  # taxes are recorded as negative amounts
            rd["tax_share"] = round(100 * abs(tac[1]) / (inc[1] + abs(tac[1])), 1)
        rec = out.setdefault(area, {"iso3": area, "name": (by_iso.get(area) or {}).get("name", area), "flag": (by_iso.get(area) or {}).get("flag"),
                                    "top25": bool((((by_iso.get(area) or {}).get("economy") or {}).get("gdp_rank") or 999) <= 25)})
        rec["redistribution"] = rd
    rows = sorted((r for r in out.values() if len(r["iso3"]) == 3 and r["iso3"].isalpha()), key=lambda r: (not r.get("top25"), r["name"]))
    return {"countries": rows, "bands": [[n, lo, hi if hi < 1e8 else None] for n, lo, hi in BANDS], "errors": raw.get("errors", {})}
