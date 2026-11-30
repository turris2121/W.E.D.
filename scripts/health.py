"""Health tab: outcomes, causes of death, health system capacity, spending and risk factors.

Sources (free, no key):
  WHO Global Health Observatory OData API  https://ghoapi.azureedge.net/api/
  WHO Global Health Estimates (causes of death), DEX API  https://xmart-api-public.who.int/DEX_CMS/GHE_FULL_DD
"""
from __future__ import annotations

import datetime as dt
import time
from urllib.parse import quote

GHO = "https://ghoapi.azureedge.net/api/{code}"
GHE = "https://xmart-api-public.who.int/DEX_CMS/GHE_FULL_DD"

# key: (WHO code, label, unit, better, group, decimals)
INDICATORS = {
    "life_exp":    ("WHOSIS_000001", "Life expectancy at birth", "years", "higher", "outcomes", 1),
    "hale":        ("WHOSIS_000002", "Healthy life expectancy", "years", "higher", "outcomes", 1),
    "infant":      ("MDG_0000000001", "Infant deaths per 1,000 live births", "per 1,000", "lower", "outcomes", 1),
    "under5":      ("MDG_0000000007", "Child deaths under 5 per 1,000 live births", "per 1,000", "lower", "outcomes", 1),
    "maternal":    ("MDG_0000000026", "Maternal deaths per 100,000 live births", "per 100,000", "lower", "outcomes", 0),
    "doctors":     ("HWF_0001", "Doctors per 10,000 people", "per 10,000", "higher", "system", 1),
    "nurses":      ("HWF_0006", "Nurses and midwives per 10,000 people", "per 10,000", "higher", "system", 1),
    "beds":        ("WHS6_102", "Hospital beds per 10,000 people", "per 10,000", "higher", "system", 1),
    "uhc":         ("UHC_INDEX_REPORTED", "Universal health coverage index (0–100)", "index", "higher", "system", 0),
    "dtp3":        ("WHS4_100", "Children vaccinated (DTP3)", "%", "higher", "system", 0),
    "spend_gdp":   ("GHED_CHEGDP_SHA2011", "Health spending, % of GDP", "% of GDP", "neutral", "spending", 1),
    "spend_pc":    ("GHED_CHE_pc_US_SHA2011", "Health spending per person", "US$", "neutral", "spending", 0),
    "gov_share":   ("GHED_GGHE-DCHE_SHA2011", "Paid by government", "% of spending", "higher", "spending", 0),
    "oop_share":   ("GHED_OOPSCHE_SHA2011", "Paid out of pocket by patients", "% of spending", "lower", "spending", 0),
    "obesity":     ("NCD_BMI_30A", "Adults with obesity", "%", "lower", "risks", 1),
    "smoking":     ("M_Est_smk_curr_std", "Adults who smoke tobacco", "%", "lower", "risks", 1),
    "alcohol":     ("SA_0000001688", "Alcohol per adult per year", "litres", "lower", "risks", 1),
    "ncd_early":   ("NCDMORT3070", "Chance of dying 30–70 from heart disease, cancer, diabetes or lung disease", "%", "lower", "risks", 1),
}
GROUP_CODES = {10: "Infections, maternal & nutrition", 600: "Chronic diseases", 1510: "Injuries"}


def _get(session, url, params=None, timeout=180):
    r = session.get(url, params=params, timeout=timeout)
    r.raise_for_status()
    return r.json()


def _gho(session, code: str) -> dict:
    """All rows for one indicator: both sexes where the indicator is split by sex."""
    year_now = dt.date.today().year
    data = _get(session, GHO.format(code=code), {"$filter": "Dim1 eq 'SEX_BTSX'"})["value"]
    if not data:
        data = _get(session, GHO.format(code=code))["value"]
    out: dict[str, dict] = {}
    for x in data:
        v, y = x.get("NumericValue"), x.get("TimeDim")
        if v is None or y is None or y < 2000 or y > year_now:  # some series include projections
            continue
        if x.get("Dim1") not in (None, "SEX_BTSX"):
            continue
        where = x["SpatialDim"] if x["SpatialDimType"] == "COUNTRY" else ("WORLD" if x["SpatialDimType"] == "GLOBAL" else None)
        if where:
            out.setdefault(where, {})[str(y)] = round(v, 3)
    return out


def _ghe_url(flt: str, select: str, extra: str = "") -> str:
    return f"{GHE}?$filter={quote(flt)}&$select={select}{extra}"


def _get_retry(session, url, tries=3, timeout=240):
    last = None
    for i in range(tries):
        try:
            return _get(session, url, timeout=timeout)
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5 * (i + 1))
    raise last


def _ghe(session, prev: dict | None = None) -> dict:
    """Deaths by cause, all ages, both sexes, latest year (WHO Global Health Estimates).
    One request gets the three big groups for every country; the top 12 causes are then fetched per
    country (the service is slow with large pages). Reused from the cache while the year is unchanged."""
    base = "DIM_AGEGROUP_CODE eq 'ALLAges' and DIM_SEX_CODE eq 'BTSX' and DIM_YEAR_CODE eq '{y}'"
    for year in range(dt.date.today().year - 1, dt.date.today().year - 6, -1):
        flt = base.format(y=year) + " and (" + " or ".join(f"DIM_GHECAUSE_CODE eq '{c}'" for c in [0, *GROUP_CODES]) + ")"
        url = _ghe_url(flt, "DIM_COUNTRY_CODE,DIM_GHECAUSE_CODE,VAL_DTHS_COUNT_NUMERIC,VAL_PROP_DTHS_PERCENT", "&$top=2000")
        rows = []
        while url:
            d = _get_retry(session, url)
            rows += d.get("value", [])
            url = d.get("@odata.nextLink")
        if rows:
            break
    else:
        raise RuntimeError("WHO GHE: no cause-of-death data found")
    out: dict[str, dict] = {}
    for x in rows:
        c = out.setdefault(x["DIM_COUNTRY_CODE"], {"groups": {}, "causes": []})
        code = int(x["DIM_GHECAUSE_CODE"])
        if code == 0:
            c["total_deaths"] = x["VAL_DTHS_COUNT_NUMERIC"]
        else:
            c["groups"][GROUP_CODES[code]] = x["VAL_PROP_DTHS_PERCENT"]
    if prev and prev.get("year") == year and len(prev.get("countries", {})) >= 0.9 * len(out):
        for iso, c in out.items():
            c["causes"] = (prev["countries"].get(iso) or {}).get("causes", [])
        return {"year": year, "countries": out, "reused_causes": True}

    def top_causes(iso):
        flt = base.format(y=year) + f" and DIM_COUNTRY_CODE eq '{iso}' and FLAG_RANKABLE eq 1 and FLAG_LEVEL le 3 and FLAG_LEVEL ge 2"
        url = _ghe_url(flt, "DIM_GHECAUSE_TITLE,VAL_DTHS_COUNT_NUMERIC,VAL_PROP_DTHS_PERCENT,VAL_DTHS_RATE100K_NUMERIC",
                       "&$orderby=VAL_DTHS_COUNT_NUMERIC%20desc&$top=12")
        return iso, [[x["DIM_GHECAUSE_TITLE"], round(x["VAL_DTHS_COUNT_NUMERIC"] or 0), round(x["VAL_PROP_DTHS_PERCENT"] or 0, 2),
                      round(x["VAL_DTHS_RATE100K_NUMERIC"] or 0, 1)] for x in _get_retry(session, url)["value"]]

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=6) as ex:
        for iso, causes in ex.map(lambda i: _safe(top_causes, i), list(out)):
            out[iso]["causes"] = causes
    return {"year": year, "countries": out}


def _safe(fn, iso):
    try:
        return fn(iso)
    except Exception:  # noqa: BLE001 - one country failing shouldn't drop the rest
        return iso, []


def fetch_health(session, prev: dict | None = None) -> dict:
    out = {"indicators": {}, "errors": {}}
    for key, (code, *_rest) in INDICATORS.items():
        try:
            out["indicators"][key] = _gho(session, code)
        except Exception as e:  # noqa: BLE001
            out["errors"][key] = str(e)[:200]
    try:
        out["causes"] = _ghe(session, (prev or {}).get("causes"))
    except Exception as e:  # noqa: BLE001
        out["errors"]["causes"] = str(e)[:200]
    if not out["indicators"].get("life_exp"):
        raise RuntimeError(f"WHO GHO: no life expectancy data ({out['errors']})")
    return out


# --------------------------------------------------------------------------- #
# Build
# --------------------------------------------------------------------------- #
def _latest(series: dict | None):
    if not series:
        return None, None
    y = max(series, key=int)
    return int(y), series[y]


def build_health(raw: dict, countries: list[dict]) -> dict:
    ind = raw.get("indicators", {})
    causes = (raw.get("causes") or {}).get("countries", {})
    world = {}
    meta = {}
    for key, (code, label, unit, better, group, dec) in INDICATORS.items():
        y, v = _latest((ind.get(key) or {}).get("WORLD"))
        world[key] = {"year": y, "value": v}
        meta[key] = {"label": label, "unit": unit, "better": better, "group": group, "decimals": dec, "code": code}
    details, summary = {}, []
    for c in countries:
        iso = c["iso3"]
        vals = {}
        for key in INDICATORS:
            s = (ind.get(key) or {}).get(iso)
            y, v = _latest(s)
            if v is None:
                continue
            y10 = str(y - 10)
            vals[key] = {"year": y, "value": v, "value_10y": s.get(y10) if s else None}
        if "life_exp" not in vals:
            continue
        cz = causes.get(iso) or {}
        rec = {
            "iso3": iso, "name": c["name"], "flag": c.get("flag"), "region": c.get("region"),
            "gdp_rank": c["economy"].get("gdp_rank"), "gdp_per_capita": c["economy"].get("gdp_per_capita"),
            "values": vals,
            "life_trend": sorted([int(y), v] for y, v in (ind.get("life_exp") or {}).get(iso, {}).items()),
            "hale_trend": sorted([int(y), v] for y, v in (ind.get("hale") or {}).get(iso, {}).items()),
            "causes": [{"cause": t, "deaths": d, "share": s, "rate100k": r} for t, d, s, r in cz.get("causes", [])],
            "cause_groups": cz.get("groups") or {},
            "total_deaths": cz.get("total_deaths"),
        }
        le, hale = vals.get("life_exp", {}).get("value"), vals.get("hale", {}).get("value")
        rec["years_in_ill_health"] = round(le - hale, 1) if le and hale else None
        details[iso] = rec
        g = lambda k: vals.get(k, {}).get("value")  # noqa: E731
        summary.append({"iso3": iso, "name": c["name"], "flag": c.get("flag"), "region": c.get("region"),
                        "gdp_rank": rec["gdp_rank"], **{k: g(k) for k in INDICATORS},
                        "top_cause": rec["causes"][0]["cause"] if rec["causes"] else None})
    summary.sort(key=lambda r: r["gdp_rank"] or 999)
    return {"world": world, "meta": meta, "causes_year": (raw.get("causes") or {}).get("year"),
            "life_trend_world": sorted([int(y), v] for y, v in (ind.get("life_exp") or {}).get("WORLD", {}).items()),
            "countries": summary, "details": details, "errors": raw.get("errors") or {}}
