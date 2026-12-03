"""Key materials: who produces the world's critical minerals and rare farm products, and where a
single (often small) country controls a large share of world supply.

Sources (free, no API key):
  Our World in Data indicator API, minerals dataset (USGS Mineral Commodity Summaries and the
      British Geological Survey World Mineral Statistics), mine / refinery production by country
  FAOSTAT bulk download, Production_Crops_Livestock (FAO), production in tonnes by country
Covers every country, not just the largest economies.
"""
from __future__ import annotations

import csv
import io
import tempfile
import time
import zipfile

OWID_IND = "https://api.ourworldindata.org/v1/indicators/{id}.{kind}.json"
EXPLORER = "https://ourworldindata.org/explorers/minerals"
FAO_QCL = "https://bulks-faostat.fao.org/production/Production_Crops_Livestock_E_All_Data_(Normalized).zip"

# OWID column -> (label, stage, what it is used for)
MINERALS = {
    "production_lithium_mine_tonnes": ("Lithium", "mine", "Batteries for electric cars and phones"),
    "production_cobalt_mine_tonnes": ("Cobalt", "mine", "Battery cathodes, jet-engine alloys"),
    "production_cobalt_refinery_tonnes": ("Cobalt (refined)", "refinery", "Battery-grade cobalt chemicals"),
    "production_graphite_mine_tonnes": ("Graphite", "mine", "Battery anodes, steelmaking"),
    "production_nickel_mine_tonnes": ("Nickel", "mine", "Stainless steel, batteries"),
    "production_rare_earths_mine_tonnes": ("Rare earths", "mine", "Magnets in electric motors, wind turbines, missiles"),
    "production_gallium_refinery_tonnes": ("Gallium", "refinery", "Chips, LEDs, radar"),
    "production_germanium_refinery_tonnes": ("Germanium", "refinery", "Fibre optics, infrared optics, chips"),
    "production_niobium_mine_tonnes": ("Niobium", "mine", "High-strength steel for pipelines and cars"),
    "production_tantalum_mine_tonnes": ("Tantalum", "mine", "Capacitors in electronics"),
    "production_tungsten_mine_tonnes": ("Tungsten", "mine", "Cutting tools, armour, electronics"),
    "production_antimony_mine_tonnes": ("Antimony", "mine", "Flame retardants, ammunition, batteries"),
    "production_platinum_group_metals_mine__platinum_tonnes": ("Platinum", "mine", "Catalytic converters, hydrogen electrolysers"),
    "production_platinum_group_metals_mine__palladium_tonnes": ("Palladium", "mine", "Catalytic converters, electronics"),
    "production_vanadium_mine_tonnes": ("Vanadium", "mine", "Steel alloys, flow batteries"),
    "production_manganese_mine_tonnes": ("Manganese", "mine", "Steel, batteries"),
    "production_copper_mine_tonnes": ("Copper", "mine", "Electric wiring, motors, grids"),
    "production_copper_refinery_tonnes": ("Copper (refined)", "refinery", "Refined cathodes for wire and cable"),
    "production_tin_mine_tonnes": ("Tin", "mine", "Solder in electronics"),
    "production_bauxite_mine_tonnes": ("Bauxite", "mine", "Ore for aluminium"),
    "production_aluminum_smelter_tonnes": ("Aluminium", "smelter", "Cars, planes, packaging, power lines"),
    "production_iron_ore_mine__iron_content_tonnes": ("Iron ore", "mine", "Steel"),
    "production_molybdenum_mine_tonnes": ("Molybdenum", "mine", "Stainless and tool steels"),
    "production_chromium_mine_tonnes": ("Chromium", "mine", "Stainless steel"),
    "production_magnesium_metal_smelter_tonnes": ("Magnesium", "smelter", "Light alloys for cars and planes"),
    "production_silicon_processing_tonnes": ("Silicon", "processing", "Solar panels, chips, aluminium alloys"),
    "production_titanium_mine__ilmenite_tonnes": ("Titanium (ilmenite)", "mine", "White pigment, aerospace metal"),
    "production_zirconium_and_hafnium_mine_tonnes": ("Zirconium", "mine", "Nuclear fuel cladding, ceramics"),
    "production_beryllium_mine_tonnes": ("Beryllium", "mine", "Aerospace, satellites, X-ray windows"),
    "production_helium_mine_tonnes": ("Helium", "mine", "MRI scanners, chipmaking, rockets"),
    "production_iodine_mine_tonnes": ("Iodine", "mine", "Medicine, disinfectants, LCD screens"),
    "production_boron_mine_tonnes": ("Boron", "mine", "Glass fibre, magnets, fertiliser"),
    "production_fluorspar_mine_tonnes": ("Fluorspar", "mine", "Refrigerants, chip etching, steel"),
    "production_uranium_mine_tonnes": ("Uranium", "mine", "Nuclear power"),
    "production_phosphate_rock_mine_tonnes": ("Phosphate rock", "mine", "Fertiliser"),
    "production_potash_mine_tonnes": ("Potash", "mine", "Fertiliser"),
    "production_gold_mine_tonnes": ("Gold", "mine", "Reserves, jewellery, electronics"),
    "production_silver_mine_tonnes": ("Silver", "mine", "Solar panels, electronics, jewellery"),
}
# FAOSTAT item name (lower-case prefix) -> (label, note)
CROPS = {
    "vanilla": ("Vanilla", "Hand-pollinated orchid pods"),
    "cocoa beans": ("Cocoa", "Chocolate"),
    "coffee, green": ("Coffee", "Green (unroasted) beans"),
    "tea leaves": ("Tea", ""),
    "palm oil": ("Palm oil", "In food, soap and biofuel"),
    "natural rubber": ("Natural rubber", "Tyres, gloves"),
    "soya beans": ("Soybeans", "Animal feed, cooking oil"),
    "quinoa": ("Quinoa", "Andean grain"),
    "avocados": ("Avocados", ""),
    "nutmeg, mace, cardamoms": ("Nutmeg & cardamom", ""),
    "cloves": ("Cloves", ""),
    "cinnamon and cinnamon-tree flowers": ("Cinnamon", ""),
    "pepper (piper spp.)": ("Black pepper", ""),
    "hazelnuts": ("Hazelnuts", "Spreads and confectionery"),
    "pistachios": ("Pistachios", ""),
    "almonds": ("Almonds", ""),
    "cashew nuts": ("Cashews", ""),
    "olive oil": ("Olive oil", ""),
    "jute": ("Jute", "Natural fibre for sacks"),
    "kiwi fruit": ("Kiwi fruit", ""),
    "dates": ("Dates", ""),
    "sugar cane": ("Sugar cane", "Sugar, ethanol"),
    "maize (corn)": ("Maize", "Food, feed, ethanol"),
    "wheat": ("Wheat", ""),
    "rice": ("Rice", "Paddy"),
}


SHORT = {"CHN": "China", "COD": "DR Congo", "CIV": "Côte d'Ivoire", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}


def _get(session, url, kind="json", tries=4, timeout=180, stream=False):
    last = None
    for a in range(tries):
        try:
            r = session.get(url, timeout=timeout, stream=stream)
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r if stream else (r.json() if kind == "json" else r.text)
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(4 * (a + 1))
    raise RuntimeError(f"{url}: {str(last)[:200]}")


def _mineral_ids(session):
    """The explorer page maps each minerals column to its indicator id (ids change with each OWID release)."""
    import re
    html = _get(session, EXPLORER, kind="text")
    pairs = re.findall(r'"id":\s*(\d+),\s*"catalogPath":\s*"grapher/minerals/[0-9-]+/minerals/minerals#(production_[a-z_]+_tonnes)"', html)
    out = {}
    for i, col in pairs:
        out.setdefault(col, int(i))
    return out


def _minerals(session):
    ids = _mineral_ids(session)
    out = {}
    for col in MINERALS:
        if col not in ids:
            continue
        data = _get(session, OWID_IND.format(id=ids[col], kind="data"))
        meta = _get(session, OWID_IND.format(id=ids[col], kind="metadata"))
        ent = {e["id"]: (e.get("code"), e["name"]) for e in meta["dimensions"]["entities"]["values"]}
        series = {}
        for v, y, e in zip(data["values"], data["years"], data["entities"]):
            code, name = ent.get(e, (None, str(e)))
            key = "WORLD" if name == "World" else code
            if key and v is not None:
                series.setdefault(key, {})[str(y)] = v
        out[col] = series
        time.sleep(0.3)
    if not out:
        raise RuntimeError("OWID minerals: no indicators found")
    return out


def _crops(session, iso_by_m49):
    r = _get(session, FAO_QCL, stream=True)
    tmp = tempfile.NamedTemporaryFile(suffix=".zip")  # noqa: SIM115 - read lazily below; removed when the function returns
    for chunk in r.iter_content(1 << 20):
        tmp.write(chunk)
    tmp.flush()
    z = zipfile.ZipFile(tmp.name)
    name = next(n for n in z.namelist() if n.endswith(".csv") and "Flag" not in n and "Area" not in n.split("/")[-1][:4])
    out = {}
    with z.open(name) as f:
        rd = csv.DictReader(io.TextIOWrapper(f, encoding="latin-1"))
        for row in rd:
            if row.get("Element") != "Production" or row.get("Unit") != "t":
                continue
            item = (row.get("Item") or "").lower()
            key = next((k for k in CROPS if item.startswith(k)), None)
            if not key or not row.get("Value"):
                continue
            area = row.get("Area", "")
            m49 = (row.get("Area Code (M49)") or "").strip("'")
            iso = "WORLD" if area == "World" else iso_by_m49.get(m49.lstrip("0"))
            if not iso:
                continue
            y = row.get("Year")
            out.setdefault(key, {}).setdefault(iso, {})[y] = float(row["Value"])
    tmp.close()
    if not out:
        raise RuntimeError("FAOSTAT production: no items matched")
    return out


def fetch_materials(session, countries: list[dict]) -> dict:
    iso_by_m49 = {str(c.get("iso_num") or "").lstrip("0"): c["iso3"] for c in countries if c.get("iso_num")}
    out, errors = {}, {}
    for key, fn in (("minerals", lambda: _minerals(session)), ("crops", lambda: _crops(session, iso_by_m49))):
        try:
            out[key] = fn()
        except Exception as e:  # noqa: BLE001
            errors[key] = str(e)[:200]
    if not out:
        raise RuntimeError(f"materials: no data ({errors})")
    out["errors"] = errors
    return out


# --------------------------------------------------------------------------- #
def _commodity(series: dict, label: str, note: str, kind: str, by_iso: dict):
    if not series:
        return None
    years = sorted({y for s in series.values() for y in s})
    # latest year with a world figure, else latest year with at least 5 producers
    year = next((y for y in reversed(years) if "WORLD" in series and y in series["WORLD"]), None)
    prod = {k: v[year] for k, v in series.items() if k != "WORLD" and year and year in v and v[year] > 0} if year else {}
    if not year or len(prod) < 2:
        year = next((y for y in reversed(years) if sum(1 for k, v in series.items() if k != "WORLD" and y in v) >= 5), None)
        if not year:
            return None
        prod = {k: v[year] for k, v in series.items() if k != "WORLD" and year in v and v[year] > 0}
    world = series.get("WORLD", {}).get(year) or sum(prod.values())
    if not world:
        return None
    ranked = sorted(prod.items(), key=lambda kv: -kv[1])
    top = [{"iso3": k, "name": SHORT.get(k) or (by_iso.get(k) or {}).get("name", k), "flag": (by_iso.get(k) or {}).get("flag"),
            "tonnes": round(v), "share": round(100 * v / world, 1)} for k, v in ranked[:6]]
    hhi = round(sum((100 * v / world) ** 2 for v in prod.values()))
    return {"label": label, "note": note, "kind": kind, "year": int(year), "world_tonnes": round(world),
            "producers": len(prod), "top": top, "top_share": top[0]["share"], "top3_share": round(sum(t["share"] for t in top[:3]), 1),
            "hhi": hhi, "shares": {k: round(100 * v / world, 2) for k, v in ranked if 100 * v / world >= 0.5}}


def build_materials(raw: dict | None, countries: list[dict]) -> dict:
    raw = raw or {}
    by_iso = {c["iso3"]: c for c in countries}
    items = []
    for col, (label, stage, use) in MINERALS.items():
        c = _commodity((raw.get("minerals") or {}).get(col), label, use, "mineral", by_iso)
        if c:
            c["id"], c["stage"] = col, stage
            items.append(c)
    for key, (label, note) in CROPS.items():
        c = _commodity((raw.get("crops") or {}).get(key), label, note, "crop", by_iso)
        if c:
            c["id"], c["stage"] = key, "farm"
            items.append(c)
    # "Small country, big share": producers with >= 15% of world supply, ranked by how small their economy is
    small = []
    for it in items:
        for t in it["top"][:3]:
            c = by_iso.get(t["iso3"]) or {}
            gdp_share = (c.get("economy") or {}).get("world_gdp_share")
            if t["share"] >= 15 and gdp_share is not None and gdp_share < 1:
                small.append({"iso3": t["iso3"], "name": t["name"], "flag": t["flag"], "item": it["label"], "kind": it["kind"],
                              "share": t["share"], "gdp_share": gdp_share, "leverage": round(t["share"] / max(gdp_share, 0.001), 0)})
    small.sort(key=lambda x: -x["leverage"])
    # per country: where it ranks in the top 5
    by_country = {}
    for it in items:
        for rank, t in enumerate(it["top"][:5], 1):
            by_country.setdefault(t["iso3"], []).append({"item": it["label"], "kind": it["kind"], "rank": rank, "share": t["share"], "year": it["year"]})
    return {"items": items, "small_giants": small[:40], "by_country": by_country, "errors": raw.get("errors", {})}
