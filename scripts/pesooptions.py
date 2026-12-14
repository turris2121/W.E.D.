#!/usr/bin/env python3
"""Peso options: what USD/MXN option trades say about the peso (tab "Peso options").

Source (free, no key): DTCC Public Price Dissemination, CFTC real-time FX swap data, one file per day.
    https://pddata.dtcc.com/ppd/cftcdashboard

IMPORTANT, what gets published: only SUMMARIES (expected range, weekly totals, expirations, unusual strikes,
and for the public 3D graph, groups of at least 3 trades, see grouped())
are returned to fetch_all.py, so only summaries reach data/raw, site/data and the public site. DTCC's terms
do not say whether single trade records may be republished. The trade history therefore lives in
data/cache/ (ignored by git; kept between GitHub runs by the workflow cache).

To see the 3D graph with every single trade, and the trade list, on your own computer:
    python3 scripts/pesooptions.py --local      # updates, then writes site/local/ (ignored by git)
    python3 -m http.server -d site 8000         # open http://localhost:8000/#pesooptions
Never run --local in the GitHub workflow: everything inside site/ is published, even ignored files.
"""
from __future__ import annotations

import collections
import datetime as dt
import csv
import hashlib
import io
import json
import math
import os
import re
import sqlite3
import stat
import statistics
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "cache" / "pesooptions.db"
LOCAL = ROOT / "site" / "local" / "pesooptions-trades.json"
LIST_URL = "https://pddata.dtcc.com/ppd/api/cumulative/CFTC/FX"
FILE_PREFIX = "https://kgc0418-tdw-data-0.s3.amazonaws.com/cftc/eod/"  # the address DTCC's own list gives
NAME = re.compile(r"CFTC_CUMULATIVE_FOREX_(\d{4})_(\d\d)_(\d\d)\.zip")
HISTORY_DAYS = 366            # DTCC lists one year of files; older trades that are still open matter too
KEEP_DAYS = 400               # older files are dropped
MAX_ZIP, MAX_CSV = 100_000_000, 600_000_000
FIELDS = ["Dissemination Identifier", "Original Dissemination Identifier", "Action type", "Event type",
          "Event timestamp", "Execution Timestamp", "Expiration Date", "Strike Price", "Call currency",
          "Put currency", "Notional amount-Leg 1", "Notional amount-Leg 2", "Notional currency-Leg 1",
          "Notional currency-Leg 2", "Exchange rate", "Option Premium Amount", "Option Premium Currency",
          "Package indicator", "UPI FISN"]
BIG_USD = 10_000_000          # "large trade"
CLUSTER_USD = 50_000_000      # an unusual strike needs at least this much in one day ...
CLUSTER_TRADES = 3            # ... from at least this many trades ...
CLUSTER_RATIO = 3             # ... and this many times the usual day at that strike
BUCKET = 0.25                 # strikes are grouped in steps of this many pesos
SOON_DAYS = 30                # "coming up": options expiring within this many days
GROUP_MIN = 3                 # public 3D graph: a dot needs this many trades ...
GROUP_TOP = .8                # ... and no single trade above this share of its dollars
SOON_MIN, SOON_ROWS = 3, 40   # a group needs 3 trades to be published; the largest groups are kept


# --------------------------------------------------------------------------- download
def _get(session, url, cap, tries=3):
    last = None
    for a in range(tries):
        try:
            with session.get(url, timeout=90, stream=True, allow_redirects=False) as r:
                if r.status_code != 200:
                    raise RuntimeError(f"HTTP {r.status_code}")
                data = bytearray()
                for part in r.iter_content(65536):
                    data += part
                    if len(data) > cap:
                        raise RuntimeError("larger than expected")
                want = r.headers.get("Content-Length")
                if want and not r.headers.get("Content-Encoding") and len(data) != int(want):
                    raise RuntimeError("cut short")
                return bytes(data)
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def _rows(blob):
    z = zipfile.ZipFile(io.BytesIO(blob))
    members = z.infolist()
    if len(members) != 1:
        raise ValueError("expected one file in the archive")
    m = members[0]
    if (not re.fullmatch(r"[A-Za-z0-9_]+\.csv", m.filename) or m.file_size > MAX_CSV
            or stat.S_ISLNK(m.external_attr >> 16)):
        raise ValueError("unexpected archive contents")
    with z.open(m) as f:
        reader = csv.DictReader(io.TextIOWrapper(f, encoding="utf-8", errors="replace", newline=""))
        missing = set(FIELDS) - set(reader.fieldnames or [])
        if missing:
            raise ValueError("DTCC changed the file layout; missing: " + ", ".join(sorted(missing)))
        yield from reader


def open_db():
    DB.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB)
    try:
        ok = db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    except sqlite3.DatabaseError:
        ok = False
    if not ok:  # damaged history: start again, update() reloads it
        db.close()
        DB.unlink()
        db = sqlite3.connect(DB)
    db.execute("CREATE TABLE IF NOT EXISTS files(name TEXT PRIMARY KEY, sha256 TEXT, total INT, kept INT)")
    db.execute("CREATE TABLE IF NOT EXISTS raw(id TEXT PRIMARY KEY, file TEXT, seq INT, data TEXT)")
    return db


def update(session, db):
    """Download the daily files we don't have yet. Each file is saved as a unit, so a failure can resume."""
    have = {n for (n,) in db.execute("SELECT name FROM files")}
    today = dt.date.today()
    start = today - dt.timedelta(days=HISTORY_DAYS)
    todo = []
    for item in json.loads(_get(session, LIST_URL, 5_000_000)):
        m = NAME.fullmatch(str(item.get("fileName")))
        if m and dt.date(*map(int, m.groups())) >= start and m.group(0) not in have:
            todo.append(m.group(0))
    for name in sorted(todo):
        blob = _get(session, FILE_PREFIX + name, MAX_ZIP)
        total, keep = 0, []
        for r in _rows(blob):
            total += 1
            if {r["Notional currency-Leg 1"], r["Notional currency-Leg 2"]} == {"USD", "MXN"}:
                keep.append((r["Dissemination Identifier"], name, total,
                             json.dumps({k: r[k] for k in FIELDS if r[k]}, separators=(",", ":"))))
        with db:
            db.executemany("INSERT OR REPLACE INTO raw VALUES(?,?,?,?)", keep)
            db.execute("INSERT INTO files VALUES(?,?,?,?)", (name, hashlib.sha256(blob).hexdigest(), total, len(keep)))
        time.sleep(1)
    old = f"CFTC_CUMULATIVE_FOREX_{today - dt.timedelta(days=KEEP_DAYS):%Y_%m_%d}.zip"
    with db:
        db.execute("DELETE FROM raw WHERE file < ?", (old,))
        db.execute("DELETE FROM files WHERE name < ?", (old,))
    if not db.execute("SELECT count(*) FROM files").fetchone()[0]:
        raise RuntimeError("no DTCC files available")
    return len(todo)


# --------------------------------------------------------------------------- calculations
def num(s):
    try:
        return float((s or "").replace(",", "").replace("+", ""))
    except ValueError:
        return None


def load(db):
    recs = [(f, s, i, json.loads(d)) for i, f, s, d in db.execute("SELECT id,file,seq,data FROM raw")]
    first, last = db.execute("SELECT min(name),max(name) FROM files").fetchone()
    day = lambda n: n[-14:-4].replace("_", "-")
    return recs, day(first), day(last)


def resolve(recs):
    """Apply corrections, changes, cancellations and endings to the original trade."""
    parent = {i: r.get("Original Dissemination Identifier", "") for _, _, i, r in recs}

    def root(i):
        seen = set()
        while parent.get(i) and i not in seen:
            seen.add(i)
            i = parent[i]
        return i
    groups = collections.defaultdict(list)
    for f, s, i, r in recs:
        groups[root(i)].append((f, r.get("Event timestamp", ""), s, r))
    for key, items in groups.items():
        items.sort(key=lambda x: x[:3])
        cur, status = None, "open"
        for _, _, _, r in items:
            a = r.get("Action type")
            if a in ("NEWT", "MODI", "CORR", "REVI"):
                cur = {**(cur or {}), **r}
                # the first event says whether this was a fresh trade
                cur["_event"] = cur.get("_event") or r.get("Event type", "")
                if a in ("NEWT", "REVI"):
                    status = "open"
            elif a == "TERM":
                status = "exercised" if r.get("Event type") == "EXER" else "ended"
            elif a == "EROR":
                status = "error"
        if cur and status != "error":
            yield key, cur, status


def clean(recs, first, last):
    skipped = collections.Counter()
    merged = {}
    for key, r, status in resolve(recs):
        legs = {r.get("Notional currency-Leg 1"): r.get("Notional amount-Leg 1", ""),
                r.get("Notional currency-Leg 2"): r.get("Notional amount-Leg 2", "")}
        strike = num(r.get("Strike Price"))
        if set(legs) != {"USD", "MXN"} or strike is None:
            continue                                  # forwards, swaps, and other currency pairs
        if r["_event"] in ("COMP", "NOVA", "EXER"):
            skipped["paperwork, not new trades"] += 1
            continue
        if 0 < strike < 1:
            strike = 1 / strike                       # quoted as dollars per peso
        traded, expires = r.get("Execution Timestamp", ""), r.get("Expiration Date", "")
        if not 5 <= strike <= 60 or len(expires) != 10 or not traded:
            skipped["unusable strike or date"] += 1
            continue
        if traded[:10] < first and not (status == "open" and expires > last):
            skipped["traded before the first file"] += 1
            continue
        usd, capped = num(legs["USD"]), "+" in legs["USD"]
        if not usd or usd > 1e12:
            mxn = num(legs["MXN"])
            usd, capped = (mxn / strike, "+" in legs["MXN"]) if mxn and mxn < 1e13 else (None, False)
        # Direction: DTCC's call/put fields and its product label must not contradict each other.
        call, put, label = r.get("Call currency"), r.get("Put currency"), r.get("UPI FISN", "")
        by_field = ("buy" if call == "MXN" or (not call and put == "USD") else
                    "sell" if call == "USD" or (not call and put == "MXN") else None)
        by_label = "buy" if "Call MXN USD" in label else "sell" if "Put MXN USD" in label else None
        if by_field and by_label and (by_field == by_label or not (call and put)):
            side = by_field
        else:
            side = "unclear"
        kind = ("Barrier" if " Bar " in label else "Digital" if " Dig " in label else
                "Standard" if " Van " in label or " NDO " in label else "Other")
        prem = num(r.get("Option Premium Amount"))
        pcur = r.get("Option Premium Currency", "")
        t = dict(t=traded, e=expires, k=round(strike, 4), u=round(usd) if usd else None, c=int(capped),
                 s=side, y=kind, st=status, p=round(prem) if prem and prem < 1e12 else None, pc=pcur,
                 g=int(r.get("Package indicator") == "TRUE"), n=1, id=key)
        # The same trade is often reported more than once (e.g. through a prime broker).
        dup = (traded, expires, t["k"], t["u"], side, t["p"], pcur) if t["u"] and t["p"] else key
        if dup in merged:
            merged[dup]["n"] += 1
            if status == "open":
                merged[dup]["st"] = "open"
        else:
            merged[dup] = t
    trades = sorted(merged.values(), key=lambda t: t["t"])
    # A right to buy and a right to sell with the same day, strike, expiration and size is a
    # two-way trade (a bet on movement), so mark both halves.
    waiting = collections.defaultdict(list)
    for t in trades:
        t["m"] = 0
        if t["s"] == "unclear" or not t["u"]:
            continue
        key = (t["t"][:10], t["e"], t["k"], t["u"])
        other = waiting[key + ("sell" if t["s"] == "buy" else "buy",)]
        if other:
            t["m"] = other.pop()["m"] = 1
        else:
            waiting[key + (t["s"],)].append(t)
    return trades, skipped


def forward_rates(recs):
    """Daily USD/MXN level from forwards settling within two weeks, and the yearly forward premium
    (from the last 90 days only, because the interest-rate gap changes). Also the dated premiums behind it."""
    short, longer = collections.defaultdict(list), []
    for _, _, _, r in recs:
        if r.get("Action type") != "NEWT" or "Fwd" not in r.get("UPI FISN", "") or r.get("Strike Price"):
            continue
        if {r.get("Notional currency-Leg 1"), r.get("Notional currency-Leg 2")} != {"USD", "MXN"}:
            continue
        x, d, e = num(r.get("Exchange rate")), r.get("Execution Timestamp", "")[:10], r.get("Expiration Date", "")
        if not x or not d or len(e) != 10:
            continue
        x = 1 / x if x < 1 else x
        n = (dt.date.fromisoformat(e) - dt.date.fromisoformat(d)).days
        if n <= 14:
            short[d].append(x)
        elif 60 <= n <= 400:
            longer.append((d, n, x))
    daily = {d: statistics.median(v) for d, v in short.items() if len(v) >= 10}
    gaps = [(d, math.log(x / daily[d]) * 365 / n) for d, n, x in longer if d in daily and abs(x / daily[d] - 1) < .1]
    return daily, carry_on(gaps, max(daily)) if daily else 0.035, gaps


def carry_on(gaps, day):
    """Yearly forward premium as it was measured on a given day: the 90 days before it."""
    since = (dt.date.fromisoformat(day) - dt.timedelta(days=90)).isoformat()
    use = [g for d, g in gaps if since <= d <= day]
    return statistics.median(use) if len(use) >= 30 else 0.035


def implied_vol(price, strike, fwd, years, side):
    """Yearly volatility that explains a premium (price = premium / dollar size)."""
    cdf = lambda x: .5 * (1 + math.erf(x / math.sqrt(2)))

    def value(v):
        s = v * math.sqrt(years)
        d = math.log(fwd / strike) / s + s / 2
        usd_call = (fwd * cdf(d) - strike * cdf(d - s)) / fwd
        return usd_call if side == "sell" else usd_call - (fwd - strike) / fwd
    lo, hi = .01, .8
    if not value(lo) < price < value(hi):
        return None
    for _ in range(50):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if value(mid) < price else (lo, mid)
    return lo


def expected_ranges(trades, daily, carry):
    """About 2-in-3 range at several horizons, from near-the-money trades on the last 5 priced days."""
    if not daily:
        return []
    days = sorted(daily)[-5:]
    found = collections.defaultdict(list)
    horizons = [("1 week", 7, 4, 11), ("1 month", 30, 20, 45), ("3 months", 91, 70, 115), ("6 months", 182, 150, 215)]
    for t in trades:
        d = t["t"][:10]
        if (d not in days or t["s"] == "unclear" or t["y"] != "Standard" or t["pc"] != "USD"
                or not t["p"] or not t["u"] or t["c"]):
            continue
        n = (dt.date.fromisoformat(t["e"]) - dt.date.fromisoformat(d)).days
        for name, _, lo, hi in horizons:
            if lo <= n <= hi:
                fwd = daily[d] * math.exp(carry * n / 365)
                sd = .11 * math.sqrt(n / 365)
                if abs(math.log(t["k"] / fwd)) < .35 * sd:
                    v = implied_vol(t["p"] / t["u"], t["k"], fwd, n / 365, t["s"])
                    if v:
                        found[name].append(v)
    out = []
    for name, n, _, _ in horizons:
        if len(found[name]) >= 5:
            v, y = statistics.median(found[name]), n / 365
            mid, sd = daily[days[-1]] * math.exp(carry * y), v * math.sqrt(y)
            out.append(dict(h=name, lo=round(mid * math.exp(-sd), 2), hi=round(mid * math.exp(sd), 2),
                            v=round(100 * v, 1), n=len(found[name])))
    return out


def year_end_ranges(trades, daily, carry):
    """Option ranges for the end of this year and next, to compare with forecasts made for those dates."""
    if not daily:
        return []
    days, out = sorted(daily), []
    now = dt.date.fromisoformat(days[-1])
    for year in (now.year, now.year + 1):
        target = dt.date(year, 12, 31)
        left = (target - now).days
        if left < 3:
            continue
        near = min(60, max(7, .15 * left))             # trades expiring this close to the target count
        use = set(days[-20:] if left > 120 else days[-5:])  # far dates trade less, so look back longer
        vols = []
        for t in trades:
            d = t["t"][:10]
            if (d not in use or t["s"] == "unclear" or t["y"] != "Standard" or t["pc"] != "USD"
                    or not t["p"] or not t["u"] or t["c"]):
                continue
            e = dt.date.fromisoformat(t["e"])
            n = (e - dt.date.fromisoformat(d)).days
            if n < 3 or abs((e - target).days) > near:
                continue
            fwd = daily[d] * math.exp(carry * n / 365)
            if abs(math.log(t["k"] / fwd)) < .35 * .11 * math.sqrt(n / 365):
                v = implied_vol(t["p"] / t["u"], t["k"], fwd, n / 365, t["s"])
                if v:
                    vols.append(v)
        if len(vols) >= 5:
            v, y = statistics.median(vols), left / 365
            mid, sd = daily[days[-1]] * math.exp(carry * y), v * math.sqrt(y)
            out.append(dict(y=year, lo=round(mid * math.exp(-sd), 2), hi=round(mid * math.exp(sd), 2),
                            v=round(100 * v, 1), n=len(vols)))
    return out


def track_record(trades, daily, gaps):
    """Rebuild the 1-week, 1-month and 3-month range for every past day from what was known that day,
    and check where the rate really was at the end of each one. (Trades carry any corrections published later.)"""
    days, by = sorted(daily), collections.defaultdict(list)
    for t in trades:
        by[t["t"][:10]].append(t)
    length, rows, hist = {"1 week": 7, "1 month": 30, "3 months": 91}, collections.defaultdict(list), []
    for i in range(5, len(days)):
        d, last5 = days[i], days[i - 4:i + 1]
        carry, known = carry_on(gaps, d), {x: daily[x] for x in last5}
        recent = [t for x in last5 for t in by[x]]
        ranges = {r["h"]: r for r in expected_ranges(recent, known, carry)}
        if "1 month" in ranges:
            hist.append((d, ranges["1 month"], skew(recent, known, carry, ranges["1 month"]["v"] / 100)))
        for h, n in length.items():
            end = (dt.date.fromisoformat(d) + dt.timedelta(days=n)).isoformat()
            if h in ranges and end <= days[-1]:
                real = round(daily[max(x for x in days if x <= end)], 2)
                rows[h].append((d, daily[d], ranges[h]["lo"], ranges[h]["hi"], real))
    out = []
    for h, n in length.items():
        L, apart, last = rows[h], [], None
        for r in L:  # periods that do not overlap
            if last is None or (dt.date.fromisoformat(r[0]) - last).days >= n:
                apart.append(r)
                last = dt.date.fromisoformat(r[0])
        if not L:
            continue
        mid = lambda r: math.sqrt(r[2] * r[3])
        out.append(dict(h=h, days=len(L), inside=round(100 * sum(r[2] <= r[4] <= r[3] for r in L) / len(L)),
                        n=len(apart), hit=sum(r[2] <= r[4] <= r[3] for r in apart),
                        above=sum(r[4] > r[3] for r in apart), below=sum(r[4] < r[2] for r in apart),
                        miss=round(statistics.fmean(abs(r[4] / mid(r) - 1) for r in L) * 100, 2),
                        miss0=round(statistics.fmean(abs(r[4] / r[1] - 1) for r in L) * 100, 2),
                        rows=[dict(d=r[0], lo=r[2], hi=r[3], x=r[4]) for r in apart]))
    weeks = {}
    for d, r, s in hist:
        x = dt.date.fromisoformat(d)
        weeks[(x - dt.timedelta(x.weekday())).isoformat()] = dict(d=d, v=r["v"], s=s)  # the week's last value
    return out, list(weeks.values())


def skew(trades, daily, carry, atm):
    """Extra cost of 1-month options that pay if the peso weakens over ones that pay if it strengthens, in
    volatility points, at strikes equally far from the forward."""
    up, down = [], []
    for t in trades:
        d = t["t"][:10]
        if t["s"] == "unclear" or t["y"] != "Standard" or t["pc"] != "USD" or not t["p"] or not t["u"] or t["c"]:
            continue
        n = (dt.date.fromisoformat(t["e"]) - dt.date.fromisoformat(d)).days
        if d not in daily or not 20 <= n <= 45:
            continue
        fwd = daily[d] * math.exp(carry * n / 365)
        x = math.log(t["k"] / fwd) / (atm * math.sqrt(n / 365))
        if t["s"] == "sell" and .4 <= x <= 1.1 or t["s"] == "buy" and -1.1 <= x <= -.4:
            v = implied_vol(t["p"] / t["u"], t["k"], fwd, n / 365, t["s"])
            if v:
                (up if x > 0 else down).append(v)
    if min(len(up), len(down)) < 5:
        return None
    return round(100 * (statistics.median(up) - statistics.median(down)), 2)


def weekly(trades, first):
    """One-way (unmatched) dollar volume per trade week."""
    weeks = collections.defaultdict(lambda: dict(buy=0, sell=0, unclear=0, n=0))
    for t in trades:
        if t["m"] or t["t"][:10] < first:  # before the first file only a few corrected trades are known
            continue
        d = dt.date.fromisoformat(t["t"][:10])
        w = weeks[(d - dt.timedelta(d.weekday())).isoformat()]
        w[t["s"]] += t["u"] or 0
        w["n"] += 1
    return [dict(w=k, **v) for k, v in sorted(weeks.items())][-26:]


def expirations(trades, after):
    """The ten future dates with the most open dollars, in date order."""
    dates = collections.defaultdict(lambda: dict(buy=0, sell=0, unclear=0, n=0, pair=0))
    for t in trades:
        if t["st"] == "open" and t["e"] > after:
            x = dates[t["e"]]
            x[t["s"]] += t["u"] or 0
            x["n"] += 1
            x["pair"] += (t["u"] or 0) * t["m"]
    top = sorted(dates.items(), key=lambda kv: -(kv[1]["buy"] + kv[1]["sell"] + kv[1]["unclear"]))[:10]
    return [dict(e=k, **v) for k, v in sorted(top)]


def upcoming(trades, after, day):
    """Open trades from every trade date that expire soon, grouped by expiration and strike."""
    end = (dt.date.fromisoformat(after) + dt.timedelta(days=SOON_DAYS)).isoformat()
    groups, totals = {}, {str(n): dict(early=0, early_n=0, latest=0, latest_n=0) for n in (7, 14, SOON_DAYS)}
    for t in trades:
        if t["st"] != "open" or t["m"] or not after < t["e"] <= end:
            continue
        usd, made = t["u"] or 0, t["t"][:10]
        when = "early" if made < day else "latest"
        left = (dt.date.fromisoformat(t["e"]) - dt.date.fromisoformat(after)).days
        for n, x in totals.items():
            if left <= int(n):
                x[when] += usd
                x[when + "_n"] += 1
        key = (t["e"], round(t["k"] / BUCKET) * BUCKET)
        g = groups.setdefault(key, dict(e=key[0], k=key[1], buy=0, sell=0, unclear=0, n=0, a=made, b=made, early=0))
        g[t["s"]] += usd
        g["n"] += 1
        g["a"], g["b"] = min(g["a"], made), max(g["b"], made)
        g["early"] += usd if when == "early" else 0
    rows = sorted((g for g in groups.values() if g["n"] >= SOON_MIN), key=lambda g: -(g["buy"] + g["sell"] + g["unclear"]))
    return dict(after=after, totals=totals, rows=sorted(rows[:SOON_ROWS], key=lambda g: (g["e"], g["k"])))


def grouped(trades, after):
    """Open trades for the public 3D graph, combined so that no single trade is published: same trade month,
    expiration (exact day up to 45 days out, then by week, after 180 days by month), strike step and type."""
    now, groups, total = dt.date.fromisoformat(after), collections.defaultdict(list), [0, 0]
    for t in trades:
        if t["st"] != "open" or t["e"] <= after or not t["u"]:
            continue
        e = dt.date.fromisoformat(t["e"])
        left = (e - now).days
        when = (("d", t["e"]) if left <= 45 else ("w", (e - dt.timedelta(e.weekday())).isoformat()) if left <= 180
                else ("m", t["e"][:7]))
        groups[(t["t"][:7], *when, round(t["k"] / BUCKET) * BUCKET, t["s"])].append(t)
        total[0] += 1
        total[1] += t["u"]
    mean = lambda g, k: dt.date.fromordinal(round(statistics.fmean(dt.date.fromisoformat(t[k][:10]).toordinal() for t in g)))
    rows = []
    for (month, kind, when, k, side), g in sorted(groups.items()):
        usd = sum(t["u"] for t in g)
        if len(g) < GROUP_MIN or max(t["u"] for t in g) > GROUP_TOP * usd:
            continue
        # trade month, average trade day, expiration kind and label, average expiration, strike, type, $M, trades, $M in pairs
        rows.append([month, mean(g, "t").isoformat(), kind, when, mean(g, "e").isoformat(), k, side, round(usd / 1e6),
                     len(g), round(sum(t["u"] for t in g if t["m"]) / 1e6)])
    return dict(after=after, n=total[0], usd=round(total[1] / 1e6), min=GROUP_MIN, rows=rows)


def alerts(trades):
    """Large trades and unusual clusters on the latest trade date."""
    if not trades:
        return None, [], []
    day = trades[-1]["t"][:10]
    big = sorted((t for t in trades if t["t"][:10] == day and (t["u"] or 0) >= BIG_USD), key=lambda t: -t["u"])
    sums = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, 0]))
    weekdays = sorted({t["t"][:10] for t in trades if dt.date.fromisoformat(t["t"][:10]).weekday() < 5})
    before = [d for d in weekdays if d < day][-20:]
    for t in trades:
        if t["m"]:
            continue
        cell = sums[(round(t["k"] / BUCKET) * BUCKET, t["s"])][t["t"][:10]]
        cell[0] += t["u"] or 0
        cell[1] += 1
    clusters = []
    for (k, side), days in sums.items():
        usd, n = days.get(day, [0, 0])
        usual = sum(days[d][0] for d in before if d in days) / max(1, len(before))
        if side != "unclear" and usd >= CLUSTER_USD and n >= CLUSTER_TRADES and usd >= CLUSTER_RATIO * usual:
            clusters.append(dict(k=k, s=side, u=usd, n=n, x=round(usd / usual, 1) if usual else None))
    return day, big, sorted(clusters, key=lambda c: -c["u"])


def summarise(db):
    recs, first, last = load(db)
    trades, _ = clean(recs, first, last)
    if len(trades) < 100:
        raise RuntimeError(f"only {len(trades)} peso option trades found")
    day, big, clusters = alerts(trades)
    daily, carry, gaps = forward_rates(recs)
    track, vols = track_record(trades, daily, gaps)
    ref_day = max(daily) if daily else None
    after = max(last, dt.date.today().isoformat())
    out = dict(first=first, last=last, day=day, n=len(trades), nbig=len(big), clusters=clusters,
               ref=round(daily[ref_day], 2) if daily else None, refDay=ref_day, carry=round(100 * carry, 2),
               ranges=expected_ranges(trades, daily, carry),
               targets=year_end_ranges(trades, daily, carry), weeks=weekly(trades, first), track=track, vols=vols,
               exps=expirations(trades, after), soon=upcoming(trades, after, day),
               groups=grouped(trades, after))
    return out, trades


def fetch_pesooptions(session) -> dict:
    """Called by fetch_all.py. Returns summaries only (see the note at the top)."""
    db = open_db()
    try:
        update(session, db)
        return summarise(db)[0]
    finally:
        db.close()


def main():
    if "--local" in sys.argv and os.environ.get("GITHUB_ACTIONS"):
        sys.exit("--local would publish single trades; it only runs on your own computer")
    import requests
    s = requests.Session()
    s.headers["User-Agent"] = "Mozilla/5.0"
    db = open_db()
    new = update(s, db)
    out, trades = summarise(db)
    print(f"{new} new files; {out['n']} trades through {out['last']}; range {out['ranges']}")
    if "--local" in sys.argv:
        LOCAL.parent.mkdir(parents=True, exist_ok=True)
        keep = ("t", "e", "k", "u", "c", "s", "y", "st", "p", "pc", "g", "n", "m")
        since = (dt.date.fromisoformat(out["last"]) - dt.timedelta(days=90)).isoformat()
        use = [t for t in trades if t["e"] >= out["last"] or t["t"][:10] >= since]  # keeps the file small
        LOCAL.write_text(json.dumps({"last": out["last"], "trades": [{k: t[k] for k in keep} for t in use]},
                                    separators=(",", ":")))
        print("Wrote", LOCAL.relative_to(ROOT))


if __name__ == "__main__":
    main()
