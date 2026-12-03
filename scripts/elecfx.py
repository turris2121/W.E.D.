"""Elections and currencies: does a swing to the other side of politics move the currency, and more so after a
long streak of one side? When does it move: before the vote (anticipation) or as a jump on the result?

Sources (free, no API key):
  Wikidata: who held the office that runs the government (president or prime minister), their party at the
      time and the party's political alignment / ideology; national election dates
  ParlGov (parlgov.org, CC-BY-SA): expert left-right scores of prime ministers' parties, used to check the
      Wikidata coding for 37 European/OECD democracies
  BIS: monthly nominal effective exchange rates (broad), monthly US-dollar rates, consumer prices
  ECB euro reference rates (daily since 1999) and FRED broad dollar index: the jump in the days after the vote
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import math
import time
import zipfile
from pathlib import Path

import numpy as np

# Country → (BIS area, office QIDs that run the government). Turkey: prime minister until July 2018, then president.
COUNTRIES = {
    "USA": ("US", ["Q11696"]), "MEX": ("MX", ["Q628004"]), "BRA": ("BR", ["Q5176750"]), "ARG": ("AR", ["Q12969145"]),
    "CHL": ("CL", ["Q466956"]), "COL": ("CO", ["Q853475"]), "PER": ("PE", ["Q5708511"]), "KOR": ("KR", ["Q6296418"]),
    "IDN": ("ID", ["Q11755916"]), "FRA": ("FR", ["Q191954"]), "ZAF": ("ZA", ["Q273884"]),
    "GBR": ("GB", ["Q14211"]), "DEU": ("DE", ["Q4970706"]), "JPN": ("JP", ["Q274948"]), "CAN": ("CA", ["Q839078"]),
    "AUS": ("AU", ["Q319145"]), "NZL": ("NZ", ["Q1071117"]), "IND": ("IN", ["Q192711"]), "ITA": ("IT", ["Q796897"]),
    "ESP": ("ES", ["Q844587"]), "NLD": ("NL", ["Q3058109"]), "BEL": ("BE", ["Q213107"]), "AUT": ("AT", ["Q1006398"]),
    "PRT": ("PT", ["Q1723031"]), "GRC": ("GR", ["Q4377230"]), "FIN": ("FI", ["Q738695"]), "IRL": ("IE", ["Q191827"]),
    "SWE": ("SE", ["Q687075"]), "NOR": ("NO", ["Q2334076"]), "DNK": ("DK", ["Q795477"]), "POL": ("PL", ["Q3259469"]),
    "CZE": ("CZ", ["Q3409229"]), "HUN": ("HU", ["Q3315094"]), "ROU": ("RO", ["Q15304810"]), "ISR": ("IL", ["Q208487"]),
    "TUR": ("TR", ["Q2430415", "Q1922067"]), "ISL": ("IS", ["Q19190022"]), "THA": ("TH", ["Q12376089"]), "MYS": ("MY", ["Q862559"]),
    "SVK": ("SK", ["Q45369"]), "SVN": ("SI", ["Q45758"]), "HRV": ("HR", ["Q1195270"]), "BGR": ("BG", ["Q4404583"]),
    "LTU": ("LT", ["Q845439"]), "LVA": ("LV", ["Q369500"]), "EST": ("EE", ["Q737115"]), "CHE": ("CH", []),
}
PRESIDENTIAL = {"USA", "MEX", "BRA", "ARG", "CHL", "COL", "PER", "KOR", "IDN", "FRA", "ZAF"}
# Not included: the Philippines (parties are personal vehicles, not organised on a left-right line) and
# Switzerland (collective Federal Council, no single head of government).
TUR_SWITCH = "2018-07-09"
EURO_ENTRY = {"DEU": 1999, "FRA": 1999, "ITA": 1999, "ESP": 1999, "NLD": 1999, "BEL": 1999, "AUT": 1999, "PRT": 1999, "FIN": 1999,
              "IRL": 1999, "GRC": 2001, "SVN": 2007, "SVK": 2009, "EST": 2011, "LVA": 2014, "LTU": 2015, "HRV": 2023, "BGR": 2026}
ECB_CODES = {"USA": None, "JPN": "JPY", "GBR": "GBP", "CHE": "CHF", "SWE": "SEK", "NOR": "NOK", "DNK": "DKK", "POL": "PLN", "CZE": "CZK",
             "HUN": "HUF", "ROU": "RON", "TUR": "TRY", "ISR": "ILS", "MEX": "MXN", "BRA": "BRL", "IND": "INR", "KOR": "KRW", "IDN": "IDR",
             "MYS": "MYR", "THA": "THB", "ZAF": "ZAR", "AUS": "AUD", "NZL": "NZD", "CAN": "CAD", "ISL": "ISK", "BGR": "BGN"}
ALIGN = {"far-left politics": 1, "radical left": 1.5, "left-wing": 2, "centre-left": 3.5, "centrism": 5, "syncretic politics": 5, "big tent": 5,
         "centre-right": 6.5, "right-wing": 8, "national conservatism": 8, "right-libertarianism": 7.5, "right-wing extremism": 9.5, "alt-right": 9.5}
IDEO = {"communism": 1, "Marxism–Leninism": 1, "Stalinism": 1, "Maoism": 1, "socialism": 2, "democratic socialism": 2.5, "left-wing nationalism": 2.5,
        "market socialism": 2.5, "anti-imperialism": 2.5, "social democracy": 3.5, "Third Way": 4, "progressivism": 3.5, "environmentalism": 3,
        "green politics": 3, "social liberalism": 4.5, "liberalism": 5.5, "classical liberalism": 6.5, "economic liberalism": 6.5,
        "conservative liberalism": 6.5, "liberal conservatism": 6.5, "Christian democracy": 6.5, "conservatism": 7, "social conservatism": 7.5,
        "gaullism": 7, "national conservatism": 8, "right-wing populism": 8, "anti-communism": 7.5, "Fujimorism": 7.5, "Islamism": 7.5}
EXCLUDE_WORDS = ("european parliament", "municipal", "local", "gubernatorial", "by-election", "leadership", "senate", "midterm", "regional",
                 "state election", "primar", "referendum", "councillors", "mayoral", "provincial", "recall", "constituent", "party ",
                 "legislative assembly", "assembly election", "state legislative", "off-year", "uncontested", "rajya sabha",
                 "vice-presidential", "vice presidential", "upper house", "seanad", "house of lords")
PARLGOV_EL = "https://www.parlgov.org/data/parlgov-development_csv-utf-8/view_election.csv"
PARLGOV = "https://www.parlgov.org/data/parlgov-development_csv-utf-8/view_cabinet.csv"
BIS = "https://stats.bis.org/api/v2/data/dataflow/BIS/{flow}/1.0/{key}"
ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip"
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv"
START = "1994-01"
OVERRIDES = Path(__file__).resolve().parent / "elecfx_overrides.json"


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


def _q(u):
    return u.rsplit("/", 1)[-1] if u else None


# ----------------------------------------------------------------------------------------------- fetch
IPU_LIST = "https://api.data.ipu.org/v1/elections"
IPU_ONE = "https://api.data.ipu.org/v1/elections/{id}"


def _ipu_val(v):
    return v.get("value") if isinstance(v, dict) else v


def fetch_ipu(session, iso2s: set, prev: dict | None) -> dict:
    """Lower-house election results (seats per party, largest party share, turnout) from IPU Parline, for the
    covered countries since 1994. Results already in the cache are not downloaded again."""
    out = dict(prev or {})
    ids, page = [], 1
    while page <= 20:
        js = json.loads(_get(session, IPU_LIST, {"page[size]": 500, "page[number]": page}, timeout=120))
        for x in js.get("data", []):
            i = x["id"]
            parts = i.split("-")
            if len(parts) >= 3 and parts[0] in iso2s and parts[1].startswith("LC") and parts[-1][1:5] >= "1994":
                ids.append(i)
        if not js.get("links", {}).get("next") or not js.get("data"):
            break
        page += 1
    for i in ids:
        if i in out:
            continue
        try:
            js = json.loads(_get(session, IPU_ONE.format(id=i), tries=2, timeout=60))
            x = js.get("data")
            x = x[0] if isinstance(x, list) else x
            a = (x or {}).get("attributes", {})
            seats = [s.get("total_number_of_seats") for s in (_ipu_val(a.get("seats_per_parties")) or []) if isinstance(s, dict)]
            seats = [s for s in seats if isinstance(s, (int, float)) and s > 0]
            out[i] = {"date": f"{i.split('-E')[-1][:4]}-{i.split('-E')[-1][4:6]}-{i.split('-E')[-1][6:8]}",
                      "largest": _ipu_val(a.get("largest_party_seat_percent")), "turnout": _ipu_val(a.get("turnout")),
                      "seats_total": _ipu_val(a.get("number_of_seats_at_stake")), "seats": sorted(seats, reverse=True)}
            time.sleep(0.2)
        except Exception:  # noqa: BLE001, S112 - one missing record should not stop the rest
            continue
    return out


def fetch_elecfx(session, sparql, countries: list[dict], prev: dict | None = None) -> dict:
    errors = {}
    offices = sorted({o for _, offs in COUNTRIES.values() for o in offs})
    holders = []
    for i in range(0, len(offices), 10):
        q = """SELECT ?o ?h ?hLabel ?start ?end ?party ?ps ?pe WHERE {
          VALUES ?o { %s }
          ?h p:P39 ?st . ?st ps:P39 ?o ; pq:P580 ?start . OPTIONAL { ?st pq:P582 ?end }
          FILTER(?start >= "1975-01-01"^^xsd:dateTime || (BOUND(?end) && ?end >= "1985-01-01"^^xsd:dateTime))
          OPTIONAL { ?h p:P102 ?pst . ?pst ps:P102 ?party . OPTIONAL { ?pst pq:P580 ?ps } OPTIONAL { ?pst pq:P582 ?pe } }
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }""" % " ".join("wd:" + o for o in offices[i:i + 10])  # noqa: UP031 - % keeps the SPARQL braces readable
        holders += [{k: r.get(k) for k in ("o", "h", "hLabel", "start", "end", "party", "ps", "pe")} for r in sparql(q, timeout=120)]
        time.sleep(1)
    missing = sorted({_q(r["h"]) for r in holders if (r.get("hLabel") or "Q").startswith("Q")})
    if missing:  # the label service sometimes returns the bare ID; ask for the English label directly
        q = 'SELECT ?h ?l WHERE { VALUES ?h { %s } ?h rdfs:label ?l . FILTER(LANG(?l) IN ("en", "mul", "es", "pt", "fr", "de")) }' % " ".join("wd:" + x for x in missing)  # noqa: UP031 - % keeps the SPARQL braces readable
        names = {}
        for r in sparql(q, timeout=90):
            names.setdefault(_q(r["h"]), r["l"])
        for r in holders:
            if _q(r["h"]) in names and (r.get("hLabel") or "Q").startswith("Q"):
                r["hLabel"] = names[_q(r["h"])]
    if len(holders) < 300:
        raise RuntimeError(f"elecfx: only {len(holders)} office-holder rows from Wikidata")
    parties = sorted({_q(r["party"]) for r in holders if r.get("party")})
    pinfo = {}
    for i in range(0, len(parties), 120):
        q = """SELECT ?p ?pLabel ?alignLabel ?ideoLabel WHERE { VALUES ?p { %s }
          OPTIONAL { ?p wdt:P1387 ?align } OPTIONAL { ?p wdt:P1142 ?ideo }
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }""" % " ".join("wd:" + x for x in parties[i:i + 120])  # noqa: UP031 - % keeps the SPARQL braces readable
        for r in sparql(q, timeout=120):
            d = pinfo.setdefault(_q(r["p"]), {"label": r.get("pLabel"), "align": [], "ideo": []})
            for k, f in (("alignLabel", "align"), ("ideoLabel", "ideo")):
                if r.get(k) and r[k] not in d[f]:
                    d[f].append(r[k])
        time.sleep(1)
    cq = {c["iso3"]: _q(c.get("wikidata")) for c in countries}
    vals = " ".join("wd:" + cq[i] for i in COUNTRIES if cq.get(i))
    q = """SELECT ?e ?eLabel ?d ?c ?tLabel WHERE { VALUES ?c { %s }
      ?e wdt:P1001 ?c ; wdt:P585 ?d . FILTER(?d >= "1994-01-01T00:00:00Z"^^xsd:dateTime)
      ?e wdt:P31/wdt:P279* wd:Q40231 . OPTIONAL { ?e wdt:P31 ?t }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }""" % vals  # noqa: UP031 - % keeps the SPARQL braces readable
    erows = sparql(q, timeout=180)
    inv = {v: k for k, v in cq.items() if k in COUNTRIES}
    elections = {}
    for r in erows:
        e = elections.setdefault(_q(r["e"]), {"iso3": inv.get(_q(r["c"])), "label": r.get("eLabel"), "date": (r.get("d") or "")[:10], "types": []})
        if r.get("tLabel") and r["tLabel"] not in e["types"]:
            e["types"].append(r["tLabel"])
    # ParlGov: prime ministers' parties with left-right scores (check of the Wikidata coding)
    parlgov, cabinets = [], {}
    try:
        for r in csv.DictReader(io.StringIO(_get(session, PARLGOV, timeout=120))):
            if r.get("prime_minister") == "1" and r.get("left_right"):
                parlgov.append([r["country_name_short"], r["start_date"], float(r["left_right"]), r["party_name_english"]])
            if r.get("cabinet_party") == "1" and r.get("election_date", "") >= "1994-01-01":  # governing coalition's seats
                c = cabinets.setdefault(r["cabinet_id"], {"country": r["country_name_short"], "election": r["election_date"], "start": r["start_date"],
                                                          "caretaker": r.get("caretaker") == "1", "seats": 0, "total": int(r["election_seats_total"] or 0)})
                c["seats"] += int(r["seats"] or 0)
    except RuntimeError as e:
        errors["parlgov"] = str(e)[:200]
    pg_el = set()
    try:
        for r in csv.DictReader(io.StringIO(_get(session, PARLGOV_EL, timeout=120))):
            if r.get("election_type") == "parliament" and r.get("election_date", "") >= "1994-01-01":
                pg_el.add((r["country_name_short"], r["election_date"]))
    except RuntimeError as e:
        errors["parlgov_elections"] = str(e)[:200]
    # BIS monthly: effective rate (N, broad), US-dollar rate, CPI y/y
    areas = sorted({a for a, _ in COUNTRIES.values()} | {"XM"})
    monthly = {"neer": {}, "usd": {}, "cpi": {}}
    for key, flow, k in (("neer", "WS_EER", f"M.N.B.{'+'.join(areas)}"), ("usd", "WS_XRU", f"M.{'+'.join(areas)}..A"),
                         ("cpi", "WS_LONG_CPI", f"M.{'+'.join(areas)}.771")):
        try:
            for r in csv.DictReader(io.StringIO(_get(session, BIS.format(flow=flow, key=k), {"startPeriod": START, "format": "csv"}, timeout=240))):
                if r.get("OBS_VALUE") not in (None, "", "NaN"):
                    monthly[key].setdefault(r["REF_AREA"], {})[r["TIME_PERIOD"]] = float(r["OBS_VALUE"])
        except RuntimeError as e:
            errors["bis_" + key] = str(e)[:200]
        time.sleep(1)
    if not monthly["neer"]:
        raise RuntimeError(f"elecfx: no BIS exchange rates ({errors})")
    # Daily: keep only ±45 days around each election (small cache)
    decisive = select_elections({"elections": elections, "parlgov_elections": sorted(pg_el)})
    edates = sorted({e["date"] for es in decisive.values() for e in es if e["date"] >= "1999-01-01"})
    def around(dates):
        out = set()
        for x in dates:
            x0 = dt.date.fromisoformat(x)
            out |= {(x0 + dt.timedelta(days=k)).isoformat() for k in range(-10, 15)}
        return out
    near_days = around(edates)  # dollar index: around every election (used to remove the dollar's move)
    near_code = {ECB_CODES[i]: around([e["date"] for e in es if e["date"] >= "1999-01-01"]) for i, es in decisive.items() if ECB_CODES.get(i)}
    keep = lambda d: d in near_days
    daily = {}
    try:
        z = zipfile.ZipFile(io.BytesIO(_get(session, ECB, binary=True)))
        rows = list(csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))))
        head = [c.strip() for c in rows[0]]
        iu = head.index("USD")
        want = {c: head.index(c) for c in ECB_CODES.values() if c and c in head}
        for r in rows[1:]:  # each currency only around its own country's elections
            d = r[0].strip()
            if d not in near_days:
                continue
            try:
                usd = float(r[iu])
            except ValueError:
                continue
            for c, j in want.items():
                if d in near_code.get(c, ()):
                    try:
                        daily.setdefault(c, {})[d] = round(usd / float(r[j]), 8)  # US$ per unit of the currency
                    except (ValueError, IndexError):
                        pass
    except RuntimeError as e:
        errors["ecb"] = str(e)[:200]
    dollar = {}
    for sid in ("DTWEXB", "DTWEXBGS"):
        try:
            for d, v in list(csv.reader(io.StringIO(_get(session, FRED, {"id": sid, "cosd": "1999-01-01"}, timeout=90))))[1:]:
                if v not in ("", ".") and keep(d):
                    dollar.setdefault(sid, {})[d] = float(v)
        except RuntimeError as e:
            errors["fred_" + sid] = str(e)[:200]
    # market mood at the vote: VIX around decisive elections
    vix = {}
    try:
        for d, v in list(csv.reader(io.StringIO(_get(session, FRED, {"id": "VIXCLS", "cosd": "1993-12-01"}, timeout=90))))[1:]:
            if v not in ("", ".") and (keep(d) or any(abs((dt.date.fromisoformat(d) - dt.date.fromisoformat(x)).days) <= 10 for x in [e["date"] for es in decisive.values() for e in es if e["date"] < "1999-01-01"])):
                vix[d] = float(v)
    except RuntimeError as e:
        errors["fred_vix"] = str(e)[:200]
    iso2s = {c.get("iso2") for c in countries if c.get("iso3") in COUNTRIES and c.get("iso2")}
    try:
        ipu = fetch_ipu(session, iso2s, (prev or {}).get("ipu"))
    except RuntimeError as e:
        errors["ipu"] = str(e)[:200]
        ipu = (prev or {}).get("ipu", {})
    return {"holders": holders, "parties": pinfo, "elections": elections, "parlgov": parlgov, "parlgov_elections": sorted(pg_el), "monthly": monthly,
            "daily": daily, "dollar": dollar, "cabinets": list(cabinets.values()), "vix": vix, "ipu": ipu, "errors": errors}


# ----------------------------------------------------------------------------------------------- timelines
def _overrides() -> dict:
    try:
        return json.loads(OVERRIDES.read_text())
    except Exception:  # noqa: BLE001
        return {}


EUROPE = {"GBR", "DEU", "ITA", "ESP", "NLD", "BEL", "AUT", "PRT", "GRC", "FIN", "IRL", "SWE", "NOR", "DNK", "POL", "CZE", "HUN", "ROU", "ISL",
          "SVK", "SVN", "HRV", "BGR", "LTU", "LVA", "EST", "FRA", "CHE"}
FAMILIES = ["Social democratic", "Conservative", "Christian democratic", "Liberal", "Nationalist-populist right", "Populist or radical left",
            "Green", "Centrist or big tent"]


def party_family(pq: str | None, pinfo: dict, iso3: str, ov: dict) -> str | None:
    """Party family from Wikidata ideology labels (first matching rule wins), with the side as a fallback."""
    if pq in ov.get("party_family", {}):
        return ov["party_family"][pq]["family"]
    d = pinfo.get(pq or "", {})
    ide, al = set(d.get("ideo", [])), set(d.get("align", []))
    if not ide and not al:
        return None
    if ide & {"left-wing populism", "communism", "Marxism–Leninism", "Marxism", "Stalinism", "Maoism"} or al & {"far-left politics", "radical left"}:
        return "Populist or radical left"
    if ide & {"right-wing populism", "national conservatism", "neo-fascism", "Hindu nationalism", "Hindutva"} or al & {"right-wing extremism", "alt-right"}:
        return "Nationalist-populist right"
    if "Christian democracy" in ide and iso3 in EUROPE:
        return "Christian democratic"
    if ide & {"conservatism", "liberal conservatism", "conservative liberalism", "gaullism", "neoconservatism", "social conservatism", "Fujimorism"}:
        return "Conservative"
    if ide & {"social democracy", "Third Way", "democratic socialism", "labourism", "socialism"}:
        return "Social democratic"
    if ide & {"liberalism", "social liberalism", "classical liberalism", "economic liberalism"}:
        return "Liberal"
    if ide & {"green politics", "environmentalism"}:
        return "Green"
    if al & {"centre-left", "left-wing"}:
        return "Social democratic"
    if al & {"centre-right", "right-wing"}:
        return "Conservative"
    return "Centrist or big tent"


def party_score(pq: str | None, pinfo: dict, ov: dict):
    if pq in ov.get("party_scores", {}):
        return ov["party_scores"][pq]["score"], "correction"
    d = pinfo.get(pq or "", {})
    al = [ALIGN[a] for a in d.get("align", []) if a in ALIGN and a != "big tent"] or [ALIGN[a] for a in d.get("align", []) if a in ALIGN]
    if al:
        return sum(al) / len(al), "Wikidata alignment"
    ide = [IDEO[a] for a in d.get("ideo", []) if a in IDEO]
    if ide:
        return sum(ide) / len(ide), "Wikidata ideology"
    return None, None


def build_timelines(raw: dict) -> dict:
    ov = _overrides()
    pinfo = raw["parties"]
    terms: dict[str, dict] = {}
    drop = {k for k, v in ov.get("holder_party", {}).items() if v.get("drop")}
    for r in raw["holders"]:
        o, h, s = _q(r["o"]), _q(r["h"]), (r.get("start") or "")[:10]
        if h in drop:
            continue
        t = terms.setdefault(o, {}).setdefault((h, s), {"holder": r.get("hLabel"), "hq": h, "start": s, "end": (r.get("end") or "")[:10] or None, "parties": set()})
        if r.get("party"):
            t["parties"].add((_q(r["party"]), (r.get("ps") or "")[:10] or None, (r.get("pe") or "")[:10] or None))
    out = {}
    today = dt.date.today().isoformat()
    for iso, (_, offs) in COUNTRIES.items():
        rows = []
        for k, o in enumerate(offs):
            for t in terms.get(o, {}).values():
                if iso == "TUR" and ((k == 0 and t["start"] >= TUR_SWITCH) or (k == 1 and t["start"] < TUR_SWITCH)):
                    continue
                rows.append(dict(t))
        # drop entries that sit inside a longer term (acting holders, data errors) and merge consecutive same-person terms
        rows.sort(key=lambda t: (t["start"], -(len(t["end"] or "9999"))))
        clean = []
        for t in rows:
            end = t["end"] or today
            if any(c["start"] <= t["start"] and (c["end"] or today) >= end and c is not t and ((c["end"] or today) > c["start"]) and
                   (c["start"], c["end"] or today) != (t["start"], end) for c in rows):
                continue
            clean.append(t)
        tl = []
        for t in clean:
            fix = ov.get("holder_party", {}).get(t["hq"])
            if fix and fix.get("party"):
                pq = fix["party"]
            else:
                cands = []
                for p, ps, pe in t["parties"]:
                    cov = (ps is None or ps <= t["start"]) and (pe is None or pe >= t["start"])
                    cands.append((cov, ps is not None, ps or "", p))
                pq = max(cands)[3] if cands else None
            sc, how = party_score(pq, pinfo, ov)
            if fix and fix.get("score") is not None:
                sc, how = fix["score"], "correction"
            label = (fix or {}).get("label") or (pinfo.get(pq or "", {}).get("label") if pq else None)
            tl.append({"holder": t["holder"] if t["holder"] and not t["holder"].startswith("Q") else (fix or {}).get("name") or t["holder"],
                       "start": t["start"], "end": t["end"], "party": label, "score": round(sc, 2) if sc is not None else None, "how": how,
                       "pq": (fix or {}).get("party_qid") or pq, "family": (fix or {}).get("family") or party_family(pq, pinfo, iso, ov)})
        tl.sort(key=lambda t: t["start"])
        for k, t in enumerate(tl[:-1]):  # an open-ended term followed by a later holder ends when the next one starts
            if t["end"] is None or t["end"] > tl[k + 1]["start"]:
                t["end"] = tl[k + 1]["start"]
        # side: left/right of the country's time-weighted average score since 1990 (centre band ±0.25)
        w = s = 0.0
        for k, t in enumerate(tl):
            a = max(t["start"], "1990-01-01")
            b = min(t["end"] or today, tl[k + 1]["start"] if k + 1 < len(tl) else today)
            days = (dt.date.fromisoformat(b) - dt.date.fromisoformat(a)).days if b > a else 0
            if t["score"] is not None and days > 0:
                w += days
                s += days * t["score"]
        mid = s / w if w else 5.0
        for t in tl:
            t["side"] = None if t["score"] is None else ("left" if t["score"] < mid - 0.5 else "right" if t["score"] > mid + 0.5 else "centre")
        out[iso] = {"mid": round(mid, 2), "terms": tl}
    return out


def _who(tl: list, date: str):
    cur = None
    for t in tl:
        if t["start"] <= date:
            cur = t
    return cur


def _streak(tl: list, date: str, side: str) -> float:
    """Years the given side (left, centre or right) has governed without a break up to `date`; unscored caretakers in
    between do not break the run."""
    start = date
    for t in sorted((t for t in tl if t["start"] <= date), key=lambda t: t["start"], reverse=True):
        if t["side"] == side:
            start = t["start"]
        elif t["side"] is None:
            continue
        else:
            break
    return min(20.0, (dt.date.fromisoformat(date) - dt.date.fromisoformat(start)).days / 365.25)


def select_elections(raw: dict) -> dict:
    """National elections that decide who runs the government, one per vote (the last round), by country."""
    by_c = {}
    for e in raw["elections"].values():
        if not e.get("iso3") or len(e.get("date") or "") < 10 or e["date"].endswith("-01-01"):  # 1 January = year-only date
            continue
        text = " ".join([e["label"] or ""] + e["types"]).lower()
        if any(w in text for w in EXCLUDE_WORDS) or "future election" in text:
            continue
        pres = "presidential" in text
        if e["iso3"] in PRESIDENTIAL:
            if not (pres or "general election" in text):
                continue
        elif pres or not any(w in text for w in ("general", "legislative", "parliament", "federal election", "election in japan",
                                                 "house of representatives", "national election", "snap election", "public election")):
            continue
        d = _overrides().get("result_dates", {}).get(e["iso3"], {}).get(e["date"], e["date"])  # count day for multi-phase votes
        by_c.setdefault(e["iso3"], []).append({"date": d, "label": e["label"], "source": "Wikidata"})
    for c, d in raw.get("parlgov_elections", []):  # parliamentary election dates from ParlGov (fills Wikidata gaps)
        if c in COUNTRIES and c not in PRESIDENTIAL:
            by_c.setdefault(c, []).append({"date": d, "label": f"{d[:4]} parliamentary election", "source": "ParlGov"})
    for m in _overrides().get("missing_elections", []):
        by_c.setdefault(m["iso3"], []).append({"date": m["date"], "label": m["label"], "source": "correction"})
    out = {}
    for iso, es in by_c.items():
        es.sort(key=lambda e: (e["date"], e["source"] != "Wikidata"))
        groups = []
        for e in es:  # rounds or duplicate entries within 75 days = one election (the last round decides)
            if groups and (dt.date.fromisoformat(e["date"]) - dt.date.fromisoformat(groups[-1][-1]["date"])).days <= 75:
                groups[-1].append(e)
            else:
                groups.append([e])
        out[iso] = [{**max(g, key=lambda e: e["date"]), "label": next((e["label"] for e in g if e["source"] == "Wikidata"), g[-1]["label"]),
                     "first_round": g[0]["date"] if len({e["date"] for e in g}) > 1 else None} for g in groups]
    return out


def _side_before(tl: list, date: str):
    """The government's side at `date`: the leader's own coding (left, centre or right). Only caretakers with no party
    (technocrats, interim cabinets) take the side of the last scored government before them."""
    for t in sorted((t for t in tl if t["start"] <= date), key=lambda t: t["start"], reverse=True):
        if t["side"] is not None:
            return t
    return None


def build_events(raw: dict, tls: dict) -> list[dict]:
    ev = []
    today = dt.date.today()
    for iso, es in select_elections(raw).items():
        tl = tls.get(iso, {}).get("terms", [])
        for e in es:
            d = dt.date.fromisoformat(e["date"])
            if d > today - dt.timedelta(days=30):
                continue
            day_before = (d - dt.timedelta(days=1)).isoformat()
            holder = _who(tl, day_before)
            before = _side_before(tl, day_before)
            after = _who(tl, min(today, d + dt.timedelta(days=185)).isoformat())  # covers coalition talks and inaugurations
            if not before or not after or not holder:
                continue
            new_side = after["side"] if after["side"] in ("left", "right") else None
            # a swing is a direct left <-> right change; a change to or from the centre is a "move", not a swing
            swing = new_side is not None and before["side"] in ("left", "right") and new_side != before["side"]
            a_side = after["side"] or before["side"]
            move = None if a_side == before["side"] else f"{before['side']} → {a_side}"
            ev.append({"iso3": iso, "date": e["date"], "first_round": e.get("first_round"), "label": e["label"], "date_source": e["source"],
                       "before": {**{k: holder.get(k) for k in ("holder", "party", "score", "pq", "family")}, "side": before["side"],
                                  "caretaker": holder.get("side") is None},
                       "move": move,
                       "after": {k: after.get(k) for k in ("holder", "party", "score", "side", "pq", "family")},
                       "swing": swing, "direction": new_side if swing else None,
                       "streak": round(_streak(tl, day_before, before["side"]), 1),
                       "shift": round((after["score"] if after["score"] is not None else before["score"]) - before["score"], 2)})
    return sorted(ev, key=lambda x: (x["iso3"], x["date"]))


# ----------------------------------------------------------------------------------------------- currency windows
def _ym(d: str, k: int = 0) -> str:
    y, m = int(d[:4]), int(d[5:7])
    t = y * 12 + m - 1 + k
    return f"{t // 12}-{t % 12 + 1:02d}"


def add_currency(ev: list, raw: dict) -> None:
    M = raw["monthly"]
    xm = M["usd"].get("XM", {})
    for e in ev:
        a = COUNTRIES[e["iso3"]][0]
        n, u, c = M["neer"].get(a, {}), M["usd"].get(a, {}), M["cpi"].get(a, {})
        m0 = _ym(e["date"], -1)  # last full month before the vote
        reasons = []
        entry = EURO_ENTRY.get(e["iso3"])
        if entry and int(e["date"][:4]) >= entry:
            reasons.append("shares the euro")
        # peg check: tiny monthly moves vs the US dollar or the euro over the 24 months before
        if e["iso3"] != "USA":
            ch_u, ch_e = [], []
            for k in range(-24, 0):
                p0, p1 = _ym(e["date"], k - 1), _ym(e["date"], k)
                if u.get(p0) and u.get(p1):
                    ch_u.append(math.log(u[p1] / u[p0]))
                    if xm.get(p0) and xm.get(p1):
                        ch_e.append(math.log((u[p1] / xm[p1]) / (u[p0] / xm[p0])))
            sd = lambda x: float(np.std(x)) if len(x) > 6 else 1.0
            if min(sd(ch_u), sd(ch_e)) < 0.003:
                reasons.append("currency pegged")
        if (c.get(m0) or 0) > 40:
            reasons.append("inflation above 40%")
        if not n.get(m0):
            reasons.append("no exchange-rate data")
        e["excluded"] = reasons
        # monthly paths, % change vs the month before the vote (+ = stronger currency)
        path_n, path_u = {}, {}
        for k in range(-12, 13):
            p = _ym(e["date"], k)
            if n.get(p) and n.get(m0):
                path_n[k] = round(100 * math.log(n[p] / n[m0]), 2)
            if u.get(p) and u.get(m0) and e["iso3"] != "USA":
                path_u[k] = round(-100 * math.log(u[p] / u[m0]), 2)  # BIS: local units per US$
        e["path"] = path_n
        e["path_usd"] = path_u
        e["infl_gap"] = round(c.get(m0) - M["cpi"].get("US", {}).get(m0, 0), 1) if c.get(m0) is not None else None
        # daily jump: last close before the vote → 1 and 5 trading days after, against the dollar with the
        # dollar's own move removed (for the US: the broad dollar index itself)
        e["jump1"] = e["jump5"] = None
        if e["date"] >= "1999-01-05":
            if e["iso3"] == "USA":
                s = raw["dollar"].get("DTWEXBGS") if e["date"] >= "2006-01-02" else raw["dollar"].get("DTWEXB")
                code_s, adj = s or {}, None
            else:
                code_s = raw["daily"].get(ECB_CODES.get(e["iso3"]) or "", {})
                adj = raw["dollar"].get("DTWEXBGS") if e["date"] >= "2006-01-02" else raw["dollar"].get("DTWEXB")
            ds = sorted(code_s)
            pre = [x for x in ds if x < e["date"]]
            post = [x for x in ds if x > e["date"]]
            if pre and post and (dt.date.fromisoformat(e["date"]) - dt.date.fromisoformat(pre[-1])).days <= 5:
                for kk, key in ((0, "jump1"), (4, "jump5")):
                    if len(post) > kk:
                        mv = 100 * math.log(code_s[post[kk]] / code_s[pre[-1]])
                        if adj and adj.get(pre[-1]) and adj.get(post[kk]):
                            mv += 100 * math.log(adj[post[kk]] / adj[pre[-1]])  # remove the dollar's move against everything
                        e[key] = round(mv, 2)


# ----------------------------------------------------------------------------------------------- regressions
def ols(y, X, names, clusters=None) -> dict:
    y, X = np.asarray(y, float), np.asarray(X, float)
    n, k = X.shape
    XtX_inv = np.linalg.pinv(X.T @ X)
    b = XtX_inv @ X.T @ y
    e = y - X @ b
    if clusters is not None and len(set(clusters)) >= 15:
        meat = np.zeros((k, k))
        cl = np.asarray(clusters)
        G = len(set(clusters))
        for g in set(clusters):
            s = X[cl == g].T @ e[cl == g]
            meat += np.outer(s, s)
        V = (G / (G - 1)) * ((n - 1) / (n - k)) * XtX_inv @ meat @ XtX_inv
        se_kind = f"clustered by country ({G})"
    else:
        meat = (X * e[:, None] ** 2).T @ X
        V = n / (n - k) * XtX_inv @ meat @ XtX_inv  # HC1
        se_kind = "robust (HC1)"
    se = np.sqrt(np.maximum(np.diag(V), 0))
    r2 = 1 - (e @ e) / (((y - y.mean()) ** 2).sum()) if n > 1 else None
    t = np.divide(b, se, out=np.zeros_like(b), where=se > 0)
    p = [math.erfc(abs(x) / math.sqrt(2)) for x in t]  # normal approximation
    return {"n": int(n), "r2": round(float(r2), 3) if r2 is not None else None, "se_kind": se_kind,
            "coef": {nm: {"b": round(float(b[i]), 3), "se": round(float(se[i]), 3), "p": round(p[i], 3),
                          "lo90": round(float(b[i] - 1.645 * se[i]), 3), "hi90": round(float(b[i] + 1.645 * se[i]), 3)} for i, nm in enumerate(names)},
            "V": V.round(6).tolist(), "names": names}


WINDOWS = [("pre6", "6 months before → month before", lambda e: -e["path"].get(-6) if e["path"].get(-6) is not None else None),
           ("pre3", "3 months before → month before", lambda e: -e["path"].get(-3) if e["path"].get(-3) is not None else None),
           ("jump1", "Result: next trading day", lambda e: e.get("jump1")),
           ("jump5", "Result: first week", lambda e: e.get("jump5")),
           ("post3", "Month before → 3 months after", lambda e: e["path"].get(3)),
           ("post6", "Month before → 6 months after", lambda e: e["path"].get(6)),
           ("post12", "Month before → 12 months after", lambda e: e["path"].get(12))]
TERMS = ["Constant", "Swing to left", "Swing to right", "Swing to left × streak (years)", "Swing to right × streak (years)", "Streak (no swing)"]


def _design(e):
    L, R = (1.0 if e["direction"] == "left" else 0.0), (1.0 if e["direction"] == "right" else 0.0)
    s = e["streak"]
    return [1.0, L, R, L * s, R * s, (1 - L - R) * s]


def regressions(ev: list) -> dict:
    use = [e for e in ev if not e["excluded"]]
    out = {}
    for key, label, f in WINDOWS:
        rows = [(f(e), e) for e in use if f(e) is not None]
        if len(rows) < 25:
            continue
        y = [v for v, _ in rows]
        X = [_design(e) for _, e in rows]
        names = list(TERMS)
        if key.startswith("post"):  # control for the trend going into the vote
            X = [x + [(-e["path"].get(-3, 0.0))] for x, (_, e) in zip(X, rows)]
            names = names + ["Trend in the 3 months before"]
        m = ols(y, X, names, clusters=[e["iso3"] for _, e in rows])
        m["label"] = label
        m["swings"] = {"left": sum(1 for _, e in rows if e["direction"] == "left"), "right": sum(1 for _, e in rows if e["direction"] == "right")}
        # robustness: country fixed effects (demeaned), no outliers, continuous shift; placebo (12 months earlier)
        rob = {}
        by = {}
        for (v, e), x in zip(rows, X):
            by.setdefault(e["iso3"], []).append((v, x))
        yd, Xd = [], []
        for g in by.values():
            my = sum(v for v, _ in g) / len(g)
            mx = np.mean([x for _, x in g], axis=0)
            for v, x in g:
                yd.append(v - my)
                Xd.append(list(np.asarray(x) - mx))
        fe = ols(yd, [x[1:] for x in Xd], names[1:], clusters=[e["iso3"] for _, e in rows])
        rob["Country fixed effects"] = {nm: fe["coef"][nm] for nm in ("Swing to left", "Swing to right") if nm in fe["coef"]}
        keep = [(v, x, e) for (v, e), x in zip(rows, X) if abs(v) <= 30]
        if len(keep) >= 25:
            ro = ols([v for v, _, _ in keep], [x for _, x, _ in keep], names, clusters=[e["iso3"] for _, _, e in keep])
            rob["Without moves above 30%"] = {nm: ro["coef"][nm] for nm in ("Swing to left", "Swing to right")}
        cs = ols(y, [[1.0, e["shift"], e["shift"] * e["streak"], e["streak"]] for _, e in rows],
                 ["Constant", "Shift to the right (score points)", "Shift × streak", "Streak"], clusters=[e["iso3"] for _, e in rows])
        rob["Continuous left-right shift"] = {nm: cs["coef"][nm] for nm in ("Shift to the right (score points)", "Shift × streak")}
        if key.startswith(("post", "pre")):
            pl = []
            for e in use:
                pe = e.get("placebo", {}).get(key)
                if pe is not None:
                    pl.append((pe, _design(e)))
            if len(pl) >= 25:
                pm = ols([v for v, _ in pl], [x for _, x in pl], TERMS, clusters=None)
                rob["Placebo: same calendar months a year earlier"] = {nm: pm["coef"][nm] for nm in ("Swing to left", "Swing to right")}
        m["robust"] = rob
        out[key] = m
    return out


def placebo(ev: list, raw: dict) -> None:
    """Same windows measured 12 months before the real vote (should show nothing)."""
    for e in ev:
        n = raw["monthly"]["neer"].get(COUNTRIES[e["iso3"]][0], {})
        fake = _ym(e["date"], -12) + "-15"
        m0 = _ym(fake, -1)
        pl = {}
        for key, k in (("pre6", -6), ("pre3", -3), ("post3", 3), ("post6", 6), ("post12", 12)):
            p = _ym(fake, k)
            if n.get(p) and n.get(m0):
                v = 100 * math.log(n[p] / n[m0])
                pl[key] = -v if k < 0 else v
        e["placebo"] = pl


def event_study(ev: list) -> dict:
    """Average path (−12…+12 months) by group, with 90% intervals; first month the move is clearly non-zero."""
    use = [e for e in ev if not e["excluded"]]
    groups = {"Swing to right after a long left streak (8+ years)": lambda e: e["direction"] == "right" and e["streak"] >= 8,
              "Swing to right after a short streak": lambda e: e["direction"] == "right" and e["streak"] < 8,
              "Swing to left after a long right streak (8+ years)": lambda e: e["direction"] == "left" and e["streak"] >= 8,
              "Swing to left after a short streak": lambda e: e["direction"] == "left" and e["streak"] < 8,
              "No swing": lambda e: not e["swing"]}
    out = {}
    for name, f in groups.items():
        g = [e for e in use if f(e)]
        pts, first = [], None
        for k in range(-12, 13):
            v = [e["path"][k] for e in g if k in e["path"]]
            if len(v) >= 3:
                mu, sd = float(np.mean(v)), float(np.std(v, ddof=1))
                se = sd / math.sqrt(len(v))
                pts.append([k, round(mu, 2), round(mu - 1.645 * se, 2), round(mu + 1.645 * se, 2), len(v)])
                if k < 0 and first is None and (mu - 1.645 * se > 0 or mu + 1.645 * se < 0):
                    first = k
        j = [e["jump1"] for e in g if e.get("jump1") is not None]
        out[name] = {"n": len(g), "path": pts, "first_clear_pre": first,
                     "jump1": round(float(np.mean(j)), 2) if j else None, "jump1_n": len(j),
                     "jump1_se": round(float(np.std(j, ddof=1) / math.sqrt(len(j))), 2) if len(j) > 2 else None}
    return out


def predict(model: dict, x: list) -> tuple[float, float, float]:
    names = model["names"]
    b = np.array([model["coef"][nm]["b"] for nm in names])
    V = np.array(model["V"])
    x = np.array(x + [0.0] * (len(names) - len(x)))
    mu = float(x @ b)
    se = float(math.sqrt(max(x @ V @ x, 0)))
    return round(mu, 2), round(mu - 1.645 * se, 2), round(mu + 1.645 * se, 2)


def parlgov_check(tls: dict, raw: dict) -> dict:
    """Share of months 1995–2023 where ParlGov's prime-minister party score puts the government on the same side."""
    agree = total = 0
    by = {}
    for c, d, s, _ in raw.get("parlgov", []):
        by.setdefault(c, []).append((d, s))
    for iso, rows in by.items():
        if iso not in tls or iso in PRESIDENTIAL:
            continue
        rows.sort()
        sc = [s for d, s in rows if d >= "1990-01-01"]
        if not sc:
            continue
        mid = float(np.median(sc))
        for y in range(1995, 2023):
            for m in (3, 9):
                d = f"{y}-{m:02d}-01"
                pg = [s for dd, s in rows if dd <= d]
                wd = _who(tls[iso]["terms"], d)
                if not pg or not wd or wd["side"] in (None, "centre") or abs(pg[-1] - mid) < 0.3:
                    continue
                total += 1
                agree += (pg[-1] > mid) == (wd["side"] == "right")
    return {"agree_pct": round(100 * agree / total, 1) if total else None, "checks": total}


def country_series(ev: list, raw: dict) -> dict:
    """Per country: the monthly trade-weighted currency since 1994 (2010 = 100 as published by the BIS), the
    spread of its normal 3-month moves, and for each election how unusual the moves were by its own standards."""
    out = {}
    by = {}
    for e in ev:
        by.setdefault(e["iso3"], []).append(e)
    for iso, es in by.items():
        n = raw["monthly"]["neer"].get(COUNTRIES[iso][0], {})
        ks = sorted(k for k in n if k >= START)
        if len(ks) < 60:
            continue
        # normal 3-month moves: all windows that do not touch an election (month -3 .. +3)
        near = {_ym(e["date"], k) for e in es for k in range(-3, 4)}
        moves = [100 * math.log(n[ks[i + 3]] / n[ks[i]]) for i in range(len(ks) - 3) if ks[i] not in near and ks[i + 3] not in near]
        sd3 = float(np.std(moves, ddof=1)) if len(moves) > 20 else None
        # normal daily moves: days in the stored windows other than the first trading day after a vote
        code = ECB_CODES.get(iso)
        dser = raw["daily"].get(code or "", {}) if iso != "USA" else raw["dollar"].get("DTWEXBGS", {})
        dd = sorted(dser)
        vote_next = set()
        for e in es:
            nxt = [d for d in dd if d > e["date"]][:1]
            vote_next |= set(nxt)
        dmoves = [100 * math.log(dser[dd[i]] / dser[dd[i - 1]]) for i in range(1, len(dd))
                  if dd[i] not in vote_next and (dt.date.fromisoformat(dd[i]) - dt.date.fromisoformat(dd[i - 1])).days <= 4]
        sd1 = float(np.std(dmoves, ddof=1)) if len(dmoves) > 30 else None
        for e in es:
            z = {}
            for key, k in (("pre3", -3), ("post3", 3)):
                v = e["path"].get(k)
                if v is not None and sd3:
                    z[key] = round((-v if k < 0 else v) / sd3, 2)
            if e.get("jump1") is not None and sd1:
                z["jump1"] = round(e["jump1"] / sd1, 2)
            e["z"] = z
        out[iso] = {"neer": [[k, round(n[k], 2)] for k in ks], "sd3": round(sd3, 2) if sd3 else None, "sd1": round(sd1, 3) if sd1 else None,
                    "n_moves": len(moves)}
    return out


def add_features(ev: list, raw: dict, countries: list[dict]) -> None:
    """Election-level features: mandate size (coalition or largest party seat share), supermajority, turnout,
    fragmentation, new leader, size of the left-right shift, market fear (VIX) at the vote."""
    iso2 = {c["iso3"]: c.get("iso2") for c in countries}
    ipu = {}
    for k, v in (raw.get("ipu") or {}).items():
        if v.get("date"):
            ipu.setdefault(k.split("-")[0], []).append(v)
    cabs = {}
    for c in raw.get("cabinets", []):
        if c.get("total") and not c.get("caretaker"):
            cabs.setdefault(c["country"], []).append(c)
    ovc = _overrides().get("coalition_seats", {})
    vix = raw.get("vix", {})
    vd = sorted(vix)
    for e in ev:
        d0 = dt.date.fromisoformat(e["date"])
        f = {}
        near = [x for x in ipu.get(iso2.get(e["iso3"]) or "", []) if abs((dt.date.fromisoformat(x["date"]) - d0).days) <= 185]
        if near:
            x = min(near, key=lambda x: abs((dt.date.fromisoformat(x["date"]) - d0).days))
            if isinstance(x.get("largest"), (int, float)):
                f["largest"] = round(float(x["largest"]), 1)
            if isinstance(x.get("turnout"), (int, float)) and 10 < x["turnout"] <= 100:
                f["turnout"] = round(float(x["turnout"]), 1)
            seats = x.get("seats") or []
            tot = sum(seats)
            if tot and len(seats) >= 2:
                f["enp"] = round(1 / sum((s_ / tot) ** 2 for s_ in seats), 2)
        coal, src = None, None
        o = ovc.get(e["iso3"], {}).get(e["date"])
        if o:
            coal, src = o["share"], "correction"
        elif e["iso3"] not in PRESIDENTIAL:
            cs = [c for c in cabs.get(e["iso3"], []) if abs((dt.date.fromisoformat(c["election"]) - d0).days) <= 10 and c["start"] >= e["date"]]
            if cs:
                c = min(cs, key=lambda c: c["start"])
                share = 100 * c["seats"] / c["total"]
                if 20 <= share <= 100:  # ParlGov has a few broken rows (e.g. a 9% "majority")
                    coal, src = round(share, 1), "ParlGov"
        if coal is not None:
            f["coalition"], f["coalition_source"] = coal, src
        mand = coal if coal is not None else f.get("largest")
        if mand is not None:
            f["mandate"] = mand
            f["supermajority"] = 1 if mand >= 66.6 else 0
            f["majority"] = 1 if mand >= 50 else 0
        f["new_leader"] = 1 if (e["before"]["holder"] or "") != (e["after"]["holder"] or "") else 0
        f["shift_abs"] = round(abs(e.get("shift") or 0), 2)
        pre = [d for d in vd if d < e["date"] and (d0 - dt.date.fromisoformat(d)).days <= 6]
        if pre:
            f["vix"] = vix[pre[-1]]
        e["features"] = f


STEP_WINDOWS = [("pre3", -3), ("jump1", None), ("post3", 3), ("post12", 12)]
STEP_VARS = {"swing_left": "Swing to left", "swing_right": "Swing to right", "swing": "Swing (either way)", "streak": "Streak of the outgoing side (years)",
             "mandate": "Mandate: winner's seat share (%)", "supermajority": "Supermajority (two-thirds or more)", "new_leader": "New leader",
             "shift_abs": "Size of the left-right shift (points)", "vix": "Market fear at the vote (VIX)", "pre_trend": "Trend in the 3 months before",
             "infl_gap": "Inflation gap vs US (points)"}


def step_models(ev: list) -> dict:
    """Add election features step by step and watch what happens to the swing effect, for the signed move and for
    its size (how much the currency moved either way)."""
    use = [e for e in ev if not e["excluded"]]
    out = {}
    for key, k in STEP_WINDOWS:
        for kind in ("signed", "size"):
            swing_vars = ["swing_left", "swing_right"] if kind == "signed" else ["swing"]
            steps = [("Swing alone", swing_vars), ("+ streak", ["streak"]), ("+ mandate and supermajority", ["mandate", "supermajority"]),
                     ("+ new leader", ["new_leader"]),  # (size of the shift left out: a swing is a large shift by definition, so the two cannot be separated)
                     ("+ market fear and inflation" + (" and trend before" if key.startswith("post") else ""), ["vix", "infl_gap"] + (["pre_trend"] if key.startswith("post") else []))]
            allv = [v for _, vs in steps for v in vs]

            def val(e, v):
                f = e.get("features", {})
                if v == "swing_left":
                    return 1.0 if e["direction"] == "left" else 0.0
                if v == "swing_right":
                    return 1.0 if e["direction"] == "right" else 0.0
                if v == "swing":
                    return 1.0 if e["swing"] else 0.0
                if v == "streak":
                    return e["streak"]
                if v == "pre_trend":
                    return -e["path"].get(-3) if e["path"].get(-3) is not None else None
                if v == "infl_gap":
                    return e.get("infl_gap")
                return f.get(v)
            rows = []
            for e in use:
                y = e.get("jump1") if k is None else (e["path"].get(k) if k > 0 else (-e["path"][k] if e["path"].get(k) is not None else None))
                if y is None:
                    continue
                xs = [val(e, v) for v in allv]
                if any(x is None for x in xs):
                    continue
                rows.append((abs(y) if kind == "size" else y, xs, e["iso3"]))
            if len(rows) < 40:
                continue
            res = []
            for s in range(len(steps)):
                vs = [v for _, g in steps[: s + 1] for v in g]
                idx = [allv.index(v) for v in vs]
                m = ols([r[0] for r in rows], [[1.0] + [r[1][i] for i in idx] for r in rows], ["Constant"] + vs, clusters=[r[2] for r in rows])
                m.pop("V", None)
                res.append({"label": steps[s][0], "vars": vs, "model": m})
            # importance in the final model: standardized effect and unique share of the variation explained
            last = res[-1]
            y = np.array([r[0] for r in rows])
            imp = []
            for v in last["vars"]:
                i = allv.index(v)
                xv = np.array([r[1][i] for r in rows])
                others = [o for o in last["vars"] if o != v]
                r2w = ols(list(y), [[1.0] + [r[1][allv.index(o)] for o in others] for r in rows], ["Constant"] + others)["r2"]
                imp.append({"var": v, "beta": round(last["model"]["coef"][v]["b"] * float(xv.std()) / float(y.std()), 3) if xv.std() > 0 else 0.0,
                            "unique": round(max(0.0, last["model"]["r2"] - r2w), 4), "p": last["model"]["coef"][v]["p"]})
            # does any single country drive the supermajority result? re-run the final model leaving each one out
            loo = []
            sm_i = allv.index("supermajority")
            for c in sorted({r[2] for r in rows if r[1][sm_i] == 1}):
                sub = [r for r in rows if r[2] != c]
                if sum(1 for r in sub if r[1][sm_i] == 1) < 3:
                    continue
                mm = ols([r[0] for r in sub], [[1.0] + [r[1][allv.index(v)] for v in last["vars"]] for r in sub], ["Constant"] + last["vars"], clusters=[r[2] for r in sub])
                loo.append({"without": c, "b": mm["coef"]["supermajority"]["b"], "p": mm["coef"]["supermajority"]["p"]})
            out[f"{key}_{kind}"] = {"window": key, "kind": kind, "n": len(rows), "countries": len({r[2] for r in rows}), "steps": res, "importance": imp,
                                    "supermajority_cases": sum(1 for r in rows if r[1][sm_i] == 1), "loo": loo}
    return out


def party_analysis(ev: list) -> dict:
    """By party family (cross-country regression with controls) and by individual party (averages)."""
    use = [e for e in ev if not e["excluded"]]
    win = {"pre3": lambda e: -e["path"][-3] if e["path"].get(-3) is not None else None, "jump1": lambda e: e.get("jump1"),
           "post3": lambda e: e["path"].get(3), "post12": lambda e: e["path"].get(12)}
    base = "Conservative"
    fams = {}
    for key, f in win.items():
        rows = []
        for e in use:
            y, fam, ft = f(e), e["after"].get("family"), e.get("features", {})
            if y is None or not fam or ft.get("vix") is None or e.get("infl_gap") is None:
                continue
            ctl = [float(ft.get("supermajority") or 0), ft["vix"], e["infl_gap"]] + ([-e["path"].get(-3, 0.0)] if key.startswith("post") else [])
            rows.append((y, fam, ctl, e["iso3"], 1.0 if e["after"].get("pq") != e["before"].get("pq") else 0.0))
        present = [fm for fm in FAMILIES if fm != base and sum(1 for r in rows if r[1] == fm) >= 5]
        names = ["Constant"] + present + ["Party changed", "Supermajority", "Market fear (VIX)", "Inflation gap"] + (["Trend before"] if key.startswith("post") else [])
        X = [[1.0] + [1.0 if r[1] == fm else 0.0 for fm in present] + [r[4]] + r[2] for r in rows if r[1] in present or r[1] == base]
        y = [r[0] for r in rows if r[1] in present or r[1] == base]
        cl = [r[3] for r in rows if r[1] in present or r[1] == base]
        if len(y) < 40:
            continue
        m = ols(y, X, names, clusters=cl)
        m.pop("V", None)
        stats = {}
        for fm in FAMILIES:
            v = [r[0] for r in rows if r[1] == fm]
            if v:
                stats[fm] = {"n": len(v), "countries": len({r[3] for r in rows if r[1] == fm}), "mean": round(float(np.mean(v)), 2),
                             "median": round(float(np.median(v)), 2)}
        fams[key] = {"model": m, "baseline": base, "families": stats}
    # individual parties that took or kept power at least twice
    by = {}
    for e in use:
        a = e["after"]
        if a.get("pq") and a["pq"] != "Q327591":  # "independent politician" is not a party
            by.setdefault(a["pq"], []).append(e)
    table = []
    for pq, es in by.items():
        if len(es) < 2:
            continue
        avg = lambda k, *, es=es: (round(float(np.mean(v)), 2) if (v := [x for x in (win[k](e) for e in es) if x is not None]) else None)
        zz = [e["z"].get("post3") for e in es if e.get("z", {}).get("post3") is not None]
        table.append({"pq": pq, "party": es[-1]["after"]["party"], "family": es[-1]["after"].get("family"), "iso3": es[0]["iso3"], "name": es[0].get("name"),
                      "flag": es[0].get("flag"), "n": len(es), "took_power": sum(1 for e in es if e["after"].get("pq") != e["before"].get("pq")),
                      "pre3": avg("pre3"), "jump1": avg("jump1"), "post3": avg("post3"), "post12": avg("post12"),
                      "z_post3": round(float(np.mean(zz)), 2) if zz else None, "years": [e["date"][:4] for e in es]})
    table.sort(key=lambda r: (-r["n"], r["party"] or ""))
    return {"families": fams, "parties": table, "family_list": FAMILIES}


def build_elecfx(raw: dict | None, countries: list[dict]) -> dict:
    if not raw:
        return {"events": []}
    tls = build_timelines(raw)
    ev = build_events(raw, tls)
    add_currency(ev, raw)
    placebo(ev, raw)
    models = regressions(ev)
    es = event_study(ev)
    by_iso = {c["iso3"]: c for c in countries}
    # upcoming elections in covered countries: what the model implies if the side changes vs if it does not
    upcoming = []
    today = dt.date.today()
    pegged = {e["iso3"] for e in ev if e["date"] >= str(today.year - 6) and "currency pegged" in e["excluded"]}
    for iso in COUNTRIES:
        c = by_iso.get(iso) or {}
        # the next election that decides who governs (same rules as the history: presidential vote in
        # presidential systems, general/parliamentary vote elsewhere; no vice-presidential, Senate, indirect votes)
        nx = {}
        for e in sorted((c.get("politics") or {}).get("elections") or [], key=lambda e: str(e.get("date") or "")):
            text = f"{e.get('name', '')} {e.get('kind', '')}".lower()
            if e.get("status") != "upcoming" or any(w in text for w in EXCLUDE_WORDS):
                continue
            ok = ("presidential" in text) if iso in PRESIDENTIAL else ("presidential" not in text and e.get("kind") == "Legislative / general")
            if ok:
                nx = e
                break
        d = str(nx.get("date") or "")
        if len(d) < 7:
            continue
        try:
            when = dt.date.fromisoformat(d if len(d) == 10 else d + "-01")
        except ValueError:
            continue
        if not (today <= when <= today + dt.timedelta(days=365 * 3)) or not tls.get(iso, {}).get("terms"):
            continue
        if iso in EURO_ENTRY and EURO_ENTRY[iso] <= when.year or iso in pegged:  # no own floating currency
            continue
        cur = tls[iso]["terms"][-1]
        if cur["side"] in (None, "centre"):
            continue
        streak = round(_streak(tls[iso]["terms"], today.isoformat(), cur["side"]) + (when - today).days / 365.25, 1)
        to = "left" if cur["side"] == "right" else "right"
        L, R = (1.0, 0.0) if to == "left" else (0.0, 1.0)
        res = {}
        for key in ("jump1", "post3", "pre6"):
            if key in models:
                res[key] = {"swing": predict(models[key], [1.0, L, R, L * streak, R * streak, 0.0]),
                            "no_swing": predict(models[key], [1.0, 0.0, 0.0, 0.0, 0.0, streak])}
        upcoming.append({"iso3": iso, "name": c.get("name"), "flag": c.get("flag"), "election": nx.get("name"), "date": d,
                         "side": cur["side"], "holder": cur["holder"], "party": cur["party"], "streak_at_vote": streak, "swing_to": to, "model": res})
    upcoming.sort(key=lambda u: u["date"])

    used = [e for e in ev if not e["excluded"]]
    for e in ev:
        c = by_iso.get(e["iso3"]) or {}
        e["name"], e["flag"] = c.get("name") or e["iso3"], c.get("flag")
    country_fx = country_series(ev, raw)
    add_features(ev, raw, countries)
    steps = step_models(ev)
    parties = party_analysis(ev)
    return {"events": ev, "models": models, "terms": TERMS, "event_study": es, "upcoming": upcoming, "country_fx": country_fx, "steps": steps, "step_vars": STEP_VARS, "parties": parties,
            "timelines": {k: v for k, v in tls.items() if v["terms"]},
            "coverage": {"countries": len({e["iso3"] for e in used}), "elections": len(used), "swings": sum(1 for e in used if e["swing"]),
                         "long_streak_swings": sum(1 for e in used if e["swing"] and e["streak"] >= 8),
                         "excluded": len(ev) - len(used), "with_daily_jump": sum(1 for e in used if e.get("jump1") is not None)},
            "parlgov_check": parlgov_check(tls, raw), "errors": raw.get("errors", {})}
