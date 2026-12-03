"""Earnings: reporting dates of the 50 largest US companies, what analysts expect, each company's
track record, and a rule-based lean on how the stock might react, with the reasons.

Source: Finnhub (free tier, key in env FINNHUB_KEY). Endpoints used (all free tier):
  /stock/profile2        name, industry, market cap (to pick the 50 largest)
  /calendar/earnings     reporting dates, time (before open / after close), EPS and revenue estimates
  /stock/earnings        last quarters: actual vs estimated EPS (surprises)
  /stock/recommendation  analyst buy / hold / sell counts by month
  /stock/metric          13-, 26- and 52-week price returns, 52-week high/low, beta, P/E
  /quote                 latest price and daily change; logged every run to build a price history
                         (Finnhub's free plan has no historical prices, so reactions to earnings are
                         measured from the day this log starts)

This is descriptive and rule-based, not investment advice and not a forecast.
"""
from __future__ import annotations

import datetime as dt
import os
import time

FINNHUB = "https://finnhub.io/api/v1"
KEY = os.environ.get("FINNHUB_KEY", "").strip()
N = 50
# Large US companies to rank by market cap (the 50 largest are kept). Share classes: one per company.
CANDIDATES = ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "AVGO", "TSLA", "BRK.B", "LLY", "JPM", "V", "WMT", "ORCL",
              "MA", "XOM", "UNH", "COST", "NFLX", "PG", "JNJ", "HD", "ABBV", "BAC", "KO", "CRM", "AMD", "PLTR", "CVX", "TMUS",
              "WFC", "CSCO", "MRK", "PM", "ABT", "IBM", "GE", "LIN", "MCD", "ACN", "AXP", "MS", "GS", "DIS", "T", "PEP",
              "INTU", "NOW", "ISRG", "RTX", "CAT", "TXN", "QCOM", "VZ", "AMGN", "BKNG", "UBER", "SPGI", "ADBE", "BLK",
              "PFE", "LOW", "C", "TMO", "SCHW", "HON", "UNP", "NEE", "ANET", "MU", "LRCX", "AMAT", "KLAC", "APP", "BA",
              "GEV", "DHR", "SBUX", "DE", "ADP", "PANW", "MDT", "CMCSA", "COP", "BMY", "GILD", "INTC", "SNPS", "CRWD"]
MARKET_BEAT_RATE = 0.77  # long-run share of S&P 500 companies beating EPS estimates (FactSet 5-10 year average)


class _Limiter:
    def __init__(self, per_min=55):
        self.gap, self.last = 60.0 / per_min, 0.0

    def wait(self):
        d = self.gap - (time.time() - self.last)
        if d > 0:
            time.sleep(d)
        self.last = time.time()


def _fh(session, lim, path, **params):
    last = None
    for a in range(4):
        lim.wait()
        try:
            r = session.get(f"{FINNHUB}/{path}", params={**params, "token": KEY}, timeout=60)
            if r.status_code == 429:
                time.sleep(15 * (a + 1))
                raise RuntimeError("HTTP 429")
            if r.status_code in (500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            if r.status_code in (401, 403):
                raise PermissionError(f"Finnhub {path}: HTTP {r.status_code} (key invalid or endpoint not in free plan)")
            r.raise_for_status()
            return r.json()
        except PermissionError:
            raise
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(3 * (a + 1))
    raise RuntimeError(f"Finnhub {path}: {str(last).replace(KEY, '***')[:200]}")


def fetch_earnings(session, prev: dict | None = None) -> dict:
    if not KEY:
        raise RuntimeError("FINNHUB_KEY not set")
    lim = _Limiter()
    today = dt.date.today()
    prev = prev or {}
    # 1) the 50 largest by market cap (profiles refreshed weekly, reused from the cache otherwise)
    profiles = prev.get("profiles") or {}
    if not profiles or prev.get("profiles_date", "") < (today - dt.timedelta(days=7)).isoformat():
        profiles = {}
        for s in CANDIDATES:
            try:
                p = _fh(session, lim, "stock/profile2", symbol=s)
            except PermissionError:
                raise
            except RuntimeError:
                continue
            if p and p.get("marketCapitalization"):
                profiles[s] = {"name": p.get("name"), "industry": p.get("finnhubIndustry"), "mcap": p.get("marketCapitalization"),
                               "logo": p.get("logo"), "web": p.get("weburl")}
        if len(profiles) < N:
            raise RuntimeError(f"Finnhub profiles: only {len(profiles)} companies")
        profiles_date = today.isoformat()
    else:
        profiles_date = prev["profiles_date"]
    top = sorted(profiles, key=lambda s: -profiles[s]["mcap"])[:N]
    # 2) per company: calendar (past ~2 years and next ~4 months), surprises, analysts, metrics, quote
    out = {}
    for s in top:
        rec = {}
        cal = _fh(session, lim, "calendar/earnings", symbol=s, **{"from": (today - dt.timedelta(days=730)).isoformat(),
                                                                   "to": (today + dt.timedelta(days=130)).isoformat()})
        rec["calendar"] = [{k: e.get(k) for k in ("date", "hour", "quarter", "year", "epsEstimate", "epsActual", "revenueEstimate", "revenueActual")}
                           for e in (cal or {}).get("earningsCalendar", [])]
        rec["surprises"] = [{k: e.get(k) for k in ("period", "quarter", "year", "actual", "estimate", "surprise", "surprisePercent")}
                            for e in (_fh(session, lim, "stock/earnings", symbol=s) or [])]
        rec["recommendation"] = (_fh(session, lim, "stock/recommendation", symbol=s) or [])[:6]
        m = (_fh(session, lim, "stock/metric", symbol=s, metric="all") or {}).get("metric", {})
        rec["metric"] = {k: m.get(k) for k in ("13WeekPriceReturnDaily", "26WeekPriceReturnDaily", "52WeekPriceReturnDaily",
                                               "52WeekHigh", "52WeekLow", "beta", "peTTM", "peNormalizedAnnual", "epsGrowthTTMYoy",
                                               "revenueGrowthTTMYoy")}
        q = _fh(session, lim, "quote", symbol=s) or {}
        rec["quote"] = {k: q.get(k) for k in ("c", "pc", "d", "dp", "t")}
        out[s] = rec
    # 3) price log: previous close per trading day (pc refers to the day before the quote's timestamp)
    prices = dict(prev.get("prices") or {})
    for s, rec in out.items():
        q = rec["quote"]
        if q.get("t") and q.get("c"):
            day = dt.datetime.fromtimestamp(q["t"], dt.timezone.utc).date().isoformat()
            prices.setdefault(s, {})[day] = q["c"]
    return {"profiles": profiles, "profiles_date": profiles_date, "top": top, "companies": out, "prices": prices,
            "fetched": today.isoformat()}


# --------------------------------------------------------------------------- #
def _pct(a, b):
    return round(100 * (a / b - 1), 2) if a and b else None


def _reaction(prices: dict, date: str, hour: str):
    """Next-session move: before-open reports react the same day, after-close reports the next day."""
    if not prices:
        return None
    days = sorted(prices)
    if hour == "amc":
        before = [d for d in days if d <= date]
        after = [d for d in days if d > date]
    else:
        before = [d for d in days if d < date]
        after = [d for d in days if d >= date]
    if not before or not after:
        return None
    b, a = before[-1], after[0]
    if (dt.date.fromisoformat(a) - dt.date.fromisoformat(b)).days > 5:  # a gap in the log: not a clean reaction
        return None
    return _pct(prices[a], prices[b])


def build_earnings(raw: dict | None) -> dict:
    if not raw:
        return {"companies": [], "upcoming": []}
    today = dt.date.today().isoformat()
    out = []
    for s in raw["top"]:
        p, r = raw["profiles"][s], raw["companies"].get(s, {})
        cal = sorted(r.get("calendar", []), key=lambda e: e.get("date") or "")
        nxt = next((e for e in cal if (e.get("date") or "") >= today and e.get("epsActual") is None), None)
        past = [e for e in cal if (e.get("date") or "") < today and e.get("epsActual") is not None]
        sur = sorted(r.get("surprises", []), key=lambda e: e.get("period") or "", reverse=True)
        beats = [e for e in sur if e.get("actual") is not None and e.get("estimate") is not None]
        n_beat = sum(1 for e in beats if e["actual"] > e["estimate"])
        avg_surprise = round(sum(e.get("surprisePercent") or 0 for e in beats) / len(beats), 1) if beats else None
        # chance of beating: company record blended with the market base rate (4 pseudo-observations)
        p_beat = round(100 * (n_beat + 4 * MARKET_BEAT_RATE) / (len(beats) + 4)) if beats else round(100 * MARKET_BEAT_RATE)
        year_ago = None
        if nxt:
            year_ago = next((e for e in past if e.get("quarter") == nxt.get("quarter") and e.get("year") == (nxt.get("year") or 0) - 1), None)
        base = year_ago.get("epsActual") if year_ago else None
        if base is None and len(beats) >= 4:
            base = beats[3].get("actual")  # 4 quarters before the upcoming report = same quarter a year earlier
        # sanity check: an estimate far from the company's typical recent results is probably a data error
        acts = sorted(abs(e["actual"]) for e in beats[:4] if e.get("actual") is not None)
        typical = (acts[len(acts) // 2] + acts[(len(acts) - 1) // 2]) / 2 if acts else None
        est = nxt.get("epsEstimate") if nxt else None
        est_flag = None
        if est is not None and typical and typical > 0.05:
            ratio = abs(est) / typical
            if ratio > 3 or ratio < 1 / 3:
                est_flag = (f"The EPS estimate (${est:.2f}) is {ratio:.1f}× the company's typical recent quarter "
                            f"(${typical:.2f}); it may be a data error or reflect a one-off, so it is not used in the lean.")
        eps_growth = _pct(est, base) if est is not None and base and base > 0 and not est_flag else None
        rec = r.get("recommendation", [])
        def bull(x):
            tot = sum(x.get(k, 0) for k in ("strongBuy", "buy", "hold", "sell", "strongSell"))
            return round(100 * (x.get("strongBuy", 0) + x.get("buy", 0)) / tot) if tot else None
        bull_now = bull(rec[0]) if rec else None
        bull_then = bull(rec[3]) if len(rec) > 3 else (bull(rec[-1]) if len(rec) > 1 else None)
        m = r.get("metric", {})
        run13 = m.get("13WeekPriceReturnDaily")
        reactions = [{"date": e["date"], "move": _reaction(raw.get("prices", {}).get(s, {}), e["date"], e.get("hour") or "")} for e in past[-8:]]
        reactions = [x for x in reactions if x["move"] is not None]

        # lean + reasons (transparent points; each reason says which way it pushes)
        reasons, score = [], 0
        if beats:
            if n_beat >= len(beats) - 0 and len(beats) >= 3:
                reasons.append(("up", f"Beat estimates in all of the last {len(beats)} quarters (average surprise {avg_surprise:+.1f}%)"))
                score += 1
            elif n_beat <= len(beats) / 2:
                reasons.append(("down", f"Beat estimates in only {n_beat} of the last {len(beats)} quarters"))
                score -= 1
            else:
                reasons.append(("flat", f"Beat estimates in {n_beat} of the last {len(beats)} quarters"))
        if run13 is not None:
            if run13 >= 20:
                reasons.append(("down", f"Shares already up {run13:.0f}% in 13 weeks: the bar is high, a beat may be priced in"))
                score -= 1
            elif run13 <= -15:
                reasons.append(("up", f"Shares down {abs(run13):.0f}% in 13 weeks: expectations are low, an in-line result can lift them"))
                score += 1
        if bull_now is not None and bull_then is not None and abs(bull_now - bull_then) >= 5:
            up = bull_now > bull_then
            reasons.append(("up" if up else "down", f"Analysts turning {'more' if up else 'less'} positive: buy ratings {bull_then}% → {bull_now}% in 3 months"))
            score += 1 if up else -1
        if eps_growth is not None:
            if eps_growth >= 25:
                reasons.append(("flat", f"Analysts expect EPS up {eps_growth:.0f}% on a year ago: a demanding target"))
            elif eps_growth < 0:
                reasons.append(("flat", f"Analysts expect EPS down {abs(eps_growth):.0f}% on a year ago: a low bar"))
        if reactions:
            ups = sum(1 for x in reactions if x["move"] > 0)
            reasons.append(("up" if ups > len(reactions) / 2 else "down" if ups < len(reactions) / 2 else "flat",
                            f"Stock rose after {ups} of the last {len(reactions)} reports we recorded"))
        lean = "up" if score >= 1 else "down" if score <= -1 else "neutral"
        out.append({
            "symbol": s, "name": p.get("name"), "industry": p.get("industry"), "mcap": p.get("mcap"), "logo": p.get("logo"),
            "next": nxt, "days_to": (dt.date.fromisoformat(nxt["date"]) - dt.date.fromisoformat(today)).days if nxt else None,
            "eps_growth_expected": eps_growth, "estimate_flag": est_flag, "surprises": beats[:8], "n_beat": n_beat, "n_reports": len(beats),
            "avg_surprise": avg_surprise, "p_beat": p_beat, "bull_now": bull_now, "bull_then": bull_then,
            "recommendation": rec[:1], "metric": m, "quote": r.get("quote", {}), "reactions": reactions,
            "lean": lean, "reasons": [{"dir": d, "text": t} for d, t in reasons],
        })
    upcoming = sorted((c for c in out if c["next"]), key=lambda c: (c["next"]["date"], -(c["mcap"] or 0)))
    return {"companies": out, "upcoming": [c["symbol"] for c in upcoming], "as_of": raw.get("fetched"),
            "price_log_days": max((len(v) for v in raw.get("prices", {}).values()), default=0), "market_beat_rate": MARKET_BEAT_RATE}
