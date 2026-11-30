"""Housing market: house prices (nominal and real), affordability, household debt, and what
moves with house prices across countries and over time.

Sources (free, no API key):
  BIS residential property prices (WS_SPP), quarterly, ~60 countries: index 2010 = 100, nominal and
      real (deflated by consumer prices), and year-on-year change
  BIS credit to households (WS_TC), % of GDP
  BIS central bank policy rates (WS_CBPOL), monthly, for the within-country rate correlation
  OECD analytical house price indicators: price-to-income and price-to-rent ratios as % of their
      long-term average (OECD members and partners)
  OECD Global Revenue Statistics: recurrent taxes on immovable property, % of GDP
  World Bank: population growth, urban population growth, GDP per person growth, inflation,
      lending interest rate, governance (WGI)
  data/raw/society.json (Society tabs): distrust in government (Wellcome Global Monitor 2020)

Correlations are descriptive (Pearson r across countries, or over time within a country); they do
not show cause and effect.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import math
import time

BIS = "https://stats.bis.org/api/v2/data/dataflow/BIS/{flow}/{ver}/{key}"
OECD_AHP = "https://sdmx.oecd.org/public/rest/data/OECD.ECO.MPD,DSD_AN_HOUSE_PRICES@DF_HOUSE_PRICES,/{areas}.Q.HPI_YDH_AVG+HPI_RPI_AVG+RPI.."
OECD_RS = ("https://sdmx.oecd.org/public/rest/data/OECD.CTP.TPS,DSD_REV_COMP_GLOBAL@DF_RSGLOBAL,/"
           "{areas}.TAX_REV.S13.T_4100._T.PT_B1GQ.A")
WB = "https://api.worldbank.org/v2/country/all/indicator/{ind}"
WB_IND = {"pop_growth": "SP.POP.GROW", "urban_growth": "SP.URB.GROW", "gdppc_growth": "NY.GDP.PCAP.KD.ZG",
          "inflation": "FP.CPI.TOTL.ZG", "lending_rate": "FR.INR.LEND", "reg_quality": "GOV_WGI_RQ.EST",
          "gov_effect": "GOV_WGI_GE.EST"}
EURO = {"AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK", "BG"}


def _get(session, url, params=None, as_json=False, tries=4, timeout=180, pause=0.0):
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


def _bis(session, flow, ver, key, start):
    text = _get(session, BIS.format(flow=flow, ver=ver, key=key), {"startPeriod": start, "format": "csv"})
    return list(csv.DictReader(io.StringIO(text)))


def fetch_housing(session, countries: list[dict]) -> dict:
    iso2_3 = {c.get("iso2"): c["iso3"] for c in countries if c.get("iso2")}
    out, errors = {"spp": {}, "hh_credit": {}, "policy": {}, "ahp": {}, "prop_tax": {}, "wb": {}}, {}
    for r in _bis(session, "WS_SPP", "1.0", "Q..R+N.628", "2000-Q1"):
        iso = iso2_3.get(r["REF_AREA"])
        if iso and r.get("OBS_VALUE") not in (None, "", "NaN"):
            out["spp"].setdefault(iso, {}).setdefault(r["VALUE"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 2)
    if not out["spp"]:
        raise RuntimeError("BIS property prices returned nothing")
    isos = sorted(out["spp"])
    try:
        for r in _bis(session, "WS_TC", "2.0", "Q..H.A.M.770.A", "2005-Q1"):
            iso = iso2_3.get(r.get("BORROWERS_CTY") or r.get("REF_AREA"))
            if iso in out["spp"] and r.get("OBS_VALUE") not in (None, "", "NaN"):
                out["hh_credit"].setdefault(iso, {})[r["TIME_PERIOD"]] = float(r["OBS_VALUE"])
    except RuntimeError as e:
        errors["hh_credit"] = str(e)[:200]
    try:
        for r in _bis(session, "WS_CBPOL", "1.0", "M.", "2005-01"):
            if r.get("OBS_VALUE") not in (None, "", "NaN"):
                out["policy"].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = float(r["OBS_VALUE"])
    except RuntimeError as e:
        errors["policy"] = str(e)[:200]
    try:
        text = _get(session, OECD_AHP.format(areas="+".join(isos)), {"startPeriod": "2015-Q1", "format": "csv"})
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE"):
                out["ahp"].setdefault(r["REF_AREA"], {}).setdefault(r["MEASURE"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 1)
    except RuntimeError as e:
        errors["ahp"] = str(e)[:200]
    try:
        text = _get(session, OECD_RS.format(areas="+".join(isos)), {"startPeriod": dt.date.today().year - 6, "format": "csv"})
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE"):
                out["prop_tax"].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = round(float(r["OBS_VALUE"]), 3)
    except RuntimeError as e:
        errors["prop_tax"] = str(e)[:200]
    for key, ind in WB_IND.items():
        try:
            data = _get(session, WB.format(ind=ind), {"format": "json", "date": f"{dt.date.today().year - 7}:{dt.date.today().year}", "per_page": 4000},
                        as_json=True, pause=2.5)
            for r in (data[1] if isinstance(data, list) and len(data) > 1 and data[1] else []):
                if r.get("value") is not None and r.get("countryiso3code") in out["spp"]:
                    out["wb"].setdefault(r["countryiso3code"], {}).setdefault(key, {})[r["date"]] = round(r["value"], 3)
        except Exception as e:  # noqa: BLE001
            errors[f"wb:{key}"] = str(e)[:200]
    out["errors"] = errors
    return out


# --------------------------------------------------------------------------- #
def _pearson(xs, ys):
    pts = [(x, y) for x, y in zip(xs, ys) if x is not None and y is not None]
    n = len(pts)
    if n < 6:
        return None, n
    mx, my = sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n
    sxx = sum((p[0] - mx) ** 2 for p in pts)
    syy = sum((p[1] - my) ** 2 for p in pts)
    sxy = sum((p[0] - mx) * (p[1] - my) for p in pts)
    return (round(sxy / math.sqrt(sxx * syy), 2) if sxx and syy else None), n


def _q_shift(q, k):
    y, n = int(q[:4]), int(q[-1])
    t = y * 4 + (n - 1) + k
    return f"{t // 4}-Q{t % 4 + 1}"


def _mean(d, years):
    v = [d[y] for y in years if y in (d or {})]
    return sum(v) / len(v) if v else None


def build_housing(raw: dict | None, countries: list[dict], society_raw: dict | None, top: list[str]) -> dict:
    if not raw:
        return {"countries": []}
    by_iso = {c["iso3"]: c for c in countries}
    trust = (society_raw or {}).get("owid", {}).get("trust_gov", {})
    this_year = dt.date.today().year
    years5 = [str(y) for y in range(this_year - 6, this_year)]
    recs = []
    for iso, s in raw["spp"].items():
        real, nom = s.get("R", {}), s.get("N", {})
        if not real:
            continue
        qs = sorted(real)
        last = qs[-1]
        g = lambda d, k: (round(100 * (d[last] / d[_q_shift(last, -k)] - 1), 1) if d.get(last) and d.get(_q_shift(last, -k)) else None)  # noqa: E731
        peak_q = max(qs, key=lambda q: real[q])
        c = by_iso.get(iso, {})
        hh = raw["hh_credit"].get(iso, {})
        hq = sorted(hh)
        ahp = raw["ahp"].get(iso, {})
        latest = lambda d: (max(d), d[max(d)]) if d else None  # noqa: E731
        pti, ptr = latest(ahp.get("HPI_YDH_AVG", {})), latest(ahp.get("HPI_RPI_AVG", {}))
        w = raw["wb"].get(iso, {})
        pt = raw["prop_tax"].get(iso, {})
        # within-country: real price growth vs the policy rate four quarters earlier
        area = "XM" if c.get("iso2") in EURO else c.get("iso2")
        pol = raw["policy"].get(area, {})
        polq = {}
        for m, v in pol.items():
            q = f"{m[:4]}-Q{(int(m[5:7]) - 1) // 3 + 1}"
            polq.setdefault(q, []).append(v)
        polq = {q: sum(v) / len(v) for q, v in polq.items()}
        yoy = {q: 100 * (real[q] / real[_q_shift(q, -4)] - 1) for q in qs if real.get(_q_shift(q, -4))}
        r_rate, n_rate = _pearson([polq.get(_q_shift(q, -4)) for q in yoy], list(yoy.values()))
        tr = trust.get(iso)
        recs.append({
            "iso3": iso, "name": {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}.get(iso, c.get("name", iso)),
            "flag": c.get("flag"), "top25": iso in top, "last_q": last,
            "real_yoy": g(real, 4), "nominal_yoy": g(nom, 4) if nom.get(last) else None,
            "real_5y": g(real, 20), "real_10y": g(real, 40), "nominal_10y": g(nom, 40) if nom.get(last) else None,
            "from_peak": round(100 * (real[last] / real[peak_q] - 1), 1), "peak_q": peak_q,
            "real_series": [[q, real[q]] for q in qs if q >= "2000"][::2] + ([[last, real[last]]] if len(qs) % 2 == 0 else []),
            "nominal_series": [[q, nom[q]] for q in sorted(nom) if q >= "2000"][::2],
            "price_income_vs_avg": pti and {"q": pti[0], "value": pti[1]}, "price_rent_vs_avg": ptr and {"q": ptr[0], "value": ptr[1]},
            "hh_debt": {"q": hq[-1], "value": round(hh[hq[-1]], 1), "change_10y": round(hh[hq[-1]] - hh[_q_shift(hq[-1], -40)], 1) if hh.get(_q_shift(hq[-1], -40)) else None} if hq else None,
            "property_tax": {"year": int(max(pt)), "value": pt[max(pt)]} if pt else None,
            "rate_corr": r_rate, "rate_corr_n": n_rate, "policy_area": area if pol else None,
            "x": {"pop_growth": _mean(w.get("pop_growth"), years5), "urban_growth": _mean(w.get("urban_growth"), years5),
                  "gdppc_growth": _mean(w.get("gdppc_growth"), years5), "inflation": _mean(w.get("inflation"), years5),
                  "lending_rate": _mean(w.get("lending_rate"), years5), "reg_quality": _mean(w.get("reg_quality"), years5),
                  "gov_effect": _mean(w.get("gov_effect"), years5),
                  "property_tax": pt[max(pt)] if pt else None,
                  "hh_debt": hh[hq[-1]] if hq else None,
                  "distrust": (100 - tr[max(tr, key=int)]) if tr else None},
        })
    # cross-country correlations with the real house price change over 5 years
    labels = {"pop_growth": "Population growth (avg % a year)", "urban_growth": "Urban population growth",
              "gdppc_growth": "Income growth per person", "inflation": "Inflation", "lending_rate": "Bank lending rate",
              "hh_debt": "Household debt, % of GDP", "property_tax": "Recurrent property taxes, % of GDP",
              "reg_quality": "Regulatory quality (WGI)", "gov_effect": "Government effectiveness (WGI)",
              "distrust": "Distrust in government (%)"}
    corr = []
    y = [r["real_5y"] for r in recs]
    for k, lab in labels.items():
        rr, n = _pearson([r["x"][k] for r in recs], y)
        if rr is not None:
            corr.append({"key": k, "label": lab, "r": rr, "n": n, "significant": abs(rr) >= 2 / math.sqrt(n)})
    corr.sort(key=lambda c: -abs(c["r"]))
    rc = sorted(r["rate_corr"] for r in recs if r["rate_corr"] is not None)
    return {"countries": sorted(recs, key=lambda r: (not r["top25"], r["name"])), "correlations": corr,
            "rate_corr_median": rc[len(rc) // 2] if rc else None, "rate_corr_negative": sum(1 for v in rc if v < 0), "rate_corr_n": len(rc),
            "errors": raw.get("errors", {})}
