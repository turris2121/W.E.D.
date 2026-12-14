"""Early estimate of Mexico's monthly remittances, before Banco de México publishes them.

    growth = d0 + d1*last month + d2*US jobs + d3*US wages + d4*peso change + d5*Guatemala

growth = 100 * ln(month / same month a year before). Every choice in SPEC was fixed on 2026-12-14, before any of
the new signals was tested. Do not tune it to the results: add a dated note instead.

Sources: Banxico SE27803 and SF17908 (from data/raw/mexico.json), FRED/ALFRED (FRED_KEY; first-published values),
Banco de Guatemala (xlsx) and Banco Central de Reserva de El Salvador (extra test only). Honduras was dropped on
2026-12-14, before testing: its central bank's site does not pass the security certificate check. El Salvador's site
refuses GitHub's servers, so its test uses a dated copy, data/raw/remittances_salvador.json, which is refreshed by hand
from a normal computer with: python scripts/remittances.py --salvador

Writes data/raw/remittances.json. Rows in "estimates" are never edited; their scores go in "scores".
Run: python scripts/remittances.py  (GitHub workflow: .github/workflows/remittances.yml)
"""
from __future__ import annotations

import html
import io
import json
import math
import os
import re
import sys
import time
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

import numpy as np
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = RAW / "remittances.json"
SV = RAW / "remittances_salvador.json"
JOBS, WAGES, STATES = "LNU02000009", "CES2000000030", ("CANA", "TXNA")
SPEC = {
    "fixed_on": "2026-12-14",
    "target": "Banxico SE27803, 100*ln(month / same month a year before)",
    "us_jobs": f"FRED {JOBS}: Hispanic or Latino employment, not seasonally adjusted; 12-month growth",
    "us_wages": f"FRED {WAGES}: average weekly earnings, construction, production workers; 12-month growth",
    "peso": "Banxico SF17908: 100*ln change of pesos per dollar against the month before (up = weaker peso)",
    "guatemala": "Banco de Guatemala, total monthly remittances; 12-month growth",
    "extra_tests": "El Salvador (BCR) and California + Texas payrolls, each added to the full formula. "
                   "They never replace the main formula.",
    "missing_month": "Average of the months on either side once both are public; until then the last growth is kept.",
    "test": "From January 2003, refitted every month on earlier months only, tested from month 120. US figures as "
            "published the day before Banxico's release. Remittances, Guatemala and El Salvador use today's figures.",
    "benchmark": "'Last month only': growth fitted on last month's growth. The plain 'same growth' rule is also shown.",
    "beats": "Lower error than the benchmark in the full history and since 2022, and a one-sided Diebold-Mariano "
             "t above 1.645 in the full history.",
    "range": "80%: the estimate plus or minus the 80th percentile of the absolute past test errors.",
    "deadline": "Saved before the first weekday of the second month after, 9:00 in Mexico City, when Banxico publishes.",
}
START, FIRST_TEST, RECENT = 2003 * 12, 120, 2022 * 12  # months are counted as year*12 + month-1
MODELS = {
    "last": ["last"],
    "last+jobs": ["last", "jobs"],
    "last+wages": ["last", "wages"],
    "last+peso": ["last", "peso"],
    "last+guatemala": ["last", "guatemala"],
    "formula without Guatemala": ["last", "jobs", "wages", "peso"],
    "formula": ["last", "jobs", "wages", "peso", "guatemala"],
    "extra: formula + El Salvador": ["last", "jobs", "wages", "peso", "guatemala", "salvador"],
    "extra: formula + California and Texas": ["last", "jobs", "wages", "peso", "guatemala", "states"],
}
MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre",
          "noviembre", "diciembre"]


# ---------- small helpers ----------
def ym(s: str) -> int:
    return int(s[:4]) * 12 + int(s[5:7]) - 1


def name(t: int) -> str:
    return f"{t // 12}-{t % 12 + 1:02d}"


def release(t: int) -> date:
    """First weekday of the second month after t (not January 1): when Banxico publishes month t. Other holidays
    can move the real date a little later, never earlier."""
    d = date((t + 2) // 12, (t + 2) % 12 + 1, 1)
    while d.weekday() > 4 or (d.month, d.day) == (1, 1):
        d += timedelta(days=1)
    return d


def growth(s: dict, k: int = 12) -> dict:
    return {t: 100 * math.log(v / s[t - k]) for t, v in s.items() if t - k in s}


def weekdays(t: int) -> int:
    d, n = date(t // 12, t % 12 + 1, 1), 0
    while d.month == t % 12 + 1:
        n += d.weekday() < 5
        d += timedelta(days=1)
    return n


# ---------- sources ----------
def get(session, url, host, limit, **kw) -> bytes:
    """Download with a size limit and without leaving the expected host. Errors never include the address (API key)."""
    try:
        with session.get(url, timeout=(10, 90), stream=True, **kw) as r:
            if urlparse(r.url).hostname != host:
                raise RuntimeError(f"{host}: redirected to another host")
            if r.status_code != 200:
                why = re.search(r'"error_message":\s*"([^"]*)"', r.raw.read(2000, decode_content=True).decode("utf-8", "replace"))
                key = os.environ.get("FRED_KEY", "").strip() or "\0"
                raise RuntimeError(f"{host}: HTTP {r.status_code} {why.group(1).replace(key, '***') if why else ''}".strip())
            body = b""
            for part in r.iter_content(65536):
                body += part
                if len(body) > limit:
                    raise RuntimeError(f"{host}: file larger than expected")
            return body
    except requests.RequestException as e:
        raise RuntimeError(f"{host}: {type(e).__name__}") from None


def fred(session, sid) -> list:
    """[(month, value, first day public, last day public)], every published version of each month."""
    key = os.environ.get("FRED_KEY", "").strip()
    if not key:
        raise RuntimeError("FRED_KEY is not set")
    for attempt in range(4):
        try:
            raw = get(session, "https://api.stlouisfed.org/fred/series/observations", "api.stlouisfed.org", 30_000_000,
                      params={"series_id": sid, "api_key": key, "file_type": "json", "observation_start": "2001-01-01",
                              "realtime_start": "1776-07-04", "realtime_end": "9999-12-31", "limit": 100000})
            break
        except RuntimeError:
            if attempt == 3:
                raise
            time.sleep(10 * (attempt + 1))
    rows = [(ym(o["date"]), float(o["value"]), o["realtime_start"], o["realtime_end"])
            for o in json.loads(raw)["observations"] if o["value"] not in (".", "")]
    if len({r[0] for r in rows}) < 240:
        raise RuntimeError(f"FRED {sid}: too few months")
    return rows


def as_of(rows: list, day: str, t: int) -> tuple:
    """The series as published on `day`, up to month t. Returns (values, whether that day's version exists)."""
    live = {m: v for m, v, a, b in rows if a <= day <= b and m <= t}
    if live:
        return live, True
    first = {}
    for m, v, a, _ in sorted(rows, key=lambda r: r[2]):  # no version that old: the earliest one kept
        if m <= t:
            first.setdefault(m, v)
    return first, False


def filled_growth(s: dict, t: int) -> dict:
    s = dict(s)
    for m in range(min(s), max(s)):
        if m not in s and m - 1 in s and m + 1 in s:
            s[m] = (s[m - 1] + s[m + 1]) / 2
    g = growth(s)
    for m in range(max(g) + 1, t + 1):  # not published yet: keep the last growth
        g[m] = g[m - 1]
    return g


def guatemala(session, today) -> dict:
    import openpyxl
    host, err = "banguat.gob.gt", None
    for y in (today.year, today.year - 1):
        try:
            body = get(session, f"https://{host}/sites/default/files/banguat/estaeco/remesas/remfampais2002_{y}.xlsx",
                       host, 2_000_000)
            break
        except RuntimeError as e:
            err = e
    else:
        raise err
    z = zipfile.ZipFile(io.BytesIO(body))
    info = z.infolist()
    if len(info) > 50 or sum(i.file_size for i in info) > 50_000_000 \
            or any(i.file_size > 100 * max(i.compress_size, 1) for i in info) \
            or any("vba" in i.filename.lower() or "externallink" in i.filename.lower() for i in info):
        raise RuntimeError("Guatemala: unexpected workbook contents")
    ws = openpyxl.load_workbook(io.BytesIO(body), read_only=True, data_only=True, keep_links=False).worksheets[0]
    out, year, head = {}, None, False
    for row in ws.iter_rows(values_only=True):
        cells = [c for c in row if c is not None]
        head = head or "Total Mensual" in cells
        i = next((i for i, c in enumerate(row) if isinstance(c, str) and c.strip().lower() in MONTHS), None)
        if i is None or not head:
            continue
        if i and row[i - 1]:
            year = int(row[i - 1])
        v = row[i + 1]
        if isinstance(v, (int, float)) and v > 0:
            out[year * 12 + MONTHS.index(row[i].strip().lower())] = round(float(v), 4)
    check(out, "Guatemala", 2002 * 12)
    return out


def salvador(session, today) -> dict:
    """The portal has no file address: ask its own table for the whole period, as the page's filter does."""
    host = "estadisticas.bcr.gob.sv"
    page = f"https://{host}/serie/ingresos-mensuales-de-remesas-familiares"
    t = get(session, page, host, 5_000_000).decode("utf-8")
    token = re.search(r'name="_token" value="([^"]+)"', t).group(1)
    states = (json.loads(html.unescape(m)) for m in re.findall(r'wire:initial-data="([^"]+)"', t))
    d = next(s for s in states if s["fingerprint"]["name"] == "vista-serie")
    memo = d["serverMemo"]["data"]
    ask = {"yInicio": "2002", "nInicio": "01", "yFin": memo["yearFin"], "nFin": memo["periodoFin"]}
    updates = [{"type": "syncInput", "payload": {"id": f"a{i}", "name": k, "value": v}}
               for i, (k, v) in enumerate(ask.items())]
    updates.append({"type": "callMethod", "payload": {"id": "z", "method": "filtrar", "params": []}})
    try:
        r = session.post(f"https://{host}/livewire/message/vista-serie", timeout=(10, 90), allow_redirects=False,
                         json={"fingerprint": d["fingerprint"], "serverMemo": d["serverMemo"], "updates": updates},
                         headers={"X-CSRF-TOKEN": token, "X-Livewire": "true", "Referer": page})
        r.raise_for_status()
    except requests.RequestException as e:
        raise RuntimeError(f"{host}: {type(e).__name__}") from None
    text = html.unescape(r.json()["effects"]["html"])
    out = {ym(m[1]): float(m[0]) for m in re.findall(r'"valorC":([\d.]+),[^{}]*?"fecha":"(\d{4}-\d{2})', text)}
    check(out, "El Salvador", 2002 * 12)
    return out


def check(s: dict, who: str, first: int) -> None:
    if not s or min(s) != first or sorted(s) != list(range(first, max(s) + 1)) or len(s) < 290:
        raise RuntimeError(f"{who}: months missing")


# ---------- tests ----------
def fit(X, y):
    return np.linalg.lstsq(X, y, rcond=None)[0]


def nw_var(d, lags):
    """Newey-West variance of the mean of d."""
    d = np.asarray(d) - np.mean(d)
    n = len(d)
    v = d @ d / n
    for k in range(1, lags + 1):
        v += 2 * (1 - k / (lags + 1)) * (d[k:] @ d[:-k]) / n
    return v / n


def signals_at(t, day, base, us):
    """Every signal as known on `day`, for months up to t."""
    x, real = dict(base), True
    for k, parts in us.items():
        total = {}
        for rows in parts:
            vals, ok = as_of(rows, day, t)
            real = real and ok
            for m, v in vals.items():
                total.setdefault(m, []).append(v)
        x[k] = filled_growth({m: sum(v) for m, v in total.items() if len(v) == len(parts)}, t)
    return x, real


def predict(t, x, g, cols):
    """Estimate of month t, fitted on earlier months only."""
    T = [m for m in range(START, t) if m in g and all(m in x[c] for c in cols)]
    b = fit(np.array([[1.0] + [x[c][m] for c in cols] for m in T]), np.array([g[m] for m in T]))
    return float(b @ np.array([1.0] + [x[c][t] for c in cols])), b


def run_tests(g, base, us):
    months = [t for t in range(START + FIRST_TEST, max(g) + 1)]
    pred, real = {m: {} for m in MODELS}, 0
    need = sorted({c for cols in MODELS.values() for c in cols} - {"salvador"})
    for t in months:
        x, ok = signals_at(t, (release(t) - timedelta(days=1)).isoformat(), base, us)
        if any(t not in x[c] for c in need):
            raise RuntimeError(f"{name(t)}: a signal is missing")
        real += ok
        for m, cols in MODELS.items():
            if "salvador" in cols and t not in x["salvador"]:
                continue  # after the last month of the saved copy
            pred[m][t] = predict(t, x, g, cols)[0]
    pred["same growth"] = {t: g[t - 1] for t in months}
    err = {m: {t: g[t] - p[t] for t in p} for m, p in pred.items()}
    rmse = lambda e, s: math.sqrt(np.mean([v * v for t, v in e.items() if t >= s]))
    table = []
    for m, e in err.items():
        row = {"model": m, "full": round(rmse(e, 0), 2), "since_2022": round(rmse(e, RECENT), 2)}
        if m != "last":
            ref = {t: err["last"][t] for t in e}
            for tag, s in (("full", 0), ("since_2022", RECENT)):
                d = [ref[t] ** 2 - e[t] ** 2 for t in e if t >= s]
                row[f"dm_t_{tag}"] = round(float(np.mean(d) / math.sqrt(nw_var(d, 3))), 2)
            row["beats"] = bool(rmse(e, 0) < rmse(ref, 0) and rmse(e, RECENT) < rmse(ref, RECENT)
                                and row["dm_t_full"] > 1.645)
        table.append(row)
    a, b = err["formula without Guatemala"], err["formula"]
    gt = {}
    for tag, s in (("full", 0), ("since_2022", RECENT)):
        d = [a[t] ** 2 - b[t] ** 2 for t in months if t >= s]
        gt[f"dm_t_{tag}"] = round(float(np.mean(d) / math.sqrt(nw_var(d, 3))), 2)
    return {"from": name(months[0]), "to": name(months[-1]), "months": len(months),
            "months_with_first_published_us_data": real, "table": table, "guatemala_adds": gt}, err


def reproduce(g, fx):
    """The README table of the director (12-month change in unemployment, monthly peso change, 12-month US industry)."""
    ind = json.loads((RAW / "indicators.json").read_text())["data"]["fred"]
    un = {ym(k): v for k, v in ind["UNRATE"].items()}
    x = {"u": {t: v - un[t - 12] for t, v in un.items() if t - 12 in un}, "p": growth(fx, 1),
         "i": growth({ym(k): v for k, v in ind["INDPRO"].items()})}
    T = [t for t in range(START, ym("2026-10") + 1) if all(t in s for s in x.values())]
    want = {"": (7.85, 6.34), "u": (7.73, 6.32), "p": (7.67, 5.92), "upi": (7.63, 5.79)}
    out = {}
    for k, w in want.items():
        X = np.array([[1, g[t - 1]] + [x[c][t] for c in k] for t in T])
        y = np.array([g[t] for t in T])
        e = np.array([y[i] - X[i] @ fit(X[:i], y[:i]) for i in range(FIRST_TEST, len(T))])
        got = [float(np.sqrt(np.mean(e ** 2))),
               float(np.sqrt(np.mean([v * v for v, t in zip(e, T[FIRST_TEST:]) if t >= RECENT])))]
        if max(abs(a - b) for a, b in zip(got, w)) > 0.05:
            raise SystemExit(f"STOP: README table not reproduced for '{k}': {got} instead of {w}")
        out[k or "last"] = [round(v, 2) for v in got]
    return out


def who_moves_first(g, peso):
    """Do past values of one help explain the other? Three lags, Newey-West errors (6 lags), chi-squared with 3 df."""
    dg = {t: g[t] - g[t - 1] for t in g if t - 1 in g}
    T = [t for t in range(START, max(g) + 1) if all(t - k in s for k in range(4) for s in (dg, peso))]
    out = {"same_month_correlation": round(float(np.corrcoef([dg[t] for t in T], [peso[t] for t in T])[0, 1]), 2)}
    for tag, y, z in (("peso_then_remittances", dg, peso), ("remittances_then_peso", peso, dg)):
        X = np.array([[1] + [y[t - k] for k in (1, 2, 3)] + [z[t - k] for k in (1, 2, 3)] for t in T])
        Y = np.array([y[t] for t in T])
        b = fit(X, Y)
        u = X * (Y - X @ b)[:, None]
        S = u.T @ u
        for k in range(1, 7):
            G = u[k:].T @ u[:-k]
            S += (1 - k / 7) * (G + G.T)
        XX = np.linalg.inv(X.T @ X)
        V = XX @ S @ XX
        w = float(b[4:] @ np.linalg.solve(V[4:, 4:], b[4:]))
        p = math.erfc(math.sqrt(w / 2)) + math.sqrt(2 * w / math.pi) * math.exp(-w / 2)
        out[tag] = {"sum_of_coefficients": round(float(b[4:].sum()), 3), "p_value": round(p, 4)}
    return out


def notes(err):
    e = err["formula"]
    wd = [weekdays(t) - weekdays(t - 12) for t in e]
    mean = lambda y: round(float(np.mean([v for t, v in e.items() if t // 12 == y])), 2)
    return {"use": "Notes only. None of this enters the formula.",
            "weekdays": {"correlation_with_errors": round(float(np.corrcoef(wd, list(e.values()))[0, 1]), 2)},
            "mean_error_2025": mean(2025), "mean_error_2026": mean(2026),
            "events": ["2025: tougher US immigration enforcement", "October 2025: US household survey not collected",
                       "January 2026: 1% US tax on cash remittances",
                       "November 20, 2026: Banxico's Directo a México service closed"]}


# ---------- main ----------
def main() -> None:
    now = datetime.now(timezone.utc)
    today = now.date()
    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    mx = json.loads((RAW / "mexico.json").read_text())["data"]["series"]
    rem = {ym(k): v for k, v in mx["SE27803"].items()}
    fx = {ym(k): v for k, v in mx["SF17908"].items()}
    g = growth(rem)
    repro = old.get("reproduced") or reproduce(g, fx)

    s = requests.Session()
    s.headers["User-Agent"] = "Mozilla/5.0 (monthly data script)"
    errors, abroad, us, missing = {}, {}, {}, []
    sv = json.loads(SV.read_text())
    abroad["salvador"] = {ym(m): v for m, v in sv["series"].items()}
    try:
        abroad["guatemala"] = guatemala(s, today)
    except Exception as e:  # noqa: BLE001 - keep the last good copy and say so
        errors["guatemala"] = f"{type(e).__name__}: {e}"[:200]
        if "guatemala" in old.get("inputs", {}):
            abroad["guatemala"] = {ym(m): v for m, v in old["inputs"]["guatemala"].items()}
        else:
            missing.append(f"guatemala: {errors['guatemala']}")
    for k, ids in (("jobs", (JOBS,)), ("wages", (WAGES,)), ("states", STATES)):
        try:
            us[k] = [fred(s, x) for x in ids]
        except Exception as e:  # noqa: BLE001 - report every broken source at once
            missing.append(f"{k}: {type(e).__name__}: {e}"[:300])
    if missing:
        raise SystemExit("Sources failed: " + " | ".join(missing))
    base = {"last": {t + 1: v for t, v in g.items()}, "peso": growth(fx, 1),
            **{k: growth(v) for k, v in abroad.items()}}

    last = max(g)
    tested = dict(base)
    if last not in tested["guatemala"]:
        tested["guatemala"] = {**tested["guatemala"], last: tested["guatemala"][last - 1]}
    tests, err = run_tests(g, tested, us)
    verdict = next(r for r in tests["table"] if r["model"] == "formula")["beats"]

    estimates, scores = list(old.get("estimates", [])), list(old.get("scores", []))
    t, day = last + 1, today.isoformat()
    ready = {"peso": t in base["peso"] and today > date((t + 1) // 12, (t + 1) % 12 + 1, 1),
             "guatemala": t in base["guatemala"],
             **{k: all(max(as_of(r, day, t)[0]) >= t for r in us[k]) for k in ("jobs", "wages")}}
    if not any(e["month"] == name(t) for e in estimates) and today < release(t) and all(ready.values()):
        x, _ = signals_at(t, day, base, us)
        row = {"month": name(t), "saved_at": now.isoformat(timespec="seconds"),
               "official_release_expected": release(t).isoformat(),
               "headline": "formula" if verdict else "last",
               "signals": {c: round(x[c][t], 2) for c in MODELS["formula"]}, "models": {}}
        for m in ("formula", "formula without Guatemala", "last"):
            p, b = predict(t, x, g, MODELS[m])
            w = float(np.quantile(np.abs(list(err[m].values())), 0.8))
            usd = lambda v: round(rem[t - 12] * math.exp(v / 100), 0)
            row["models"][m] = {"growth": round(p, 2), "low": round(p - w, 2), "high": round(p + w, 2),
                                "usd_million": usd(p), "usd_low": usd(p - w), "usd_high": usd(p + w),
                                "coefficients": dict(zip(["constant"] + MODELS[m], [round(float(v), 3) for v in b]))}
        estimates.append(row)
    for e in estimates:
        m = ym(e["month"])
        if m in g and not any(c["month"] == e["month"] for c in scores):
            scores.append({"month": e["month"], "scored_at": now.isoformat(timespec="seconds"),
                           "first_seen_usd_million": rem[m], "growth": round(g[m], 2),
                           "errors": {k: round(g[m] - v["growth"], 2) for k, v in e["models"].items()},
                           "inside_range": {k: v["low"] <= g[m] <= v["high"] for k, v in e["models"].items()}})

    out = {"spec": SPEC, "reproduced": repro, "formula_beats_last_month": verdict, "tests": tests,
           "who_moves_first": who_moves_first(g, base["peso"]), "notes": notes(err), "estimates": estimates,
           "scores": scores, "inputs": {k: {name(m): v for m, v in d.items()} for k, d in abroad.items() if k != "salvador"},
           "salvador_copy": {"saved_on": sv["saved_on"], "to": max(sv["series"])}, "errors": errors}
    if {k: v for k, v in old.items() if k != "updated"} != json.loads(json.dumps(out)):
        OUT.write_text(json.dumps({"updated": now.isoformat(timespec="seconds"), **out}, ensure_ascii=False, indent=1))
        print("Saved", OUT.relative_to(ROOT))
    else:
        print("Nothing new")
    report = ["| Model | Full | Since 2022 | DM t full | DM t 2022 | Beats |", "|---|---|---|---|---|---|"]
    report += ["| " + " | ".join(str(r.get(k, "")) for k in ("model", "full", "since_2022", "dm_t_full",
               "dm_t_since_2022", "beats")) + " |" for r in tests["table"]]
    tail = {k: out[k] for k in ("who_moves_first", "notes", "scores", "errors")}
    report += ["", "```", json.dumps({"ready": ready, "latest": estimates[-1:], "tests": {k: v for k, v in tests.items()
               if k != "table"}, **tail}, ensure_ascii=False, indent=1), "```"]
    print("\n".join(report))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        Path(os.environ["GITHUB_STEP_SUMMARY"]).write_text("\n".join(report), encoding="utf-8")


if __name__ == "__main__":
    try:
        if "--salvador" in sys.argv:
            s = requests.Session()
            s.headers["User-Agent"] = "Mozilla/5.0 (monthly data script)"
            SV.write_text(json.dumps({"saved_on": date.today().isoformat(), "unit": "US$ million",
                                      "source": "Banco Central de Reserva de El Salvador",
                                      "url": "https://estadisticas.bcr.gob.sv/serie/ingresos-mensuales-de-remesas-familiares",
                                      "series": {name(m): v for m, v in sorted(salvador(s, date.today()).items())}},
                                     ensure_ascii=False, indent=1))
            sys.exit(0)
        main()
    except (Exception, SystemExit) as e:  # noqa: BLE001 - shown on the run's public page; messages never hold the key
        if isinstance(e, SystemExit) and not e.code:
            raise
        line = e.__traceback__
        while line.tb_next:
            line = line.tb_next
        print(f"::error::{type(e).__name__}: {e} (line {line.tb_lineno})")
        sys.exit(1)
