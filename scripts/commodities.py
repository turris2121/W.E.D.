"""Commodity prices: ~70 commodities (World Bank "Pink Sheet", monthly) and the World Bank price indices,
plus daily oil and US gas prices (FRED).

Sources (free, no API key):
  World Bank Commodity Price Data (Pink Sheet), monthly, nominal US dollars
  FRED (St. Louis Fed): Brent and WTI crude oil, Henry Hub natural gas, daily
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import re
import tempfile
import time

WB_PAGE = "https://www.worldbank.org/en/research/commodity-markets"
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv"
FRED_DAILY = {"DCOILBRENTEU": ("Brent crude oil", "$/barrel"), "DCOILWTICO": ("WTI crude oil", "$/barrel"),
              "DHHNGSP": ("US natural gas (Henry Hub)", "$/MMBtu")}
# Pink Sheet column -> group (columns not listed are skipped: averages, indices, duplicates)
GROUPS = [
    ("Energy", ["Crude oil, Brent", "Crude oil, WTI", "Crude oil, Dubai", "Coal, Australian", "Coal, South African", "Natural gas, US",
                "Natural gas, Europe", "Liquefied natural gas, Japan"]),
    ("Precious metals", ["Gold", "Silver", "Platinum"]),
    ("Metals", ["Copper", "Aluminum", "Iron ore, cfr spot", "Nickel", "Zinc", "Lead", "Tin"]),
    ("Fertilizers", ["Urea", "DAP", "TSP", "Phosphate rock", "Potassium chloride"]),
    ("Grains", ["Wheat, US HRW", "Wheat, US SRW", "Maize", "Rice, Thai 5%", "Rice, Viet Namese 5%", "Barley", "Sorghum"]),
    ("Oils & meals", ["Soybeans", "Soybean oil", "Soybean meal", "Palm oil", "Sunflower oil", "Rapeseed oil", "Coconut oil", "Groundnuts", "Fish meal"]),
    ("Beverages", ["Coffee, Arabica", "Coffee, Robusta", "Cocoa", "Tea, avg 3 auctions"]),
    ("Other food", ["Sugar, world", "Sugar, US", "Sugar, EU", "Beef", "Chicken", "Lamb", "Shrimps, Mexican", "Banana, US", "Banana, Europe", "Orange"]),
    ("Raw materials", ["Cotton, A Index", "Rubber, RSS3", "Rubber, TSR20", "Logs, Malaysian", "Sawnwood, Malaysian", "Plywood", "Tobacco, US import u.v."]),
]
START = 2000


def _get(session, url, params=None, binary=False, tries=4, timeout=180):
    last = None
    for a in range(tries):
        try:
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.content if binary else r.text
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def _clean(name) -> str:
    return re.sub(r"\s*\*+\s*$", "", str(name or "")).strip()


def fetch_commodities(session) -> dict:
    import openpyxl
    page = _get(session, WB_PAGE, timeout=60)
    m = re.search(r'https?://[^"]+CMO-Historical-Data-Monthly\.xlsx', page)
    if not m:
        raise RuntimeError("World Bank commodity page: monthly Excel link not found")
    with tempfile.NamedTemporaryFile(suffix=".xlsx") as tmp:
        tmp.write(_get(session, m.group(0), binary=True))
        tmp.flush()
        wb = openpyxl.load_workbook(tmp.name, read_only=True, data_only=True)
        rows = list(wb["Monthly Prices"].iter_rows(values_only=True))
    hi = next(i for i, r in enumerate(rows) if r and any(str(c or "").startswith("Crude oil, Brent") for c in r))
    names, units = [_clean(c) for c in rows[hi]], [str(c or "").strip("() ") for c in rows[hi + 1]]
    updated = next((str(r[0]) for r in rows[:6] if r and r[0] and "Updated" in str(r[0])), None)
    wanted = {n for _, ns in GROUPS for n in ns}
    prices = {}
    for j, n in enumerate(names):
        if n not in wanted:
            continue
        pts = {}
        for r in rows[hi + 2:]:
            mm = re.fullmatch(r"(\d{4})M(\d{2})", str(r[0] or ""))
            if mm and int(mm.group(1)) >= START and isinstance(r[j], (int, float)):
                pts[f"{mm.group(1)}-{mm.group(2)}"] = round(float(r[j]), 4)
        if pts:
            prices[n] = {"unit": units[j], "points": pts}
    # indices: header labels sit on several rows; take the lowest non-empty label above each column
    ri = list(wb["Monthly Indices"].iter_rows(values_only=True))
    first = next(i for i, r in enumerate(ri) if r and re.fullmatch(r"\d{4}M\d{2}", str(r[0] or "")))
    labels = {}
    for j in range(1, len(ri[first])):
        lab = next((_clean(ri[i][j]) for i in range(first - 1, 3, -1) if j < len(ri[i]) and _clean(ri[i][j]) not in ("", "None")), None)
        if lab:
            labels[j] = lab
    indices = {}
    for j, lab in labels.items():
        pts = {}
        for r in ri[first:]:
            mm = re.fullmatch(r"(\d{4})M(\d{2})", str(r[0] or ""))
            v = r[j] if j < len(r) else None
            try:
                v = float(v)
            except (TypeError, ValueError):
                continue
            if mm and int(mm.group(1)) >= START:
                pts[f"{mm.group(1)}-{mm.group(2)}"] = round(v, 2)
        if pts:
            indices[lab] = pts
    daily, errors = {}, {}
    start = (dt.date.today() - dt.timedelta(days=800)).isoformat()
    for sid in FRED_DAILY:
        try:
            text = _get(session, FRED, {"id": sid, "cosd": start}, timeout=60)
            daily[sid] = [[d, round(float(v), 3)] for d, v in list(csv.reader(io.StringIO(text)))[1:] if v not in ("", ".")]
            time.sleep(1)
        except RuntimeError as e:
            errors[sid] = str(e)[:200]
    if "Crude oil, Brent" not in prices:
        raise RuntimeError("Pink Sheet: Brent column not found")
    return {"updated": updated, "url": m.group(0), "prices": prices, "indices": indices, "daily": daily, "errors": errors}


def _back(month: str, n: int) -> str:
    y, m = int(month[:4]), int(month[5:7])
    t = y * 12 + m - 1 - n
    return f"{t // 12}-{t % 12 + 1:02d}"


def _pct(a, b):
    return round(100 * (a / b - 1), 1) if a is not None and b else None


def build_commodities(raw: dict | None) -> dict:
    if not raw:
        return {"groups": []}
    groups = []
    for gname, names in GROUPS:
        items = []
        for n in names:
            p = raw["prices"].get(n)
            if not p:
                continue
            s = p["points"]
            last = max(s)
            hist10 = [v for k, v in s.items() if k > _back(last, 120)]
            lo, hi = min(hist10), max(hist10)
            avg10 = sum(hist10) / len(hist10)
            rets = [s[k] / s[_back(k, 1)] - 1 for k in s if k > _back(last, 36) and s.get(_back(k, 1))]
            mean = sum(rets) / len(rets) if rets else 0
            vol = round(100 * (sum((r - mean) ** 2 for r in rets) / max(1, len(rets) - 1)) ** 0.5 * 12 ** 0.5) if len(rets) > 6 else None
            items.append({"name": n, "unit": p["unit"], "month": last, "price": s[last],
                          "m1": _pct(s[last], s.get(_back(last, 1))), "m3": _pct(s[last], s.get(_back(last, 3))),
                          "y1": _pct(s[last], s.get(_back(last, 12))), "y5": _pct(s[last], s.get(_back(last, 60))),
                          "vs_10y_avg": _pct(s[last], avg10),
                          "range_pos": round(100 * (s[last] - lo) / (hi - lo)) if hi > lo else None,
                          "volatility_3y": vol,
                          "series": [[k, s[k]] for k in sorted(s) if k >= _back(last, 120)]})
        if items:
            groups.append({"name": gname, "items": items})
    idx = []
    for lab, s in raw.get("indices", {}).items():
        last = max(s)
        idx.append({"name": lab, "month": last, "value": s[last], "y1": _pct(s[last], s.get(_back(last, 12))),
                    "y5": _pct(s[last], s.get(_back(last, 60))), "series": [[k, s[k]] for k in sorted(s) if k >= "2005-01"]})
    daily = []
    for sid, pts in raw.get("daily", {}).items():
        if len(pts) < 20:
            continue
        sd = dict(pts)
        last_d, last = pts[-1]
        d0 = dt.date.fromisoformat(last_d)
        ago = lambda days, *, d0=d0, sd=sd: next((sd[k] for k in sorted(sd, reverse=True) if k <= (d0 - dt.timedelta(days=days)).isoformat()), None)
        daily.append({"id": sid, "name": FRED_DAILY[sid][0], "unit": FRED_DAILY[sid][1], "date": last_d, "value": last,
                      "w1": _pct(last, ago(7)), "m1": _pct(last, ago(30)), "y1": _pct(last, ago(365)),
                      "series": pts[-500:][::2]})
    return {"updated": raw.get("updated"), "groups": groups, "indices": idx, "daily": daily, "errors": raw.get("errors", {})}
