"""Econometric model bundle: forecasts, scenarios, recession risk and track record for the G20.

Models (transparent, re-estimated on every update):
  Forecasts   per-country Bayesian VAR(2) with Minnesota-style shrinkage (ridge towards a random walk for
              levels and towards zero for growth), endogenous: GDP growth (q/q annualised), inflation (y/y),
              policy rate, unemployment where available; exogenous: oil-price change, US policy rate,
              trade-weighted partner growth. 8 quarters ahead, 68% / 90% bands from a residual bootstrap.
  Scenarios   the VAR is linear, so each country's response to a unit shock is precomputed
              (oil +10%, policy rate +1 pt, US growth -1 pt, China growth -1 pt, partner growth -1 pt).
  Recession   pooled logistic regression (G20, 2001 onward): probability that a technical recession
              (two quarters of falling GDP) starts within the next 4 quarters, from the term spread,
              credit-to-GDP gap, real house prices, oil and the US term spread.
  Track record pseudo out-of-sample forecasts from 2015, compared with naive benchmarks.
All of this is a statistical description of past relationships, not investment advice.
"""
from __future__ import annotations

import csv
import io
import math
from pathlib import Path

import numpy as np

H = 8
LAGS = 2
NAMES = {"USA": "United States", "CHN": "China", "JPN": "Japan", "DEU": "Germany", "IND": "India", "GBR": "United Kingdom",
         "FRA": "France", "ITA": "Italy", "CAN": "Canada", "BRA": "Brazil", "KOR": "South Korea", "AUS": "Australia",
         "MEX": "Mexico", "IDN": "Indonesia", "TUR": "Türkiye", "SAU": "Saudi Arabia", "ARG": "Argentina",
         "ZAF": "South Africa", "EA": "Euro area"}
VAR_LABEL = {"g": "GDP growth (q/q, annualised %)", "pi": "Inflation (y/y %)", "r": "Policy rate (%)", "u": "Unemployment (%)"}


# --------------------------------------------------------------------------- #
# Panel
# --------------------------------------------------------------------------- #
def _q(month: str) -> str:
    y, m = month[:4], int(month[5:7])
    return f"{y}-Q{(m - 1) // 3 + 1}"


def _qavg(monthly: dict | None) -> dict:
    acc = {}
    for m, v in (monthly or {}).items():
        if len(m) >= 7 and m[4] == "-":
            acc.setdefault(_q(m), []).append(v)
    # a quarter counts with 2 of its 3 months (e.g. the US skipped October 2025 data during the shutdown)
    return {q: sum(v) / len(v) for q, v in acc.items() if len(v) >= 2 or q == max(acc)}


def _fill_gaps(d: dict, max_gap: int) -> dict:
    """Linear interpolation across interior gaps of up to max_gap quarters."""
    qs = sorted(d)
    out = dict(d)
    for a, b in zip(qs, qs[1:]):
        missing = _qrange(_qshift(a, 1), _qshift(b, -1))
        if 0 < len(missing) <= max_gap:
            for i, q in enumerate(missing, 1):
                out[q] = d[a] + (d[b] - d[a]) * i / (len(missing) + 1)
    return out


def _qshift(q: str, k: int) -> str:
    t = int(q[:4]) * 4 + int(q[-1]) - 1 + k
    return f"{t // 4}-Q{t % 4 + 1}"


def _qrange(a: str, b: str):
    out, q = [], a
    while q <= b:
        out.append(q)
        q = _qshift(q, 1)
    return out


def build_panel(raw: dict, housing_raw: dict | None, countries: list[dict]) -> dict:
    iso2 = {c["iso3"]: c.get("iso2") for c in countries}
    bis = raw["bis_area"]
    brent = _qavg(raw.get("brent"))
    us_r = _qavg(raw["policy"].get("US"))
    us_sp = {q: v - _qavg(raw["y3m"].get("USA")).get(q, float("nan")) for q, v in _qavg(raw["y10"].get("USA")).items()}
    panel = {}
    for iso in raw["gdp"]:
        area = bis.get(iso)
        own = "XM" if iso in ("DEU", "FRA", "ITA", "EA") else area
        cpi_code = area if iso != "EA" else "XM"
        oe = "EA20" if iso == "EA" else iso
        spp = ((housing_raw or {}).get("spp", {}).get(iso, {}) or {}).get("R", {})
        y10, y3m, pol = _qavg(raw["y10"].get(oe)), _qavg(raw["y3m"].get(oe)), _qavg(raw["policy"].get(own))
        cols = {
            "g": {q: 4 * v for q, v in raw["gdp"].get(iso, {}).items()},
            "g_yoy": raw["gdp_yoy"].get(iso, {}),
            "pi": _qavg(raw["cpi"].get(cpi_code)),
            "r": pol,
            "u": _qavg(raw["unemp"].get(oe)),
            "y10": y10, "y3m": y3m,
            "spread": {q: y10[q] - (y3m.get(q) if q in y3m else pol.get(q, float("nan"))) for q in y10},
            "fx": _qavg(raw["fx"].get(own if iso in ("DEU", "FRA", "ITA", "EA") else area)),
            "credit_gap": raw["credit_gap"].get(own if iso in ("DEU", "FRA", "ITA") else cpi_code, {}) if False else raw["credit_gap"].get(cpi_code, {}),
            "hp_yoy": {q: 100 * (spp[q] / spp[_qshift(q, -4)] - 1) for q in spp if spp.get(_qshift(q, -4))},
            "oil": brent, "oil_chg": {q: 100 * math.log(brent[q] / brent[_qshift(q, -1)]) for q in brent if brent.get(_qshift(q, -1))},
            "oil_yoy": {q: 100 * (brent[q] / brent[_qshift(q, -4)] - 1) for q in brent if brent.get(_qshift(q, -4))},
            "us_r": us_r, "us_spread": {q: v for q, v in us_sp.items() if v == v},
        }
        cols = {k: {q: round(v, 4) for q, v in d.items() if v == v and q >= "2000-Q1"} for k, d in cols.items()}
        # policy rates: BIS has no rate when a central bank targeted money instead (Japan 2001-06, 2013-16)
        cols = {k: _fill_gaps(d, 24 if k in ("r", "us_r") else 2) for k, d in cols.items()}
        panel[iso] = cols
    return panel


def partner_weights(trade_raw: dict | None, isos: list[str], countries: list[dict]) -> dict:
    """Export-share weights over the other G20 economies (Trade tab); GDP weights where trade data is missing."""
    gdp = {c["iso3"]: (c.get("economy") or {}).get("gdp_usd") or 0 for c in countries}
    gdp["EA"] = sum(gdp.get(i, 0) for i in ("DEU", "FRA", "ITA", "ESP", "NLD"))
    W = {}
    codes = (trade_raw or {}).get("codes", {})
    reps = (trade_raw or {}).get("reporters", {})
    for iso in isos:
        w = {}
        r = reps.get(iso)
        if r:
            for j in isos:
                if j == iso or j == "EA":
                    continue
                v = r.get("exports_by_partner", {}).get(str(codes.get(j)))
                if v:
                    w[j] = v
        if sum(w.values()) == 0:
            w = {j: gdp.get(j, 0) for j in isos if j not in (iso, "EA")}
        tot = sum(w.values()) or 1
        W[iso] = {j: v / tot for j, v in w.items()}
    return W


def add_partner_growth(panel: dict, W: dict):
    for iso, cols in panel.items():
        pg = {}
        for q in cols["g"]:
            num = den = 0.0
            for j, w in W.get(iso, {}).items():
                v = panel.get(j, {}).get("g", {}).get(q)
                if v is not None:
                    num += w * v
                    den += w
            if den > 0.5:
                pg[q] = round(num / den, 4)
        cols["pg"] = pg


# --------------------------------------------------------------------------- #
# Bayesian VAR (ridge towards Minnesota prior)
# --------------------------------------------------------------------------- #
class BVAR:
    def __init__(self, endog, exog, lam=0.25, cross=0.5):
        self.endog, self.exog, self.lam, self.cross = endog, exog, lam, cross

    def _design(self, Y, X):
        T = Y.shape[0]
        rows = []
        for t in range(LAGS, T):
            rows.append(np.concatenate([[1.0], *(Y[t - l] for l in range(1, LAGS + 1)), X[t]]))
        return np.array(rows), Y[LAGS:]

    def fit(self, Y, X):
        k = Y.shape[1]
        Z, Yt = self._design(Y, X)
        sig = np.array([np.std(np.diff(Y[:, i])) or 1.0 for i in range(k)])
        ncoef = Z.shape[1]
        B = np.zeros((ncoef, k))
        self.resid = np.zeros_like(Yt)
        for i, name in enumerate(self.endog):
            prior = np.zeros(ncoef)
            pen = np.zeros(ncoef)
            pen[0] = 1e-6
            for l in range(1, LAGS + 1):
                for j in range(k):
                    idx = 1 + (l - 1) * k + j
                    sd = self.lam / l * (1.0 if i == j else self.cross) * sig[i] / sig[j]
                    pen[idx] = 1.0 / sd ** 2
                    if i == j and l == 1 and name != "g":
                        prior[idx] = 0.95  # levels (inflation, rates, unemployment) are persistent
            pen[1 + LAGS * k:] = 1e-4  # exogenous: barely penalised
            s2 = np.var(Yt[:, i]) or 1.0
            A = Z.T @ Z / s2 + np.diag(pen)
            b = Z.T @ Yt[:, i] / s2 + pen * prior
            B[:, i] = np.linalg.solve(A, b)
            self.resid[:, i] = Yt[:, i] - Z @ B[:, i]
        self.B, self.k = B, k
        self.chol = np.linalg.cholesky(np.cov(self.resid.T) + 1e-9 * np.eye(k))
        return self

    def step(self, hist, x, shock=None):
        z = np.concatenate([[1.0], *(hist[-l] for l in range(1, LAGS + 1)), x])
        y = z @ self.B
        if shock is not None:
            y = y + shock
        return y

    def forecast(self, Y, Xf, shocks=None):
        hist = list(Y[-LAGS:])
        out = []
        for h in range(len(Xf)):
            y = self.step(hist, Xf[h], None if shocks is None else shocks[h])
            if "u" in self.endog:
                y[self.endog.index("u")] = max(y[self.endog.index("u")], 0.5)
            out.append(y)
            hist.append(y)
        return np.array(out)


EXOG = ["oil_chg", "us_r", "pg"]


def _matrix(cols: dict, endog: list[str], exog: list[str], end_q: str | None = None):
    keys = endog + exog
    qs = sorted(set.intersection(*(set(cols[k]) for k in keys)))
    if end_q:
        qs = [q for q in qs if q <= end_q]
    # keep the longest unbroken run ending at the last common quarter
    if not qs:
        return None, None, []
    run = [qs[-1]]
    for q in reversed(qs[:-1]):
        if _qshift(q, 1) == run[-1]:
            run.append(q)
        else:
            break
    run.reverse()
    Y = np.array([[cols[k][q] for k in endog] for q in run])
    X = np.array([[cols[k][q] for k in exog] for q in run])
    return Y, X, run


def _baseline_exog(cols, last_q, exog):
    ref = {"oil_chg": 0.0, "us_r": cols["us_r"].get(last_q, list(cols["us_r"].values())[-1] if cols["us_r"] else 0.0),
           "pg": float(np.mean(list(cols["pg"].values())[-40:])) if cols["pg"] else 0.0}
    return np.array([[ref[k] for k in exog] for _ in range(H)])


def _annual_growth(g_hist: dict, g_path: list, start_q: str):
    """Calendar-year average growth from q/q annualised growth (history + forecast)."""
    qs = sorted(g_hist)
    level, lv = 100.0, {}
    for q in qs:
        level *= 1 + g_hist[q] / 400
        lv[q] = level
    q = start_q
    for v in g_path:
        q = _qshift(q, 1)
        level *= 1 + v / 400
        lv[q] = level
    out = {}
    for y in sorted({k[:4] for k in lv}):
        cur = [lv.get(f"{y}-Q{i}") for i in range(1, 5)]
        prev = [lv.get(f"{int(y) - 1}-Q{i}") for i in range(1, 5)]
        if None not in cur and None not in prev:
            out[y] = round(100 * (sum(cur) / sum(prev) - 1), 2)
    return out


def country_model(iso: str, cols: dict, rng):
    endog = ["g", "pi", "r"] + (["u"] if len(cols.get("u", {})) > 40 else [])
    exog = [e for e in EXOG if (e != "us_r" or iso != "USA") and len(cols.get(e, {})) > 40]
    Y, X, qs = _matrix(cols, endog, exog)
    if Y is None or len(qs) < 40:
        return None
    m = BVAR(endog, exog).fit(Y, X)
    Xf = _baseline_exog(cols, qs[-1], exog)
    base = m.forecast(Y, Xf)
    # bootstrap bands (shocks only)
    sims = []
    R = m.resid
    for _ in range(400):
        sh = R[rng.integers(0, len(R), H)]
        sims.append(m.forecast(Y, Xf, sh))
    sims = np.array(sims)
    pct = {p: np.percentile(sims, p, axis=0) for p in (5, 16, 84, 95)}
    fq = [_qshift(qs[-1], h + 1) for h in range(H)]
    fc = {}
    for i, v in enumerate(endog):
        fc[v] = {"quarters": fq, "mean": [round(float(x), 2) for x in base[:, i]],
                 "p5": [round(float(x), 2) for x in pct[5][:, i]], "p16": [round(float(x), 2) for x in pct[16][:, i]],
                 "p84": [round(float(x), 2) for x in pct[84][:, i]], "p95": [round(float(x), 2) for x in pct[95][:, i]],
                 "history": [[q, round(cols[v][q], 2)] for q in sorted(cols[v]) if q >= "2015-Q1"]}
    annual = _annual_growth(cols["g"], [float(x) for x in base[:, 0]], qs[-1])
    # scenarios: unit responses (difference from baseline)
    scen = {}

    def diff(path):
        return {v: [round(float(x), 3) for x in (path - base)[:, i]] for i, v in enumerate(endog)}

    if "oil_chg" in exog:
        Xs = Xf.copy(); Xs[0, exog.index("oil_chg")] += 100 * math.log(1.10)
        scen["oil"] = diff(m.forecast(Y, Xs))
    # policy rate +1 pt: recursive (Cholesky) shock, rate ordered after growth and inflation
    if "r" in endog:
        ri = endog.index("r")
        imp = m.chol[:, ri] / m.chol[ri, ri]
        sh = np.zeros((H, len(endog))); sh[0] = imp
        scen["rate"] = diff(m.forecast(Y, Xf, sh))
    # own growth shock (used for the US / China scenarios of those two countries)
    imp = m.chol[:, 0] / m.chol[0, 0]
    sh = np.zeros((H, len(endog)))
    for h in range(4):
        sh[h] = -imp
    own = diff(m.forecast(Y, Xf, sh))
    if "pg" in exog:
        Xs = Xf.copy(); Xs[:4, exog.index("pg")] -= 1.0
        scen["partners"] = diff(m.forecast(Y, Xs))
    return {"endog": endog, "exog": exog, "last_q": qs[-1], "sample": [qs[0], qs[-1]], "n": len(qs),
            "forecast": fc, "annual_growth": annual, "scen": scen, "own_growth_shock": own,
            "_model": m, "_Y": Y, "_X": X, "_qs": qs}


# --------------------------------------------------------------------------- #
# Recession model
# --------------------------------------------------------------------------- #
REC_X = ["spread", "credit_gap", "hp_yoy", "oil_yoy", "us_spread"]
REC_LABEL = {"spread": "Yield curve (10-year minus short rate)", "credit_gap": "Credit-to-GDP gap (credit boom)",
             "hp_yoy": "Real house prices, change over a year", "oil_yoy": "Oil price, change over a year",
             "us_spread": "US yield curve (global signal)"}


def _recession_starts(g: dict):
    qs = sorted(g)
    neg = {q: g[q] < 0 for q in qs}
    starts = set()
    for i in range(1, len(qs) - 1):
        q, nq, pq = qs[i], qs[i + 1], qs[i - 1]
        if neg[q] and neg.get(nq) and not (neg.get(pq) and neg.get(qs[i - 2] if i >= 2 else pq)):
            if not neg.get(pq):
                starts.add(q)
    return starts


def _logit(X, y, l2=0.5, iters=50):
    Xb = np.column_stack([np.ones(len(X)), X])
    b = np.zeros(Xb.shape[1])
    pen = np.full(len(b), l2); pen[0] = 0
    for _ in range(iters):
        p = 1 / (1 + np.exp(-Xb @ b))
        Wt = p * (1 - p) + 1e-9
        g = Xb.T @ (y - p) - pen * b
        Hm = (Xb * Wt[:, None]).T @ Xb + np.diag(pen)
        step = np.linalg.solve(Hm, g)
        b += step
        if np.max(np.abs(step)) < 1e-7:
            break
    return b


def recession_model(panel: dict):
    rows, ys, meta = [], [], []
    for iso, c in panel.items():
        if iso == "EA":
            continue
        starts = _recession_starts(c["g"])
        last_g = max(c["g"])
        for q in sorted(c["g"]):
            if q < "2001-Q1" or _qshift(q, 4) > last_g:
                continue
            x = [c[k].get(q) for k in REC_X]
            if x[0] is None or x[2] is None or x[3] is None or x[4] is None:
                continue
            x[1] = 0.0 if x[1] is None else x[1]
            rows.append(x)
            ys.append(1.0 if any(_qshift(q, h) in starts for h in range(1, 5)) else 0.0)
            meta.append((iso, q))
    if len(rows) < 200:
        return None
    X, y = np.array(rows), np.array(ys)
    mu, sd = X.mean(0), X.std(0) + 1e-9
    b = _logit((X - mu) / sd, y)
    p = 1 / (1 + np.exp(-(np.column_stack([np.ones(len(X)), (X - mu) / sd]) @ b)))
    # in-sample AUC
    pos, neg = p[y == 1], p[y == 0]
    auc = float(np.mean([[1.0 if a > c else 0.5 if a == c else 0.0 for c in neg] for a in pos])) if len(pos) and len(neg) else None
    out = {"coef": {k: round(float(v), 3) for k, v in zip(REC_X, b[1:])}, "intercept": round(float(b[0]), 3),
           "base_rate": round(float(y.mean()), 3), "n": int(len(y)), "events": int(y.sum()), "auc": auc and round(auc, 2),
           "labels": REC_LABEL, "countries": {}}
    for iso, c in panel.items():
        if iso == "EA":
            continue
        qs = sorted(q for q in c["spread"] if c["oil_yoy"].get(q) is not None and c["us_spread"].get(q) is not None)
        if not qs:
            continue
        hist = []
        for q in qs:
            if q < "2005-Q1":
                continue
            x = np.array([c["spread"][q], c["credit_gap"].get(q, 0.0), c["hp_yoy"].get(q, mu[2]), c["oil_yoy"][q], c["us_spread"][q]])
            hist.append([q, round(float(1 / (1 + np.exp(-(b[0] + ((x - mu) / sd) @ b[1:])))), 3)])
        q = qs[-1]
        x = np.array([c["spread"][q], c["credit_gap"].get(q, 0.0), c["hp_yoy"].get(q, mu[2]), c["oil_yoy"][q], c["us_spread"][q]])
        zx = (x - mu) / sd
        prob = float(1 / (1 + np.exp(-(b[0] + zx @ b[1:]))))
        contrib = [{"key": k, "label": REC_LABEL[k], "value": round(float(x[i]), 2), "push": round(float(zx[i] * b[1 + i]), 2),
                    "imputed": (k == "credit_gap" and q not in c["credit_gap"]) or (k == "hp_yoy" and q not in c["hp_yoy"])}
                   for i, k in enumerate(REC_X)]
        contrib.sort(key=lambda d: -abs(d["push"]))
        out["countries"][iso] = {"q": q, "prob": round(prob, 3), "contrib": contrib, "history": hist,
                                 "recessions": sorted(_recession_starts(c["g"]))}
    return out


# --------------------------------------------------------------------------- #
# Track record
# --------------------------------------------------------------------------- #
def backtest(iso, cols, res):
    endog, exog = res["endog"], res["exog"]
    Yall, Xall, qs = res["_Y"], res["_X"], res["_qs"]
    errs = {v: {1: [], 4: []} for v in ("g", "pi")}
    naive = {v: {1: [], 4: []} for v in ("g", "pi")}
    mean_b = {1: [], 4: []}
    for t in range(len(qs)):
        if qs[t] < "2015-Q1" or t + 4 >= len(qs):
            continue
        Y, X = Yall[: t + 1], Xall[: t + 1]
        if len(Y) < 32:
            continue
        m = BVAR(endog, exog).fit(Y, X)
        f = m.forecast(Y, _baseline_exog(cols, qs[t], exog)[:4])
        for v in ("g", "pi"):
            i = endog.index(v)
            for h in (1, 4):
                actual = Yall[t + h, i]
                errs[v][h].append(f[h - 1, i] - actual)
                naive[v][h].append(Y[-1, i] - actual)
        for h in (1, 4):
            mean_b[h].append(float(np.mean(Y[:, 0])) - Yall[t + h, 0])
    rm = lambda e: round(float(np.sqrt(np.mean(np.square(e)))), 2) if e else None  # noqa: E731
    return {v: {str(h): {"model": rm(errs[v][h]), "no_change": rm(naive[v][h]),
                         **({"hist_mean": rm(mean_b[h])} if v == "g" else {}), "n": len(errs[v][h])}
                for h in (1, 4)} for v in ("g", "pi")}


# --------------------------------------------------------------------------- #
def _reasons(iso, res, imf, eo):
    fc = res["forecast"]
    out = []
    g = fc["g"]["mean"]
    pi = fc["pi"]["mean"]
    h_g = fc["g"]["history"][-1][1] if fc["g"]["history"] else None
    if h_g is not None:
        avg = sum(g[:4]) / 4
        out.append(f"Growth over the next 4 quarters averages {avg:.1f}% (annualised) versus {h_g:.1f}% in the latest quarter: "
                   + ("the model expects a pick-up, towards its long-run average." if avg > h_g + 0.5 else
                      "the model expects a slowdown, towards its long-run average." if avg < h_g - 0.5 else "roughly steady."))
    if pi:
        out.append(f"Inflation is projected at {pi[3]:.1f}% in a year and {pi[-1]:.1f}% in two years, from {fc['pi']['history'][-1][1]:.1f}% now.")
    if "r" in fc:
        r0, r4 = fc["r"]["history"][-1][1], fc["r"]["mean"][3]
        out.append(f"The policy rate is projected {'to fall' if r4 < r0 - 0.25 else 'to rise' if r4 > r0 + 0.25 else 'to stay close to'} "
                   f"{r0:.2f}% → {r4:.2f}% in a year, following how this central bank reacted to growth and inflation in the past.")
    y = str(int(res["last_q"][:4]) + 1)
    ours = res["annual_growth"].get(y)
    imf_g = (imf or {}).get("growth", {}).get(y)
    if ours is not None and imf_g is not None and abs(ours - imf_g) >= 1:
        out.append(f"For {y} the model ({ours:.1f}%) differs from the IMF ({imf_g:.1f}%) by more than a point: the IMF includes policy "
                   "plans and judgement that a purely statistical model cannot see.")
    return out


def build_model(raw: dict | None, housing_raw: dict | None, trade_raw: dict | None, countries: list[dict], out_dir: Path) -> dict:
    if not raw:
        return {"countries": []}
    rng = np.random.default_rng(42)
    panel = build_panel(raw, housing_raw, countries)
    isos = list(panel)
    W = partner_weights(trade_raw, isos, countries)
    add_partner_growth(panel, W)
    results = {}
    for iso in isos:
        try:
            r = country_model(iso, panel[iso], rng)
        except np.linalg.LinAlgError:
            r = None
        if r:
            results[iso] = r
    # plausibility: a country-specific response that contradicts basic economics (usually because a series
    # barely moved in the sample, e.g. Japan's policy rate) is replaced by the median G20 response, and flagged.
    def plausible(key, resp):
        g, pi = resp.get("g", []), resp.get("pi", [])
        if not g or max(abs(x) for x in g + pi) > 4:
            return False
        if key == "rate":
            return sum(g[1:5]) <= 0.3 and sum(pi[1:9]) <= 0.3
        if key == "oil":
            return sum(pi[:4]) >= 0
        if key in ("partners", "us", "china"):
            return sum(g[:4]) <= 0.05
        return True

    for key in ("rate", "oil", "partners"):
        good = [r["scen"][key] for r in results.values() if key in r["scen"] and plausible(key, r["scen"][key])]
        if not good:
            continue
        med = {v: [round(float(np.median([gd[v][h] for gd in good if v in gd])), 3) for h in range(H)]
               for v in ("g", "pi", "r") if all(v in gd for gd in good)}
        for iso, r in results.items():
            if key in r["scen"] and not plausible(key, r["scen"][key]):
                r["scen"][key] = {**med, "g20_median": True}
    # US / China growth scenarios: own shock for the US/China, partner-growth channel weighted by exposure for others
    for iso, r in results.items():
        for src_iso, key in (("USA", "us"), ("CHN", "china")):
            if iso == src_iso:
                r["scen"][key] = r["own_growth_shock"]
            elif "partners" in r["scen"]:
                w = W.get(iso, {}).get(src_iso, 0.0)
                r["scen"][key] = {v: [round(x * w, 3) for x in p] for v, p in r["scen"]["partners"].items() if isinstance(p, list)}
                r["scen"][key + "_weight"] = round(100 * w, 1)
    rec = recession_model(panel)
    out_c = []
    for iso, r in results.items():
        imf = raw.get("imf", {}).get(iso)
        eo = raw.get("eo", {}).get("EA20" if iso == "EA" else iso)
        try:
            track = backtest(iso, panel[iso], r)
        except np.linalg.LinAlgError:
            track = None
        out_c.append({"iso3": iso, "name": NAMES.get(iso, iso), "endog": r["endog"], "exog": r["exog"], "last_q": r["last_q"],
                      "sample": r["sample"], "n": r["n"], "forecast": r["forecast"], "annual_growth": r["annual_growth"],
                      "imf": imf, "oecd": eo, "scenarios": r["scen"], "track": track,
                      "partner_weights": {k: round(100 * v, 1) for k, v in sorted(W.get(iso, {}).items(), key=lambda kv: -kv[1])[:6]},
                      "reasons": _reasons(iso, r, imf, eo), "recession": (rec or {}).get("countries", {}).get(iso)})
    # data panel CSVs
    (out_dir / "model").mkdir(exist_ok=True)
    fields = ["g", "g_yoy", "pi", "r", "u", "y10", "y3m", "spread", "fx", "credit_gap", "hp_yoy", "oil", "pg"]
    heads = {"g": "gdp_growth_qoq_annualised", "g_yoy": "gdp_growth_yoy", "pi": "cpi_inflation_yoy", "r": "policy_rate",
             "u": "unemployment_rate", "y10": "yield_10y", "y3m": "rate_3m", "spread": "term_spread", "fx": "fx_per_usd",
             "credit_gap": "credit_to_gdp_gap", "hp_yoy": "real_house_price_yoy", "oil": "brent_usd", "pg": "partner_gdp_growth"}
    all_rows = []
    for iso, c in panel.items():
        qs = sorted(set().union(*(c.get(f, {}).keys() for f in fields)))
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["country", "quarter"] + [heads[f] for f in fields])
        for q in qs:
            row = [iso, q] + [("" if c.get(f, {}).get(q) is None else round(c[f][q], 3)) for f in fields]
            w.writerow(row)
            all_rows.append(row)
        (out_dir / "model" / f"{iso}.csv").write_text(buf.getvalue())
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["country", "quarter"] + [heads[f] for f in fields])
    w.writerows(all_rows)
    (out_dir / "model" / "panel.csv").write_text(buf.getvalue())
    coverage = {iso: {f: [min(c[f]), max(c[f])] if c.get(f) else None for f in fields} for iso, c in panel.items()}
    return {"countries": sorted(out_c, key=lambda c: c["name"]), "recession": {k: v for k, v in (rec or {}).items() if k != "countries"},
            "coverage": coverage, "fields": heads, "labels": VAR_LABEL, "errors": raw.get("errors", {})}
