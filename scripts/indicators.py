"""Indicators bundle: what moves each currency, country by country (the Mexico tab's method for the other large
economies). For each currency: a correlation matrix between the country's own variables and its currency, from
yearly changes, each variable against the currency, and the best 1-3 variable combinations.
Mexico has its own, richer module (scripts/mexico.py, Banxico + INEGI); this one covers the rest of the 25 largest
economies. Euro members share one Euro area entry; Saudi Arabia is left out (riyal fixed at 3.75 per US$ since 1986).

Sources:
  FRED API (FRED_KEY; St. Louis Fed, mirrors OECD and IMF series): exchange rates, overnight / 3-month / 10-year
    rates, unemployment, industrial production, exports and imports in US$, reserves, consumer confidence, US series
  IMF World Economic Outlook (DataMapper, no key): GDP growth, current account, government debt and budget balance
  World Bank (no key): foreign direct investment, remittances, terms of trade
  IMF data API (SDMX 3.0, api.imf.org, no key), Argentina and India: quarterly balance of payments (foreign portfolio
    and direct investment inflows, residents' purchases of foreign currency), IMF estimates of central-bank FX
    intervention, export and import volumes, money-market rate, monetary base, unemployment
  Already in the dashboard (site/data/ts/<ISO3>.json): BIS inflation and policy rates, BIS exchange rates and the
    trade-weighted dollar, OECD stock indexes, BIS credit gap, real house prices
Output: site/data/indicators/<code>.json (same layout as site/data/mexico.json) and site/data/indicators/index.json.
"""
from __future__ import annotations

import datetime as dt
import html
import itertools
import json
import math
import os
import re
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
FRED = "https://api.stlouisfed.org/fred/series/observations"
IMF = "https://www.imf.org/external/datamapper/api/v1/{code}"
IMF_SDMX = "https://api.imf.org/external/sdmx/3.0/data/dataflow/IMF.STA/{flow}/+/{key}"
WB = "https://api.worldbank.org/v2/country/all/indicator/{code}"
FIRST_YEAR = 1999  # yearly changes from 2000
# converted into US$ at the exchange rate (or a ratio with US$ GDP): part of their link with the currency is the
# conversion itself, as with Mexico's peso-denominated series. Flagged in the tab; not for the US.
CONVERTED = {"exports", "imports", "trade_bal", "reserves", "fdi", "remit"}

# variable id: (label, group, transform)   transform: pct = % change, pts = change in points, peso = currency per US$
VARS = {
    "fx": ("Currency vs US$ (+ = stronger)", "Currency", "peso"),
    "policy": ("Central bank rate", "Interest rates", "pts"),
    "r3m": ("3-month interest rate", "Interest rates", "pts"),
    "r10": ("10-year government bond yield", "Interest rates", "pts"),
    "money_mkt": ("Money market rate", "Interest rates", "pts"),
    "real_rate": ("Real interest rate (3-month − inflation)", "Interest rates", "pts"),
    "infl": ("Inflation (y/y)", "Prices", "pts"),
    "gdp": ("GDP growth", "Activity", "pts"),
    "ip": ("Industrial production", "Activity", "pct"),
    "unemp": ("Unemployment rate", "Activity", "pts"),
    "confidence": ("Consumer confidence", "Activity", "pct"),
    "exports": ("Exports (US$)", "External", "pct"),
    "imports": ("Imports (US$)", "External", "pct"),
    "trade_bal": ("Trade balance (US$)", "External", "pts"),
    "ca": ("Current account (% of GDP)", "External", "pts"),
    "fdi": ("Foreign direct investment (% of GDP)", "External", "pts"),
    "remit": ("Remittances received (US$)", "External", "pct"),
    "tot": ("Terms of trade", "External", "pct"),
    "reserves": ("International reserves (US$)", "External", "pct"),
    "exp_vol": ("Export volumes", "External", "pct"),
    "imp_vol": ("Import volumes", "External", "pct"),
    "portfolio_in": ("Foreign portfolio inflows (US$)", "Capital flows", "pts"),
    "fdi_in": ("Foreign direct investment inflows (US$)", "Capital flows", "pts"),
    "fx_buying": ("Residents' purchases of foreign currency (US$)", "Capital flows", "pts"),
    "fxi": ("Central bank FX intervention (% of GDP)", "Capital flows", "pts"),
    "debt": ("Government debt (% of GDP)", "Public finances & credit", "pts"),
    "balance": ("Budget balance (% of GDP)", "Public finances & credit", "pts"),
    "credit_gap": ("Credit-to-GDP gap", "Public finances & credit", "pts"),
    "base": ("Monetary base (local currency)", "Public finances & credit", "pct"),
    "stocks": ("Stock market", "Markets", "pct"),
    "house": ("Real house prices", "Markets", "pct"),
}
# FRED templates by country code ({c}: 2-letter OECD code, {c3}: ISO3)
FRED_STD = {"fx": "CCUSMA02{c}M618N", "r3m": "IR3TIB01{c}M156N", "r10": "IRLTLT01{c}M156N", "unemp": "LRHUTTTT{c}M156S",
            "ip": "{c3}PROINDMISMEI", "confidence": "CSCICP03{c}M665S", "exports": "XTEXVA01{c}M667S", "imports": "XTIMVA01{c}M667S",
            "reserves": "TRESEG{c}M052N", "policy_alt": "IRSTCI01{c}M156N"}
IMF_CODES = {"gdp": "NGDP_RPCH", "ca": "BCA_NGDPD", "debt": "GGXWDG_NGDP", "balance": "GGXCNL_NGDP", "gdp_usd": "NGDPD"}  # gdp_usd scales quarterly flows
WB_CODES = {"fdi": "BX.KLT.DINV.WD.GD.ZS", "remit": "BX.TRF.PWKR.CD.DT", "tot": "TT.PRI.MRCH.XD.WD"}
TS_VARS = {"policy": "policy", "infl": "infl", "credit_gap": "credit_gap", "stocks": "stocks", "house": "house", "r10": "y10", "r3m": "y3m", "unemp": "unemp"}

# code: name, currency, FRED code, ISO3 for the ts bundle / IMF / World Bank, overrides {var: ("fred"|"ts", series)}, notes
COUNTRIES = {
    "USA": ("United States", "US dollar (trade-weighted)", "US", "USA", "USA", "USA",
            {"fx": ("ts", "neer"), "policy": ("fred", "FEDFUNDS"), "r3m": ("fred", "TB3MS"), "r10": ("fred", "GS10"), "infl_index": ("fred", "CPIAUCSL"),
             "unemp": ("fred", "UNRATE"), "ip": ("fred", "INDPRO"), "confidence": ("fred", "UMCSENT"), "reserves": None},
            "The dollar can't be measured against itself, so here it is the BIS trade-weighted index against the US's trading partners (+ = stronger)."),
    "EUR": ("Euro area", "euro", "EZ", "EA", "EURO", "EMU",
            {"fx": ("fred", "DEXUSEU"), "infl_index": ("fred", "CP0000EZ19M086NEST"), "ip": ("fred", "EA19PRINTO01IXOBSAM"), "reserves": None,
             "r10": ("fred", "IRLTLT01EZM156N"), "r3m": ("fred", "IR3TIB01EZM156N"), "unemp": ("fred", "LRHUTTTTEZM156S")},
            "One entry for the 20 euro members (Germany, France, Italy, Spain, the Netherlands, Belgium and Ireland among the 25 largest). Euro-area aggregates; the euro started in 1999."),
    "CHN": ("China", "yuan", "CN", "CHN", "CHN", "CHN", {"ip": None, "unemp": None},
            "China manages its exchange rate (a daily fixing and a band), so the yuan moves less freely than the other currencies here."),
    "JPN": ("Japan", "yen", "JP", "JPN", "JPN", "JPN", {}, ""),
    "GBR": ("United Kingdom", "pound", "GB", "GBR", "GBR", "GBR", {}, ""),
    "IND": ("India", "rupee", "IN", "IND", "IND", "IND",
            {"unemp": None, "r3m": None, "portfolio_in": ("imfx", "BOP", "IND.L_NIL_T.P_F.USD.Q"), "fdi_in": ("imfx", "BOP", "IND.L_NIL_T.D_F.USD.Q"),
             "fxi": ("imfx", "WPFXI", "IND.FXI_SPOT_PROXY_GDP.Q"), "exp_vol": ("imfx", "ITG", "IND.XG_VI.FOB_IX.Q"), "imp_vol": ("imfx", "ITG", "IND.MG_VI.CIF_IX.Q")}, "India's monthly data are thinner: no long official unemployment or 3-month rate series."),
    "RUS": ("Russia", "rouble", "RU", "RUS", "RUS", "RUS", {},
            "Russia has published much less data since 2022, and capital controls and sanctions have moved the rouble since then. Read with care."),
    "CAN": ("Canada", "Canadian dollar", "CA", "CAN", "CAN", "CAN", {}, ""),
    "BRA": ("Brazil", "real", "BR", "BRA", "BRA", "BRA", {}, ""),
    "KOR": ("South Korea", "won", "KR", "KOR", "KOR", "KOR", {}, ""),
    "AUS": ("Australia", "Australian dollar", "AU", "AUS", "AUS", "AUS", {"ip": ("fred", "AUSPROINDQISMEI")}, ""),
    "TUR": ("Turkey", "lira", "TR", "TUR", "TUR", "TUR", {},
            "The lira lost most of its value in these years, with very high inflation since 2021, so a few crisis years weigh heavily on the correlations."),
    "IDN": ("Indonesia", "rupiah", "ID", "IDN", "IDN", "IDN", {}, ""),
    "CHE": ("Switzerland", "Swiss franc", "CH", "CHE", "CHE", "CHE", {"ip": ("fred", "CHEPROINDQISMEI")}, ""),
    "POL": ("Poland", "zloty", "PL", "POL", "POL", "POL", {}, ""),
    "ARG": ("Argentina", "Argentine peso", "AR", "ARG", "ARG", "ARG",
            {"fx": ("ts", "fx_usd"), "portfolio_in": ("imfx", "BOP", "ARG.L_NIL_T.P_F.USD.Q"), "fdi_in": ("imfx", "BOP", "ARG.L_NIL_T.D_F.USD.Q"),
             "fx_buying": ("imfx", "BOP", "ARG.A_NFA_T.O_F2_S1Z.USD.Q"), "fxi": ("imfx", "WPFXI", "ARG.FXI_SPOT_PROXY_GDP.Q"),
             "exp_vol": ("imfx", "ITG", "ARG.XG_VI.FOB_IX.Q"), "imp_vol": ("imfx", "ITG", "ARG.MG_VI.CIF_IX.Q"),
             "money_mkt": ("imfx", "MFS_IR", "ARG.MMRT_RT_PT_A_PT.Q"), "base": ("imfx", "MFS_MA", "ARG.BM_MAI.XDC.Q"),
             "unemp": ("imfx", "LS", "ARG.U.PT.Q")},
            "Argentina had capital controls (the 'cepo') and parallel exchange rates for much of this period; this is the official rate. A few crisis years (2002, 2014, 2018–19, 2023) dominate the correlations."),
    "SWE": ("Sweden", "krona", "SE", "SWE", "SWE", "SWE", {}, ""),
}


def _key(name: str) -> str | None:
    v = os.environ.get(name)
    env = ROOT / ".env"
    if not v and env.exists():
        for line in env.read_text().splitlines():
            if line.strip().startswith(name + "="):
                v = line.split("=", 1)[1].strip()
    return v or None


# IMF balance-of-payments capital flows for every country (data API, no key); EUR is the euro area aggregate G163
IMFX_STD = {"portfolio_in": ("BOP", "{i}.L_NIL_T.P_F.USD.Q"), "fdi_in": ("BOP", "{i}.L_NIL_T.D_F.USD.Q"),
            "fx_buying": ("BOP", "{i}.A_NFA_T.O_F2_S1Z.USD.Q"), "fxi": ("WPFXI", "{i}.FXI_SPOT_PROXY_GDP.Q")}
IMFX_MISSING = {("USA", "fxi"), ("EUR", "fxi"), ("JPN", "fxi"), ("GBR", "fxi"), ("CHN", "fx_buying"), ("GBR", "fx_buying"), ("IND", "fx_buying")}
for _code, _cfg in COUNTRIES.items():
    for _v, (_flow, _tpl) in IMFX_STD.items():
        if (_code, _v) not in IMFX_MISSING:
            _cfg[6].setdefault(_v, ("imfx", _flow, _tpl.format(i={"EUR": "G163"}.get(_code, _code))))


# monthly capital flows from national sources (free, no key except FRED): (source, series id, unit)
#   units: usd_m = US$ million, eur_m = EUR million, jpy_100m = 100 million yen, cad_m = C$ million; an optional 4th item -1 flips the sign
ECB = "https://data-api.ecb.europa.eu/service/data/BP6/{key}"
BOJ = "https://www.stat-search.boj.or.jp/api/v1/getDataCode"
BCB = "https://api.bcb.gov.br/dados/serie/bcdata.sgs.{code}/dados"
DBNOMICS = "https://api.db.nomics.world/v22/series/{sid}"
# India: the RBI has no API. Its dollar purchases and sales come from the HTML tables of the yearly Handbook of Statistics
# (each edition shows 4 years) and of the monthly Bulletin (latest two months); rbidocs.rbi.org.in, which serves the
# Excel files, blocks automated downloads. Foreign portfolio investment comes from NSDL, the depository that reports
# FPI flows for SEBI.
RBI_HANDBOOK = "https://www.rbi.org.in/scripts/PublicationsView.aspx?id={id}"
RBI_BULLETIN = "https://www.rbi.org.in/Scripts/BS_ViewBulletin.aspx?Id={id}"
RBI_HANDBOOK_IDS = [21300, 22012, 22680, 23384, 24036]   # 'Sales and Purchases of US Dollar by the RBI', editions 2022-2026
RBI_BULLETIN_IDS = [24245, 24309, 24381, 24452, 24523, 24594]  # 'Sale/ Purchase of U.S. Dollar by the RBI', Jun-Nov 2026  # mirror of Statistics Canada tables (statcan.gc.ca blocks automated downloads)
MFLOWS = {
    "USA": {"portfolio_in": ("fred", "FORLTTOTALNET99996", "usd_m")},
    "EUR": {"portfolio_in": ("ecb", "M.N.U2.W1.S1.S1.T.L.FA.P.F._Z.EUR._T.M.N", "eur_m"), "fdi_in": ("ecb", "M.N.U2.W1.S1.S1.T.L.FA.D.F._Z.EUR._T._X.N", "eur_m")},
    "POL": {"portfolio_in": ("ecb", "M.N.PL.W1.S1.S1.T.L.FA.P.F._Z.EUR._T.M.N", "eur_m"), "fdi_in": ("ecb", "M.N.PL.W1.S1.S1.T.L.FA.D.F._Z.EUR._T._X.N", "eur_m")},
    "SWE": {"portfolio_in": ("ecb", "M.N.SE.W1.S1.S1.T.L.FA.P.F._Z.EUR._T.M.N", "eur_m"), "fdi_in": ("ecb", "M.N.SE.W1.S1.S1.T.L.FA.D.F._Z.EUR._T._X.N", "eur_m")},
    "JPN": {"portfolio_in": ("boj", "BPBP6JYNFL2", "jpy_100m"), "fdi_in": ("boj", "BPBP6JYNFL13", "jpy_100m"), "reserves_chg": ("boj", "BPBP6JYNFA4", "jpy_100m")},
    # Statistics Canada table 36-10-0028: foreign net purchases of Canadian securities; Canadians' net flows into foreign
    # securities are negative when Canadians buy, so the sign is flipped to read as residents' purchases
    "CAN": {"portfolio_in": ("dbnomics", "STATCAN/36100028/1.1.1", "cad_m"), "res_abroad": ("dbnomics", "STATCAN/36100028/1.23.1", "cad_m", -1)},
    # China: SAFE, banks' foreign exchange settlement and sales for clients (net = clients selling more FX to banks than
    # buying, i.e. money coming into the yuan), total and the portfolio-investment part, US$ 100 million
    "CHN": {"portfolio_in": ("safe", "portfolio", "usd_100m"), "fx_settle": ("safe", "balance", "usd_100m")},
    # UK: Bank of England, monthly change in non-residents' holdings of gilts adjusted for price changes (a flow), £ million
    "GBR": {"bonds_chg": ("boe", "LPMB9P6", "gbp_m")},
    # Australia: RBA table A4 (via DBnomics; rba.gov.au blocks automated downloads), RBA market FX transactions, A$ million
    "AUS": {"cb_net_buy": ("dbnomics", "RBA/A4/ARFXORFXM", "aud_m")},
    # Argentina: BCRA API, change in reserves from the BCRA's foreign currency purchases, daily US$ million summed by month
    "ARG": {"cb_net_buy": ("bcra", "78", "usd_m")},
    # Switzerland: SNB, foreign currency reserves in US$ million (stock; the change includes valuation)
    "CHE": {"reserves_chg": ("snb", "snbimfra:T2:T1", "usd_m_stock")},
    # Korea: Bank of Korea balance of payments through the OECD data API (no key; ECOS needs one), US$ million;
    # reserve assets are transactions
    "KOR": {"portfolio_in": ("oecd", "KOR.WXD.FA_P_F.L.T.M.USD_EXC.N", "usd_m"), "fdi_in": ("oecd", "KOR.WXD.FA_D_F.L.T.M.USD_EXC.N", "usd_m"),
            "reserves_chg": ("oecd", "KOR.WXD.FA_R_F_S121.A.T.M.USD_EXC.N", "usd_m")},
    # Turkey: CBRT EVDS (key TCMB_KEY), analytic balance of payments, US$ million; reserve assets are transactions
    "TUR": {"portfolio_in": ("evds", "TP.ODANA6.Q17", "usd_m"), "fdi_in": ("evds", "TP.ODANA6.Q15", "usd_m"), "reserves_chg": ("evds", "TP.ODANA6.Q34", "usd_m")},
    "IND": {"portfolio_in": ("nsdl", "FPI net investment", "inr_crore"), "cb_net_buy": ("rbi", "RBI net purchase of US$", "usd_m")},
    "BRA": {"portfolio_in": ("bcb", "22924", "usd_m"), "fdi_in": ("bcb", "22885", "usd_m"), "reserves_chg": ("bcb", "23043", "usd_m")},
}
DBNOMICS_SRC = {"STATCAN": "Statistics Canada (via DBnomics)", "RBA": "Reserve Bank of Australia (via DBnomics)"}
MFLOW_SRC = {"safe": "SAFE (China)", "boe": "Bank of England", "bcra": "BCRA (Argentina)", "snb": "Swiss National Bank", "oecd": "Bank of Korea via OECD", "evds": "Central Bank of Türkiye (EVDS)", "nsdl": "NSDL (FPI flows reported to SEBI)", "rbi": "RBI Handbook and Bulletin", "fred": "FRED (US Treasury TIC)", "ecb": "ECB", "boj": "Bank of Japan", "bcb": "Banco Central do Brasil", "imfx": "IMF", "reserves": "IMF via FRED"}


def _ecb_series(session, key: str) -> dict:
    import csv
    import io
    for attempt in range(5):
        r = session.get(ECB.format(key=key), params={"format": "csvdata", "startPeriod": "1999-01"}, timeout=120)
        if r.status_code != 503:
            break
        time.sleep(10 * (attempt + 1))
    r.raise_for_status()
    return {x["TIME_PERIOD"]: float(x["OBS_VALUE"]) for x in csv.DictReader(io.StringIO(r.text)) if x.get("OBS_VALUE")}


def _boj_series(session, code: str) -> dict:
    r = session.get(BOJ, params={"format": "json", "lang": "en", "db": "BP01", "code": code, "startDate": "199901"}, timeout=120)
    r.raise_for_status()
    v = r.json()["RESULTSET"][0]["VALUES"]
    return {f"{str(d)[:4]}-{str(d)[4:6]}": float(x) for d, x in zip(v["SURVEY_DATES"], v["VALUES"]) if x is not None}


def _bcb_series(session, code: str) -> dict:
    out = {}
    for y0 in (1999, 2009, 2019):  # the SGS API serves at most 10 years per call
        r = session.get(BCB.format(code=code), params={"formato": "json", "dataInicial": f"01/01/{y0}", "dataFinal": f"31/12/{y0 + 9}"}, timeout=120)
        if r.status_code == 404:
            continue
        r.raise_for_status()
        for x in r.json():
            dd, mm, yy = x["data"].split("/")
            out[f"{yy}-{mm}"] = float(x["valor"])
    return out


MON = {m: i for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}

def _cells(tr):
    return [html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", td))).strip() for td in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, re.S)]

def _n(x):
    x = x.replace(",", "").replace("–", "-").strip()
    if x in ("-", "", "–"):
        return 0.0 if x else None
    try:
        return float(x)
    except ValueError:
        return None

def handbook_rbi_fx(text) -> dict:
    """Handbook table 'Sales and Purchases of US Dollar by the RBI': blocks of (Month/Year, Purchase, Sale, Fwd), side by side.
    Year rows ('2021') set the year for the months below in that block. -> {YYYY-MM: purchase - sale} US$ million"""
    tb = [x for x in re.findall(r"<table.*?</table>", text, re.S) if "Purchase" in x and len(x) > 3000]
    if not tb:
        return {}
    out, years = {}, {}
    for tr in re.findall(r"<tr.*?</tr>", tb[-1], re.S):
        c = _cells(tr)
        if len(c) < 4 or len(c) % 4:
            continue
        for b in range(len(c) // 4):
            lab, p, s = c[4 * b], c[4 * b + 1], c[4 * b + 2]
            if re.fullmatch(r"(19|20)\d\d", lab):
                years[b] = int(lab)
            elif lab[:3] in MON and b in years:
                pv, sv = _n(p), _n(s)
                if pv is None and sv is None:
                    continue
                y = years[b]
                out[f"{y}-{MON[lab[:3]]:02d}"] = (pv or 0) - (sv or 0)
                if lab[:3] == "Dec":
                    years[b] = y + 1
    return out

def bulletin_rbi_fx(text) -> dict:
    """Bulletin 'Sale/ Purchase of U.S. Dollar by the RBI' (OTC segment): columns FY, same month last year, previous month,
    latest month -> {YYYY-MM: net purchase} for the previous and latest month, US$ million"""
    x = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " | ", text)))
    i = x.find("Sale/ Purchase of U.S. Dollar by the RBI | | | | | | Date")
    if i < 0:
        i = x.find("Sale/ Purchase of U.S. Dollar by the RBI")
        if i < 0 or "Operations in onshore" not in x[i:i + 600]:
            return {}
    seg = x[i:]
    d = re.search(r"Date ?: ?([A-Z][a-z]{2}) (\d+), (\d{4})", seg)
    seg = seg[seg.find("Operations in onshore"):]
    head = seg[:seg.find("1. Net Purchase")]
    months = re.findall(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\b", head)
    row = seg[seg.find("1. Net Purchase"):]
    row = row[row.find(")", row.find("(1.1-1.2)")) + 1:]
    nums = [_n(v) for v in re.findall(r"-?[\d,]+", row[:200])][:4]
    if not d or len(months) < 3 or len(nums) < 4:
        return {}
    iy, im = int(d.group(3)), MON[d.group(1)]
    out = {}
    lm = MON[months[-1]]; ly = iy if lm <= im else iy - 1
    pm = MON[months[-2]]; py = ly if pm <= lm else ly - 1
    out[f"{ly}-{lm:02d}"] = nums[3]; out[f"{py}-{pm:02d}"] = nums[2]
    return out


MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
NSDL = "https://www.fpi.nsdl.co.in/web/Reports/Yearwise.aspx?RptType=6"

def _num(x):
    try:
        return float(x.replace(",", ""))
    except ValueError:
        return None

def nsdl_fpi(session, years=range(2002, dt.date.today().year + 1)) -> dict:
    """monthly FPI net investment, INR crore (total of equity, debt, hybrid, funds), {YYYY-MM: value}"""
    t = session.get(NSDL, timeout=60).text
    out = {}
    for y in years:
        form = {n: html.unescape(v) for n, v in re.findall(r'<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"', t) if n.startswith("__")}
        form.update({"__EVENTTARGET": "ddl", "__EVENTARGUMENT": "", "ddl": str(y), "hdnCurr": ""})
        t = session.post(NSDL, data=form, timeout=60).text
        tb = [x for x in re.findall(r"<table.*?</table>", t, re.S) if f"Calendar Year - {y}" in x]
        if not tb:
            raise RuntimeError(f"NSDL: no table for {y}")
        cells = [html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", c))).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", tb[-1], re.S)]
        cur = None; vals = []
        for c in cells + ["January"]:
            if c in MONTHS or c.startswith("Total"):
                if cur and vals:
                    out[f"{y}-{MONTHS.index(cur) + 1:02d}"] = vals[-1]
                cur = c if c in MONTHS else None; vals = []
            elif cur:
                v = _num(c)
                if v is not None:
                    vals.append(v)
        time.sleep(0.5)
    return out


def rbi_fx(session) -> tuple[dict, list]:
    """RBI net purchases of US$ (US$ million) by month: Handbook editions, then Bulletin pages (newer wins), then a
    short scan past the newest known Bulletin page for the next issues. Returns (points, bulletin page ids found)"""
    prev = ROOT / "data" / "raw" / "indicators.json"
    try:
        known = json.loads(prev.read_text())["data"].get("rbi_bulletin_ids") or []
    except Exception:  # noqa: BLE001
        known = []
    ids = sorted(set(RBI_BULLETIN_IDS) | set(known))
    out = {}
    for i in RBI_HANDBOOK_IDS:
        out.update(handbook_rbi_fx(session.get(RBI_HANDBOOK.format(id=i), timeout=60).text))
        time.sleep(0.3)
    for i in ids:
        out.update(bulletin_rbi_fx(session.get(RBI_BULLETIN.format(id=i), timeout=60).text))
        time.sleep(0.3)
    i, empty = ids[-1], 0
    while empty < 20:  # pages past the newest issue are empty templates
        i += 1
        t = session.get(RBI_BULLETIN.format(id=i), timeout=60).text
        empty = empty + 1 if "Date :" not in re.sub(r"<[^>]+>", " ", t) else 0
        if "Sale/ Purchase of U.S. Dollar by the RBI" in t and "Date :" in t:
            ids.append(i)
            out.update(bulletin_rbi_fx(t))
        time.sleep(0.3)
    if not out:
        raise RuntimeError("RBI: no data parsed")
    return out, ids


EVDS = "https://evds3.tcmb.gov.tr/igmevdsms-dis/series={ids}&startDate=01-01-1999&endDate=31-12-{y}&type=json"


def _evds_series(session, ids: list) -> dict:
    """CBRT EVDS monthly series -> {series id: {YYYY-MM: value}}; the key goes in a header, never in the URL"""
    key = _key("TCMB_KEY")
    if not key:
        raise RuntimeError("TCMB_KEY not set")
    r = session.get(EVDS.format(ids="-".join(ids), y=dt.date.today().year), headers={"key": key}, timeout=120)
    r.raise_for_status()
    out = {i: {} for i in ids}
    for it in r.json()["items"]:
        y, m = it["Tarih"].split("-")[:2]
        for i in ids:
            v = it.get(i.replace(".", "_"))
            if v not in (None, ""):
                out[i][f"{y}-{int(m):02d}"] = float(v)
    return out


OECD_BOP = "https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,DSD_BOP@DF_BOP,/{key}"


def _oecd_series(session, key: str) -> dict:
    import csv
    import io
    r = session.get(OECD_BOP.format(key=key), params={"format": "csvfile", "startPeriod": "1999-01"}, timeout=180)
    r.raise_for_status()
    return {x["TIME_PERIOD"]: float(x["OBS_VALUE"]) for x in csv.DictReader(io.StringIO(r.text)) if x.get("OBS_VALUE")}


SAFE_PAGE = "https://www.safe.gov.cn/en/2023/0215/2048.html"
BOE = "https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp"
BCRA = "https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/{id}"
SNB = "https://data.snb.ch/api/cube/{cube}/data/csv/en"


def _safe_settlement(session) -> dict:
    """SAFE time-series workbook 'Data on Foreign Exchange Settlement and Sales by Banks', sheet 'in USD (Monthly)':
    row 'III. Balance' (total) and its 'Portfolio investment' line -> {"balance": {...}, "portfolio": {...}}"""
    import io

    import openpyxl
    page = session.get(SAFE_PAGE, timeout=60).text
    for href in re.findall(r'href="([^"]+\.xlsx)"', page):
        r = session.get("https://www.safe.gov.cn" + href if href.startswith("/") else href, timeout=120)
        try:
            wb = openpyxl.load_workbook(io.BytesIO(r.content), read_only=True, data_only=True)
        except Exception:  # noqa: BLE001
            continue
        if "in USD (Monthly)" not in wb.sheetnames:
            continue
        rows = [x for x in wb["in USD (Monthly)"].iter_rows(values_only=True) if any(v is not None for v in x)]
        head = next(x for x in rows if x and str(x[0]).strip() == "Item")
        dates = [(i, v) for i, v in enumerate(head) if isinstance(v, dt.datetime)]
        out, in_bal = {"balance": {}, "portfolio": {}}, False
        for x in rows:
            lab = str(x[0] or "").strip()
            if lab.startswith("III. Balance"):
                in_bal, key = True, "balance"
            elif lab.startswith("IV."):
                in_bal = False
            elif in_bal and lab.startswith("Portfolio investment"):
                key = "portfolio"
            else:
                continue
            for i, d in dates:
                if isinstance(x[i], (int, float)):
                    out[key][d.strftime("%Y-%m")] = float(x[i])
        if out["balance"]:
            return out
    raise RuntimeError("SAFE: settlement workbook not found")


def _boe_series(session, code: str) -> dict:
    r = session.get(BOE, params={"csv.x": "yes", "Datefrom": "01/Jan/1999", "Dateto": "now", "SeriesCodes": code, "CSVF": "TN", "UsingCodes": "Y"}, timeout=90)
    r.raise_for_status()
    out = {}
    for line in r.text.strip().splitlines()[1:]:
        d, v = line.split(",")[:2]
        out[dt.datetime.strptime(d.strip(), "%d %b %Y").strftime("%Y-%m")] = float(v)
    return out


def _bcra_series(session, vid: str) -> dict:
    """BCRA daily variable -> monthly sum"""
    out: dict[str, float] = {}
    for y in range(2003, dt.date.today().year + 1):
        r = session.get(BCRA.format(id=vid), params={"desde": f"{y}-01-01", "hasta": f"{y}-12-31", "limit": 3000}, timeout=60)
        r.raise_for_status()
        for x in r.json()["results"][0]["detalle"]:
            out[x["fecha"][:7]] = out.get(x["fecha"][:7], 0.0) + float(x["valor"])
        time.sleep(0.3)
    return out


def _snb_series(session, sid: str) -> dict:
    import csv
    import io
    cube, d0, d1 = sid.split(":")
    r = session.get(SNB.format(cube=cube), timeout=60)
    r.raise_for_status()
    return {x[0]: float(x[3]) for x in csv.reader(io.StringIO(r.text.lstrip("\ufeff")), delimiter=";")
            if len(x) == 4 and x[1] == d0 and x[2] == d1 and x[3] not in ("", "Value")}


def _dbnomics_series(session, sid: str) -> dict:
    r = session.get(DBNOMICS.format(sid=sid), params={"observations": 1}, timeout=120)
    r.raise_for_status()
    d = r.json()["series"]["docs"][0]
    return {p: float(v) for p, v in zip(d["period"], d["value"]) if isinstance(v, (int, float))}


def fetch_monthly_flows(session) -> tuple[dict, dict]:
    pts, errors = {}, {}
    evds = sorted({o[1] for spec in MFLOWS.values() for o in spec.values() if o[0] == "evds"})
    if evds:
        try:
            pts.update({f"evds:{k}": v for k, v in _evds_series(session, evds).items()})
        except Exception as e:  # noqa: BLE001
            errors["evds"] = str(e).replace(_key("TCMB_KEY") or "\0", "***")[:200]
    if any(o[0] == "safe" for spec in MFLOWS.values() for o in spec.values()):
        try:
            pts.update({f"safe:{k}": v for k, v in _safe_settlement(session).items()})
        except Exception as e:  # noqa: BLE001
            errors["safe"] = str(e)[:200]
    for spec in MFLOWS.values():
        for src, sid, *_ in spec.values():
            if src in ("fred", "evds", "safe"):
                continue  # fetched with the other FRED series / in one EVDS call above
            if src in ("nsdl", "rbi"):
                try:
                    if src == "nsdl":
                        pts[f"{src}:{sid}"] = nsdl_fpi(session)
                    else:
                        pts[f"{src}:{sid}"], pts["rbi_bulletin_ids"] = rbi_fx(session)
                except Exception as e:  # noqa: BLE001
                    errors[f"{src}:{sid}"] = str(e)[:200]
                continue
            try:
                pts[f"{src}:{sid}"] = {"ecb": _ecb_series, "boj": _boj_series, "bcb": _bcb_series, "dbnomics": _dbnomics_series, "oecd": _oecd_series,
                                          "boe": _boe_series, "bcra": _bcra_series, "snb": _snb_series}[src](session, sid)
            except Exception as e:  # noqa: BLE001
                errors[f"{src}:{sid}"] = str(e)[:200]
    return pts, errors


def _fred_ids() -> set:
    ids = set()
    for code, (_, _, cc, _, _, _, over, _) in COUNTRIES.items():
        for var, tpl in FRED_STD.items():
            o = over.get(var, ...) if var != "policy_alt" else ...
            if o is ...:
                ids.add(tpl.format(c=cc, c3=code))
        for o in over.values():
            if o and o[0] == "fred":
                ids.add(o[1])
    for spec in MFLOWS.values():
        ids |= {o[1] for o in spec.values() if o[0] == "fred"}
    return ids


def _imf_series(session, flow: str, key: str) -> dict:
    """one series from the IMF SDMX 3.0 data API -> {period: value}; periods YYYY-Qn or YYYY-MM"""
    r = session.get(IMF_SDMX.format(flow=flow, key=key), params={"dimensionAtObservation": "TIME_PERIOD", "attributes": "none"},
                    headers={"Accept": "application/json"}, timeout=180)
    r.raise_for_status()
    j = r.json()["data"]
    times = j["structures"][0]["dimensions"]["observation"][0]["values"]
    pts = {}
    for s in j["dataSets"][0].get("series", {}).values():
        for t, ob in s.get("observations", {}).items():
            v = ob[0] if isinstance(ob, list) else ob
            try:
                v = float(v)
            except (TypeError, ValueError):
                continue
            per = times[int(t)]["value"]
            if "-M" in per:
                per = per.replace("-M", "-")
            pts[per] = v
    if not pts:
        raise RuntimeError("no observations")
    return pts


def fetch_indicators(session) -> dict:
    key = _key("FRED_KEY")
    if not key:
        raise RuntimeError("FRED_KEY not set")
    out = {"fred": {}, "imf": {}, "wb": {}, "imfsdmx": {}, "errors": {}}
    for sid in sorted(_fred_ids()):
        for attempt in range(6):
            try:
                r = session.get(FRED, params={"series_id": sid, "api_key": key, "file_type": "json", "observation_start": "1998-01-01"}, timeout=60)
                if r.status_code == 429:
                    time.sleep(10 * (attempt + 1))
                    continue
                if r.status_code == 400:  # series does not exist
                    break
                r.raise_for_status()
                out["fred"][sid] = {o["date"]: float(o["value"]) for o in r.json().get("observations", []) if o["value"] not in (".", "")}
                break
            except Exception as e:  # noqa: BLE001
                out["errors"][sid] = str(e).replace(key, "***")[:200]
                time.sleep(3)
        time.sleep(0.6)  # FRED allows 120 requests a minute
    for cfg in COUNTRIES.values():
        for o in cfg[6].values():
            if not o or o[0] != "imfx":
                continue
            flow, key = o[1], o[2]
            try:
                out["imfsdmx"][f"{flow}:{key}"] = _imf_series(session, flow, key)
            except Exception as e:  # noqa: BLE001
                out["errors"][f"imfsdmx:{flow}:{key}"] = str(e)[:200]
    out["mflows"], errs = fetch_monthly_flows(session)
    out["rbi_bulletin_ids"] = out["mflows"].pop("rbi_bulletin_ids", [])
    out["errors"].update(errs)
    for cfg in COUNTRIES.values():
        o = cfg[6].get("fxi")
        if o and o[0] == "imfx":
            mkey = o[2][:-2] + ".M"
            try:
                out["imfsdmx"][f"{o[1]}:{mkey}"] = _imf_series(session, o[1], mkey)
            except Exception as e:  # noqa: BLE001
                out["errors"][f"imfsdmx:{o[1]}:{mkey}"] = str(e)[:200]
    isos = {c[4] for c in COUNTRIES.values()}
    for var, code in IMF_CODES.items():
        try:
            vals = session.get(IMF.format(code=code), timeout=180).json()["values"][code]
            out["imf"][var] = {iso: {int(y): v for y, v in s.items() if v is not None} for iso, s in vals.items() if iso in isos}
        except Exception as e:  # noqa: BLE001
            out["errors"]["imf:" + code] = str(e)[:200]
    wbs = {c[5] for c in COUNTRIES.values()}
    for var, code in WB_CODES.items():
        try:
            rows = session.get(WB.format(code=code), params={"format": "json", "per_page": 20000, "date": f"{FIRST_YEAR - 1}:{dt.date.today().year}"}, timeout=300).json()[1]
            d: dict = {}
            for x in rows:
                if x["value"] is not None and x["countryiso3code"] in wbs:
                    d.setdefault(x["countryiso3code"], {})[int(x["date"])] = x["value"]
            out["wb"][var] = d
        except Exception as e:  # noqa: BLE001
            out["errors"]["wb:" + code] = str(e)[:200]
    if not out["fred"]:
        raise RuntimeError(f"no FRED data: {out['errors']}")
    return out


# --------------------------------------------------------------------------- analysis
def _yearly(points: dict) -> dict:
    """{period: v} with periods YYYY-MM-DD, YYYY-MM, YYYY-Qn or int years -> {year: average}, complete years only"""
    acc: dict[int, dict] = {}
    for k, v in points.items():
        if v is None:
            continue
        if isinstance(k, int):
            acc.setdefault(k, {})[k] = v
            continue
        y = int(k[:4])
        sub = k[5:7] if len(k) >= 7 and k[4] == "-" and "Q" not in k else k[5:]
        acc.setdefault(y, {}).setdefault(sub, []).append(v) if len(k) == 10 else acc.setdefault(y, {}).__setitem__(sub, v)
    full = max((len(s) for s in acc.values()), default=0)
    out = {}
    for y, s in acc.items():
        if len(s) < full or y < FIRST_YEAR or y >= dt.date.today().year:
            continue
        vals = [sum(v) / len(v) if isinstance(v, list) else v for v in s.values()]
        out[y] = sum(vals) / len(vals)
    return out


def _change(level: dict, how: str) -> dict:
    out = {}
    for y, v in level.items():
        p = level.get(y - 1)
        if p is None:
            continue
        if how in ("pct", "peso"):
            if v > 0 and p > 0:
                out[y] = 100 * math.log(v / p) * (-1 if how == "peso" else 1)
        else:
            out[y] = v - p
    return out


def _p(r: float, n: int) -> float:
    if n < 4:
        return 1.0
    if abs(r) >= 1:
        return 0.0
    t = abs(r) * math.sqrt((n - 2) / (1 - r * r))
    return math.erfc(t / math.sqrt(2))


def analyse(ch: dict, order: list) -> dict:
    """ch: {var: {year: change}} with the currency first in order"""
    ids = [v for v in order if v in ch and len(ch[v]) >= 10]
    cur = ids[0]

    def pair(a, b):
        ys = sorted(set(ch[a]) & set(ch[b]))
        return ys, np.array([ch[a][y] for y in ys]), np.array([ch[b][y] for y in ys])

    matrix = []
    for a in ids:
        row = []
        for b in ids:
            ys, x, y = pair(a, b)
            if a == b:
                row.append([1.0, len(ys)])
            elif len(ys) >= 8 and x.std() > 0 and y.std() > 0:
                row.append([round(float(np.corrcoef(x, y)[0, 1]), 3), len(ys)])
            else:
                row.append(None)
        matrix.append(row)
    single = []
    for v in ids[1:]:
        ys, x, y = pair(v, cur)
        if len(ys) < 8 or x.std() == 0 or y.std() == 0:
            continue
        r = float(np.corrcoef(x, y)[0, 1])
        hit = sum(1 for a, b in zip(x, y) if (a > x.mean()) == (b > y.mean()))
        single.append({"id": v, "r": round(r, 3), "r2": round(100 * r * r, 1), "p": round(_p(r, len(ys)), 4), "n": len(ys),
                       "hit": round(100 * hit / len(ys)), "from": ys[0], "to": ys[-1]})
    single.sort(key=lambda d: -abs(d["r"]))
    best = {}
    cands = [d["id"] for d in single if d["n"] >= 15]
    for size in (1, 2, 3):
        res = []
        for combo in itertools.combinations(cands, size):
            ys = sorted(set(ch[cur]).intersection(*[set(ch[c]) for c in combo]))
            n = len(ys)
            if n < max(12, size + 8):
                continue
            yv = np.array([ch[cur][y] for y in ys])
            X = np.column_stack([np.ones(n)] + [[ch[c][y] for y in ys] for c in combo])
            b, *_ = np.linalg.lstsq(X, yv, rcond=None)
            e = yv - X @ b
            tss = (yv - yv.mean()) @ (yv - yv.mean())
            if tss <= 0:
                continue
            r2 = 1 - (e @ e) / tss
            res.append({"vars": list(combo), "r2": round(100 * r2, 1), "adj": round(100 * (1 - (1 - r2) * (n - 1) / (n - size - 1)), 1),
                        "n": n, "from": ys[0], "to": ys[-1]})
        best[str(size)] = sorted(res, key=lambda d: -d["adj"])[:5]
    return {"ids": ids, "matrix": matrix, "single": single, "best": best,
            "changes": {v: [[y, round(ch[v][y], 3)] for y in sorted(ch[v])] for v in ids}}


def _source(code, var, cfg, raw, ts) -> tuple[dict | None, str | None, str | None]:
    """level series for one variable of one country: (points, source label, series id)"""
    name, _, cc, tsi, imfi, wbi, over, _ = cfg
    o = over.get(var, ...)
    if o is None:
        return None, None, None
    if o is not ...:
        kind, sid = o[0], o[1]
        if kind == "fred":
            return raw["fred"].get(sid), "FRED", sid
        if kind == "imfx":
            return (raw.get("imfsdmx") or {}).get(f"{sid}:{o[2]}"), "IMF", f"{sid} {o[2]}"
        s = ts.get(sid)
        return ({k: v for k, v in s} if s else None), "BIS / OECD", sid
    if var in IMF_CODES:
        s = raw["imf"].get(var, {}).get(imfi)
        return s, "IMF", IMF_CODES[var]
    if var in WB_CODES:
        s = raw["wb"].get(var, {}).get(wbi)
        return s, "World Bank", WB_CODES[var]
    if var in TS_VARS and TS_VARS[var] in ts and var not in ("r10", "r3m", "unemp"):
        return {k: v for k, v in ts[TS_VARS[var]]}, "BIS / OECD", TS_VARS[var]
    if var in FRED_STD:
        sid = FRED_STD[var].format(c=cc, c3=code)
        s = raw["fred"].get(sid)
        if s:
            return s, "FRED", sid
    if var == "policy":
        sid = FRED_STD["policy_alt"].format(c=cc, c3=code)
        if raw["fred"].get(sid):
            return raw["fred"][sid], "FRED", sid
    if var in TS_VARS and TS_VARS[var] in ts:  # fallback for rates and unemployment
        return {k: v for k, v in ts[TS_VARS[var]]}, "BIS / OECD", TS_VARS[var]
    return None, None, None


QFLOWS = ["portfolio_in", "fdi_in", "fx_buying", "fxi"]  # capital flows analysed quarter by quarter


def _quarterly(points: dict) -> dict:
    """{period: v} monthly (YYYY-MM[-DD]) or quarterly (YYYY-Qn) -> {YYYY-Qn: average}, complete quarters only"""
    acc: dict[str, dict] = {}
    for k, v in points.items():
        if v is None or isinstance(k, int) or len(k) < 7:
            continue
        if "Q" in k:
            acc.setdefault(k, {})[k] = v
        else:
            q = f"{k[:4]}-Q{(int(k[5:7]) - 1) // 3 + 1}"
            acc.setdefault(q, {}).setdefault(k[:7], []).append(v)
    out = {}
    for q, sub in acc.items():
        if "Q" in next(iter(sub)) or len(sub) == 3:
            vals = [sum(v) / len(v) if isinstance(v, list) else v for v in sub.values()]
            out[q] = sum(vals) / len(vals)
    return out


def _qprev(q: str) -> str:
    y, n = int(q[:4]), int(q[-1])
    return f"{y - 1}-Q4" if n == 1 else f"{y}-Q{n - 1}"


def quarterly_flows(code: str, fx_pts: dict, fx_how: str, raw: dict, cfg) -> dict | None:
    """the currency's quarterly % change against each capital flow in the same quarter (as % of GDP), with the flow
    one quarter earlier (does it lead?) and one quarter later (does the currency move first?)"""
    over, imfi = cfg[6], cfg[4]
    flows = {}
    gdp = {int(y): v for y, v in (raw["imf"].get("gdp_usd", {}).get(imfi) or {}).items()}  # US$ billions, yearly
    for v in QFLOWS:
        o = over.get(v)
        if not o or o[0] != "imfx":
            continue
        pts = (raw.get("imfsdmx") or {}).get(f"{o[1]}:{o[2]}")
        if not pts:
            continue
        q = _quarterly(pts)
        if v == "fxi":  # already % of GDP
            flows[v] = {k: x for k, x in q.items() if k[:4] >= str(FIRST_YEAR + 1)}
        else:  # US$ -> % of the year's GDP at a quarterly rate
            flows[v] = {k: 100 * x / (gdp[int(k[:4])] * 1e9 / 4) for k, x in q.items() if gdp.get(int(k[:4])) and k[:4] >= str(FIRST_YEAR + 1)}
    if not flows:
        return None
    return flow_links(_quarterly(fx_pts), fx_how, flows, _qprev, QFLOWS, 24)


def flow_links(lv: dict, fx_how: str, flows: dict, prev, order: list, min_n: int) -> dict | None:
    """currency % change per period (+ = stronger) against each flow in the same period, the flow one period earlier
    (does it lead?) and the currency one period earlier (does the currency move first?)"""
    cur = {}
    for k, x in lv.items():
        p = lv.get(prev(k))
        if p and p > 0 and x > 0 and k[:4] >= str(FIRST_YEAR + 1):
            cur[k] = 100 * math.log(x / p) * (-1 if fx_how == "peso" else 1)
    ids = ["fx"] + [v for v in order if v in flows and len(set(flows[v]) & set(cur)) >= min_n]
    if len(ids) < 2:
        return None
    series = {"fx": cur, **{v: flows[v] for v in ids[1:]}}

    def corr(a: dict, b: dict, shift_a: int = 0):
        ks = [k for k in b if (prev(k) if shift_a == 1 else k) in a] if shift_a >= 0 else [k for k in a if prev(k) in b]
        if shift_a == 1:
            x = [a[prev(k)] for k in ks]; y = [b[k] for k in ks]
        elif shift_a == -1:
            x = [a[k] for k in ks]; y = [b[prev(k)] for k in ks]
        else:
            x = [a[k] for k in ks]; y = [b[k] for k in ks]
        if len(ks) < 20 or np.std(x) == 0 or np.std(y) == 0:
            return None, len(ks), None
        ks = sorted(ks)
        return float(np.corrcoef(x, y)[0, 1]), len(ks), (ks[0], ks[-1])

    matrix = []
    for a in ids:
        row = []
        for b in ids:
            r, n, _ = corr(series[a], series[b])
            row.append([1.0, n] if a == b else (None if r is None else [round(r, 3), n]))
        matrix.append(row)
    single = []
    for v in ids[1:]:
        r, n, span = corr(series[v], cur)
        if r is None:
            continue
        r_lead, _, _ = corr(series[v], cur, 1)   # flow last period vs currency this period
        r_lag, _, _ = corr(series[v], cur, -1)   # currency last period vs flow this period
        single.append({"id": v, "r": round(r, 3), "p": round(_p(r, n), 4), "n": n, "from": span[0], "to": span[1],
                       "r_lead": None if r_lead is None else round(r_lead, 3), "r_lag": None if r_lag is None else round(r_lag, 3)})
    single.sort(key=lambda d: -abs(d["r"]))
    return {"ids": ids, "matrix": matrix, "single": single,
            "series": {v: [[k, round(series[v][k], 3)] for k in sorted(series[v])] for v in ids}}


MFLOW_ORDER = ["portfolio_in", "fdi_in", "res_abroad", "fx_settle", "cb_net_buy", "fxi", "reserves_chg", "bonds_chg"]


def _monthly_avg(points: dict) -> dict:
    """{YYYY-MM[-DD]: v} -> {YYYY-MM: average}; the current month is left out"""
    acc: dict[str, list] = {}
    for k, v in points.items():
        if v is not None and isinstance(k, str) and len(k) >= 7 and k[4] == "-":
            acc.setdefault(k[:7], []).append(v)
    now = dt.date.today().strftime("%Y-%m")
    return {m: sum(v) / len(v) for m, v in acc.items() if m < now}


def _mprev(m: str) -> str:
    y, n = int(m[:4]), int(m[5:7])
    return f"{y - 1}-12" if n == 1 else f"{y}-{n - 1:02d}"


def monthly_flows(code: str, fx_pts: dict, fx_how: str, raw: dict, cfg, extra: dict | None = None) -> dict | None:
    """month by month: national monthly flows (US$, EUR or yen converted to US$, as % of monthly GDP), the IMF's
    monthly FX-intervention estimate and the monthly change in reserves (US$, as % of monthly GDP)"""
    gdp = {int(y): v for y, v in (raw["imf"].get("gdp_usd", {}).get(cfg[4]) or {}).items()}
    fred = raw.get("fred") or {}
    eurusd = _monthly_avg(fred.get("DEXUSEU") or {})
    jpyusd = _monthly_avg(fred.get("CCUSMA02JPM618N") or {})
    cadusd = _monthly_avg(fred.get("CCUSMA02CAM618N") or {})
    inrusd = _monthly_avg(fred.get("CCUSMA02INM618N") or {})
    gbpusd = _monthly_avg(fred.get("CCUSMA02GBM618N") or {})
    audusd = _monthly_avg(fred.get("CCUSMA02AUM618N") or {})
    srcs, flows = {}, {}

    def scale(m: dict, unit: str) -> dict:
        out = {}
        for k, v in m.items():
            g = gdp.get(int(k[:4]))
            if not g or k[:4] < str(FIRST_YEAR + 1):
                continue
            usd = v * 1e6 if unit == "usd_m" else v * 1e6 * eurusd[k] if unit == "eur_m" and k in eurusd else \
                v * 1e8 / jpyusd[k] if unit == "jpy_100m" and k in jpyusd else v * 1e6 / cadusd[k] if unit == "cad_m" and k in cadusd \
                else v * 1e7 / inrusd[k] if unit == "inr_crore" and k in inrusd else v * 1e8 if unit == "usd_100m" \
                else v * 1e6 / gbpusd[k] if unit == "gbp_m" and k in gbpusd else v * 1e6 / audusd[k] if unit == "aud_m" and k in audusd else None
            if usd is not None:
                out[k] = 100 * usd / (g * 1e9 / 12)
        return out

    for var, (src, sid, unit, *sign) in MFLOWS.get(code, {}).items():
        pts = fred.get(sid) if src == "fred" else (raw.get("mflows") or {}).get(f"{src}:{sid}")
        if pts:
            sg = sign[0] if sign else 1
            m = _monthly_avg(pts)
            label = DBNOMICS_SRC[sid.split("/")[0]] if src == "dbnomics" else MFLOW_SRC[src]
            if unit == "usd_m_stock":  # change in a stock: includes valuation, flagged
                m, unit = {k: v - m[_mprev(k)] for k, v in m.items() if _mprev(k) in m}, "usd_m"
                srcs[var] = (label, sid, True)
            else:
                srcs[var] = (label, sid)
            flows[var] = {k: sg * v for k, v in scale(m, unit).items()}
    o = cfg[6].get("fxi")
    if o and o[0] == "imfx":
        mkey = o[2][:-2] + ".M"
        pts = (raw.get("imfsdmx") or {}).get(f"{o[1]}:{mkey}")
        if pts:
            flows["fxi"] = {k: v for k, v in _monthly_avg(pts).items() if k[:4] >= str(FIRST_YEAR + 1)}; srcs["fxi"] = ("IMF", f"{o[1]} {mkey}")
    if "reserves_chg" not in flows:  # change in the stock of reserves (includes valuation changes)
        rid = FRED_STD["reserves"].format(c=cfg[2], c3=code)
        st = _monthly_avg(fred.get(rid) or {})
        if st:
            flows["reserves_chg"] = scale({k: (v - st[_mprev(k)]) for k, v in st.items() if _mprev(k) in st}, "usd_m"); srcs["reserves_chg"] = ("IMF via FRED", rid, True)
    for var, (m, unit, src) in (extra or {}).items():
        flows[var] = scale(m, unit); srcs[var] = src
    if not flows:
        return None
    res = flow_links(_monthly_avg(fx_pts), fx_how, flows, _mprev, MFLOW_ORDER, 48)
    if res:
        # valued: change in a US$ stock, so it moves partly with exchange-rate valuation, not only with real flows
        res["sources"] = {v: {"source": srcs[v][0], "series": srcs[v][1], "valued": len(srcs[v]) > 2 and srcs[v][2]} for v in res["ids"][1:]}
    return res


def build_country(code: str, raw: dict, out: Path) -> dict | None:
    cfg = COUNTRIES[code]
    name, currency, _, tsi, _, _, over, note = cfg
    tsf = out / "ts" / f"{tsi}.json"
    ts = (json.loads(tsf.read_text()).get("series") or {}) if tsf.exists() else {}
    levels, meta, fx_pts = {}, {}, None
    for var in VARS:
        if var in ("real_rate", "trade_bal", "infl"):
            continue
        pts, src, sid = _source(code, var, cfg, raw, ts)
        if var == "fx":
            fx_pts = pts
        if pts:
            levels[var] = _yearly(pts)
            meta[var] = (src, sid)
    # inflation: the BIS y/y rate, or the y/y change of a price index
    if "infl_index" in over and over["infl_index"] and raw["fred"].get(over["infl_index"][1]):
        idx = _yearly(raw["fred"][over["infl_index"][1]])
        levels["infl"] = {y: 100 * (v / idx[y - 1] - 1) for y, v in idx.items() if y - 1 in idx}
        meta["infl"] = ("FRED", over["infl_index"][1])
    elif "infl" in ts:
        levels["infl"] = _yearly({k: v for k, v in ts["infl"]})
        meta["infl"] = ("BIS", "infl")
    r = levels.get("r3m") or levels.get("policy")
    if r and "infl" in levels:
        levels["real_rate"] = {y: r[y] - levels["infl"][y] for y in set(r) & set(levels["infl"])}
        meta["real_rate"] = ("W.E.D.", None)
    if "exports" in levels and "imports" in levels:
        levels["trade_bal"] = {y: levels["exports"][y] - levels["imports"][y] for y in set(levels["exports"]) & set(levels["imports"])}
        meta["trade_bal"] = ("W.E.D.", None)
    if not levels.get("fx"):
        return None
    tr = {k: VARS[k][2] for k in VARS}
    if code in ("USA", "EUR"):  # trade-weighted index / US$ per euro: up = stronger
        tr["fx"] = "pct"
    ch = {v: _change(levels[v], tr[v]) for v in levels}
    a = analyse(ch, list(VARS))
    qf = quarterly_flows(code, fx_pts, tr["fx"], raw, cfg) if fx_pts else None
    mf = monthly_flows(code, fx_pts, tr["fx"], raw, cfg) if fx_pts else None
    lab = dict((k, v[0]) for k, v in VARS.items())
    lab["fx"] = f"{currency[0].upper() + currency[1:]} (+ = stronger)" if code == "USA" else f"{currency[0].upper() + currency[1:]} vs US$ (+ = stronger)"
    doc = {
        "code": code, "name": name, "currency": currency, "note": note, "updated": dt.date.today().isoformat(),
        "vars": {k: {"label": lab[k], "group": VARS[k][1], "source": meta[k][0], "series": meta[k][1], "transform": tr[k], "in_pesos": k in CONVERTED and code != "USA",
                     "first": min(levels[k]) if levels[k] else None, "last": max(levels[k]) if levels[k] else None} for k in a["ids"]},
        **a,
        "quarterly": qf,
        "monthly": mf,
        "errors": {},
    }
    (out / "indicators").mkdir(parents=True, exist_ok=True)
    (out / "indicators" / f"{code}.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    top = next((s for s in a["single"]), None)
    return {"code": code, "name": name, "currency": currency, "vars": len(a["ids"]), "years": len(ch["fx"]),
            "top": top and {"id": top["id"], "label": lab[top["id"]], "r": top["r"]}}


def build_indicators(raw: dict | None, out: Path) -> dict:
    if not raw:
        raise RuntimeError("no indicator data")
    index, log = [], []
    for code in COUNTRIES:
        try:
            r = build_country(code, raw, out)
            if r:
                index.append(r)
            else:
                log.append(f"{code}: no currency series")
        except Exception as e:  # noqa: BLE001
            log.append(f"{code}: {type(e).__name__}: {e}")
    (out / "indicators" / "index.json").write_text(json.dumps({"countries": index, "errors": raw.get("errors") or {}, "log": log}, ensure_ascii=False, separators=(",", ":")))
    return {"countries": len(index), "log": log}


if __name__ == "__main__":
    import sys

    import requests

    RAW = ROOT / "data" / "raw" / "indicators.json"
    if RAW.exists() and "--force" not in sys.argv:
        raw = json.loads(RAW.read_text())["data"]
    else:
        raw = fetch_indicators(requests.Session())
        RAW.write_text(json.dumps({"fetched_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "data": raw}, separators=(",", ":")))
    print(build_indicators(raw, ROOT / "site" / "data"))
    for c in json.loads((ROOT / "site" / "data" / "indicators" / "index.json").read_text())["countries"]:
        print(c["code"], c["vars"], c["years"], c["top"])
