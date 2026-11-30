"""Fiscal policy of the 25 largest economies (by GDP, from the country list).

Sources (free, no API key):
  IMF DataMapper, Fiscal Monitor (current edition, projections to 5 years ahead)
      revenue, expenditure, overall / primary / cyclically adjusted primary balance, gross debt
  World Bank API (IMF Government Finance Statistics)   what taxes are made of and what the
      money is spent on (shares of revenue / expense), tax revenue % GDP, military spending
  OECD SDMX                                             statutory corporate income tax rate

Fiscal stance (standard IMF reading): fiscal impulse = minus the change in the cyclically adjusted
primary balance (CAPB). Positive = the budget adds demand (expansionary); negative = it withdraws
demand (consolidation). |impulse| < 0.3 pp of GDP is treated as neutral.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import time

N = 25
IMF = "https://www.imf.org/external/datamapper/api/v1/{ind}"
IMF_IND = {
    "revenue": "GGR_G01_GDP_PT", "spending": "G_X_G01_GDP_PT", "balance": "GGXCNL_G01_GDP_PT",
    "primary": "GGXONLB_G01_GDP_PT", "capb": "GGCBP_G01_PGDP_PT", "debt": "G_XWDG_G01_GDP_PT",
}
WB = "https://api.worldbank.org/v2/country/all/indicator/{ind}"
WB_IND = {
    "tax_gdp": "GC.TAX.TOTL.GD.ZS",            # tax revenue, % of GDP (central government)
    "tax_income": "GC.TAX.YPKG.RV.ZS",         # taxes on income, profits and capital gains, % of revenue
    "tax_goods": "GC.TAX.GSRV.RV.ZS",          # taxes on goods and services (VAT, excise), % of revenue
    "tax_trade": "GC.TAX.INTT.RV.ZS",          # taxes on international trade, % of revenue
    "social_contrib": "GC.REV.SOCL.ZS",        # social contributions, % of revenue
    "x_wages": "GC.XPN.COMP.ZS",               # compensation of employees, % of expense
    "x_interest": "GC.XPN.INTP.ZS",            # interest payments, % of expense
    "x_transfers": "GC.XPN.TRFT.ZS",           # subsidies and other transfers, % of expense
    "x_goods": "GC.XPN.GSRV.ZS",               # goods and services, % of expense
    "military": "MS.MIL.XPND.GD.ZS",           # military expenditure, % of GDP (SIPRI)
}
OECD_CIT = ("https://sdmx.oecd.org/public/rest/data/OECD.CTP.TPS,DSD_TAX_CIT@DF_CIT,/"
            "{areas}.A.CIT........")


def _get(session, url, params=None, as_json=True, tries=4, timeout=120, pause=0.0):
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


def fetch_fiscal(session, top: list[str]) -> dict:
    """top = ISO3 codes of the largest economies (a few spare beyond N in case some lack data)."""
    year = dt.date.today().year
    imf = {}
    for key, ind in IMF_IND.items():
        vals = _get(session, IMF.format(ind=ind)).get("values", {}).get(ind, {})
        if key in ("revenue", "spending", "balance", "debt") and not vals:
            raise RuntimeError(f"IMF DataMapper returned no values for {ind}")  # keep the previous cache
        for iso in top:
            if iso in vals:
                imf.setdefault(iso, {})[key] = {y: round(v, 2) for y, v in vals[iso].items()
                                                if v is not None and year - 12 <= int(y) <= year + 6}
    wb, errors = {}, {}
    for key, ind in WB_IND.items():
        try:
            data = _get(session, WB.format(ind=ind), {"format": "json", "mrnev": 1, "per_page": 400}, pause=2.5)
            for r in (data[1] if isinstance(data, list) and len(data) > 1 and data[1] else []):
                if r.get("value") is not None and r.get("countryiso3code") in top:
                    wb.setdefault(r["countryiso3code"], {})[key] = {"value": round(r["value"], 2), "year": int(r["date"])}
        except Exception as e:  # noqa: BLE001
            errors[f"wb:{key}"] = str(e)[:200]
    cit = {}
    try:
        text = _get(session, OECD_CIT.format(areas="+".join(top)), {"startPeriod": year - 4, "format": "csv"}, as_json=False)
        for r in csv.DictReader(io.StringIO(text)):
            if r.get("TARGETING") == "ST" and r.get("OBS_VALUE"):
                y = int(r["TIME_PERIOD"])
                if r["REF_AREA"] not in cit or y > cit[r["REF_AREA"]]["year"]:
                    cit[r["REF_AREA"]] = {"value": round(float(r["OBS_VALUE"]), 2), "year": y}
    except Exception as e:  # noqa: BLE001
        errors["oecd_cit"] = str(e)[:200]
    return {"imf": imf, "wb": wb, "cit": cit, "errors": errors}


def top_economies(countries: list[dict], n: int) -> list[str]:
    ranked = sorted((c for c in countries if (c.get("economy") or {}).get("gdp_rank")), key=lambda c: c["economy"]["gdp_rank"])
    return [c["iso3"] for c in ranked[:n]]


def _stance(imp):
    if imp is None:
        return None
    return "expansionary" if imp >= 0.3 else "consolidating" if imp <= -0.3 else "neutral"


def build_fiscal(raw: dict, countries: list[dict]) -> dict:
    year = dt.date.today().year
    y, yp, yn = str(year), str(year - 1), str(year + 1)
    by_iso = {c["iso3"]: c for c in countries}
    out = []
    for iso in top_economies(countries, N):
        c, m, w = by_iso.get(iso, {}), raw["imf"].get(iso, {}), raw["wb"].get(iso, {})
        e = c.get("economy", {})
        g = lambda k, yr=y: (m.get(k) or {}).get(yr)  # noqa: E731
        imp = round(-(g("capb") - g("capb", yp)), 2) if g("capb") is not None and g("capb", yp) is not None else None
        imp_next = round(-(g("capb", yn) - g("capb")), 2) if g("capb", yn) is not None and g("capb") is not None else None
        interest = round(g("primary") - g("balance"), 2) if g("primary") is not None and g("balance") is not None else None
        tax_mix = {k: w.get(k) for k in ("tax_income", "tax_goods", "social_contrib", "tax_trade")}
        known = sum(v["value"] for v in tax_mix.values() if v)
        out.append({
            "iso3": iso, "name": {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}.get(iso, c.get("name", iso)),
            "flag": c.get("flag"), "gdp_rank": e.get("gdp_rank"), "gdp_usd": e.get("gdp_usd"),
            "year": year, "revenue": g("revenue"), "spending": g("spending"), "balance": g("balance"), "primary": g("primary"),
            "interest": interest, "capb": g("capb"), "debt": g("debt"), "debt_prev": g("debt", yp),
            "impulse": imp, "stance": _stance(imp), "impulse_next": imp_next, "stance_next": _stance(imp_next),
            "series": {k: sorted([int(a), b] for a, b in (m.get(k) or {}).items()) for k in ("revenue", "spending", "balance", "debt")},
            "tax_gdp": w.get("tax_gdp"), "tax_mix": tax_mix, "tax_other": round(max(0, 100 - known), 1) if known else None,
            "spend_mix": {k: w.get(k) for k in ("x_wages", "x_goods", "x_interest", "x_transfers")},
            "military": w.get("military"), "corporate_tax": raw.get("cit", {}).get(iso),
        })
    return {"year": year, "countries": out, "errors": raw.get("errors", {})}
