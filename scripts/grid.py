"""Energy transition & the grid: how each of the 25 largest economies' power system is built and
governed, how reliable it is, how fast it is cleaning up, and where the business opportunities are.

Sources:
  site/data/power.json + power/<ISO3>.json (Energy tab, read-only): generation mix, clean share,
      carbon intensity, power plants under construction (Ember, OWID, Global Energy Monitor)
  World Bank API: transmission & distribution losses, share of firms suffering outages
      (Enterprise Surveys), access to electricity, electricity use per person
  scripts/grid_rules.json (hand-maintained): market structure, system operator, regulator,
      ownership, openness to private builders, permitting, recent events
The warning lights and business opportunities are transparent rules, not forecasts.
"""
from __future__ import annotations

import datetime as dt
import json
import time
from pathlib import Path

RULES = Path(__file__).resolve().parent / "grid_rules.json"
WB = "https://api.worldbank.org/v2/country/{iso}/indicator/{ind}"
WB_IND = {"losses": "EG.ELC.LOSS.ZS", "firms_outages": "IC.ELC.OUTG.ZS", "access": "EG.ELC.ACCS.ZS",
          "use_pc": "EG.USE.ELEC.KH.PC"}


def fetch_grid(session, top: list[str]) -> dict:
    out = {}
    for key, ind in WB_IND.items():
        last = None
        for a in range(4):
            try:
                time.sleep(2.5)
                r = session.get(WB.format(iso=";".join(top), ind=ind), params={"format": "json", "mrnev": 1, "per_page": 100}, timeout=90)
                r.raise_for_status()
                d = json.loads(r.content.decode("utf-8-sig"))
                for x in (d[1] if isinstance(d, list) and len(d) > 1 and d[1] else []):
                    if x.get("value") is not None:
                        out.setdefault(x["countryiso3code"], {})[key] = {"value": round(x["value"], 2), "year": int(x["date"])}
                break
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(4 * (a + 1))
        else:
            print(f"    grid: World Bank {ind} unavailable ({last})", flush=True)
    if not out:
        raise RuntimeError("grid: World Bank returned nothing")
    return {"wb": out}


def _light(key, label, value, unit, status, why):
    return {"key": key, "label": label, "value": value, "unit": unit, "status": status, "why": why}


def _band(v, watch, concern, higher_is_worse=True):
    if v is None:
        return "na"
    if higher_is_worse:
        return "concern" if v >= concern else "watch" if v >= watch else "ok"
    return "concern" if v <= concern else "watch" if v <= watch else "ok"


def build_grid(raw: dict | None, countries: list[dict], out_dir: Path, top: list[str]) -> dict:
    rules = {k: v for k, v in json.loads(RULES.read_text()).items() if not k.startswith("_")}
    by_iso = {c["iso3"]: c for c in countries}
    pw_path = out_dir / "power.json"
    pw = {c["iso3"]: c for c in (json.loads(pw_path.read_text()).get("countries", []) if pw_path.exists() else [])}
    wb = (raw or {}).get("wb", {})
    out = []
    for iso in top:
        c, p, w, r = by_iso.get(iso, {}), pw.get(iso, {}), wb.get(iso, {}), rules.get(iso, {})
        detail_path = out_dir / "power" / f"{iso}.json"
        det = json.loads(detail_path.read_text()) if detail_path.exists() else {}
        el = det.get("electricity") or {}
        pipe = (det.get("pipeline") or {}).get("gw") or {}
        building = pipe.get("construction") or {}
        L = lambda k: (w.get(k) or {}).get("value")  # noqa: E731
        losses, outages = L("losses"), L("firms_outages")
        clean, ws, coal = p.get("clean_share"), p.get("wind_solar_share"), p.get("coal_share")
        lights = [
            _light("losses", "Power lost in the grid", losses, "% of output", _band(losses, 10, 15),
                   "Transmission and distribution losses, including theft. Efficient grids lose 5–8%."),
            _light("outages", "Firms hit by outages", outages, "% of firms", _band(outages, 40, 60),
                   "World Bank Enterprise Surveys: share of firms that had at least one power outage in the past year "
                   "(surveys are years apart; see the year)."),
            _light("clean", "Clean electricity", clean, "% of generation", _band(clean, 40, 20, higher_is_worse=False),
                   "Renewables plus nuclear. Higher means less exposure to fuel prices and carbon costs."),
            _light("coal", "Coal in the mix", coal, "% of generation", _band(coal, 20, 40),
                   "Coal is the most carbon-intensive source and the main target of phase-out plans."),
            _light("pipeline", "Fossil share of plants being built", p.get("construction_fossil_share"), "% of GW under construction",
                   _band(p.get("construction_fossil_share"), 30, 60), "What is being built now decides the mix of the 2030s."),
        ]
        opp = []
        if losses is not None and losses >= 10:
            opp.append("Grid modernisation: smart meters, line upgrades and loss reduction (losses are high)")
        if outages is not None and outages >= 40:
            opp.append("Back-up power, batteries and rooftop solar for businesses (outages are frequent)")
        if ws is not None and ws >= 20:
            opp.append("Storage, flexible demand and interconnectors to absorb variable wind and solar")
        if coal is not None and coal >= 30:
            opp.append("Replacing coal: renewables, gas and grid connections for retiring plants")
        if clean is not None and clean < 40 and r.get("private_access") in ("open", "limited"):
            opp.append("Corporate power-purchase agreements for renewables (clean share is still low)")
        if p.get("construction_gw") and p["construction_gw"] >= 10:
            opp.append(f"Construction and equipment supply: {p['construction_gw']:.0f} GW of plants under construction")
        if r.get("opportunity"):
            opp.append(r["opportunity"])
        counts = {s: sum(1 for l in lights if l["status"] == s) for s in ("ok", "watch", "concern", "na")}
        out.append({
            "iso3": iso, "name": {"CHN": "China", "KOR": "South Korea", "RUS": "Russia", "TUR": "Türkiye"}.get(iso, c.get("name", iso)),
            "flag": c.get("flag"), "gdp_rank": (c.get("economy") or {}).get("gdp_rank"),
            "generation_twh": p.get("generation_twh"), "el_year": p.get("el_year"), "clean_share": clean, "wind_solar_share": ws,
            "coal_share": coal, "intensity": p.get("intensity"), "top_source": p.get("top_source"),
            "construction_gw": p.get("construction_gw"), "top_construction": p.get("top_construction"),
            "building": {k: v for k, v in building.items() if v}, "net_imports_twh": el.get("net_imports_twh"),
            "losses": w.get("losses"), "firms_outages": w.get("firms_outages"), "access": w.get("access"), "use_pc": w.get("use_pc"),
            "rules": r, "lights": lights, "light_counts": counts, "opportunities": opp,
        })
    return {"countries": out, "checked": json.loads(RULES.read_text()).get("_checked")}
