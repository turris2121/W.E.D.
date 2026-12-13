"""Bank and analyst forecasts for the peso, shown next to the option ranges in the Peso options tab.

Sources:
  Banco de México, monthly survey of private-sector specialists (SIE API, table CR171; free key BANXICO_KEY):
      USD/MXN expected at the end of this year and of the next two. Answers are anonymous.
  scripts/peso_forecasts.json, entered by hand: the Citi survey and the forecasts the press attributes to
      named institutions. There is no free automatic feed for these.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

URL = "https://www.banxico.org.mx/SieAPIRest/service/v1/series/{ids}/datos/{start}/{end}"
MANUAL = Path(__file__).resolve().parent / "peso_forecasts.json"
# years after the survey's year -> statistic -> series
SERIES = {
    0: {"med": "SR14770", "q1": "SR14771", "q3": "SR14772", "min": "SR14773", "max": "SR14774", "n": "SR16163"},
    1: {"med": "SR14777", "q1": "SR14778", "q3": "SR14779", "min": "SR14780", "max": "SR14781", "n": "SR16164"},
    2: {"med": "SR14784", "q1": "SR14785", "q3": "SR14786", "min": "SR14787", "max": "SR14788", "n": "SR16165"},
}


def fetch_pesobanks(session, today) -> dict:
    """{"2026-11": {"2026": {med, q1, q3, min, max, n}, "2027": {...}}, ...} by survey month."""
    key = os.environ.get("BANXICO_KEY", "").strip()
    env = Path(__file__).resolve().parent.parent / ".env"  # git-ignored, for local runs
    if not key and env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("BANXICO_KEY="):
                key = line.split("=", 1)[1].strip().strip("\"'")
    if not key:
        raise RuntimeError("BANXICO_KEY is not set")
    where = {sid: (ahead, stat) for ahead, m in SERIES.items() for stat, sid in m.items()}
    r = session.get(URL.format(ids=",".join(where), start=f"{today.year - 1}-01-01", end=today.isoformat()),
                    headers={"Bmx-Token": key}, timeout=90)
    r.raise_for_status()
    out = {}
    for s in r.json()["bmx"]["series"]:
        ahead, stat = where[s["idSerie"]]
        for d in s.get("datos") or []:
            try:
                v = float(d["dato"].replace(",", ""))
            except ValueError:
                continue  # N/E: not available
            _, mm, yy = d["fecha"].split("/")
            out.setdefault(f"{yy}-{mm}", {}).setdefault(str(int(yy) + ahead), {})[stat] = v
    out = {m: {y: v for y, v in ys.items() if "med" in v} for m, ys in sorted(out.items())}
    if not any(out.values()):
        raise RuntimeError("no survey values")
    return out


def build_pesobanks(survey: dict | None) -> dict:
    """Surveys and named forecasts in one shape for the page. Works with either source missing."""
    surveys = []
    if survey:
        months = [m for m in sorted(survey) if survey[m]]
        last, before = months[-1], months[-2] if len(months) > 1 else None
        years = {y: dict(v) for y, v in survey[last].items()}
        for y, v in years.items():
            p = (survey[before] if before else {}).get(y)
            if p:
                v["prev"] = p["med"]
        surveys.append({"id": "banxico", "name": "Banxico survey", "date": last, "source": "Banco de México",
                        "url": "https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?"
                               "sector=24&accion=consultarCuadro&idCuadro=CR171&locale=es",
                        "years": years})
    manual = json.loads(MANUAL.read_text(encoding="utf-8"))
    return {"surveys": surveys + manual["surveys"], "named": manual["named"]}
