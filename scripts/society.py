"""Society tabs: costs of life (insurance, accidents, having a baby), mood vs reality,
education, happiness and unhappiness, for the dashboard's 22 main economies.

Sources (free, no API key):
  Our World in Data grapher CSVs     happiness ladder (Gallup via WHR), World Values Survey
      shares happy / trusting government / trusting others, suicide rate (WHO), road deaths,
      years of schooling, harmonised test scores
  World Happiness Report 2026        ladder score and what explains it (Figure 2.1 data)
  WHO Global Health Estimates        injury deaths by cause (xmart public API)
  World Bank API                     education, labour, prices, inequality, governance (WGI),
      maternity leave, fertility
  OECD SDMX                          insurance density/penetration, net childcare costs
  site/data/health.json (Health tab) maternal mortality, health spending, out-of-pocket share

Everything is descriptive. The only model is the "mood vs reality" regression: distrust in
government regressed across all countries on a few outcomes; the residual says how much more
(or less) distrustful people are than their country's conditions would predict.
"""
from __future__ import annotations

import csv
import io
import json
import math
import re
import time
import zipfile
from pathlib import Path

COUNTRIES = ["USA", "CHN", "DEU", "JPN", "IND", "GBR", "FRA", "ITA", "CAN", "BRA", "RUS", "KOR",
             "MEX", "AUS", "ESP", "NLD", "SAU", "VNM", "CHE", "TUR", "URY", "ARG"]
SHORT = {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}

OWID = "https://ourworldindata.org/grapher/{slug}.csv"
OWID_SERIES = {  # key: (slug, column)
    "ladder": ("happiness-cantril-ladder", "cantril_ladder_score"),
    "happy_share": ("share-of-people-who-say-they-are-happy", "happy"),
    "trust_gov": ("share-who-trust-government", "trust_the_national_government_in_this_country"),
    "trust_people": ("self-reported-trust-attitudes", "trust"),
    "suicide": ("death-rate-from-suicides-gho", None),
    "road_deaths": ("death-rate-road-traffic-injuries", None),
    "school_years": ("mean-years-of-schooling-long-run", None),
    "test_scores": ("average-harmonized-learning-outcome-scores", None),
}
WHR_XLSX = "https://files.worldhappiness.report/WHR26_Data_Figure_2.1.xlsx"
WB = "https://api.worldbank.org/v2/country/{iso}/indicator/{ind}"
WB_IND = {  # key: (code, all_countries_for_regression)
    "edu_spend": ("SE.XPD.TOTL.GD.ZS", False), "lays": ("HD.HCI.LAYS", False), "expected_years": ("HD.HCI.EYRS", False),
    "tertiary_enrol": ("SE.TER.ENRR", False), "bachelor": ("SE.TER.CUAT.BA.ZS", False),
    "neet": ("SL.UEM.NEET.ZS", False), "learning_poverty": ("SE.LPV.PRIM", False),
    "pupil_teacher": ("SE.PRM.ENRL.TC.ZS", False), "literacy": ("SE.ADT.LITR.ZS", False),
    "maternity_leave": ("SH.MMR.LEVE", False), "fertility": ("SP.DYN.TFRT.IN", False),
    "homicide": ("VC.IHR.PSRC.P5", False), "gini": ("SI.POV.GINI", False),
    "unemployment": ("SL.UEM.TOTL.ZS", True), "inflation": ("FP.CPI.TOTL.ZG", True),
    "gdppc": ("NY.GDP.PCAP.PP.KD", True), "growth": ("NY.GDP.PCAP.KD.ZG", True),
    "corruption": ("GOV_WGI_CC.EST", True), "voice": ("GOV_WGI_VA.EST", True),
}
GHE = "https://xmart-api-public.who.int/DEX_CMS/GHE_FULL_DD"
INJURY = {"1530": "Road crashes", "1540": "Poisoning", "1550": "Falls", "1560": "Fire and heat",
          "1570": "Drowning", "1575": "Machinery and other mechanical", "1580": "Natural disasters",
          "1590": "Other accidents", "1610": "Suicide (self-harm)", "1620": "Violence (homicide)",
          "1630": "War and conflict"}
OECD = "https://sdmx.oecd.org/public/rest/data/{flow}/{key}"
UA = None


def _get(session, url, params=None, as_json=True, tries=4, timeout=180, pause=0.0):
    last = None
    for a in range(tries):
        try:
            if pause:
                time.sleep(pause)
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            if as_json:
                return json.loads(r.content.decode("utf-8-sig"))
            return r.content if as_json is None else r.text
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(4 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


# --------------------------------------------------------------------------- #
# Fetchers
# --------------------------------------------------------------------------- #
def _owid(session, slug, col):
    text = _get(session, OWID.format(slug=slug), {"v": 1, "csvType": "full", "useColumnShortNames": "true"}, as_json=False)
    rows = list(csv.DictReader(io.StringIO(text)))
    if not rows:
        return {}
    col = col or [k for k in rows[0] if k not in ("entity", "code", "year", "owid_region")][0]
    out = {}
    for r in rows:
        iso, v = r.get("code"), r.get(col)
        if iso and len(iso) == 3 and v not in (None, ""):
            out.setdefault(iso, {})[r["year"]] = round(float(v), 3)
    return out


def _xlsx_rows(data: bytes) -> list[list]:
    """Minimal .xlsx reader (first sheet) using only the standard library."""
    z = zipfile.ZipFile(io.BytesIO(data))
    strings = [re.sub(r"<[^>]+>", "", s) for s in re.findall(r"<si>(.*?)</si>", z.read("xl/sharedStrings.xml").decode(), re.S)]
    sheet = z.read("xl/worksheets/sheet1.xml").decode()
    rows = []
    for row in re.findall(r"<row[^>]*>(.*?)</row>", sheet, re.S):
        cells = {}
        for ref, attrs, body in re.findall(r'<c r="([A-Z]+)\d+"([^>]*)>(.*?)</c>', row, re.S):
            v = re.search(r"<v>(.*?)</v>", body)
            if not v:
                continue
            val = strings[int(v.group(1))] if 't="s"' in attrs else v.group(1)
            col = 0
            for ch in ref:
                col = col * 26 + ord(ch) - 64
            cells[col - 1] = val
        if cells:
            rows.append([cells.get(i) for i in range(max(cells) + 1)])
    return rows


def _whr(session):
    rows = _xlsx_rows(_get(session, WHR_XLSX, as_json=None))
    head, out = rows[0], []
    for r in rows[1:]:
        rec = dict(zip(head, r))
        if rec.get("Country name") and rec.get("Life evaluation (3-year average)"):
            out.append(rec)
    latest = max(int(float(r["Year"])) for r in out)
    return {"year": latest, "rows": [r for r in out if int(float(r["Year"])) == latest]}


def _wb(session, key, code, all_countries):
    iso = "all" if all_countries else ";".join(COUNTRIES)
    data = _get(session, WB.format(iso=iso, ind=code), {"format": "json", "mrnev": 1, "per_page": 500}, pause=2.5)
    out = {}
    for r in (data[1] if isinstance(data, list) and len(data) > 1 and data[1] else []):
        if r.get("value") is not None and r.get("countryiso3code"):
            out[r["countryiso3code"]] = {"value": round(r["value"], 3), "year": int(r["date"])}
    return out


def _ghe(session):
    causes = " or ".join(f"DIM_GHECAUSE_CODE eq '{c}'" for c in ["1510", *INJURY])
    for year in ("2023", "2021", "2019"):
        flt = (f"DIM_AGEGROUP_CODE eq 'ALLAges' and DIM_SEX_CODE eq 'BTSX' and DIM_YEAR_CODE eq '{year}' "
               f"and ({causes})")  # a country filter makes the service reject the query; filter locally
        url, params, rows = GHE, {"$filter": flt, "$top": 2000,
                                  "$select": "DIM_COUNTRY_CODE,DIM_GHECAUSE_CODE,VAL_DTHS_RATE100K_NUMERIC,VAL_DTHS_COUNT_NUMERIC"}, []
        while url:
            d = _get(session, url, params, timeout=240)
            rows += d.get("value", [])
            url, params = d.get("@odata.nextLink"), None
        if rows:
            out = {}
            for r in rows:
                if r["DIM_COUNTRY_CODE"] not in COUNTRIES:
                    continue
                out.setdefault(r["DIM_COUNTRY_CODE"], {})[str(r["DIM_GHECAUSE_CODE"])] = [
                    round(r.get("VAL_DTHS_RATE100K_NUMERIC") or 0, 2), round(r.get("VAL_DTHS_COUNT_NUMERIC") or 0)]
            return {"year": int(year), "by_country": out}
    raise RuntimeError("WHO GHE returned no injury data")


def _oecd_insurance(session):
    text = _get(session, OECD.format(flow="OECD.DAF.CM,DSD_INS@DF_IND,", key="all"),
                {"startPeriod": 2019, "format": "csvfilewithlabels"}, as_json=False)
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        if r["REF_AREA"] not in COUNTRIES or not r.get("OBS_VALUE"):
            continue
        m = {"Penetration": "penetration", "Density": "density"}.get(r["Measure"])
        t = {"Life": "life", "Non-life": "nonlife", "Total": "total"}.get(r["Insurance type"])
        if not m or not t or r.get("Premiums") != "Gross written premiums":
            continue
        k = f"{m}_{t}"
        cur = out.setdefault(r["REF_AREA"], {}).get(k)
        if not cur or int(r["TIME_PERIOD"]) > cur["year"]:
            out[r["REF_AREA"]][k] = {"value": round(float(r["OBS_VALUE"]), 2), "year": int(r["TIME_PERIOD"])}
    return out


def _oecd_childcare(session):
    # Couple, two children aged 2-3, both parents on the average wage, using full-time childcare;
    # net cost after benefits, as % of the household's disposable income (OECD headline case).
    key = f"{'+'.join(COUNTRIES)}.NCF.PT_INC_DISP_HH.AW100.C_C2.Y2_3.AW100.YES.NO.NO._T.A"
    text = _get(session, OECD.format(flow="OECD.ELS.JAI,DSD_TAXBEN_NCC@DF_NCC,", key=key),
                {"startPeriod": 2019, "format": "csv"}, as_json=False)
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        if r.get("OBS_VALUE"):
            y = int(r["TIME_PERIOD"])
            if r["REF_AREA"] not in out or y > out[r["REF_AREA"]]["year"]:
                out[r["REF_AREA"]] = {"value": round(float(r["OBS_VALUE"]), 1), "year": y}
    return out


def fetch_society(session) -> dict:
    out, errors = {"owid": {}, "wb": {}}, {}
    for key, (slug, col) in OWID_SERIES.items():
        try:
            out["owid"][key] = _owid(session, slug, col)
        except Exception as e:  # noqa: BLE001
            errors[f"owid:{key}"] = str(e)[:200]
    for key, (code, allc) in WB_IND.items():
        try:
            out["wb"][key] = _wb(session, key, code, allc)
        except Exception as e:  # noqa: BLE001
            errors[f"wb:{key}"] = str(e)[:200]
    for key, fn in (("whr", _whr), ("ghe", _ghe), ("insurance", _oecd_insurance), ("childcare", _oecd_childcare)):
        try:
            out[key] = fn(session)
        except Exception as e:  # noqa: BLE001
            errors[key] = str(e)[:200]
    out["errors"] = errors
    if not out["owid"].get("ladder") and not out.get("whr"):
        raise RuntimeError(f"society: no core data ({errors})")
    return out


# --------------------------------------------------------------------------- #
# Build
# --------------------------------------------------------------------------- #
def _latest(series: dict | None):
    if not series:
        return None
    y = max(series, key=int)
    return {"value": series[y], "year": int(y)}


def _ols(X: list[list[float]], y: list[float]):
    """Least squares with intercept via normal equations (small k)."""
    n, k = len(X), len(X[0]) + 1
    A = [[1.0] + row for row in X]
    XtX = [[sum(A[r][i] * A[r][j] for r in range(n)) for j in range(k)] for i in range(k)]
    Xty = [sum(A[r][i] * y[r] for r in range(n)) for i in range(k)]
    M = [row[:] + [Xty[i]] for i, row in enumerate(XtX)]  # Gauss-Jordan
    for c in range(k):
        p = max(range(c, k), key=lambda r: abs(M[r][c]))
        M[c], M[p] = M[p], M[c]
        for r in range(k):
            if r != c and M[c][c]:
                f = M[r][c] / M[c][c]
                M[r] = [a - f * b for a, b in zip(M[r], M[c])]
    beta = [M[i][k] / M[i][i] for i in range(k)]
    pred = [sum(b * a for b, a in zip(beta, row)) for row in A]
    ss_res = sum((a - b) ** 2 for a, b in zip(y, pred))
    mean = sum(y) / n
    ss_tot = sum((a - mean) ** 2 for a in y)
    return beta, pred, 1 - ss_res / ss_tot if ss_tot else None


def build_society(raw: dict, countries: list[dict], health: dict | None) -> dict:
    by_iso = {c["iso3"]: c for c in countries}
    name_iso = {c["name"].lower(): c["iso3"] for c in countries}
    name_iso.update({"united states": "USA", "south korea": "KOR", "russia": "RUS", "türkiye": "TUR", "turkiye": "TUR",
                     "vietnam": "VNM", "viet nam": "VNM", "republic of korea": "KOR", "russian federation": "RUS", "china": "CHN", "united kingdom": "GBR", "netherlands": "NLD"})
    H = {c["iso3"]: c for c in (health or {}).get("countries", [])}
    ow, wb = raw.get("owid", {}), raw.get("wb", {})

    # WHR decomposition
    whr = {}
    if raw.get("whr"):
        for r in raw["whr"]["rows"]:
            iso = name_iso.get(r["Country name"].lower())
            if not iso:
                continue
            f = lambda k: round(float(r[k]), 3) if r.get(k) not in (None, "") else None  # noqa: E731
            whr[iso] = {"rank": int(float(r["Rank"])) if r.get("Rank") else None, "score": f("Life evaluation (3-year average)"),
                        "low": f("Lower whisker"), "high": f("Upper whisker"),
                        "parts": {"Income (GDP per person)": f("Explained by: Log GDP per capita"),
                                  "Someone to count on": f("Explained by: Social support"),
                                  "Healthy life expectancy": f("Explained by: Healthy life expectancy"),
                                  "Freedom to make life choices": f("Explained by: Freedom to make life choices"),
                                  "Generosity": f("Explained by: Generosity"),
                                  "Low corruption": f("Explained by: Perceptions of corruption"),
                                  "Baseline + unexplained": f("Dystopia + residual")}}
    whr_n = len(raw.get("whr", {}).get("rows", []))

    # Mood vs reality: distrust in government ~ log income + unemployment + inflation + corruption control
    trust = {iso: _latest(s) for iso, s in ow.get("trust_gov", {}).items()}
    X, y, isos = [], [], []
    for iso, t in trust.items():
        g, u, i, c = (wb.get(k, {}).get(iso) for k in ("gdppc", "unemployment", "inflation", "corruption"))
        if t and g and u and i and c and g["value"] > 0:
            X.append([math.log(g["value"]), u["value"], min(i["value"], 50), c["value"]])
            y.append(100 - t["value"])
            isos.append(iso)
    mood_model = None
    predicted = {}
    if len(X) >= 30:
        beta, pred, r2 = _ols(X, y)
        predicted = dict(zip(isos, pred))
        mood_model = {"n": len(X), "r2": round(r2, 2) if r2 is not None else None,
                      "coef": {"log income": round(beta[1], 2), "unemployment (pp)": round(beta[2], 2),
                               "inflation (pp, capped 50)": round(beta[3], 2), "control of corruption (WGI)": round(beta[4], 2)},
                      "points": [{"iso3": a, "actual": round(b, 1), "predicted": round(predicted[a], 1)} for a, b in zip(isos, y)]}

    ghe = raw.get("ghe") or {}
    out = []
    for iso in COUNTRIES:
        c = by_iso.get(iso, {})
        e = c.get("economy", {})
        h = H.get(iso, {})
        o = lambda k: _latest(ow.get(k, {}).get(iso))  # noqa: E731
        w = lambda k: wb.get(k, {}).get(iso)  # noqa: E731
        inj = ghe.get("by_country", {}).get(iso, {})
        accidents = sorted(({"cause": INJURY[k], "rate": v[0], "deaths": v[1]} for k, v in inj.items() if k in INJURY and v[1]),
                           key=lambda x: -x["rate"])
        road = next((a for a in accidents if a["cause"] == "Road crashes"), None)
        gdppc = e.get("gdp_per_capita")
        pop = e.get("population")
        # value of lives lost on roads: deaths x VSL, VSL = 70 x income per person (World Bank/iRAP rule of thumb)
        road_cost = round(100 * road["deaths"] * 70 * gdppc / e["gdp_usd"], 2) if road and gdppc and e.get("gdp_usd") else None
        u, i = w("unemployment"), w("inflation")
        t = trust.get(iso)
        distrust = round(100 - t["value"], 1) if t else None
        spend = h.get("spend_pc", {}) if isinstance(h.get("spend_pc"), dict) else {"value": h.get("spend_pc")}
        oop = h.get("oop_share", {}) if isinstance(h.get("oop_share"), dict) else {"value": h.get("oop_share")}
        oop_pc = round(spend["value"] * oop["value"] / 100) if spend.get("value") and oop.get("value") else None
        hs = o("happy_share")
        out.append({
            "iso3": iso, "name": SHORT.get(iso, c.get("name", iso)), "flag": c.get("flag"), "gdp_per_capita": gdppc, "population": pop,
            "costs": {
                "ins_density_total": (raw.get("insurance") or {}).get(iso, {}).get("density_total"),
                "ins_density_life": (raw.get("insurance") or {}).get(iso, {}).get("density_life"),
                "ins_density_nonlife": (raw.get("insurance") or {}).get(iso, {}).get("density_nonlife"),
                "ins_penetration": (raw.get("insurance") or {}).get(iso, {}).get("penetration_total"),
                "health_spend_pc": spend.get("value"), "oop_share": oop.get("value"), "oop_pc": oop_pc,
                "accidents": accidents,  # all injury deaths: unintentional, self-harm, violence, war "ghe_year": ghe.get("year"),
                "injury_total_rate": (inj.get("1510") or [None])[0],
                "road_cost_gdp": road_cost,
                "childcare": (raw.get("childcare") or {}).get(iso), "maternity_leave_days": w("maternity_leave"),
                "fertility": w("fertility"), "maternal": h.get("maternal"),
            },
            "mood": {"distrust": distrust, "distrust_year": t and t["year"],
                     "predicted": round(predicted[iso], 1) if iso in predicted else None,
                     "gap": round(distrust - predicted[iso], 1) if iso in predicted and distrust is not None else None,
                     "unemployment": u, "inflation": i, "misery": round(u["value"] + i["value"], 1) if u and i else None,
                     "corruption": w("corruption"), "voice": w("voice"), "growth": w("growth"),
                     "trust_people": o("trust_people"), "gini": w("gini")},
            "education": {k: w(k) for k in ("edu_spend", "lays", "expected_years", "tertiary_enrol", "bachelor", "neet", "learning_poverty", "pupil_teacher", "literacy")}
                         | {"school_years": o("school_years"), "test_scores": o("test_scores")},
            "happiness": {"whr": whr.get(iso), "ladder": o("ladder"), "happy_share": hs,
                          "ladder_trend": sorted([int(k), v] for k, v in ow.get("ladder", {}).get(iso, {}).items())[-15:]},
            "unhappiness": {"unhappy_share": {"value": round(100 - hs["value"], 1), "year": hs["year"]} if hs else None,
                            "suicide": o("suicide"), "homicide": w("homicide"),
                            "misery": round(u["value"] + i["value"], 1) if u and i else None,
                            "distrust": distrust, "low_ladder": whr.get(iso, {}).get("score") if whr.get(iso) else None},
        })
    return {"countries": out, "mood_model": mood_model, "whr_year": raw.get("whr", {}).get("year"), "whr_countries": whr_n,
            "errors": raw.get("errors", {})}
