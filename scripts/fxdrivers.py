"""What moves each currency: for every country with a long exchange-rate history, which indicator explains
the biggest share of its currency's moves, overall and in rolling 5-year windows.

Reads only the per-country time-series bundles from scripts/timeseries.py (site/data/ts/<ISO3>.json), so run
it after timeseries.build(). Writes site/data/fxdrivers.json for the "What moves this currency" section of
the Exchange rates tab (site/fxdrivers.js).

Method (quarterly, non-overlapping changes, so every quarter is one independent observation):
  target   % change in the currency's value against the US$ in the quarter (+ = stronger). For the US
           dollar itself, the trade-weighted index (BIS) is used instead.
  drivers  the change in the same quarter of: the interest-rate gap vs the US (central bank and 10-year),
           the inflation gap vs the US, GDP growth, unemployment, the credit gap, trading partners' growth,
           the local stock market (%), the oil price (%), and US rates (world). Rates, inflation and growth
           change in points; indexes and prices in %.
  share    each driver's share of the currency's quarterly moves = its Shapley value of R² in a regression
           on all drivers together (the LMG measure of relative importance). Shapley shares add up to the
           total R², and split overlap between correlated drivers fairly instead of giving it all to
           whichever enters first.
  alone    each driver on its own: correlation, R² (the % of moves it lines up with), p-value, and the
           correlation with the driver's change one quarter earlier (does it lead the currency?).
  windows  the alone R² in rolling 20-quarter (5-year) windows ending each year, and the top driver in each.
Correlation is not causation: a currency fall can push up inflation and rates as well as the other way round.

Run on its own: python scripts/fxdrivers.py
"""
from __future__ import annotations

import itertools
import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data"

# id: (label, what a rise means, transform, source series)
DRIVERS = {
    "rate_gap": ("Central bank rate vs US Fed", "points", "diff", ("policy", "-us_policy")),
    "y10_gap": ("10-year yield vs US Treasuries", "points", "diff", ("y10", "-us10y")),
    "infl_gap": ("Inflation vs US inflation", "points", "diff", ("infl", "-US:infl")),
    "gdp": ("GDP growth", "points", "diff", ("gdp",)),
    "unemp": ("Unemployment", "points", "diff", ("unemp",)),
    "credit_gap": ("Credit-to-GDP gap", "points", "diff", ("credit_gap",)),
    "partner": ("Trading partners' growth", "points", "diff", ("partner",)),
    "stocks": ("Local stock market", "%", "pct", ("stocks",)),
    "brent": ("Oil price (Brent)", "%", "pct", ("brent",)),
    "us10y": ("US 10-year yield", "points", "diff", ("us10y",)),
    "us_policy": ("US Fed rate", "points", "diff", ("us_policy",)),
}
# the US dollar: own levels instead of gaps vs itself
US_DRIVERS = {
    "rate_gap": ("Fed rate", "points", "diff", ("policy",)),
    "y10_gap": ("US 10-year yield", "points", "diff", ("y10",)),
    "infl_gap": ("US inflation", "points", "diff", ("infl",)),
}
EURO_ENTRY = {"DEU": 1999, "FRA": 1999, "ITA": 1999, "ESP": 1999, "NLD": 1999, "BEL": 1999, "AUT": 1999, "PRT": 1999, "FIN": 1999,
              "IRL": 1999, "GRC": 2001, "SVN": 2007, "SVK": 2009, "EST": 2011, "LVA": 2014, "LTU": 2015, "HRV": 2023, "BGR": 2026}
PEGGED = {"DNK": "pegged to the euro (ERM II)", "BGR": "fixed to the euro by a currency board, then joined the euro in 2026",
          "SAU": "pegged to the US dollar", "HKG": "pegged to the US dollar"}
WINDOW = 20         # quarters in a rolling window
MIN_N = 40          # quarters needed for the full-sample analysis
LATEST_START = "2012-Q1"  # drivers starting later than this are left out of the full-sample regression


def _load(p: Path):
    try:
        return json.loads(p.read_text())
    except Exception:  # noqa: BLE001
        return None


def _quarterly(points) -> dict[str, float]:
    """[[period, value]] monthly or quarterly -> {YYYY-Qn: average}"""
    acc: dict[str, list] = {}
    for k, v in points or []:
        if v is None:
            continue
        q = k if "Q" in k else f"{k[:4]}-Q{(int(k[5:7]) - 1) // 3 + 1}"
        acc.setdefault(q, []).append(float(v))
    return {q: sum(v) / len(v) for q, v in acc.items()}


def _prev(q: str) -> str:
    y, n = int(q[:4]), int(q[-1])
    return f"{y - 1}-Q4" if n == 1 else f"{y}-Q{n - 1}"


def _change(level: dict, how: str) -> dict:
    out = {}
    for q, v in level.items():
        p = level.get(_prev(q))
        if p is None:
            continue
        if how == "pct":
            if p > 0 and v > 0:
                out[q] = 100 * math.log(v / p)
        else:
            out[q] = v - p
    return out


def _combine(series: dict, us: dict, parts) -> dict | None:
    """level of a driver: one series, or a series minus a US series"""
    lv = []
    for p in parts:
        sign, name = (-1, p[1:]) if p.startswith("-") else (1, p)
        src = us if name.startswith("US:") else series
        name = name.replace("US:", "")
        if name not in src:
            return None
        lv.append((sign, _quarterly(src[name])))
    qs = set(lv[0][1])
    for _, d in lv[1:]:
        qs &= set(d)
    return {q: sum(s * d[q] for s, d in lv) for q in qs}


def _pnorm(r: float, n: int) -> float:
    """two-sided p-value of a correlation (t test; normal tail is fine at these sample sizes)"""
    if n < 4 or abs(r) >= 1:
        return 0.0 if n >= 4 else 1.0
    t = abs(r) * math.sqrt((n - 2) / (1 - r * r))
    return math.erfc(t / math.sqrt(2))


def _r2(y: np.ndarray, X: np.ndarray) -> float:
    if X.shape[1] == 0:
        return 0.0
    A = np.column_stack([np.ones(len(y)), X])
    beta, *_ = np.linalg.lstsq(A, y, rcond=None)
    res = y - A @ beta
    tss = ((y - y.mean()) ** 2).sum()
    return float(1 - (res ** 2).sum() / tss) if tss > 0 else 0.0


def shapley_r2(y: np.ndarray, X: np.ndarray) -> tuple[list[float], float]:
    """LMG: each column's average gain in R² over all orders of entry"""
    k = X.shape[1]
    cache: dict[tuple, float] = {}

    def r2(cols: tuple) -> float:
        if cols not in cache:
            cache[cols] = _r2(y, X[:, list(cols)])
        return cache[cols]

    fact = [math.factorial(i) for i in range(k + 1)]
    sh = [0.0] * k
    for j in range(k):
        others = [i for i in range(k) if i != j]
        for s in range(k):
            w = fact[s] * fact[k - s - 1] / fact[k]
            for sub in itertools.combinations(others, s):
                with_j = tuple(sorted(sub + (j,)))
                sh[j] += w * (r2(with_j) - r2(sub))
    return sh, r2(tuple(range(k)))


def _corr(a: list, b: list) -> float | None:
    if len(a) < 8:
        return None
    x, y = np.array(a), np.array(b)
    if x.std() == 0 or y.std() == 0:
        return None
    return float(np.corrcoef(x, y)[0, 1])


def analyse(iso: str, name: str, series: dict, us: dict) -> dict | None:
    is_us = iso == "USA"
    if is_us:
        if "neer" not in series:
            return None
        target = _change(_quarterly(series["neer"]), "pct")           # index up = dollar stronger
        tlabel = "US dollar, trade-weighted (BIS)"
    else:
        if "fx_usd" not in series:
            return None
        per_usd = _quarterly(series["fx_usd"])
        target = {q: -v for q, v in _change(per_usd, "pct").items()}  # fewer units per dollar = stronger
        tlabel = "vs US dollar"
    defs = dict(DRIVERS)
    if is_us:
        defs.update(US_DRIVERS)
        for k in ("us10y", "us_policy"):
            defs.pop(k)
    drv: dict[str, dict] = {}
    for did, (lab, unit, how, parts) in defs.items():
        lv = _combine(series, us, parts)
        if lv and len(lv) >= 24:
            drv[did] = _change(lv, how)
    if not target or not drv:
        return None

    # each driver alone, on all quarters it shares with the currency
    alone = []
    for did, d in drv.items():
        qs = sorted(set(d) & set(target))
        r = _corr([d[q] for q in qs], [target[q] for q in qs])
        if r is None:
            continue
        ql = [q for q in qs if _prev(q) in d]
        r_lead = _corr([d[_prev(q)] for q in ql], [target[q] for q in ql])
        alone.append({"id": did, "r": round(r, 3), "r2": round(100 * r * r, 1), "p": round(_pnorm(r, len(qs)), 4), "n": len(qs),
                      "from": qs[0], "to": qs[-1], "r_lead": None if r_lead is None else round(r_lead, 3)})
    if not alone:
        return None

    # all drivers together (common sample), Shapley shares
    keep = [a["id"] for a in alone if a["from"] <= LATEST_START]
    qs = sorted(set(target).intersection(*[set(drv[k]) for k in keep])) if keep else []
    while keep and len(qs) < MIN_N:  # drop the latest-starting driver until the sample is long enough
        keep.remove(max(keep, key=lambda k: min(drv[k])))
        qs = sorted(set(target).intersection(*[set(drv[k]) for k in keep])) if keep else []
    joint = None
    if keep and len(qs) >= MIN_N:
        y = np.array([target[q] for q in qs])
        X = np.array([[drv[k][q] for k in keep] for q in qs])
        X = (X - X.mean(0)) / np.where(X.std(0) > 0, X.std(0), 1)
        sh, tot = shapley_r2(y, X)
        n, k = len(qs), len(keep)
        adj = 1 - (1 - tot) * (n - 1) / (n - k - 1) if n > k + 1 else None
        A = np.column_stack([np.ones(n), X])
        beta, *_ = np.linalg.lstsq(A, y, rcond=None)
        joint = {"n": n, "from": qs[0], "to": qs[-1], "r2": round(100 * tot, 1), "adj_r2": None if adj is None else round(100 * adj, 1),
                 "shares": sorted(({"id": d, "share": round(100 * s, 1), "beta": round(float(b), 2)} for d, s, b in zip(keep, sh, beta[1:])),
                                  key=lambda x: -x["share"])}

    # rolling 5-year windows ending each Q4
    years = sorted({int(q[:4]) for q in target})
    windows = []
    for y_end in years:
        end = f"{y_end}-Q4"
        span = [end]
        while len(span) < WINDOW:
            span.append(_prev(span[-1]))
        span = [q for q in span if q in target]
        if len(span) < WINDOW - 2:
            continue
        row = {}
        for did, d in drv.items():
            qq = [q for q in span if q in d]
            if len(qq) < WINDOW - 4:
                continue
            r = _corr([d[q] for q in qq], [target[q] for q in qq])
            if r is not None:
                row[did] = round(r, 3)
        if row:
            top = max(row, key=lambda k: abs(row[k]))
            windows.append({"end": y_end, "start": int(span[-1][:4]), "r": row, "top": top})

    tvals = list(target.values())
    vol = float(np.std(tvals)) if tvals else 0.0
    flags = []
    if iso in EURO_ENTRY:
        flags.append(f"Uses the euro since {EURO_ENTRY[iso]}: from then on its exchange rate is the euro's, set by the whole euro area, so "
                     "national figures line up with it less. Before that it had its own currency.")
    if iso in PEGGED:
        flags.append(f"The currency is {PEGGED[iso]}: its moves against the dollar are mostly the anchor currency's.")
    if vol < 1:
        flags.append("The currency barely moves (quarterly swings under 1%), so correlations are weak by construction.")
    alone.sort(key=lambda a: -a["r2"])
    return {"iso3": iso, "name": name, "target": tlabel, "quarters": len(target), "first": min(target), "last": max(target),
            "vol_q": round(vol, 2), "alone": alone, "joint": joint, "windows": windows, "flags": flags,
            "top": (joint["shares"][0]["id"] if joint else alone[0]["id"])}


def build(out: Path = OUT) -> dict:
    idx = _load(out / "ts" / "index.json") or {}
    us = (_load(out / "ts" / "USA.json") or {}).get("series", {})
    res = []
    for iso in sorted(idx):
        b = _load(out / "ts" / f"{iso}.json")
        if not b:
            continue
        a = analyse(iso, idx[iso]["name"], b["series"], us)
        if a:
            res.append(a)
    # across countries: how often each driver is the biggest, and its average share
    summary = []
    for did in DRIVERS:
        sh = [next((s["share"] for s in c["joint"]["shares"] if s["id"] == did), None) for c in res if c["joint"]]
        sh = [s for s in sh if s is not None]
        tops = [c["iso3"] for c in res if c["top"] == did]
        if sh or tops:
            summary.append({"id": did, "top_in": tops, "avg_share": round(sum(sh) / len(sh), 1) if sh else None, "n": len(sh)})
    summary.sort(key=lambda s: (-len(s["top_in"]), -(s["avg_share"] or 0)))
    labels = {k: {"label": v[0], "unit": v[1]} for k, v in DRIVERS.items()}
    labels_us = {k: {"label": v[0], "unit": v[1]} for k, v in US_DRIVERS.items()}
    doc = {"countries": res, "summary": summary, "drivers": labels, "drivers_us": labels_us, "window": WINDOW}
    (out / "fxdrivers.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    return {"countries": len(res)}


if __name__ == "__main__":
    print(build())
    d = json.loads((OUT / "fxdrivers.json").read_text())
    lab = d["drivers"]
    for c in d["countries"]:
        j = c["joint"]
        sh = ", ".join(f"{lab[s['id']]['label']} {s['share']}" for s in j["shares"][:3]) if j else "-"
        print(f"{c['iso3']} R2={j['r2'] if j else '-':>5} n={j['n'] if j else '-'}  {sh}")
    print([(s["id"], len(s["top_in"]), s["avg_share"]) for s in d["summary"]])
