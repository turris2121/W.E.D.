"""Private banks: market structure, rules (deposit insurance, licensing, resolution)
and rule-based bank-run warning lights for the largest economies plus Uruguay,
Argentina and Switzerland.

Sources (free, no API key):
  World Bank API (Global Financial Development + WDI)   concentration, foreign banks,
      branches, accounts, credit to the private sector, capital, bad loans
  IMF Financial Soundness Indicators (via DBnomics)     quarterly capital, bad loans,
      liquidity, profitability, deposit funding, dollarisation
  scripts/banking_rules.json (hand-maintained)          deposit insurance, licensing,
      resolution regime, crisis history
  site/data/central_banks.json (this repo)              12-month policy-rate change

The warning lights are transparent thresholds, not a forecast. Bank runs are about a
single bank's depositors, so the page also explains what to check bank by bank.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

COUNTRIES = ["USA", "CHN", "DEU", "JPN", "IND", "GBR", "FRA", "ITA", "CAN", "BRA", "RUS", "KOR",
             "MEX", "AUS", "ESP", "NLD", "SAU", "VNM", "CHE", "URY", "ARG"]
RULES_FILE = Path(__file__).resolve().parent / "banking_rules.json"

WB = "https://api.worldbank.org/v2/country/{iso}/indicator/{ind}"
WB_INDICATORS = {
    "top3_share": "GFDD.OI.01",        # assets of the 3 largest banks, % of commercial bank assets
    "top5_share": "GFDD.OI.06",
    "foreign_banks_share": "GFDD.OI.15",
    "z_score": "GFDD.SI.01",           # distance to default
    "branches_per_100k": "FB.CBK.BRCH.P5",
    "account_ownership": "FX.OWN.TOTL.ZS",
    "private_credit_gdp": "FD.AST.PRVT.GD.ZS",
    "capital_to_assets": "FB.BNK.CAPA.ZS",
    "npl_wb": "FB.AST.NPER.ZS",
    "deposits_gdp": "GFDD.OI.02",
}
DBN = "https://api.db.nomics.world/v22/series"
FSI = {  # IMF FSI code -> our key (deposit takers, percent)
    "FSKRC_PT": "capital_rwa", "FSCET_PT": "cet1_rwa", "FSANL_PT": "npl", "FSLS_PT": "liquid_st",
    "FSLT_PT": "liquid_assets", "FSERA_PT": "roa", "FSERE_PT": "roe", "FSCD_PT": "deposits_to_loans",
    "FSLE_PT": "large_exposures", "FSFCD_PT": "fx_liabilities", "FSFC_PT": "fx_loans", "FSKA_PT": "capital_assets",
}


def _get(session, url, params=None, tries=3, timeout=120):
    last = None
    for a in range(tries):
        try:
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.json()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(3 * (a + 1))
    raise RuntimeError(f"{url}: {last}")


def fetch_banking(session, iso2: dict) -> dict:
    """iso2: {ISO3: ISO2} from the country list (the IMF uses 2-letter codes)."""
    wb = {}
    for key, ind in WB_INDICATORS.items():
        data = _get(session, WB.format(iso=";".join(COUNTRIES), ind=ind),
                    {"format": "json", "mrnev": 1, "per_page": 100})
        for r in (data[1] if isinstance(data, list) and len(data) > 1 and data[1] else []):
            if r.get("value") is not None:
                wb.setdefault(r["countryiso3code"], {})[key] = {"value": round(r["value"], 2), "year": int(r["date"])}
    fsi = {}
    ids = [f"IMF/FSI/Q.{iso2[c]}.{code}" for c in COUNTRIES if iso2.get(c) for code in FSI]
    for i in range(0, len(ids), 60):
        data = _get(session, DBN, {"series_ids": ",".join(ids[i:i + 60]), "observations": 1, "limit": 100})
        for s in data.get("series", {}).get("docs", []):
            _, a2, code = s["series_code"].split(".", 2)
            pts = [[p, round(float(v), 2)] for p, v in zip(s.get("period", []), s.get("value", []))
                   if v not in (None, "NA") and p >= "2019"]
            if pts:
                fsi.setdefault(a2, {})[FSI[code]] = pts[-12:]  # last 3 years of quarters
    if not wb and not fsi:
        raise RuntimeError("no banking data from World Bank or IMF")
    return {"wb": wb, "fsi": fsi}


# --------------------------------------------------------------------------- #
# Warning lights: (key, label, value, status, why). status: ok | watch | concern | na
# --------------------------------------------------------------------------- #
def _light(key, label, value, unit, status, why, period=None):
    return {"key": key, "label": label, "value": value, "unit": unit, "status": status, "why": why, "period": period}


def _band(v, watch, concern, higher_is_worse=True):
    if v is None:
        return "na"
    if higher_is_worse:
        return "concern" if v >= concern else "watch" if v >= watch else "ok"
    return "concern" if v <= concern else "watch" if v <= watch else "ok"


def lights(c: dict) -> list[dict]:
    f, w, r = c["fsi_latest"], c["structure"], c["rules"]
    out = []
    cap = f.get("capital_rwa")
    out.append(_light("capital", "Capital cushion", cap and cap["value"], "% of risk-weighted assets",
                      _band(cap and cap["value"], 15, 12, higher_is_worse=False),
                      "Equity that absorbs losses before depositors are hit. Basel III minimum ~10.5% with buffers; under 12% is thin.",
                      cap and cap["period"]))
    npl = f.get("npl") or ({"value": w["npl_wb"]["value"], "period": str(w["npl_wb"]["year"])} if w.get("npl_wb") else None)
    out.append(_light("npl", "Bad loans", npl and npl["value"], "% of loans not being repaid",
                      _band(npl and npl["value"], 3, 5),
                      "Loans that have stopped paying eat into capital. Above 5% usually signals stress.", npl and npl["period"]))
    liq = f.get("liquid_st")
    out.append(_light("liquidity", "Cash for withdrawals", liq and liq["value"], "liquid assets, % of short-term liabilities",
                      _band(liq and liq["value"], 30, 20, higher_is_worse=False),
                      "How much of the money that can leave quickly is covered by cash and sellable bonds. Definitions vary by country.",
                      liq and liq["period"]))
    dl = f.get("deposits_to_loans")
    out.append(_light("funding", "Funded by deposits", dl and dl["value"], "customer deposits, % of loans",
                      _band(dl and dl["value"], 85, 65, higher_is_worse=False),
                      "Below 100% the banks lend more than they hold in deposits and rely on market funding, which can vanish overnight (Northern Rock 2007).",
                      dl and dl["period"]))
    fx = f.get("fx_liabilities")
    st = _band(fx and fx["value"], 20, 40)
    why = "If deposits are in dollars, the central bank cannot print them in a run (Uruguay 2002, Argentina 2001)."
    if r.get("global_banks") and st == "concern":
        st = "watch"
        why = ("High, but mostly the foreign business of global banks, matched by foreign-currency assets and backed "
               "by central-bank swap lines. That is not the same as households saving in dollars.")
    out.append(_light("dollar", "Dollarised deposits", fx and fx["value"], "% of liabilities in foreign currency",
                      st, why, fx and fx["period"]))
    rc = c.get("rate_change_12m")
    out.append(_light("rates", "Interest-rate shock", rc, "pp change in policy rate over 12 months",
                      "na" if rc is None else "concern" if rc >= 2 else "watch" if rc >= 1 else "ok",
                      "Fast rate rises cut the value of bonds banks hold. Those hidden losses sank SVB in 2023.", c.get("rate_period")))
    top5 = w.get("top5_share")
    out.append(_light("concentration", "Few big players", top5 and top5["value"], "% of assets in the 5 largest banks",
                      "na" if not top5 else "watch" if top5["value"] >= 85 else "ok",
                      "When a handful of banks hold everything, one bank's problem is the system's problem (too big to fail).",
                      top5 and str(top5["year"])))
    cov = c.get("coverage_vs_income")
    out.append(_light("insurance", "Deposit insurance cover", cov, "× income per person",
                      "na" if cov is None else "concern" if cov < 1 else "watch" if cov < 2 else "ok",
                      "Insured savers have no reason to run. Low cover relative to incomes means more money is at risk.", None))
    return out


def build_banking(raw: dict | None, countries: list[dict], central_banks: list[dict] | None) -> list[dict]:
    rules_all = json.loads(RULES_FILE.read_text())
    eu = rules_all.get("_eu", {})
    by_iso = {c["iso3"]: c for c in countries}
    raw = raw or {"wb": {}, "fsi": {}}
    rate = {}
    for b in central_banks or []:
        for iso in b.get("countries", []):
            rate[iso] = (b.get("rate_change_12m"), b.get("rate_period"), b.get("short"))
    out = []
    for iso in COUNTRIES:
        c = by_iso.get(iso, {})
        e = c.get("economy", {})
        rules = dict(rules_all.get(iso, {}))
        if rules.get("eu"):
            rules = {**{"license": eu.get("license"), "resolution": eu.get("resolution"), "payout": "Within 7 working days"}, **rules}
            rules["eu_rule"] = eu.get("deposit")
        fsi = raw["fsi"].get(c.get("iso2", ""), {})
        latest = {k: {"value": v[-1][1], "period": v[-1][0]} for k, v in fsi.items() if v}
        cur = (e.get("currencies") or [{}])[0]
        per_usd = cur.get("per_usd") if cur.get("code") == rules.get("currency") else None
        limit_usd = round(rules["limit_local"] / per_usd) if rules.get("limit_local") and per_usd else None
        # Where most deposits are in dollars with a lower dollar cap (Uruguay), that cap is what savers rely on.
        cover_usd = min(limit_usd, rules["fx_limit_usd"]) if limit_usd and rules.get("fx_limit_usd") else limit_usd
        gdppc = e.get("gdp_per_capita")
        rc = rate.get(iso, (None, None, None))
        rec = {
            "iso3": iso, "name": {"CHN": "China", "KOR": "South Korea", "RUS": "Russia"}.get(iso, c.get("name", iso)),
            "flag": c.get("flag"), "gdp_per_capita": gdppc, "currency": rules.get("currency"),
            "structure": raw["wb"].get(iso, {}), "fsi_latest": latest, "fsi_history": fsi, "rules": rules,
            "deposit_limit_usd": limit_usd,
            "coverage_vs_income": round(cover_usd / gdppc, 1) if cover_usd and gdppc else None,
            "rate_change_12m": rc[0], "rate_period": rc[1], "central_bank": rc[2],
        }
        rec["lights"] = lights(rec)
        n = {s: sum(1 for light in rec["lights"] if light["status"] == s) for s in ("ok", "watch", "concern", "na")}
        rec["light_counts"] = n
        out.append(rec)
    return out
