"""Mexico: what moves the peso. Mexico's own monthly indicators (Banxico + INEGI) against the peso, for the
Mexico tab (site/mexico.js). A template to repeat for other countries once it is settled.

Sources (free; keys in GitHub secrets, or in a git-ignored .env file locally):
  Banxico SIE API (BANXICO_KEY): FIX exchange rate, target rate, TIIE and CETES 28 days, 10-year M bond, inflation
    (headline, core, non-core), international reserves, remittances, foreign holdings of government bonds, M2,
    monetary base, public-sector debt
  INEGI BIE API (INEGI_KEY): IGAE (monthly GDP proxy), industrial activity, unemployment, consumer confidence,
    exports, imports
  OECD (already in the dashboard, site/data/ts/MEX.json): Mexican stock market index

Analysis (yearly changes, complete calendar years only, so each year is one independent observation):
  peso     % change in the yearly average of the FIX rate, signed so + = the peso got stronger against the US$
  others   rates and inflation: change in points; indexes and amounts: % change of the yearly average
  matrix   correlation of every pair of variables over the years both have (the Mexico tab's main view)
  single   each variable against the peso: correlation, p-value, share of years both were above / below their usual change
  best     the 1-, 2- and 3-variable combinations that explain most of the peso's yearly moves (adjusted R²)
Correlation is not causation, and it runs both ways: a weaker peso also raises inflation and can bring rate rises.
Debt, monetary base, M2 and foreign bond holdings are counted in pesos, so they partly mirror the peso by construction.
"""
from __future__ import annotations

import datetime as dt
import itertools
import json
import math
import os
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
BANXICO = "https://www.banxico.org.mx/SieAPIRest/service/v1/series/{ids}/datos/2000-01-01/{end}"
INEGI = "https://www.inegi.org.mx/app/api/indicadores/desarrolladores/jsonxml/INDICATOR/{id}/es/00/false/BIE-BISE/2.0/{key}?type=json"

# id: (label, group, source, series id, monthly aggregation, transform, seasonal adjust, unit)
#   aggregation: avg (monthly average of daily/weekly) or last (end of month)
#   transform: pct (% change) or pts (change in points); the peso is handled separately
VARS = {
    "peso": ("Peso vs US$ (+ = stronger)", "Peso", "banxico", "SF17908", "avg", "peso", False, "pesos per US$"),
    "target": ("Banxico target rate", "Interest rates", "banxico", "SF61745", "avg", "pts", False, "%"),
    "tiie": ("TIIE 28-day interbank rate", "Interest rates", "banxico", "SF283", "avg", "pts", False, "%"),
    "cetes": ("CETES 28-day yield", "Interest rates", "banxico", "SF282", "avg", "pts", False, "%"),
    "m10": ("10-year government bond (M bono)", "Interest rates", "banxico", "SF44071", "avg", "pts", False, "%"),
    "real_rate": ("Real interest rate (TIIE − inflation)", "Interest rates", "derived", None, None, "pts", False, "%"),
    "infl": ("Inflation, headline (y/y)", "Prices", "banxico", "SP30578", "avg", "pts", False, "%"),
    "core": ("Inflation, core (y/y)", "Prices", "banxico", "SP74662", "avg", "pts", False, "%"),
    "noncore": ("Inflation, non-core: food & energy (y/y)", "Prices", "banxico", "SP74665", "avg", "pts", False, "%"),
    "igae": ("Economic activity (IGAE)", "Activity", "inegi", "737121", "avg", "pct", False, "index"),
    "industry": ("Industrial activity", "Activity", "inegi", "736939", "avg", "pct", False, "index"),
    "unemp": ("Unemployment rate", "Activity", "inegi", "444884", "avg", "pts", False, "%"),
    "confidence": ("Consumer confidence", "Activity", "inegi", "454168", "avg", "pct", False, "index"),
    "exports": ("Exports", "External", "inegi", "33223", "avg", "pct", True, "US$ million"),
    "imports": ("Imports", "External", "inegi", "33226", "avg", "pct", True, "US$ million"),
    "trade_bal": ("Trade balance", "External", "derived", None, None, "diff", True, "US$ million"),
    "remit": ("Remittances", "External", "banxico", "SE27803", "avg", "pct", True, "US$ million"),
    "reserves": ("International reserves", "External", "banxico", "SF43707", "last", "pct", False, "US$ million"),
    "foreign_bonds": ("Foreign holdings of government bonds", "External", "banxico", "SF65218", "last", "pct", False, "MXN million"),
    "m2": ("Money supply (M2)", "Money & public debt", "banxico", "SF311418", "avg", "pct", True, "MXN thousand"),
    "base": ("Monetary base", "Money & public debt", "banxico", "SF29652", "avg", "pct", True, "MXN million"),
    "debt": ("Public-sector net debt", "Money & public debt", "banxico", "SG193", "avg", "pct", True, "MXN billion"),  # thousand million: 18,708 in Sep 2026 = MXN 18.7 trillion, about half of GDP
    "stocks": ("Stock market (S&P/BMV IPC)", "Markets", "ts", "stocks", "avg", "pct", False, "index"),
}
FIRST_YEAR = 2000          # yearly changes from 2001

# yield curve at each Banxico rate decision: maturity -> (label, days, Banxico SIE series, max age of the auction in days)
CURVE = {
    "on": ("Overnight", 1, "SF61745", 0),   # target rate from 2008; before, the bank funding rate SF43773
    "c28": ("28 days", 28, "SF43936", 14),  # CETES, weekly auction yield
    "c91": ("91 days", 91, "SF43939", 14),
    "c182": ("182 days", 182, "SF43942", 14),
    "c364": ("364 days", 364, "SF43945", 21),
    "m3": ("3 years", 3 * 365, "SF43883", 45),  # Bonos M (fixed-rate bonds), auction yield, every few weeks
    "m5": ("5 years", 5 * 365, "SF43886", 45),
    "m10": ("10 years", 10 * 365, "SF44071", 45),
    "m20": ("20 years", 20 * 365, "SF45384", 45),
    "m30": ("30 years", 30 * 365, "SF60696", 45),
}
FUNDING = "SF43773"  # bank funding rate, volume-weighted median: the overnight point before the 2008 target
FIX_DAILY = "SF43718"  # daily FIX peso rate, for the event study of the Calendar tab
FISCAL = ["SG1", "SG8", "SG14"]  # public sector budget spending, income and balance (MXN million, year to date), for the Public debt tab
FRED = "https://api.stlouisfed.org/fred/series/observations?series_id={id}&api_key={key}&file_type=json&observation_start=2000-01-01"
FRED_IDS = {"DEXMXUS": "Federal Reserve H.10: pesos per dollar, noon in New York",
            "GGNLBAMXA188N": "IMF via FRED: general government net lending/borrowing, % of GDP",
            "GGGDTAMXA188N": "IMF via FRED: general government gross debt, % of GDP"}
FISCAL_LAWS = ROOT / "scripts" / "mx_fiscal.json"   # laws and year-end figures, checked by hand (refresh each Nov and Feb)
IN_PESOS = ["debt", "base", "m2", "foreign_bonds"]  # mirror the peso partly by construction


def _keys() -> dict:
    keys = {k: os.environ.get(k) for k in ("BANXICO_KEY", "INEGI_KEY")}
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                if k.strip() in keys and not keys[k.strip()]:
                    keys[k.strip()] = v.strip()
    return keys


def _num(s):
    try:
        return float(str(s).replace(",", ""))
    except (TypeError, ValueError):
        return None


def fetch_mexico(session) -> dict:
    """{series id: {"YYYY-MM-DD" or "YYYY-MM": value}} straight from the APIs"""
    keys = _keys()
    if not keys["BANXICO_KEY"] or not keys["INEGI_KEY"]:
        raise RuntimeError("BANXICO_KEY / INEGI_KEY not set")
    out, errors = {}, {}
    ids = [v[3] for v in VARS.values() if v[2] == "banxico"]
    ids += [c[2] for c in CURVE.values() if c[2] not in ids] + [FUNDING, FIX_DAILY] + FISCAL
    end =dt.date.today().isoformat()
    for i in range(0, len(ids), 10):
        chunk = ",".join(ids[i:i + 10])
        try:
            r = session.get(BANXICO.format(ids=chunk, end=end), headers={"Bmx-Token": keys["BANXICO_KEY"]}, timeout=120)
            r.raise_for_status()
            for s in r.json()["bmx"]["series"]:
                pts = {}
                for d in s.get("datos") or []:
                    v = _num(d.get("dato"))
                    if v is not None:
                        dd, mm, yy = d["fecha"].split("/")
                        pts[f"{yy}-{mm}-{dd}"] = v
                out[s["idSerie"]] = pts
        except Exception as e:  # noqa: BLE001
            errors[chunk] = str(e)[:200]
    for v in VARS.values():
        if v[2] != "inegi":
            continue
        try:
            r = session.get(INEGI.format(id=v[3], key=keys["INEGI_KEY"]), timeout=120)
            r.raise_for_status()
            obs = r.json()["Series"][0]["OBSERVATIONS"]
            out[v[3]] = {o["TIME_PERIOD"].replace("/", "-"): _num(o["OBS_VALUE"]) for o in obs if _num(o.get("OBS_VALUE")) is not None}
        except Exception as e:  # noqa: BLE001
            errors[v[3]] = str(e)[:200]
    for k, msg in errors.items():  # never write a key into the committed data files
        for key in keys.values():
            msg = msg.replace(key, "***")
        errors[k] = msg
    if "SF17908" not in out:
        raise RuntimeError(f"peso series missing: {errors}")
    return {"series": out, "errors": errors, "fred": fetch_fred(session, errors), **fetch_flows(session)}


def fetch_fred(session, errors: dict) -> dict:
    """US-side copies (St. Louis Fed): the New York noon peso rate and the IMF's fiscal figures for Mexico."""
    key = os.environ.get("FRED_KEY", "").strip()
    out = {}
    if not key:
        errors["fred"] = "FRED_KEY not set"
        return out
    for sid in FRED_IDS:
        try:
            r = session.get(FRED.format(id=sid, key=key), timeout=120)
            r.raise_for_status()
            out[sid] = {o["date"]: float(o["value"]) for o in r.json()["observations"] if o["value"] not in (".", "")}
        except Exception as e:  # noqa: BLE001
            errors[f"fred:{sid}"] = str(e)[:200].replace(key, "***")
    return out


# quarterly capital flows from the IMF data API (no key), analysed the same way as the other Indicators tabs
MX_FLOWS = {"portfolio_in": ("imfx", "BOP", "MEX.L_NIL_T.P_F.USD.Q"), "fdi_in": ("imfx", "BOP", "MEX.L_NIL_T.D_F.USD.Q"),
            "fx_buying": ("imfx", "BOP", "MEX.A_NFA_T.O_F2_S1Z.USD.Q"), "fxi": ("imfx", "WPFXI", "MEX.FXI_SPOT_PROXY_GDP.Q")}


def fetch_flows(session) -> dict:
    import indicators  # noqa: PLC0415 (shared IMF helpers)
    out = {"imfsdmx": {}, "imf": {"gdp_usd": {}}}
    for _, flow, key in list(MX_FLOWS.values()) + [("imfx", "WPFXI", "MEX.FXI_SPOT_PROXY_GDP.M")]:
        try:
            out["imfsdmx"][f"{flow}:{key}"] = indicators._imf_series(session, flow, key)
        except Exception as e:  # noqa: BLE001
            print(f"  IMF {key}: {str(e)[:120]}")
    try:
        vals = session.get(indicators.IMF.format(code="NGDPD"), timeout=180).json()["values"]["NGDPD"]
        out["imf"]["gdp_usd"]["MEX"] = {str(y): v for y, v in vals.get("MEX", {}).items() if v is not None}
    except Exception as e:  # noqa: BLE001
        print(f"  IMF GDP: {str(e)[:120]}")
    return out


# --------------------------------------------------------------------------- analysis
def _monthly(points: dict, how: str) -> dict:
    """daily/weekly/monthly {date: v} -> {YYYY-MM: v} (average or last of the month)"""
    acc: dict[str, list] = {}
    for k in sorted(points):
        acc.setdefault(k[:7], []).append(points[k])
    return {m: (v[-1] if how == "last" else sum(v) / len(v)) for m, v in acc.items()}


def _yearly(monthly: dict) -> dict:
    """{YYYY-MM: v} -> {year: average}, complete years only"""
    acc: dict[int, list] = {}
    for m, v in monthly.items():
        acc.setdefault(int(m[:4]), []).append(v)
    return {y: sum(v) / len(v) for y, v in acc.items() if len(v) == 12 and y >= FIRST_YEAR}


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
    """two-sided p-value of a correlation (t statistic, normal tail)"""
    if n < 4:
        return 1.0
    if abs(r) >= 1:
        return 0.0
    t = abs(r) * math.sqrt((n - 2) / (1 - r * r))
    return math.erfc(t / math.sqrt(2))


def analyse(levels: dict) -> dict:
    ch = {}
    for vid, (_, _, _, _, _, tr, _, _) in VARS.items():
        if vid in levels:
            ch[vid] = _change(_yearly(levels[vid]), "pts" if tr == "diff" else tr)
    ids = [v for v in VARS if v in ch and len(ch[v]) >= 10]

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
        ys, x, y = pair(v, "peso")
        if len(ys) < 8:
            continue
        r = float(np.corrcoef(x, y)[0, 1])
        hit = sum(1 for a, b in zip(x, y) if (a > x.mean()) == (b > y.mean()))
        single.append({"id": v, "r": round(r, 3), "r2": round(100 * r * r, 1), "p": round(_p(r, len(ys)), 4), "n": len(ys),
                       "hit": round(100 * hit / len(ys)), "from": ys[0], "to": ys[-1]})
    single.sort(key=lambda d: -abs(d["r"]))

    best = {}
    cands = [d["id"] for d in single if d["n"] >= 18]
    for size in (1, 2, 3):
        res = []
        for combo in itertools.combinations(cands, size):
            ys = sorted(set(ch["peso"]).intersection(*[set(ch[c]) for c in combo]))
            n = len(ys)
            if n < 15:
                continue
            yv = np.array([ch["peso"][y] for y in ys])
            X = np.column_stack([np.ones(n)] + [[ch[c][y] for y in ys] for c in combo])
            b, *_ = np.linalg.lstsq(X, yv, rcond=None)
            e = yv - X @ b
            r2 = 1 - (e @ e) / ((yv - yv.mean()) @ (yv - yv.mean()))
            res.append({"vars": list(combo), "r2": round(100 * r2, 1), "adj": round(100 * (1 - (1 - r2) * (n - 1) / (n - size - 1)), 1),
                        "n": n, "from": ys[0], "to": ys[-1]})
        best[str(size)] = sorted(res, key=lambda d: -d["adj"])[:5]
    return {"ids": ids, "matrix": matrix, "single": single, "best": best,
            "changes": {v: [[y, round(ch[v][y], 3)] for y in sorted(ch[v])] for v in ids}}


def _sign_p(k: int, n: int) -> float:
    """two-sided sign test: chance of k or more (or as few) of n months above the year's mean if it were a coin toss"""
    if n == 0:
        return 1.0
    lo = min(k, n - k)
    return min(1.0, 2 * sum(math.comb(n, i) for i in range(lo + 1)) / 2 ** n)


def seasonality(series: dict) -> dict:
    """calendar pattern of each monthly series {id: {YYYY-MM: v}}: complete years only; each month's value minus its
    year's 12-month mean (removes trend and level), then per calendar month the mean / median / IQR of that deviation,
    the share of years it was above the year's mean and a sign test"""
    out = {}
    for vid, m in series.items():
        years = {}
        for k, v in m.items():
            years.setdefault(k[:4], {})[int(k[5:7])] = v
        full = {y: ms for y, ms in years.items() if len(ms) == 12}
        if len(full) < 8:
            continue
        dev = {mo: [] for mo in range(1, 13)}
        for ms in full.values():
            avg = sum(ms.values()) / 12
            for mo, v in ms.items():
                dev[mo].append(v - avg)
        months = []
        for mo in range(1, 13):
            a = np.array(dev[mo])
            n, k = len(a), int((a > 0).sum())
            up, p = 100 * k / n, _sign_p(k, n)
            months.append({"mean": round(float(a.mean()), 4), "median": round(float(np.median(a)), 4),
                           "q1": round(float(np.percentile(a, 25)), 4), "q3": round(float(np.percentile(a, 75)), 4),
                           "up": round(up), "n": n, "p": round(p, 4),
                           "verdict": "up" if up >= 65 and p < 0.05 else "down" if up <= 35 and p < 0.05 else "mixed"})
        ys = sorted(full)
        # each year's 12 values as they are (incomplete years too, null where missing), for the year-by-year chart
        byyear = {y: [round(ms[mo], 4) if mo in ms else None for mo in range(1, 13)] for y, ms in sorted(years.items())}
        out[vid] = {"months": months, "from": ys[0], "to": ys[-1], "years": len(ys), "byyear": byyear}
    return out


def _curve_shape(pts: list) -> dict | None:
    """normal / flat / inverted / humped, from the overnight point to the longest of 10y, 5y, 3y available"""
    by = {p["k"]: p for p in pts}
    on = by.get("on")
    long = next((by[k] for k in ("m10", "m5", "m3") if k in by), None)
    if not on or not long:
        return None
    spread = long["y"] - on["y"]
    mids = [p for p in pts if on["d"] < p["d"] < long["d"]]
    top = max(mids, key=lambda p: p["y"]) if mids else None
    if spread <= -0.5:
        shape = "inverted"
    elif top and top["y"] >= max(on["y"], long["y"]) + 0.5:
        shape = "humped"
    elif spread >= 0.5:
        shape = "normal"
    else:
        shape = "flat"
    c364 = by.get("c364")
    return {"shape": shape, "spread": round(spread, 3), "long": long["k"],
            "short_spread": round(c364["y"] - on["y"], 3) if c364 else None}


def yield_curves(s: dict) -> dict | None:
    """the government yield curve at each Banxico target-rate change (2008 on) and one per month before (2000-2007)"""
    target = dict(sorted((s.get(CURVE["on"][2]) or {}).items()))
    if not target:
        return None
    obs = {k: sorted((s.get(c[2]) or {}).items()) for k, c in CURVE.items() if k != "on"}
    day = dt.date.fromisoformat

    def point(k: str, d: dt.date):
        """the first auction on or after the decision (within 10 days), else the latest before it if recent enough"""
        rows, maxage = obs[k], CURVE[k][3]
        after = next(((t, v) for t, v in rows if d <= day(t) <= d + dt.timedelta(days=10)), None)
        if after:
            return after
        before = [(t, v) for t, v in rows if day(t) <= d]
        if before and (d - day(before[-1][0])).days <= maxage:
            return before[-1]
        return None

    def build(pts: list) -> list:
        return sorted(pts, key=lambda p: p["d"])

    out = []
    # monthly snapshots before the official target (Jan 2000 - Dec 2007): month averages
    fund_m = _monthly({k: v for k, v in (s.get(FUNDING) or {}).items() if k < "2008"}, "avg")
    mavg = {k: _monthly(dict(rows), "avg") for k, rows in obs.items()}
    for m in sorted(fund_m):
        if m < "2000-01":
            continue
        pts = [{"k": "on", "d": 1, "y": round(fund_m[m], 3), "s": FUNDING, "t": m}]
        for k in obs:
            if m in mavg[k]:
                pts.append({"k": k, "d": CURVE[k][1], "y": round(mavg[k][m], 3), "s": CURVE[k][2], "t": m})
        pts = build(pts)
        sh = _curve_shape(pts)
        if sh:
            out.append({"date": m, "kind": "monthly", "pts": pts, **sh})
    # every change in the target rate
    days = list(target.items())
    for i in range(1, len(days)):
        (t0, v0), (t1, v1) = days[i - 1], days[i]
        if v1 == v0:
            continue
        d = day(t1)
        pts = [{"k": "on", "d": 1, "y": v1, "s": CURVE["on"][2], "t": t1}]
        for k in obs:
            p = point(k, d)
            if p:
                pts.append({"k": k, "d": CURVE[k][1], "y": p[1], "s": CURVE[k][2], "t": p[0]})
        pts = build(pts)
        sh = _curve_shape(pts)
        if sh:
            out.append({"date": t1, "kind": "decision", "from": v0, "to": v1, "bp": round(100 * (v1 - v0)), "pts": pts, **sh})
    changes = [{"i": i, "date": c["date"], "from": out[i - 1]["shape"], "to": c["shape"], "spread": c["spread"]}
               for i, c in enumerate(out) if i and c["shape"] != out[i - 1]["shape"]]
    return {"curves": out, "changes": changes,
            "tenors": {k: {"label": c[0], "days": c[1], "series": c[2]} for k, c in CURVE.items()}, "funding": FUNDING}


def rate_gap(levels: dict) -> dict | None:
    """Banxico target rate minus the US fed funds rate (monthly averages) next to the peso, for the rate-gap chart.
    The fed funds rate is read from the Indicators bundle's raw file (FRED FEDFUNDS), already fetched by fetch_all."""
    f = ROOT / "data" / "raw" / "indicators.json"
    try:
        us = (json.loads(f.read_text())["data"].get("fred") or {}).get("FEDFUNDS") or {}
    except Exception:  # noqa: BLE001
        return None
    us = _monthly(us, "avg")
    mx, peso = levels.get("target") or {}, levels.get("peso") or {}
    months = sorted(set(mx) & set(us) & set(peso))
    if len(months) < 36:
        return None
    rows = [[m, round(mx[m], 3), round(us[m], 3), round(mx[m] - us[m], 3), round(peso[m], 4)] for m in months]

    def corr(k: int, lead: int = 0) -> tuple[float, int]:
        """correlation of k-month changes: gap (points) vs peso strength (%, + = stronger), the gap leading by `lead` months"""
        x = [rows[i][3] - rows[i - k][3] for i in range(k, len(rows) - lead)]
        y = [100 * (rows[i - k][4] / rows[i][4] - 1) for i in range(k + lead, len(rows))]
        return round(float(np.corrcoef(x, y)[0, 1]), 3), len(x)
    return {"rows": rows, "r12": corr(12), "r1": corr(1), "r1_lead": corr(1, 1),
            "mx": ("Banxico", "SF61745"), "us": ("FRED", "FEDFUNDS"), "peso": ("Banxico", "SF17908")}


DEBT_FROM = "2010-01"  # skip 2008-09: Pemex's Pidiregas liabilities were first counted as public debt then (an accounting jump)


def debt_pattern(s: dict) -> dict | None:
    """Public-sector net debt (Banxico SG193) month by month, for the debt panel of the Mexico tab:
    usual % change by calendar month, how much of each month's change is the peso re-valuing the dollar part,
    and the months the peso does not explain. Monthly % changes from DEBT_FROM on."""
    debt, fix = s.get("SG193") or {}, _monthly(s.get("SF17908") or {}, "avg")
    lv = {k[:7]: v for k, v in debt.items() if v}
    ms = sorted(m for m in lv if m >= DEBT_FROM)
    rows = []  # [month, debt % change, peso % change (+ = weaker peso, more pesos per US$)]
    for m in ms:
        p = _mprev(m)
        if p in lv and p in fix and m in fix:
            rows.append([m, 100 * (lv[m] / lv[p] - 1), 100 * (fix[m] / fix[p] - 1)])
    if len(rows) < 60:
        return None
    x, y = np.array([r[2] for r in rows]), np.array([r[1] for r in rows])
    slope, icpt = np.polyfit(x, y, 1)
    r = float(np.corrcoef(x, y)[0, 1])
    by = []
    for i in range(12):
        v = [rw[1] for rw in rows if int(rw[0][5:7]) == i + 1]
        by.append({"m": i + 1, "median": round(float(np.median(v)), 2), "mean": round(float(np.mean(v)), 2),
                   "up": round(100 * sum(a > 0 for a in v) / len(v)), "n": len(v)})
    res = [[m, round(d, 2), round(f, 2), round(d - (icpt + slope * f), 2)] for m, d, f in rows]
    big = sorted(res, key=lambda q: -abs(q[3]))[:8]
    last = max(lv)
    yago = f"{int(last[:4]) - 1}{last[4:]}"
    return {"from": rows[0][0], "to": rows[-1][0], "n": len(rows), "by_month": by,
            "peso": {"slope": round(float(slope), 3), "r": round(r, 3), "r2": round(r * r, 3)},
            "big": sorted(big, key=lambda q: q[0]),
            "last": {"month": last, "level": lv[last], "yoy": round(100 * (lv[last] / lv[yago] - 1), 2) if yago in lv else None},
            "series": ("Banxico", "SG193"), "peso_series": ("Banxico", "SF17908")}


def _mprev(m: str) -> str:
    y, mo = int(m[:4]), int(m[5:7])
    return f"{y - 1}-12" if mo == 1 else f"{y}-{mo - 1:02d}"


EVENTS = ROOT / "scripts" / "mx_events.json"   # past dates by type (official sources, see the file)
MXDATES = ROOT / "site" / "mxdates.js"        # the calendar's dates: added to the study once they have passed
MXD_TYPE = [("banxico", "Banxico interest-rate decision"), ("fed", "US Fed interest-rate decision"), ("usjobs", "US jobs report"),
            ("uscpi", "US inflation (CPI)"), ("mxinfl", "Mexico inflation, "), ("mxelec", "Mexico: federal midterm election"),
            ("uselec", "US presidential election"), ("budget", "Paquete Económico")]
EV_DAYS = 5  # days shown before and after each date


def _event_dates() -> dict:
    doc = json.loads(EVENTS.read_text())
    types = {k: {**v, "dates": set(v["dates"])} for k, v in doc["types"].items()}
    today = dt.date.today().isoformat()
    if MXDATES.exists():
        for line in MXDATES.read_text().splitlines():
            line = line.strip().rstrip(",")
            if not line.startswith('["'):
                continue
            row = json.loads(line)
            if row[0] >= today or len(row) > 5:  # future, or only estimated by rule
                continue
            for k, pat in MXD_TYPE:
                if pat in row[2] and (k != "mxinfl" or "(monthly)" in row[2]):
                    types[k]["dates"].add(row[0])
    return types


def event_study(s: dict) -> dict | None:
    """How the peso moves around each type of date. Move = % change of the daily FIX rate from the trading day before
    the date to the trading day after it (+ = stronger peso), so news that lands after the noon FIX is counted too.
    Each type is compared with every 2-day move over the same years ("a normal day")."""
    fx = s.get(FIX_DAILY) or {}
    days = sorted(d for d, v in fx.items() if v)
    if len(days) < 1000:
        return None
    lv = np.array([fx[d] for d in days])
    r2 = np.full(len(days), np.nan)
    r2[1:-1] = 100 * np.log(lv[:-2] / lv[2:])          # 2-day move centred on day i, + = stronger peso
    r1 = np.full(len(days), np.nan)
    r1[1:] = 100 * np.log(lv[:-1] / lv[1:])             # 1-day move into day i
    rng = np.random.default_rng(7)
    out = {}
    for k, v in _event_dates().items():
        idx = sorted({int(np.searchsorted(days, d)) for d in v["dates"]})
        idx = [i for i in idx if EV_DAYS < i < len(days) - EV_DAYS and days[i] >= days[0]]
        if len(idx) < 8:
            continue
        lo, hi = idx[0], idx[-1]
        base = r2[lo:hi + 1]
        base = base[~np.isnan(base)]
        ev = r2[idx]
        a_ev, a_base = float(np.mean(np.abs(ev))), float(np.mean(np.abs(base)))
        sims = np.abs(rng.choice(base, size=(2000, len(idx)))).mean(axis=1)  # same number of random days
        path = []
        b1 = np.abs(r1[lo:hi + 1]); b1 = float(np.nanmean(b1))
        for j in range(-EV_DAYS, EV_DAYS + 1):
            path.append(round(float(np.nanmean(np.abs(r1[[i + j for i in idx]]))) / b1, 3))
        big = sorted(idx, key=lambda i: -abs(r2[i]))[:5]
        out[k] = {"label": v["label"], "source": v["source"], "approx": bool(v.get("approx")), "n": len(idx),
                  "from": days[lo], "to": days[hi],
                  "abs": round(a_ev, 3), "abs_normal": round(a_base, 3), "ratio": round(a_ev / a_base, 3),
                  "p": round(float((sims >= a_ev).mean()), 4),
                  "stronger": round(100 * float((ev > 0).mean())), "mean": round(float(ev.mean()), 3),
                  "path": path, "big": [[days[i], round(float(r2[i]), 2)] for i in sorted(big)]}
    if not out:
        return None
    order = sorted(out, key=lambda k: -out[k]["ratio"])
    return {"types": out, "order": order, "days": EV_DAYS, "series": ("Banxico", FIX_DAILY), "first": days[0], "last": days[-1]}


def _ytd_year(series: dict) -> dict:
    """Banxico fiscal series are year to date: the December value is the year (or the last month for the current one)."""
    out = {}
    for d in sorted(series or {}):
        out[d[:4]] = (series[d], int(d[5:7]))
    return out


def fiscal(raw: dict, out: Path) -> dict | None:
    """Budget, borrowing cap and year-end outcome by source, plus the daily peso file for the Public debt tab."""
    if not FISCAL_LAWS.exists():
        return None
    laws = json.loads(FISCAL_LAWS.read_text())
    s, fred = raw.get("series") or {}, raw.get("fred") or {}
    fx = s.get(FIX_DAILY) or {}
    fx_year = {}
    for d, v in fx.items():
        fx_year.setdefault(d[:4], []).append(v)
    gdp_usd = ((raw.get("imf") or {}).get("gdp_usd") or {}).get("MEX") or {}
    spent, income, bal = _ytd_year(s.get("SG1")), _ytd_year(s.get("SG8")), _ytd_year(s.get("SG14"))
    debt = _ytd_year({d: v for d, v in (s.get("SG193") or {}).items()})
    imf_bal = {d[:4]: v for d, v in (fred.get("GGNLBAMXA188N") or {}).items()}
    imf_debt = {d[:4]: v for d, v in (fred.get("GGGDTAMXA188N") or {}).items()}
    years = {}
    for y, r in laws["years"].items():
        r = json.loads(json.dumps(r))
        for key, src in (("spent", spent), ("income", income), ("balance", bal)):
            if y in src:
                r.setdefault(key, {})["banxico"] = round(src[y][0], 1)
                r["months_bx"] = src[y][1]
        gdp = None
        if y in gdp_usd and len(fx_year.get(y, [])) > 200:
            gdp = gdp_usd[y] * 1e3 * (sum(fx_year[y]) / len(fx_year[y]))   # USD bn x pesos per USD -> MXN million
            r["gdp_mxn"] = round(gdp)
        full = r.get("months_bx") == 12
        r["deficit_pct"] = {"banxico": round(-bal[y][0] / gdp * 100, 2) if gdp and y in bal and full else None,
                            "imf_fred": round(-imf_bal[y], 2) if y in imf_bal else None}
        r["debt_pct"] = {"banxico": round(debt[y][0] * 1e3 / gdp * 100, 1) if gdp and y in debt and debt[y][1] == 12 and y >= "2009" else None,
                         "imf_fred": round(imf_debt[y], 1) if y in imf_debt else None}
        years[y] = r
    # daily peso: Banxico FIX and the New York noon rate (Federal Reserve H.10, via FRED)
    ny = fred.get("DEXMXUS") or {}
    days = sorted(set(fx) | set(ny))
    rows = [[d, round(fx[d], 4) if d in fx else None, round(ny[d], 4) if d in ny else None] for d in days if d >= "2000-01-01"]
    marks = {k: sorted(v["dates"]) for k, v in _event_dates().items() if k in ("banxico", "fed", "mxelec", "uselec", "budget")}
    marks["lif"] = sorted(laws["dates"]["lif"].values())
    marks["pef"] = sorted(laws["dates"]["pef"].values())
    (out / "mx_fx.json").write_text(json.dumps({"rows": rows, "marks": marks, "sources": {
        "fix": ["Banxico FIX (SF43718)", "https://www.banxico.org.mx/SieInternet/"],
        "ny": ["Federal Reserve H.10 via FRED (DEXMXUS)", "https://fred.stlouisfed.org/series/DEXMXUS"]}}, separators=(",", ":")))
    return {"years": years, "sources": {**laws["sources"],
            "banxico_live": ["Banxico SIE SG1 / SG8 / SG14 (public sector budget, year to date)", "https://www.banxico.org.mx/SieInternet/"],
            "imf_fred": ["IMF World Economic Outlook via FRED (St. Louis Fed): general government, % of GDP", "https://fred.stlouisfed.org/series/GGNLBAMXA188N"],
            "gdp": ["GDP in pesos = IMF GDP in dollars x average Banxico FIX of the year", ""],
            "banxico_debt": ["Banxico SIE SG193: net debt of the broad public sector, end of year; from 2009 only (Pidiregas and ISSSTE bonds added that year)", "https://www.banxico.org.mx/SieInternet/"]},
            "dates": laws["dates"], "built": laws["built"], "fx_days": len(rows)}


def base_monthly(levels: dict) -> dict | None:
    """#4 Monetary base tab: monthly base (SF29652, MXN million) in pesos and in US$ at the month's FIX average,
    12-month growth of each (100 * ln), the peso's 12-month change (+ = stronger), Banxico's target rate,
    and the real interest rate (TIIE 28 days minus headline inflation y/y) with its two parts."""
    base, peso = levels.get("base") or {}, levels.get("peso") or {}
    tgt, real, tiie, infl = (levels.get(k) or {} for k in ("target", "real_rate", "tiie", "infl"))
    r2 = lambda d, m: round(d[m], 2) if d.get(m) is not None else None  # noqa: E731
    ms = sorted(m for m in base if peso.get(m))
    if len(ms) < 13:
        return None
    ago = lambda m: f"{int(m[:4]) - 1}{m[4:]}"  # noqa: E731
    g = lambda a, b: round(100 * math.log(a / b), 2) if a and b else None  # noqa: E731
    rows = []
    for m in ms:
        p = ago(m)
        usd, usd_p = base[m] / peso[m], (base[p] / peso[p] if base.get(p) and peso.get(p) else None)
        rows.append([m, round(base[m] / 1000, 1), round(usd / 1000, 2), g(base[m], base.get(p)), g(usd, usd_p),
                     round(peso[m], 4), g(peso.get(p), peso[m]), r2(tgt, m), r2(real, m), r2(tiie, m), r2(infl, m)])
    return {"cols": ["month", "base_mxn_bn", "base_usd_bn", "g12_mxn", "g12_usd", "per_usd", "peso_12m", "target", "real_rate", "tiie", "infl"],
            "rows": rows, "series": ("Banxico", "SF29652"), "peso_series": ("Banxico", "SF17908")}


def build_mexico(raw: dict | None, out: Path) -> dict:
    if not raw:
        raise RuntimeError("no Mexico data")
    s = raw["series"]
    levels = {}
    for vid, (_, _, src, sid, agg, _, _, _) in VARS.items():
        if src in ("banxico", "inegi") and s.get(sid):
            levels[vid] = _monthly(s[sid], agg)
    tsf = out / "ts" / "MEX.json"
    st = (json.loads(tsf.read_text()).get("series") or {}).get("stocks") if tsf.exists() else None
    if st:
        levels["stocks"] = {k: v for k, v in st}
    if "tiie" in levels and "infl" in levels:
        levels["real_rate"] = {m: levels["tiie"][m] - levels["infl"][m] for m in set(levels["tiie"]) & set(levels["infl"])}
    if "exports" in levels and "imports" in levels:
        levels["trade_bal"] = {m: levels["exports"][m] - levels["imports"][m] for m in set(levels["exports"]) & set(levels["imports"])}
    if "peso" not in levels:
        raise RuntimeError("peso series missing")
    peso = levels["peso"]
    last = max(peso)
    a = analyse(levels)
    qf = mf = None
    if raw.get("imfsdmx"):
        import indicators  # noqa: PLC0415
        cfg = (None, None, None, None, "MEX", None, MX_FLOWS, None)
        qf = indicators.quarterly_flows("MEX", peso, "peso", raw, cfg)
        extra = {}
        res = _monthly(s["SF43707"], "last") if s.get("SF43707") else {}
        if res:  # reserves, US$ million, end of month
            extra["reserves_chg"] = ({k: v - res[indicators._mprev(k)] for k, v in res.items() if indicators._mprev(k) in res}, "usd_m", ("Banxico", "SF43707", True))
        bonds = _monthly(s["SF65218"], "last") if s.get("SF65218") else {}
        if bonds:  # foreigners' holdings of government bonds, MXN million -> US$ million at the month's peso rate
            extra["bonds_chg"] = ({k: (v - bonds[indicators._mprev(k)]) / peso[k] for k, v in bonds.items() if indicators._mprev(k) in bonds and peso.get(k)},
                                  "usd_m", ("Banxico", "SF65218"))
        mf = indicators.monthly_flows("MEX", peso, "peso", raw, cfg, extra)
    seasonal = None
    if mf:
        sser = {k: dict(v) for k, v in mf["series"].items()}
        gdp = {int(y): v for y, v in ((raw.get("imf") or {}).get("gdp_usd", {}).get("MEX") or {}).items()}
        rem = _monthly(s["SE27803"], "avg") if s.get("SE27803") else {}
        if rem and gdp:  # remittances, US$ million (not seasonally adjusted) -> % of monthly GDP, as the other flows
            sser["remit"] = {k: 100 * v * 1e6 / (gdp[int(k[:4])] * 1e9 / 12) for k, v in rem.items() if gdp.get(int(k[:4]))}
        order = ["bonds_chg", "remit", "reserves_chg", "fxi", "fx"]
        info = {**(mf.get("sources") or {}),
                "remit": {"source": "Banxico", "series": "SE27803", "valued": False},
                "fx": {"source": "Banxico", "series": "SF17908", "valued": False}}
        sres = seasonality({k: sser[k] for k in order if k in sser})
        for k, v in sres.items():
            v.update(info.get(k, {}))
            v["unit"] = "% change of the FIX monthly average (+ = stronger peso)" if k == "fx" else "% of monthly GDP"
        seasonal = {"ids": [k for k in order if k in sres], "rows": sres}
    src ={"banxico": "Banxico", "inegi": "INEGI", "ts": "OECD", "derived": "W.E.D."}
    doc = {
        "updated": dt.date.today().isoformat(),
        "vars": {k: {"label": v[0], "group": v[1], "source": src[v[2]], "series": v[3], "transform": v[5], "unit": v[7], "in_pesos": k in IN_PESOS,
                     "first": min(levels[k]) if k in levels else None, "last": max(levels[k]) if k in levels else None}
                 for k, v in VARS.items() if k in levels},
        "now": {"month": last, "per_usd": round(peso[last], 4)},
        **a,
        "quarterly": qf,
        "monthly": mf,
        "seasonal": seasonal,
        "rategap": rate_gap(levels),
        "debt": debt_pattern(s),
        "base_monthly": base_monthly(levels),
        "events": event_study(s),
        "fiscal": fiscal(raw, out),
        "curves": yield_curves(s),
        "errors": raw.get("errors") or {},
    }
    (out / "mexico.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    return {"vars": len(a["ids"]), "years": len(a["changes"]["peso"]), "top": a["single"][0]["id"] if a["single"] else None}


if __name__ == "__main__":
    import sys

    import requests

    RAW = ROOT / "data" / "raw" / "mexico.json"
    if RAW.exists() and "--force" not in sys.argv:
        raw = json.loads(RAW.read_text())["data"]
    else:
        raw = fetch_mexico(requests.Session())
        RAW.write_text(json.dumps({"fetched_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "data": raw}, separators=(",", ":")))
    print(build_mexico(raw, ROOT / "site" / "data"))
    d = json.loads((ROOT / "site" / "data" / "mexico.json").read_text())
    print("errors", d["errors"])
    print([(x["id"], x["r"], x["hit"]) for x in d["single"][:8]])
