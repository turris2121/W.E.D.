"""Debt & capital flows: government debt, interest burden, bond yields, balance of
payments, reserves and debt sustainability (r - g) for the largest economies plus
Uruguay, Argentina, Switzerland and Turkey.

Sources (free, no API key):
  IMF DataMapper API (current editions incl. projections)
      Fiscal Monitor: gross debt, overall and primary balance, revenue
      World Economic Outlook: current account, real growth, inflation
      IMF reserve-adequacy ratios (ARA)
  OECD SDMX (Financial market statistics)  10-year and 3-month interest rates, monthly
  World Bank API                           FDI, portfolio flows, reserves, external debt
  data/raw/macro.json (Central banks tab)  headline debt and deficit (OECD Economic Outlook
      or IMF), reused read-only so both tabs show the same figures

Debt arithmetic (standard):  d_t - d_{t-1} = (r - g)/(1 + g) * d_{t-1} - pb_t
  d = debt/GDP, r = effective interest rate on debt, g = nominal GDP growth,
  pb = primary balance/GDP. Debt is stable when pb = (r - g)/(1 + g) * d.
Warning lights are fixed thresholds, not a forecast.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import time

COUNTRIES = ["USA", "CHN", "DEU", "JPN", "IND", "GBR", "FRA", "ITA", "CAN", "BRA", "RUS", "KOR",
             "MEX", "AUS", "ESP", "NLD", "SAU", "VNM", "CHE", "TUR", "URY", "ARG"]
EURO = {"DEU", "FRA", "ITA", "ESP", "NLD"}

IMF = "https://www.imf.org/external/datamapper/api/v1/{ind}"
IMF_IND = {
    # Fiscal Monitor (general government, % of GDP, same vintage as the WEO, with projections)
    "debt": "G_XWDG_G01_GDP_PT", "balance": "GGXCNL_G01_GDP_PT", "primary": "GGXONLB_G01_GDP_PT", "revenue": "GGR_G01_GDP_PT",
    "current_account": "BCA_NGDPD", "real_growth": "NGDP_RPCH", "inflation": "PCPIPCH",
    "reserves_ara": "Reserves_ARA", "reserves_std": "Reserves_STD", "reserves_months": "Reserves_M",
}
OECD_FIN = ("https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,/"
            "{areas}.M.IRLT+IR3TIB.......")
WB = "https://api.worldbank.org/v2/country/{iso}/indicator/{ind}"
WB_IND = {
    "fdi_in": "BX.KLT.DINV.WD.GD.ZS",       # FDI net inflows, % of GDP
    "fdi_out": "BM.KLT.DINV.WD.GD.ZS",      # FDI net outflows, % of GDP
    "portfolio_equity_in": "BX.PEF.TOTL.CD.WD",
    "reserves_usd": "FI.RES.TOTL.CD",       # total reserves incl. gold, US$
    "reserves_import_months": "FI.RES.TOTL.MO",
    "external_debt_gni": "DT.DOD.DECT.GN.ZS",   # low/middle income only
    "short_debt_reserves": "DT.DOD.DSTC.IR.ZS",  # short-term external debt, % of reserves
}
# Central banks tab (macro.json) area code -> the country it describes (euro area XM is not one country)
REUSABLE = {"OECD Economic Outlook", "IMF Fiscal Monitor (DataMapper)"}
MACRO_AREA = {"US": "USA", "CN": "CHN", "JP": "JPN", "GB": "GBR", "IN": "IND", "BR": "BRA", "CA": "CAN",
              "RU": "RUS", "KR": "KOR", "AU": "AUS", "MX": "MEX", "CH": "CHE"}


def _get(session, url, params=None, as_json=True, tries=3, timeout=120):
    last = None
    for a in range(tries):
        try:
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.json() if as_json else r.text
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(3 * (a + 1))
    raise RuntimeError(f"{url}: {last}")


def fetch_debt(session) -> dict:
    year = dt.date.today().year
    imf = {}
    core = {"debt", "balance", "primary", "revenue", "current_account", "real_growth", "inflation"}
    for key, ind in IMF_IND.items():
        try:
            vals = _get(session, IMF.format(ind=ind)).get("values", {}).get(ind, {})
        except RuntimeError as e:
            if key in core:  # fail the whole source so fetch_all keeps the previous (complete) cache
                raise RuntimeError(f"IMF DataMapper {ind} unavailable: {e}") from None
            print(f"    debt: IMF {ind} unavailable ({e})", flush=True)
            continue
        if key in core and not vals:
            raise RuntimeError(f"IMF DataMapper returned no values for {ind}")
        for iso in COUNTRIES:
            if iso in vals:
                imf.setdefault(iso, {})[key] = {y: round(v, 2) for y, v in vals[iso].items()
                                                if v is not None and 2010 <= int(y) <= year + 6}
    yields = {}
    try:
        text = _get(session, OECD_FIN.format(areas="+".join(COUNTRIES)),
                    {"startPeriod": f"{year - 6}-01", "format": "csv"}, as_json=False)
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("OBS_VALUE"):
                k = "y10" if r["MEASURE"] == "IRLT" else "y3m"
                yields.setdefault(r["REF_AREA"], {}).setdefault(k, []).append([r["TIME_PERIOD"], round(float(r["OBS_VALUE"]), 2)])
        for d in yields.values():
            for s in d.values():
                s.sort()
    except RuntimeError as e:  # keep the source; yields are optional, but say so
        print(f"    debt: OECD yields unavailable ({e})", flush=True)
    wb = {}
    for key, ind in WB_IND.items():
        data = _get(session, WB.format(iso=";".join(COUNTRIES), ind=ind),
                    {"format": "json", "date": f"{year - 10}:{year}", "per_page": 1000})
        for r in (data[1] if isinstance(data, list) and len(data) > 1 and data[1] else []):
            if r.get("value") is not None:
                wb.setdefault(r["countryiso3code"], {}).setdefault(key, {})[r["date"]] = round(r["value"], 2)
    if not imf:
        raise RuntimeError("IMF DataMapper returned no data")
    return {"imf": imf, "yields": yields, "wb": wb}


# --------------------------------------------------------------------------- #
def _latest(d: dict | None, upto: int | None = None):
    if not d:
        return None
    ys = sorted(y for y in d if upto is None or int(y) <= upto)
    return (ys[-1], d[ys[-1]]) if ys else None


def _light(key, label, value, unit, status, why, period=None):
    return {"key": key, "label": label, "value": value, "unit": unit, "status": status, "why": why, "period": period}


def _band(v, watch, concern, higher_is_worse=True):
    if v is None:
        return "na"
    if higher_is_worse:
        return "concern" if v >= concern else "watch" if v >= watch else "ok"
    return "concern" if v <= concern else "watch" if v <= watch else "ok"


def build_debt(raw: dict | None, countries: list[dict], macro: dict | None) -> dict:
    year = dt.date.today().year
    by_iso = {c["iso3"]: c for c in countries}
    raw = raw or {"imf": {}, "yields": {}, "wb": {}}
    fiscal = (macro or {}).get("fiscal", {})
    reuse = {iso: fiscal[a] for a, iso in MACRO_AREA.items() if a in fiscal}
    us10 = _latest(dict(raw["yields"].get("USA", {}).get("y10", [])))
    de10 = _latest(dict(raw["yields"].get("DEU", {}).get("y10", [])))
    out = []
    for iso in COUNTRIES:
        c = by_iso.get(iso, {})
        m = raw["imf"].get(iso, {})
        adv = c.get("income_level") == "High income" and iso not in ("SAU", "URY")
        # headline (reused from the Central banks tab where it has this country)
        cb = reuse.get(iso)
        # Reuse the Central banks tab's figures when they come from the same current sources used here
        # (OECD Economic Outlook, or the IMF Fiscal Monitor via DataMapper); skip older fallbacks.
        cb_src = (cb or {}).get("source", {}).get("debt")
        if cb and cb_src not in REUSABLE:
            cb = None
        head_debt = _latest(cb["debt"], year) if cb and cb.get("debt") else _latest(m.get("debt"), year)
        head_bal = _latest(cb["balance"], year) if cb and cb.get("balance") else _latest(m.get("balance"), year)
        head_src = f"{cb_src} (same as the Central banks tab)" if cb and cb.get("debt") else "IMF Fiscal Monitor"

        # sustainability (all IMF WEO, same vintage)
        y = str(year)
        yp = str(year - 1)
        debt, primary, bal, rev = (m.get(k, {}) for k in ("debt", "primary", "balance", "revenue"))
        g_real, infl = m.get("real_growth", {}).get(y), m.get("inflation", {}).get(y)
        g = ((1 + g_real / 100) * (1 + infl / 100) - 1) if g_real is not None and infl is not None else None
        interest = round(primary[y] - bal[y], 2) if y in primary and y in bal else None
        r_eff = (interest / 100 * (1 + g) / (debt[yp] / 100)) if interest is not None and g is not None and debt.get(yp) else None
        r_minus_g = round(100 * (r_eff - g), 2) if r_eff is not None else None
        pb_star = round(100 * (r_eff - g) / (1 + g) * debt[yp] / 100, 2) if r_eff is not None else None
        primary_gap = round(pb_star - primary[y], 2) if pb_star is not None and y in primary else None
        int_rev = round(100 * interest / rev[y], 1) if interest is not None and rev.get(y) else None
        last_proj = max(debt) if debt else None
        debt_change = round(debt[last_proj] - debt[y], 1) if debt and y in debt and last_proj else None

        # markets
        yl = raw["yields"].get(iso, {})
        y10, y3m = _latest(dict(yl.get("y10", []))), _latest(dict(yl.get("y3m", [])))
        bench, bench_name = (de10, "German Bund") if iso in EURO - {"DEU"} else (us10, "US Treasury")
        spread = round(y10[1] - bench[1], 2) if y10 and bench and iso not in ("USA", "DEU") else None
        term = round(y10[1] - y3m[1], 2) if y10 and y3m else None

        # external
        w = raw["wb"].get(iso, {})
        ca = _latest(m.get("current_account"), year)
        ara = _latest(m.get("reserves_ara"))
        std = _latest(w.get("short_debt_reserves"))
        ext = _latest(w.get("external_debt_gni"))

        d_now = head_debt[1] if head_debt else None
        high_infl = infl is not None and infl > 15
        HI_WHY = (f"Not meaningful here: with {infl:.0f}% inflation, nominal growth shrinks local-currency debt fast, "
                  "but not debt in dollars, and high inflation is itself the crisis.") if high_infl else ""
        lights = [
            _light("debt", "Debt level", d_now, "% of GDP",
                   _band(d_now, 90, 120) if adv else _band(d_now, 60, 90),
                   ("Rich countries borrow more cheaply; above ~90% (advanced) or ~60% (emerging) debt leaves less room for "
                    "the next crisis."), head_debt and head_debt[0]),
            _light("interest", "Net interest burden", int_rev, "% of government revenue",
                   _band(int_rev, 10, 15),
                   "Share of revenue spent on interest (net of interest the government earns; can be negative) before schools or pensions.",
                   y if int_rev is not None else None),
            _light("rg", "Interest vs growth (r − g)", r_minus_g, "pp",
                   "na" if r_minus_g is None or high_infl else "concern" if r_minus_g >= 2 else "watch" if r_minus_g > 0 else "ok",
                   HI_WHY or "When the interest rate on debt (r) exceeds nominal growth (g), debt grows by itself unless the government runs a surplus.",
                   y if r_minus_g is not None else None),
            _light("gap", "Effort needed to stabilise debt", primary_gap, "pp of GDP",
                   "na" if high_infl else _band(primary_gap, 1, 3),
                   HI_WHY or "Primary balance (before interest) needed to keep debt/GDP stable, minus the actual one. Positive = debt ratio is rising.",
                   y if primary_gap is not None else None),
            _light("path", "Debt path (IMF projection)", debt_change, f"pp change {y}–{last_proj}" if last_proj else "pp",
                   _band(debt_change, 5, 15), "Where the IMF expects debt/GDP to go with current policies.", last_proj),
            _light("spread", "Market risk premium", spread, f"pp over {bench_name}",
                   _band(spread, 3, 6),
                   "What investors charge on top of the safest borrower. Spikes signal doubts (Italy 2011, UK 2022).",
                   y10 and y10[0]),
            _light("ca", "Current account", ca and ca[1], "% of GDP",
                   "na" if not ca else "concern" if ca[1] <= -5 else "watch" if ca[1] <= -3 else "ok",
                   "A deficit must be financed by foreign money every year; large deficits make a country vulnerable to sudden stops.",
                   ca and ca[0]),
            _light("reserves", "Reserve buffer (IMF ARA)", ara and ara[1], "× the IMF adequacy metric",
                   "na" if not ara else "concern" if ara[1] < 0.8 else "watch" if ara[1] < 1 else "ok",
                   "Emerging markets: reserves compared with what a crisis could drain (short-term debt, deposits, exports). 1–1.5× is considered adequate.",
                   ara and ara[0]),
        ]
        counts = {s: sum(1 for light in lights if light["status"] == s) for s in ("ok", "watch", "concern", "na")}

        def series(d):
            return sorted([int(k), v] for k, v in (d or {}).items())

        out.append({
            "iso3": iso, "name": {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}.get(iso, c.get("name", iso)),
            "flag": c.get("flag"), "advanced": adv,
            "headline": {"debt": head_debt, "balance": head_bal, "source": head_src, "shared_with_central_banks": bool(cb)},
            "sustain": {"year": y, "interest_gdp": interest, "int_rev": int_rev, "r_eff": r_eff and round(100 * r_eff, 2),
                        "g": g and round(100 * g, 2), "r_minus_g": r_minus_g, "pb_star": pb_star,
                        "primary": primary.get(y), "primary_gap": primary_gap, "debt_prev": debt.get(yp),
                        "inflation": infl, "real_growth": g_real, "high_inflation": high_infl},
            "debt_series": series(debt), "balance_series": series(bal), "projection_from": year,
            "current_account_series": series(m.get("current_account")),
            "y10": y10, "y3m": y3m, "spread": spread, "bench": bench_name if spread is not None else None, "term_spread": term,
            "y10_series": yl.get("y10", [])[-72:], "y3m_series": yl.get("y3m", [])[-72:],
            "external": {"fdi_in": series(w.get("fdi_in")), "fdi_out": series(w.get("fdi_out")),
                         "portfolio_equity_in": series(w.get("portfolio_equity_in")),
                         "reserves_usd": _latest(w.get("reserves_usd")), "reserves_import_months": _latest(w.get("reserves_import_months")),
                         "external_debt_gni": ext, "short_debt_reserves": std,
                         "reserves_ara": ara, "reserves_std_imf": _latest(m.get("reserves_std"))},
            "lights": lights, "light_counts": counts,
        })
    return {"year": year, "countries": out}
