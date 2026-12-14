"""Peso outlook: the drivers behind USD/MXN, whether they have predicted it, and how good past surveys were.

Sources (all free):
  Banco de México SIE API (BANXICO_KEY): FIX rate SF43718, target rate SF61745, survey medians SR14770/SR14777
  FRED: DFEDTARU/DFEDTARL (Fed target range), DTWEXAFEGS (dollar vs advanced economies, so it does not contain the
      peso), VIXCLS (VIX)
  CFTC Commitments of Traders, Traders in Financial Futures, futures only (Mexican peso, contract 095741):
      https://publicreporting.cftc.gov/resource/gpe5-46if.json   Tuesday positions, published on Friday

The four rules were fixed BEFORE looking at their results and must not be tuned to the test (that would only
fit the past). Each compares today with its own last 3 years, using only what was public on that day:
  rate gap     Banxico minus Fed, z-score above +0.5: stronger peso, below -0.5: weaker
  positioning  leveraged funds' net peso futures / open interest; a crowded side tends to reverse, so
               z above +1 (crowded in favour of the peso): weaker, below -1: stronger
  dollar       3-month change of the dollar, z above +0.5: weaker peso, below -0.5: stronger
  VIX          z above +0.5: weaker peso, below -0.5: stronger
Test: every 4 weeks (separate periods) since 2011, when 3 years of Fed target ranges are available. Each rule's direction is scored against what happened, and a
regression on all four, refitted each time on earlier data only, is compared with "the rate stays the same".
The combined forecast is shown only if its error is lower AND the gain is unlikely to be luck (p < 0.10).
"""
from __future__ import annotations

import bisect
import csv
import datetime as dt
import io
import json
import math
import os
import statistics
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
EVENTS = Path(__file__).resolve().parent / "peso_events.json"
SIE = "https://www.banxico.org.mx/SieAPIRest/service/v1/series/{ids}/datos/{start}/{end}"
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv"
CFTC = "https://publicreporting.cftc.gov/resource/gpe5-46if.json"
START = "2005-01-01"
TEST_FROM = dt.date(2010, 1, 4)
STEP = 28                   # days between forecasts, and how far ahead each one looks
LOOKBACK = 3 * 365          # days a driver is compared with
RULES = {"gap": (.5, 1), "pos": (1, -1), "usd": (.5, -1), "vix": (.5, -1)}  # z threshold, sign for the peso
DAY = dt.timedelta(days=1)


def _get(session, url, params=None, headers=None, cap=20_000_000, tries=3):
    last = None
    for a in range(tries):
        try:
            with session.get(url, params=params, headers=headers, timeout=(10, 60), stream=True) as r:
                r.raise_for_status()
                data = bytearray()
                for part in r.iter_content(65536):
                    data += part
                    if len(data) > cap:
                        raise RuntimeError("larger than expected")
                return data.decode("utf-8")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5 * (a + 1))
    raise RuntimeError(f"{url}: {type(last).__name__}")


def _banxico_key():
    key, env = os.environ.get("BANXICO_KEY", "").strip(), ROOT / ".env"
    if not key and env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("BANXICO_KEY="):
                key = line.split("=", 1)[1].strip().strip("\"'")
    if not key:
        raise RuntimeError("BANXICO_KEY is not set")
    return key


def _sie(session, ids, start, today):
    doc = json.loads(_get(session, SIE.format(ids=",".join(ids), start=start, end=today.isoformat()),
                          headers={"Bmx-Token": _banxico_key()}))
    out = {}
    for s in doc["bmx"]["series"]:
        rows = {}
        for d in s.get("datos") or []:
            try:
                dd, mm, yy = map(int, d["fecha"].split("/"))
                rows[dt.date(yy, mm, dd)] = float(d["dato"].replace(",", ""))
            except ValueError:
                continue  # N/E: not available
        out[s["idSerie"]] = rows
    missing = [i for i in ids if not out.get(i)]
    if missing:
        raise RuntimeError("no Banxico values for " + ", ".join(missing))
    return out


def _fred(session, sid):
    rows = {}
    for d, v in list(csv.reader(io.StringIO(_get(session, FRED, {"id": sid, "cosd": START}))))[1:]:
        try:
            rows[dt.date.fromisoformat(d)] = float(v)
        except ValueError:
            continue
    if len(rows) < 1000:
        raise RuntimeError(f"too few FRED values for {sid}")
    return rows


def _cftc(session, today):
    """Leveraged funds' net position as % of open interest, by the day it was public (Tuesday + 4: the day after
    Friday's release)."""
    fields = ("report_date_as_yyyy_mm_dd,market_and_exchange_names,open_interest_all,"
              "lev_money_positions_long,lev_money_positions_short")
    rows = json.loads(_get(session, CFTC, {"cftc_contract_market_code": "095741", "$select": fields,
                                           "$order": "report_date_as_yyyy_mm_dd", "$limit": "5000"}, cap=3_000_000))
    out, last = {}, None
    for r in rows:
        if "MEXICAN PESO" not in r["market_and_exchange_names"]:
            raise RuntimeError("unexpected CFTC market")
        d = dt.date.fromisoformat(r["report_date_as_yyyy_mm_dd"][:10])
        oi, lo, sh = (int(r[k]) for k in ("open_interest_all", "lev_money_positions_long", "lev_money_positions_short"))
        if oi <= 0 or not 0 <= lo <= oi or not 0 <= sh <= oi:
            continue
        out[d + 4 * DAY], last = 100 * (lo - sh) / oi, d
    if len(out) < 500 or (today - last).days > 45:
        raise RuntimeError("CFTC data is too short or too old")
    return out


class Series:
    """Values by date, with the latest value known on any day."""
    def __init__(self, rows):
        self.d = sorted(rows)
        self.v = [rows[d] for d in self.d]

    def at(self, day, stale=45):
        i = bisect.bisect_right(self.d, day) - 1
        return self.v[i] if i >= 0 and (day - self.d[i]).days <= stale else None

    def z(self, day):
        """(value, z-score against the 3 years before it)"""
        now = self.at(day)
        a, b = bisect.bisect_left(self.d, day - LOOKBACK * DAY), bisect.bisect_right(self.d, day)
        past = self.v[a:b]
        if now is None or len(past) < 100 or (day - self.d[a]).days < .9 * LOOKBACK:
            return now, None
        sd = statistics.pstdev(past)
        return now, (now - statistics.fmean(past)) / sd if sd else 0.0


def _lean(key, z):
    cut, sign = RULES[key]
    return 0 if z is None or abs(z) < cut else sign * (1 if z > 0 else -1)


def _two_sided(k, n):
    """Chance of a result at least this far from half by luck alone."""
    if not n:
        return None
    far = abs(k - n / 2)
    return min(1.0, sum(math.comb(n, i) for i in range(n + 1) if abs(i - n / 2) >= far - 1e-9) / 2 ** n)


def backtest(fix, drivers, usd, today):
    """Rules and the combined regression against what happened in the next 4 weeks. + = stronger peso."""
    rows, day = [], TEST_FROM
    while day + STEP * DAY <= today:
        a, b = fix.at(day, 10), fix.at(day + STEP * DAY, 10)
        zs = {k: s.z(day - DAY)[1] for k, s in drivers.items()}  # only what was known the day before
        if a and b and all(z is not None for z in zs.values()):
            rows.append((day, 100 * math.log(a / b), zs))
        day += STEP * DAY
    rules = {}
    for k in drivers:
        calls = [(_lean(k, z[k]), y) for _, y, z in rows if _lean(k, z[k]) and y]
        right = sum(s * y > 0 for s, y in calls)
        rules[k] = dict(n=len(calls), right=right, share=round(100 * right / len(calls)) if calls else None,
                        p=round(_two_sided(right, len(calls)), 3) if calls else None,
                        avg=round(statistics.fmean(s * y for s, y in calls), 2) if calls else None)
    # do they move together in the SAME 4 weeks? (explains the peso, but cannot be known in advance)
    level = {**drivers, "usd": usd}
    for k, s in level.items():
        pairs = [(s.at(d + STEP * DAY), s.at(d), y) for d, y, _ in rows]
        pairs = [((100 * math.log(a / b) if k == "usd" else a - b), y) for a, b, y in pairs if a is not None and b is not None]
        rules[k]["r"] = round(float(np.corrcoef(*zip(*pairs))[0, 1]), 2)
    # combined: least squares on the four z-scores (held within ±3), refitted on earlier periods only
    X = np.array([[1] + [max(-3, min(3, z[k])) for k in drivers] for _, _, z in rows])
    y = np.array([r[1] for r in rows])
    first, pred = 60, []
    for i in range(first, len(rows)):
        beta, *_ = np.linalg.lstsq(X[:i], y[:i], rcond=None)
        pred.append(float(X[i] @ beta))
    real, pred = y[first:], np.array(pred)
    gain = real ** 2 - (real - pred) ** 2                  # positive: closer than "no change"
    t = float(gain.mean() / (gain.std(ddof=1) / math.sqrt(len(gain))))
    p = .5 * math.erfc(t / math.sqrt(2))                   # one-sided: is it better?
    rm = lambda e: float(np.sqrt((e ** 2).mean()))
    right = int(((pred > 0) == (real > 0)).sum())
    model = dict(n=len(real), since=rows[first][0].isoformat(), rmse=round(rm(real - pred), 2), rmse0=round(rm(real), 2),
                 right=right, share=round(100 * right / len(real)), p=round(p, 3))
    model["use"] = bool(model["rmse"] < model["rmse0"] and p < .10)
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    return rules, model, beta, dict(n=len(rows), since=rows[0][0].isoformat(),
                                    up=round(100 * sum(r[1] > 0 for r in rows) / len(rows)))


def survey_record(fix, survey, today):
    """Banxico survey medians for year-end against "no change from the day of the survey"."""
    out = []
    for name, sid, month, ahead in (("12 months ahead", "SR14777", 12, 1), ("6 months ahead", "SR14770", 6, 0)):
        errs = []
        for d, med in sorted(survey[sid].items()):
            end = dt.date(d.year + ahead, 12, 31)
            if d.month != month or end >= today:
                continue
            then, real = fix.at(dt.date(d.year, month, 20), 10), fix.at(end, 10)  # the survey runs late in the month
            if then and real:
                errs.append((end.year, 100 * (med / real - 1), 100 * (then / real - 1)))
        if len(errs) >= 8:
            mae = lambda i: round(statistics.fmean(abs(e[i]) for e in errs), 1)
            out.append(dict(h=name, n=len(errs), a=errs[0][0], b=errs[-1][0], survey=mae(1), same=mae(2),
                            wins=sum(abs(e[1]) < abs(e[2]) for e in errs)))
    return out


def fetch_pesooutlook(session, today) -> dict:
    sie = _sie(session, ["SF43718", "SF61745"], START, today)
    survey = _sie(session, ["SR14770", "SR14777"], "2000-01-01", today)
    old = _sie(session, ["SF43718"], "2000-01-01", dt.date(2004, 12, 31))["SF43718"]
    fix = Series({**old, **sie["SF43718"]})
    hi, lo = Series(_fred(session, "DFEDTARU")), Series(_fred(session, "DFEDTARL"))
    usd, vix = Series(_fred(session, "DTWEXAFEGS")), Series(_fred(session, "VIXCLS"))
    pos = _cftc(session, today)
    gap = {}
    for d, v in sie["SF61745"].items():
        if hi.at(d) is not None and lo.at(d) is not None:
            gap[d] = v - (hi.at(d) + lo.at(d)) / 2
    usd3 = {d: 100 * math.log(v / usd.at(d - 91 * DAY, 10)) for d, v in zip(usd.d, usd.v) if usd.at(d - 91 * DAY, 10)}
    # the dollar index is published about a week late, so it only counts from then on
    drivers = {"gap": Series(gap), "pos": Series(pos), "usd": Series({d + 7 * DAY: v for d, v in usd3.items()}),
               "vix": Series({d + DAY: v for d, v in zip(vix.d, vix.v)})}
    rules, model, beta, base = backtest(fix, drivers, usd, today)
    now, zs = [], []
    for k, s in drivers.items():
        v, z = s.z(today)
        before = s.at(today - 91 * DAY)
        zs.append(max(-3, min(3, z or 0)))
        lag = {"gap": 0, "pos": 4, "usd": 7, "vix": 1}[k]  # back from the day it was public to the day it describes
        seen = max(d for d in s.d if d <= today) - lag * DAY
        now.append(dict(id=k, v=round(v, 2) if v is not None else None, z=round(z, 2) if z is not None else None,
                        before=round(before, 2) if before is not None else None, lean=_lean(k, z),
                        date=seen.isoformat(), test=rules[k]))
    out = dict(fix=fix.v[-1], fixDay=fix.d[-1].isoformat(), drivers=now, base=base, model=model,
               survey=survey_record(fix, survey, today))
    if model["use"]:
        out["model"]["next"] = round(float(np.array([1] + zs) @ beta), 2)
    return out


def build_events(today) -> dict:
    """Dates entered by hand from the official calendars (scripts/peso_events.json), from today on."""
    doc = json.loads(EVENTS.read_text(encoding="utf-8"))
    link = lambda e: {**{k: v for k, v in e.items() if k != "s"}, "src": doc["sources"][e["s"]]}
    return dict(checked=doc["checked"], undated=[link(e) for e in doc["undated"]],
                rows=[link(e) for e in sorted(doc["events"], key=lambda e: e["d"]) if e["d"] >= today.isoformat()][:12])


if __name__ == "__main__":
    import requests
    s = requests.Session()
    s.headers["User-Agent"] = "world-dashboard/1.0"
    print(json.dumps(fetch_pesooutlook(s, dt.date.today()), indent=1))
