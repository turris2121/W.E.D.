"""Supply chains: global pressure, shipping chokepoints, and import dependence on single suppliers.

Sources (free, no API key):
  New York Fed Global Supply Chain Pressure Index (GSCPI), monthly, latest vintage
  IMF PortWatch (UN Global Platform AIS data): daily ship transits and capacity at chokepoints
  data/raw/trade.json (Trade tab, UN Comtrade): imports by HS chapter and partner, read-only
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import time

GSCPI = "https://www.newyorkfed.org/medialibrary/research/interactives/data/gscpi/gscpi_interactive_data.csv"
PORTWATCH = ("https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/"
             "Daily_Chokepoints_Data/FeatureServer/0/query")
KEY_GOODS = {  # HS chapter -> label (goods whose disruption stops production lines)
    "85": "Electronics & chips", "84": "Machinery & computers", "30": "Medicines", "29": "Organic chemicals (drug ingredients)",
    "27": "Fuels (oil, gas, coal)", "87": "Vehicles & parts", "28": "Inorganic chemicals (incl. rare earths)",
    "26": "Metal ores", "90": "Medical & precision instruments", "72": "Iron & steel",
}


def _get(session, url, params=None, as_json=True, tries=4, timeout=120):
    last = None
    for a in range(tries):
        try:
            r = session.get(url, params=params, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.json() if as_json else r.content.decode("utf-8-sig", "ignore")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(4 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def _gscpi(session):
    rows = list(csv.reader(io.StringIO(_get(session, GSCPI, as_json=False))))
    out = []
    for r in rows[1:]:
        vals = [v for v in r[1:] if v not in ("", None, "#N/A")]
        if r and vals:
            d = dt.datetime.strptime(r[0], "%d-%b-%Y").date()
            out.append([d.strftime("%Y-%m"), round(float(vals[-1]), 3)])  # last column = latest vintage
    if not out:
        raise RuntimeError("GSCPI: no rows")
    return out


def _portwatch(session, start_year):
    """One request per chokepoint and year. The service answers 'Invalid URL' when it is throttling,
    so each request is retried with growing pauses; chokepoints that never answer are skipped."""
    year = dt.date.today().year
    years = sorted({2023, year - 1, year} | ({start_year} if start_year >= 2023 else set()))
    out, failed, streak = {}, 0, 0
    for n in range(1, 29):
        if streak >= 8:  # the service is throttling us: stop and keep the previous cache
            break
        pid = f"chokepoint{n}"
        for yr in years:
            d = None
            for attempt in range(3):
                time.sleep(1.5 + 4 * attempt)
                try:
                    d = session.get(PORTWATCH, params={"where": f"portid = '{pid}' AND year = {yr}",
                                                       "outFields": "date,portid,portname,n_total,n_tanker,n_container,capacity",
                                                       "returnGeometry": "false", "f": "json"}, timeout=120).json()
                except Exception:  # noqa: BLE001
                    d = None
                if d is not None and not d.get("error"):
                    break
            if d is None or d.get("error"):
                failed += 1
                streak += 1
                continue
            streak = 0
            for f in (a["attributes"] for a in d.get("features", [])):
                c = out.setdefault(pid, {"name": f["portname"], "days": []})
                c["days"].append([f["date"][:10], f.get("n_total") or 0, f.get("n_tanker") or 0, f.get("n_container") or 0, f.get("capacity") or 0])
    for c in out.values():
        c["days"].sort()
    if not out:
        raise RuntimeError(f"PortWatch: no chokepoint answered ({failed} requests failed)")
    return out


def fetch_supply(session) -> dict:
    year = dt.date.today().year
    out, errors = {}, {}
    for key, fn in (("gscpi", lambda: _gscpi(session)), ("chokepoints", lambda: _portwatch(session, 2023))):
        try:
            out[key] = fn()
        except Exception as e:  # noqa: BLE001
            errors[key] = str(e)[:200]
    if not out:
        raise RuntimeError(f"supply: no data ({errors})")
    out["errors"] = errors
    return out


# --------------------------------------------------------------------------- #
def _chokepoints(cp: dict) -> list[dict]:
    out = []
    for pid, c in cp.items():
        days = c["days"]
        if len(days) < 60:
            continue
        last_date = dt.date.fromisoformat(days[-1][0])
        recent = [d for d in days if dt.date.fromisoformat(d[0]) > last_date - dt.timedelta(days=30)]
        yago = [d for d in days if last_date - dt.timedelta(days=395) < dt.date.fromisoformat(d[0]) <= last_date - dt.timedelta(days=365)]
        base = [d for d in days if d[0].startswith("2023-") and d[0] < "2023-11"]  # before the Red Sea attacks
        avg = lambda rows, i: round(sum(r[i] for r in rows) / len(rows), 1) if rows else None  # noqa: E731
        monthly = {}
        for d in days:
            m = monthly.setdefault(d[0][:7], [0, 0, 0])
            m[0] += d[1]; m[1] += d[4]; m[2] += 1
        out.append({"id": pid, "name": c["name"], "last_date": days[-1][0],
                    "transits_30d": avg(recent, 1), "transits_1y_ago": avg(yago, 1), "transits_2023": avg(base, 1),
                    "tankers_30d": avg(recent, 2), "containers_30d": avg(recent, 3),
                    "capacity_30d": avg(recent, 4), "capacity_2023": avg(base, 4),
                    "vs_2023_pct": round(100 * (avg(recent, 1) / avg(base, 1) - 1), 1) if base and avg(base, 1) else None,
                    "vs_1y_pct": round(100 * (avg(recent, 1) / avg(yago, 1) - 1), 1) if yago and avg(yago, 1) else None,
                    "monthly": [[k, round(v[0] / v[2], 1), round(v[1] / v[2])] for k, v in sorted(monthly.items())]})
    out.sort(key=lambda x: -(x["capacity_2023"] or x["capacity_30d"] or 0))
    return out


def _dependence(trade: dict | None, countries: list[dict]) -> list[dict]:
    """For each reporting economy and key good: share of its imports from the single biggest supplier
    among the economies in the Trade tab (suppliers outside that group count as 'others')."""
    if not trade:
        return []
    by_iso = {c["iso3"]: c for c in countries}
    codes, reps = trade["codes"], trade["reporters"]
    code_iso = {str(v): k for k, v in codes.items()}
    out = []
    for imp, r in reps.items():
        tot = r.get("imports_by_chapter", {})
        goods = []
        for ch, label in KEY_GOODS.items():
            total = tot.get(ch)
            if not total:
                continue
            sup = {}
            for exp, er in reps.items():
                if exp != imp:
                    v = er.get("exports_to_majors_by_chapter", {}).get(str(codes[imp]), {}).get(ch)
                    if v:
                        sup[exp] = v
            for mcode, chapters in r.get("imports_from_mirror_by_chapter", {}).items():  # Russia, Vietnam as suppliers
                if chapters.get(ch):
                    sup[code_iso.get(mcode, mcode)] = chapters[ch]
            if not sup:
                continue
            top = max(sup, key=sup.get)
            shares = sorted(((k, round(100 * v / total, 1)) for k, v in sup.items()), key=lambda x: -x[1])[:4]
            goods.append({"hs": ch, "good": label, "imports": total, "top": top, "top_share": min(100.0, round(100 * sup[top] / total, 1)),
                          "suppliers": shares, "china_share": round(100 * sup.get("CHN", 0) / total, 1)})
        if goods:
            c = by_iso.get(imp, {})
            out.append({"iso3": imp, "name": {"CHN": "China", "KOR": "South Korea"}.get(imp, c.get("name", imp)), "flag": c.get("flag"),
                        "year": r.get("year"), "goods": goods,
                        "max_dependence": max(goods, key=lambda g: g["top_share"])})
    out.sort(key=lambda x: -x["max_dependence"]["top_share"])
    return out


def build_supply(raw: dict | None, trade: dict | None, countries: list[dict]) -> dict:
    raw = raw or {}
    g = raw.get("gscpi") or []
    latest = g[-1] if g else None
    peak = max(g, key=lambda x: x[1]) if g else None
    return {"gscpi": g, "gscpi_latest": latest, "gscpi_peak": peak,
            "chokepoints": _chokepoints(raw.get("chokepoints") or {}),
            "dependence": _dependence(trade, countries), "key_goods": KEY_GOODS, "errors": raw.get("errors", {})}
