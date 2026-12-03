"""Energy tab: electricity generation and capacity by source, the planned power-plant pipeline,
the full primary-energy mix with fossil-fuel self-sufficiency, and raw-material prices.

Sources (all free, no key):
  Ember yearly electricity data   generation (TWh), share, capacity (GW), emissions intensity by source
  Our World in Data energy data    primary energy mix; oil, gas and coal production vs consumption
  Global Energy Monitor (GEM)      Global Integrated Power Tracker summary tables: capacity announced,
                                   pre-construction, under construction and operating, by country and technology
  World Bank Pink Sheet            monthly prices: crude oil (Brent, WTI, Dubai), natural gas (US, Europe,
                                   Japan LNG), coal (Australia, South Africa)
EIA projections for Brent and US gas come from the "macro" source (monetary.py).
"""
from __future__ import annotations

import csv
import io
import re
import tempfile

EMBER = "https://files.ember-energy.org/public-downloads/generation/outputs/release_generation_yearly_global.csv"
OWID = "https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv"
GEM_SHEET = "1a1s9hHB9bw-WX_RgUDseTwq6ALqu3M_4P7iMkKHxlEA"  # by country/area and technology, grouped by status
GEM_INDEX_GID = "42360804"
GEM_CSV = "https://docs.google.com/spreadsheets/d/{sheet}/export?format=csv&gid={gid}"
WB_PAGE = "https://www.worldbank.org/en/research/commodity-markets"
# GEM Global Oil and Gas Plant Tracker summary workbook (oil vs gas is not split by country; this gives
# the plant-technology mix of what is under construction worldwide).
GOGPT_XLSX = "https://docs.google.com/spreadsheets/d/1l2hLNc__FSa_lDdcm_g3p1kbyydLCxy6/export?format=xlsx"

SOURCES = ["Coal", "Gas", "Other fossil", "Nuclear", "Hydro", "Wind", "Solar", "Bioenergy", "Other renewables"]
TOTALS = ["Total generation", "Demand", "Net imports", "Fossil", "Clean", "Wind and solar", "Renewables"]
GEM_STATUSES = {"Announced": "announced", "Pre-construction": "pre_construction", "Construction": "construction",
                "Operating": "operating"}
GEM_ALIASES = {"Bahamas": "BHS", "Cabo Verde": "CPV", "China": "CHN", "Côte d'Ivoire": "CIV", "DR Congo": "COD",
               "Denmark": "DNK", "Micronesia": "FSM", "Netherlands": "NLD", "Sao Tome and Principe": "STP",
               "Türkiye": "TUR", "Republic of the Congo": "COG", "Gambia": "GMB", "Kosovo": "XKX",
               "Taiwan": "TWN", "Palestine": "PSE", "Czechia": "CZE", "Eswatini": "SWZ", "Timor-Leste": "TLS",
               "United States": "USA", "United Kingdom": "GBR", "Russia": "RUS", "South Korea": "KOR",
               "North Korea": "PRK", "Vietnam": "VNM", "Laos": "LAO", "Syria": "SYR", "Iran": "IRN",
               "Bolivia": "BOL", "Venezuela": "VEN", "Tanzania": "TZA", "Moldova": "MDA", "Brunei": "BRN"}
PRICE_COLUMNS = {  # World Bank Pink Sheet header -> (key, label, unit, group)
    "Crude oil, Brent": ("brent", "Brent crude", "$/barrel", "Oil"),
    "Crude oil, WTI": ("wti", "WTI crude (US)", "$/barrel", "Oil"),
    "Crude oil, Dubai": ("dubai", "Dubai crude (Middle East/Asia)", "$/barrel", "Oil"),
    "Natural gas, Europe": ("gas_eu", "Natural gas, Europe (TTF)", "$/MMBtu", "Gas"),
    "Natural gas, US": ("gas_us", "Natural gas, US (Henry Hub)", "$/MMBtu", "Gas"),
    "Liquefied natural gas, Japan": ("lng_jp", "LNG, Japan", "$/MMBtu", "Gas"),
    "Coal, Australian": ("coal_au", "Coal, Australia (Newcastle)", "$/tonne", "Coal"),
    "Coal, South African **": ("coal_za", "Coal, South Africa", "$/tonne", "Coal"),
}


def _num(v):
    try:
        f = float(str(v).replace(",", ""))
        return f
    except (TypeError, ValueError):
        return None


def _csv(session, url, timeout=300):
    r = session.get(url, timeout=timeout)
    r.raise_for_status()
    r.encoding = r.encoding or "utf-8"
    return list(csv.reader(io.StringIO(r.content.decode("utf-8-sig", errors="replace"))))


# --------------------------------------------------------------------------- #
# Fetchers
# --------------------------------------------------------------------------- #
def _fetch_ember(session) -> dict:
    rows = _csv(session, EMBER)
    h = {k: i for i, k in enumerate(rows[0])}
    out: dict[str, dict] = {}
    for r in rows[1:]:
        if r[h["Area type"]] != "Country or economy" or not r[h["ISO 3 code"]]:
            continue
        y = int(r[h["Year"]])
        if y < 2010:
            continue
        src = r[h["Electricity source"]]
        if src not in SOURCES and src not in TOTALS:
            continue
        rec = {"twh": _num(r[h["Generation (TWh)"]]), "share": _num(r[h["Share of generation (%)"]]),
               "gw": _num(r[h["Capacity (GW)"]])}
        if src == "Total generation":
            rec["intensity"] = _num(r[h["Emissions intensity (gCO2e/kWh)"]])
            rec["mtco2"] = _num(r[h["Emissions (MtCO2e)"]])
        out.setdefault(r[h["ISO 3 code"]], {}).setdefault(str(y), {})[src] = {k: v for k, v in rec.items() if v is not None}
    if not out:
        raise RuntimeError("Ember file had no country rows")
    return out


OWID_FIELDS = ["primary_energy_consumption", "energy_per_capita", "electricity_generation",
               "coal_share_energy", "gas_share_energy", "oil_share_energy", "nuclear_share_energy",
               "hydro_share_energy", "wind_share_energy", "solar_share_energy", "biofuel_share_energy",
               "other_renewables_share_energy", "fossil_share_energy", "low_carbon_share_energy",
               "coal_production", "coal_consumption", "gas_production", "gas_consumption",
               "oil_production", "oil_consumption", "oil_electricity", "oil_share_elec"]


def _fetch_owid(session) -> dict:
    rows = _csv(session, OWID)
    h = {k: i for i, k in enumerate(rows[0])}
    out: dict[str, dict] = {}
    for r in rows[1:]:
        iso = r[h["iso_code"]]
        if not iso or iso.startswith("OWID") or len(iso) != 3:
            continue
        y = int(r[h["year"]])
        if y < 2010:
            continue
        rec = {f: round(v, 3) for f in OWID_FIELDS if f in h and (v := _num(r[h[f]])) is not None}
        if rec:
            out.setdefault(iso, {})[str(y)] = rec
    return out


def _fetch_gem(session) -> dict:
    index = _csv(session, GEM_CSV.format(sheet=GEM_SHEET, gid=GEM_INDEX_GID), timeout=120)
    gids = {}
    compiled = None
    for r in index:
        if len(r) > 1 and r[0] in GEM_STATUSES and r[1].isdigit():
            gids[GEM_STATUSES[r[0]]] = r[1]
        joined = " ".join(r)
        m = re.search(r"Compiled ([A-Z][a-z]+ \d{4})", joined)
        if m:
            compiled = m.group(1)
    if not gids:
        raise RuntimeError("GEM index sheet: no status tabs found")
    out: dict[str, dict] = {}
    techs = None
    for status, gid in gids.items():
        rows = _csv(session, GEM_CSV.format(sheet=GEM_SHEET, gid=gid), timeout=120)
        hdr = next(i for i, r in enumerate(rows) if r and r[0] == "Region")
        techs = [t for t in rows[hdr][3:] if t]
        for r in rows[hdr + 1:]:
            if len(r) < 4 or not r[2] or not r[0]:
                continue
            vals = {t: _num(r[3 + i]) or 0 for i, t in enumerate(techs)}
            out.setdefault(r[2], {})[status] = vals
    return {"compiled": compiled, "technologies": techs, "countries": out, "gas_tech": _fetch_gas_tech(session)}


def _fetch_gas_tech(session) -> dict | None:
    """Share of oil-and-gas capacity under construction that is combined-cycle (CC) or gas turbine (GT),
    plant types that mainly burn natural gas. Optional: returns None if GEM changes the workbook."""
    try:
        import openpyxl
        r = session.get(GOGPT_XLSX, timeout=120)
        r.raise_for_status()
        tmp = tempfile.NamedTemporaryFile(suffix=".xlsx")  # noqa: SIM115 - read lazily below; removed when the function returns
        tmp.write(r.content)
        tmp.flush()
        ws = openpyxl.load_workbook(tmp.name, read_only=True, data_only=True)["Oil & Gas by Technology (MW)"]
        hdr = None
        updated = None
        for row in ws.iter_rows(values_only=True, max_row=20):
            cells = [c for c in row if c is not None]
            if cells and isinstance(cells[0], str) and "updated" in cells[0]:
                m = re.search(r"updated ([A-Z][a-z]+ \d{4})", cells[0])
                updated = m.group(1) if m else None
            if cells and cells[0] == "CC":
                hdr = [str(c) for c in row]
            elif hdr and cells and cells[0] == "Construction":
                vals = dict(zip(hdr, row))
                cc, gt = _num(vals.get("CC")) or 0, _num(vals.get("GT")) or 0
                total = _num(next((v for k, v in vals.items() if k.startswith("Total")), None))
                if total:
                    return {"cc_gt_share": round(100 * (cc + gt) / total), "construction_gw": round(total / 1000), "updated": updated}
                break
    except Exception:  # noqa: BLE001
        return None
    return None


def _fetch_prices(session) -> dict:
    import openpyxl
    page = session.get(WB_PAGE, timeout=60)
    page.raise_for_status()
    m = re.search(r'https?://[^"]+CMO-Historical-Data-Monthly\.xlsx', page.text)
    if not m:
        raise RuntimeError("World Bank commodity page: monthly Excel link not found")
    with tempfile.NamedTemporaryFile(suffix=".xlsx") as tmp:
        r = session.get(m.group(0), timeout=180)
        r.raise_for_status()
        tmp.write(r.content)
        tmp.flush()
        wb = openpyxl.load_workbook(tmp.name, read_only=True, data_only=True)
        rows = list(wb["Monthly Prices"].iter_rows(values_only=True))
    updated = next((str(r[0]) for r in rows[:6] if r and r[0] and "Updated" in str(r[0])), None)
    hdr_i = next(i for i, r in enumerate(rows) if r and any(str(c or "").startswith("Crude oil, Brent") for c in r))
    hdr = [str(c or "").strip() for c in rows[hdr_i]]
    series = {}
    for col, (key, label, unit, group) in PRICE_COLUMNS.items():
        if col not in hdr:
            continue
        j = hdr.index(col)
        pts = []
        for r in rows[hdr_i + 2:]:
            p = str(r[0] or "")
            mm = re.fullmatch(r"(\d{4})M(\d{2})", p)
            v = _num(r[j])
            if mm and v is not None and int(mm.group(1)) >= 2015:
                pts.append([f"{mm.group(1)}-{mm.group(2)}", round(v, 2)])
        series[key] = {"label": label, "unit": unit, "group": group, "points": pts}
    if "brent" not in series:
        raise RuntimeError("World Bank Pink Sheet: Brent column not found")
    return {"updated": updated, "url": m.group(0), "series": series}


# --------------------------------------------------------------------------- #
# What oil is used for: US (EIA Monthly Energy Review) and Europe (Eurostat energy balances)
# --------------------------------------------------------------------------- #
EIA_MER = "https://www.eia.gov/totalenergy/data/browser/csv.php?tbl={tbl}"
EUROSTAT = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nrg_bal_c"
TOE_TO_BBL = 7.33  # barrels of crude-oil equivalent per tonne of oil equivalent (approximate)
# Common categories, in display order: key -> (label, note)
OIL_CATS = {
    "cars": ("Cars & light trucks (gasoline)", "US only; in Europe part of road transport"),
    "diesel": ("Trucks, buses & trains (diesel)", "US only; in Europe part of road transport"),
    "road": ("Road transport (cars, trucks, buses)", None),
    "aviation": ("Aviation (planes)", "domestic + international flights"),
    "shipping": ("Shipping (boats)", "domestic + international shipping"),
    "rail": ("Rail", None),
    "other_transport": ("Other transport (pipelines, lubricants…)", None),
    "petrochem": ("Petrochemicals & materials (plastics, asphalt, lubricants)", "oil used as a raw material, not burned"),
    "industry": ("Industry (fuel and heat)", None),
    "homes": ("Homes (heating, cooking)", None),
    "commercial": ("Offices, shops & public services", None),
    "farming": ("Farming & fishing", "US: counted in industry"),
    "power": ("Power plants (electricity & heat)", None),
}
EU_BAL = {"FC_TRA_ROAD_E": "road", "FC_TRA_DAVI_E": "aviation", "INTAVI": "aviation", "INTMARB": "shipping",
          "FC_TRA_DNAVI_E": "shipping", "FC_TRA_RAIL_E": "rail", "FC_TRA_PIPE_E": "other_transport",
          "FC_TRA_NSP_E": "other_transport", "FC_NE": "petrochem", "FC_IND_E": "industry", "FC_OTH_HH_E": "homes",
          "FC_OTH_CP_E": "commercial", "FC_OTH_AF_E": "farming", "FC_OTH_FISH_E": "farming", "TI_EHG_E": "power"}
EU_GEO_FIX = {"EL": "GR", "UK": "GB", "XK": "XK"}


def _fetch_oil_us(session) -> dict:
    vals: dict[str, dict] = {}
    for tbl in ("T03.07A", "T03.07B", "T03.07C"):
        rows = _csv(session, EIA_MER.format(tbl=tbl), timeout=120)
        h = {k: i for i, k in enumerate(rows[0])}
        for r in rows[1:]:
            ym = r[h["YYYYMM"]]
            if not ym.endswith("13"):  # annual rows
                continue
            v = _num(r[h["Value"]])
            if v is not None:
                vals.setdefault(ym[:4], {})[r[h["Description"]]] = v
    year = max(y for y, d in vals.items() if "Total Petroleum Consumed by the Transportation Sector" in d)
    d = vals[year]
    g = lambda k: d.get(k) or 0
    tr = "Consumed by the Transportation Sector"
    ind_total = g("Total Petroleum Consumed by the Industrial Sector")
    feedstock = (g("Total Hydrocarbon Gas Liquids Consumed by the Industrial Sector") +
                 g("Asphalt and Road Oil Consumed by the Industrial Sector") +
                 g("Lubricants Consumed by the Industrial Sector") +
                 g("Other Petroleum Products Consumed by the Industrial Sector"))
    cats = {
        "cars": g(f"Motor Gasoline {tr}"),
        "diesel": g(f"Distillate Fuel Oil {tr}"),
        "aviation": g(f"Jet Fuel {tr}") + g(f"Aviation Gasoline {tr}"),
        "shipping": g(f"Residual Fuel Oil {tr}"),
        "other_transport": g(f"Total Petroleum {tr}") - g(f"Motor Gasoline {tr}") - g(f"Distillate Fuel Oil {tr}")
                           - g(f"Jet Fuel {tr}") - g(f"Aviation Gasoline {tr}") - g(f"Residual Fuel Oil {tr}"),
        "petrochem": feedstock,
        "industry": ind_total - feedstock,
        "homes": g("Total Petroleum Consumed by the Residential Sector"),
        "commercial": g("Total Petroleum Consumed by the Commercial Sector"),
        "power": g("Total Petroleum Consumed by the Electric Power Sector"),
    }
    return {"year": int(year), "kbd": {k: round(v, 1) for k, v in cats.items() if v > 0.05},
            "source": "EIA Monthly Energy Review, tables 3.7a–c",
            "notes": "Diesel in transport is mostly trucks and buses, plus trains and boats. "
                     "Petrochemicals = gas liquids (ethane, propane) used as feedstock, asphalt, lubricants and other products."}


def _fetch_oil_eu(session) -> dict:
    params = [("format", "JSON"), ("lang", "EN"), ("siec", "O4000XBIO"), ("unit", "KTOE"), ("sinceTimePeriod", "2021")]
    params += [("nrg_bal", b) for b in EU_BAL]
    r = session.get(EUROSTAT, params=params, timeout=180)
    r.raise_for_status()
    d = r.json()
    dims, size = d["id"], d["size"]
    cat = {k: d["dimension"][k]["category"]["index"] for k in dims}
    inv = {k: {i: c for c, i in v.items()} for k, v in cat.items()}
    out: dict[str, dict] = {}
    for pos_s, v in d["value"].items():
        pos = int(pos_s)
        coord = {}
        for k, s in zip(reversed(dims), reversed(size)):
            coord[k] = inv[k][pos % s]
            pos //= s
        out.setdefault(coord["geo"], {}).setdefault(coord["time"], {})
        key = EU_BAL[coord["nrg_bal"]]
        out[coord["geo"]][coord["time"]][key] = out[coord["geo"]][coord["time"]].get(key, 0) + v
    res = {}
    for geo, years in out.items():
        y = max(years)
        kbd = {k: round(v * 1000 * TOE_TO_BBL / 365 / 1000, 1) for k, v in years[y].items() if v and v > 0}
        if kbd:
            res[geo] = {"year": int(y), "kbd": kbd, "source": "Eurostat energy balances (nrg_bal_c)",
                        "notes": "Converted from tonnes of oil equivalent at about 7.33 barrels per tonne. "
                                 "Includes international flights and shipping bunkers sold in the country."}
    return {"updated": d.get("updated"), "geos": res}


def _fetch_oil_use(session) -> dict:
    out = {}
    try:
        out["USA"] = _fetch_oil_us(session)
    except Exception as e:  # noqa: BLE001
        out["us_error"] = str(e)[:200]
    try:
        out["eu"] = _fetch_oil_eu(session)
    except Exception as e:  # noqa: BLE001
        out["eu_error"] = str(e)[:200]
    if "USA" not in out and "eu" not in out:
        raise RuntimeError(f"oil use: {out}")
    return out


def oil_use_for(raw_oil: dict | None, iso2: str | None, iso3: str) -> dict | None:
    """Sector shares for one country, plus the EU-27 average as a reference for European countries."""
    if not raw_oil:
        return None
    if iso3 == "USA" and raw_oil.get("USA"):
        rec = raw_oil["USA"]
    else:
        geos = (raw_oil.get("eu") or {}).get("geos", {})
        code = next((g for g in geos if EU_GEO_FIX.get(g, g) == iso2), None)
        if not code:
            return None
        rec = geos[code]
    total = sum(rec["kbd"].values())
    cats = [{"key": k, "label": OIL_CATS[k][0], "note": OIL_CATS[k][1], "kbd": v, "share": round(100 * v / total, 1)}
            for k, v in sorted(rec["kbd"].items(), key=lambda kv: -kv[1])]
    out = {"year": rec["year"], "total_kbd": round(total), "categories": cats, "source": rec["source"], "notes": rec["notes"]}
    eu = (raw_oil.get("eu") or {}).get("geos", {}).get("EU27_2020")
    if eu and iso3 != "USA":
        et = sum(eu["kbd"].values())
        out["eu27_shares"] = {k: round(100 * v / et, 1) for k, v in eu["kbd"].items()}
    return out


def fetch_energy(session) -> dict:
    out = {}
    errors = {}
    for key, fn in (("prices", _fetch_prices), ("ember", _fetch_ember), ("owid", _fetch_owid), ("gem", _fetch_gem),
                    ("oil_use", _fetch_oil_use)):
        try:
            out[key] = fn(session)
        except Exception as e:  # noqa: BLE001 - one broken source shouldn't hide the others
            errors[key] = str(e)[:200]
    if not out:
        raise RuntimeError(f"all energy sources failed: {errors}")
    out["errors"] = errors
    return out


# --------------------------------------------------------------------------- #
# Prices: shared with the Central banks tab
# --------------------------------------------------------------------------- #
def _shift(period: str, months: int) -> str:
    y, m = map(int, period.split("-"))
    t = y * 12 + (m - 1) - months
    return f"{t // 12:04d}-{t % 12 + 1:02d}"


def _at(points, period):
    best = None
    for p, v in points:
        if p <= period:
            best = v
    return best


def eia_change_12m(eia_points: list, last_actual: str | None) -> tuple[float | None, str | None]:
    """EIA's own projected % change over the next 12 months, measured inside the EIA series
    (so a stale EIA level never gets mixed with a newer World Bank level)."""
    if not eia_points or not last_actual:
        return None, None
    base_p = max((p for p, _ in eia_points if p <= last_actual), default=None)
    if not base_p:
        return None, None
    base = _at(eia_points, base_p)
    ahead = _at(eia_points, _shift(base_p, -12))
    if not base or not ahead:
        return None, None
    return round((ahead / base - 1) * 100, 1), _shift(base_p, -12)


def summarize_prices(prices: dict, eia: dict | None) -> list[dict]:
    out = []
    for key, s in prices["series"].items():
        pts = s["points"]
        if not pts:
            continue
        p, v = pts[-1]
        v1 = _at(pts, _shift(p, 1))
        v12 = _at(pts, _shift(p, 12))
        rec = {"key": key, **{k: s[k] for k in ("label", "unit", "group")}, "period": p, "value": v,
               "change_1m": round((v / v1 - 1) * 100, 1) if v1 else None,
               "change_12m": round((v / v12 - 1) * 100, 1) if v12 else None,
               "history": pts[-61:]}
        eia_key = {"brent": "brent", "gas_us": "gas_us"}.get(key)
        if eia and eia_key and eia.get(eia_key):
            chg, until = eia_change_12m(eia[eia_key], p)
            if chg is not None:
                rec["eia_projection_12m"] = chg
                rec["eia_projection_until"] = until
                rec["eia_projected_value"] = round(v * (1 + chg / 100), 2)
        out.append(rec)
    return out


def brent_for_macro(prices: dict | None, macro_energy: dict | None) -> dict | None:
    """Energy block for monetary.py: World Bank Brent history (actual prices) plus EIA's projected change."""
    if not prices or "brent" not in prices.get("series", {}):
        return macro_energy
    pts = prices["series"]["brent"]["points"]
    last = pts[-1][0]
    eia = (macro_energy or {}).get("brent", [])
    chg, _ = eia_change_12m(eia, last)
    merged = dict(macro_energy or {})
    # EIA's projected path, rescaled so it starts from the latest World Bank price.
    base = _at(eia, last)
    proj = [[p, round(v * pts[-1][1] / base, 2)] for p, v in eia if p > last] if base else []
    merged["brent"] = pts + proj
    merged["last_actual"] = last
    merged["eia_change_12m"] = chg
    merged["brent_source"] = "World Bank Pink Sheet"
    return merged


# --------------------------------------------------------------------------- #
# Build per-country view
# --------------------------------------------------------------------------- #
def _owid_at(ow: dict, year: str, field: str, back: int = 2):
    """OWID value for `year`, or up to `back` years earlier (OWID can lag Ember by a year)."""
    for k in range(back + 1):
        v = (ow.get(str(int(year) - k)) or {}).get(field)
        if v is not None:
            return v
    return None


def _split_oil(mix: list[dict], ow: dict, y: str, y10: str) -> list[dict]:
    """Ember has no separate oil category: oil-fired power is inside "Other fossil" (with waste, peat, etc.).
    Use Our World in Data's oil-fired electricity to show Oil on its own; capacity cannot be split."""
    of = next((m for m in mix if m["source"] == "Other fossil"), None)
    if not of:
        return mix
    oil_share = _owid_at(ow, y, "oil_share_elec")
    oil_twh = _owid_at(ow, y, "oil_electricity")
    oil_share_10 = _owid_at(ow, y10, "oil_share_elec", back=0)
    if oil_share is None:
        of["note"] = "includes oil"
        return mix
    o_sh = min(oil_share, of["share"])
    o_tw = min(oil_twh if oil_twh is not None else of["twh"], of["twh"])
    oil = {"source": "Oil", "twh": round(o_tw, 3), "share": round(o_sh, 3), "gw": None, "gw_5y": None, "gw_added_5y": None,
           "share_10y": min(oil_share_10, of["share_10y"]) if oil_share_10 is not None and of["share_10y"] is not None else None,
           "note": "oil-fired plants (diesel, fuel oil); capacity not reported separately"}
    rest = dict(of)
    rest["twh"] = round(max(0.0, of["twh"] - o_tw), 3)
    rest["share"] = round(max(0.0, of["share"] - o_sh), 3)
    if rest["share_10y"] is not None and oil["share_10y"] is not None:
        rest["share_10y"] = round(max(0.0, rest["share_10y"] - oil["share_10y"]), 3)
    rest["note"] = "waste, peat, gases from industry; capacity shown here includes oil plants"
    if rest["share"] < 0.05 and rest["twh"] < 0.05:
        # "Other fossil" is all oil here: one Oil row that also carries the capacity figure.
        oil.update({"gw": of["gw"], "gw_5y": of["gw_5y"], "gw_added_5y": of["gw_added_5y"],
                    "note": "oil-fired plants (diesel, fuel oil)"})
        rest = None
    out = []
    for m in mix:
        if m["source"] == "Other fossil":
            out += [oil] + ([rest] if rest else [])
        else:
            out.append(m)
    return out


def _latest_year(d: dict, need: str) -> str | None:
    ys = [y for y, v in d.items() if need in v]
    return max(ys) if ys else None


def build_energy(raw: dict, countries: list[dict], eia: dict | None = None) -> dict:
    ember, owid, gem = raw.get("ember") or {}, raw.get("owid") or {}, raw.get("gem") or {}
    by_name = {c["name"].lower(): c["iso3"] for c in countries}
    gem_iso = {}
    for name, d in (gem.get("countries") or {}).items():
        iso = GEM_ALIASES.get(name) or by_name.get(name.lower())
        if iso:
            gem_iso[iso] = d
    details, summary = {}, []
    for c in countries:
        iso = c["iso3"]
        em, ow, gm = ember.get(iso), owid.get(iso), gem_iso.get(iso)
        if not em and not ow:
            continue
        rec = {"iso3": iso, "name": c["name"], "flag": c.get("flag"), "region": c.get("region"),
               "gdp_rank": c["economy"].get("gdp_rank"), "population": c["economy"].get("population")}
        # ---- electricity (Ember)
        if em:
            y = _latest_year(em, "Total generation")
            yr = em[y]
            y10 = str(int(y) - 10)
            y5 = str(int(y) - 5)
            mix = [{"source": s, "twh": yr.get(s, {}).get("twh", 0) or 0, "share": yr.get(s, {}).get("share", 0) or 0,
                    "gw": yr.get(s, {}).get("gw"),
                    "share_10y": (em.get(y10, {}).get(s) or {}).get("share"),
                    "gw_5y": (em.get(y5, {}).get(s) or {}).get("gw")} for s in SOURCES]
            for m in mix:
                m["gw_added_5y"] = round(m["gw"] - m["gw_5y"], 2) if m["gw"] is not None and m["gw_5y"] is not None else None
            mix = _split_oil(mix, ow or {}, y, y10)
            tot = yr.get("Total generation", {})
            rec["electricity"] = {
                "year": int(y), "generation_twh": tot.get("twh"), "demand_twh": (yr.get("Demand") or {}).get("twh"),
                "net_imports_twh": (yr.get("Net imports") or {}).get("twh"),
                "intensity": tot.get("intensity"), "emissions_mt": tot.get("mtco2"),
                "intensity_10y": (em.get(y10, {}).get("Total generation") or {}).get("intensity"),
                "clean_share": (yr.get("Clean") or {}).get("share"), "fossil_share": (yr.get("Fossil") or {}).get("share"),
                "wind_solar_share": (yr.get("Wind and solar") or {}).get("share"),
                "clean_share_10y": (em.get(y10, {}).get("Clean") or {}).get("share"),
                "capacity_gw": round(sum(m["gw"] or 0 for m in mix), 2) or None,
                "mix": mix,
                "trend": [[int(yy), {s: (em[yy].get(s) or {}).get("share") for s in SOURCES}] for yy in sorted(em)],
            }
        # ---- primary energy (OWID)
        if ow:
            y = _latest_year(ow, "primary_energy_consumption")
            if y:
                o = ow[y]
                def selfsuff(f, *, ow=ow):
                    # latest year with both production and consumption
                    yy = max((k for k, v in ow.items() if f"{f}_production" in v and f"{f}_consumption" in v), default=None)
                    if not yy or not ow[yy][f"{f}_consumption"]:
                        return None
                    return {"year": int(yy), "production_twh": ow[yy][f"{f}_production"], "consumption_twh": ow[yy][f"{f}_consumption"],
                            "ratio": round(100 * ow[yy][f"{f}_production"] / ow[yy][f"{f}_consumption"], 1)}
                rec["primary"] = {
                    "year": int(y), "consumption_twh": o.get("primary_energy_consumption"),
                    "per_capita_kwh": o.get("energy_per_capita"),
                    "shares": {k: o.get(f"{k}_share_energy") for k in
                               ("oil", "gas", "coal", "nuclear", "hydro", "wind", "solar", "biofuel", "other_renewables")},
                    "fossil_share": o.get("fossil_share_energy"), "low_carbon_share": o.get("low_carbon_share_energy"),
                    "self_sufficiency": {f: selfsuff(f) for f in ("oil", "gas", "coal")},
                }
        # ---- pipeline (GEM)
        if gm:
            techs = gem.get("technologies") or []
            pipe = {st: {t: round(gm.get(st, {}).get(t, 0) / 1000, 3) for t in techs} for st in GEM_STATUSES.values()}
            constr = sum(pipe["construction"].values())
            operating = sum(pipe["operating"].values())
            fossil_c = pipe["construction"].get("Coal", 0) + pipe["construction"].get("Oil and gas", 0)
            rec["pipeline"] = {
                "compiled": gem.get("compiled"), "gw": pipe, "technologies": techs,
                "construction_gw": round(constr, 2), "pre_construction_gw": round(sum(pipe["pre_construction"].values()), 2),
                "announced_gw": round(sum(pipe["announced"].values()), 2), "operating_gw": round(operating, 2),
                "construction_vs_operating_pct": round(100 * constr / operating, 1) if operating else None,
                "construction_fossil_share": round(100 * fossil_c / constr, 1) if constr else None,
                "top_construction": max(pipe["construction"].items(), key=lambda kv: kv[1])[0] if constr else None,
            }
        ou = oil_use_for(raw.get("oil_use"), c.get("iso2"), iso)
        if ou:
            rec["oil_use"] = ou
        details[iso] = rec
        el, pr, pp = rec.get("electricity") or {}, rec.get("primary") or {}, rec.get("pipeline") or {}
        top_src = max(el.get("mix", []), key=lambda m: m["share"], default=None)
        summary.append({
            "iso3": iso, "name": c["name"], "flag": c.get("flag"), "region": c.get("region"), "gdp_rank": rec["gdp_rank"],
            "el_year": el.get("year"), "generation_twh": el.get("generation_twh"),
            "top_source": top_src["source"] if top_src and top_src["share"] else None,
            "top_source_share": top_src["share"] if top_src else None,
            "clean_share": el.get("clean_share"), "wind_solar_share": el.get("wind_solar_share"),
            "coal_share": next((m["share"] for m in el.get("mix", []) if m["source"] == "Coal"), None),
            "intensity": el.get("intensity"),
            "fossil_share_energy": pr.get("fossil_share"),
            "oil_self": ((pr.get("self_sufficiency") or {}).get("oil") or {}).get("ratio"),
            "gas_self": ((pr.get("self_sufficiency") or {}).get("gas") or {}).get("ratio"),
            "construction_gw": pp.get("construction_gw"), "top_construction": pp.get("top_construction"),
            "construction_fossil_share": pp.get("construction_fossil_share"),
        })
    summary.sort(key=lambda r: r["gdp_rank"] or 999)
    prices = summarize_prices(raw["prices"], eia) if raw.get("prices") else []
    return {"prices": prices, "prices_updated": (raw.get("prices") or {}).get("updated"),
            "gem_compiled": gem.get("compiled"), "gas_tech": gem.get("gas_tech"), "countries": summary, "details": details,
            "errors": raw.get("errors") or {}}
