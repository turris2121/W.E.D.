"""Daily alerts to Telegram: debt, interest burden, risk premium, reserves and currency moves.

Runs at the end of fetch_all.py. Reads the dashboard's own outputs (site/data/debt.json from the Debt tab,
central_banks.json, countries.json), compares them with what it saw last time (data/alerts_state.json),
and sends a Telegram message only when something changes: a warning sign starts flashing, the IMF debt
projection is revised up, or a currency drops sharply. Without the two secrets it only logs and writes
site/data/alerts.json.

Secrets (GitHub → Settings → Secrets → Actions): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
Settings: scripts/alerts_config.json
"""
from __future__ import annotations

import datetime as dt
import html
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data"
STATE = ROOT / "data" / "raw" / "alerts_state.json"  # committed by the workflow with the other caches
CONFIG = Path(__file__).resolve().parent / "alerts_config.json"
SITE = "https://turris2121.github.io/W.E.D./"
TODAY = dt.date.today().isoformat()


def _load(p: Path, default):
    try:
        return json.loads(p.read_text())
    except Exception:  # noqa: BLE001
        return default


def _val(pair):
    return pair[1] if isinstance(pair, list) and len(pair) == 2 else None


def _series_at(series, year):
    return next((v for y, v in (series or []) if int(y) == int(year)), None)


# --------------------------------------------------------------------------- #
# Warning signs per country
# --------------------------------------------------------------------------- #
def signs_for(c: dict, bank: dict | None, fx_move: float | None, th: dict) -> dict:
    """Return {sign_key: (is_flashing, text)} for one Debt-tab country."""
    year = dt.date.today().year
    s, ext = c.get("sustain") or {}, c.get("external") or {}
    debt = _val((c.get("headline") or {}).get("debt"))
    out = {}
    levels = th["debt_levels_advanced"] if c.get("advanced") else th["debt_levels_emerging"]
    if debt is not None:
        top = max([lv for lv in levels if debt >= lv], default=None)
        out["debt_level"] = (top is not None, f"government debt {debt:.0f}% of GDP"
                             + (f" (above {top}%)" if top else ""))
    if s.get("int_rev") is not None:
        out["interest"] = (s["int_rev"] >= th["interest_share_of_revenue_pct"],
                           f"interest takes {s['int_rev']:.0f}% of government revenue")
    if s.get("r_minus_g") is not None and not s.get("high_inflation"):  # meaningless under very high inflation (ARG, TUR)
        out["r_minus_g"] = (s["r_minus_g"] > th["r_minus_g_pp"],
                            f"interest rate on debt is {s['r_minus_g']:+.1f} pp vs growth (debt {'grows' if s['r_minus_g'] > 0 else 'shrinks'} on its own)")
    if c.get("spread") is not None:
        out["premium"] = (c["spread"] >= th["risk_premium_pp"], f"bond risk premium {c['spread']:.1f} pp over {c.get('bench') or 'benchmark'}")
    ca = _series_at(c.get("current_account_series"), year)
    if ca is not None:
        out["current_account"] = (ca <= -th["current_account_deficit_pct_gdp"], f"current account {ca:+.1f}% of GDP")
    ara = _val(ext.get("reserves_ara"))
    if ara is not None and not c.get("advanced"):
        out["reserves"] = (ara < th["reserves_ara_min"], f"reserves {ara:.2f}× the IMF adequacy level")
    if bank and bank.get("rate_gap_vs_us") is not None and bank.get("area") != "US" and not c.get("advanced"):
        out["rate_gap"] = (bank["rate_gap_vs_us"] < th["rate_gap_vs_fed_min_pp"],
                           f"rate gap vs the Fed {bank['rate_gap_vs_us']:+.2f} pp")
    if fx_move is not None:
        out["currency"] = (fx_move <= -th["currency_drop_1m_pct"], f"currency {fx_move:+.1f}% vs USD in about a month")
    return out


# --------------------------------------------------------------------------- #
# Telegram
# --------------------------------------------------------------------------- #
def send_telegram(session, text: str) -> str:
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip(), os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat:
        return "not configured"
    r = session.post(f"https://api.telegram.org/bot{token}/sendMessage",
                     data={"chat_id": chat, "text": text, "parse_mode": "HTML", "disable_web_page_preview": "true"}, timeout=30)
    if r.status_code == 401:
        return "rejected token (check TELEGRAM_BOT_TOKEN)"
    if r.status_code == 400 and "chat not found" in r.text:
        return "chat not found (check TELEGRAM_CHAT_ID and that you sent /start to the bot)"
    return "sent" if r.ok else f"error {r.status_code}"


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #
def run_alerts(session, log=print) -> dict:
    cfg = _load(CONFIG, {})
    th = cfg.get("thresholds", {})
    state = _load(STATE, {})
    first_run = not state.get("welcomed")  # summary on the first run where Telegram actually delivers
    debt = {c["iso3"]: c for c in (_load(OUT / "debt.json", {}).get("countries") or [])}
    banks = _load(OUT / "central_banks.json", [])
    bank_of = {iso: b for b in banks for iso in b.get("countries", [])}
    countries = {c["iso3"]: c for c in _load(OUT / "countries.json", [])}

    # --- FX history for every currency (keep ~40 days), from the daily exchange-rate source
    fxh = state.get("fx", {})
    for iso, c in countries.items():
        cur = (c["economy"].get("currencies") or [{}])[0]
        if cur.get("per_usd"):
            h = fxh.setdefault(cur["code"], {})
            h[c["economy"].get("fx_date") or TODAY] = cur["per_usd"]
    cutoff = (dt.date.today() - dt.timedelta(days=40)).isoformat()
    fxh = {k: {d: v for d, v in h.items() if d >= cutoff} for k, h in fxh.items()}

    def fx_move(code):
        """% change of the currency vs USD over ~30 days (negative = weaker). Needs history; on the
        first days it falls back to the BIS monthly series in the Central banks tab."""
        h = fxh.get(code) or {}
        if len(h) >= 2:
            ds = sorted(h)
            target = (dt.date.fromisoformat(ds[-1]) - dt.timedelta(days=30)).isoformat()
            base = [d for d in ds if d <= target]
            if base:
                return round((h[base[-1]] / h[ds[-1]] - 1) * 100, 1)
        return None

    alerts = []
    prev_signs = state.get("signs", {})
    prev_vals = state.get("values", {})
    new_signs, new_vals, flashing = {}, {}, {}
    watch = cfg.get("watch", [])
    priority = set(cfg.get("priority", []))
    year = dt.date.today().year

    for iso in watch:
        c = debt.get(iso)
        if not c:
            continue
        bank = bank_of.get(iso)
        code = ((countries.get(iso) or {}).get("economy", {}).get("currencies") or [{}])[0].get("code")
        mv = fx_move(code) if code else None
        if mv is None and bank and bank.get("fx_period"):  # monthly BIS move as a fallback
            fx = (bank.get("history") or {}).get("fx") or []
            if len(fx) >= 2 and fx[-2][1]:
                mv = round((fx[-2][1] / fx[-1][1] - 1) * 100, 1) if bank.get("area") != "US" else None
        signs = signs_for(c, bank, mv, th)
        new_signs[iso] = {k: v[0] for k, v in signs.items()}
        flashing[iso] = [t for on, t in signs.values() if on]
        flag = c.get("flag", "")
        name = c.get("name", iso)
        # 1) a sign starts flashing (or stops, for priority countries)
        for k, (on, text) in signs.items():
            was = (prev_signs.get(iso) or {}).get(k)
            if on and was is False:
                alerts.append((iso in priority, f"{flag} <b>{html.escape(name)}</b>: ⚠ {html.escape(text)}"))
            elif not on and was is True and iso in priority:
                alerts.append((True, f"{flag} <b>{html.escape(name)}</b>: ✅ eased: {html.escape(text)}"))
        # 2) IMF debt projection revised up
        proj = _series_at(c.get("debt_series"), year + 5)
        old = (prev_vals.get(iso) or {}).get("debt_proj")
        if proj is not None and old is not None and proj - old >= th["debt_projection_revision_pp"]:
            alerts.append((iso in priority, f"{flag} <b>{html.escape(name)}</b>: 📈 IMF now projects debt at {proj:.0f}% of GDP in {year + 5} (was {old:.0f}%)"))
        # 3) risk premium jumps
        sp, old_sp = c.get("spread"), (prev_vals.get(iso) or {}).get("spread")
        if sp is not None and old_sp is not None and sp - old_sp >= th["risk_premium_jump_pp"]:
            alerts.append((iso in priority, f"{flag} <b>{html.escape(name)}</b>: 📉 bond risk premium jumped to {sp:.1f} pp (was {old_sp:.1f})"))
        score = sum(1 for on, _ in signs.values() if on)
        old_score = (prev_vals.get(iso) or {}).get("score")
        if iso in priority and old_score is not None and score > old_score:
            alerts.append((True, f"{flag} <b>{html.escape(name)}</b>: currency-risk score rose to {score}/{len(signs)} (was {old_score})"))
        new_vals[iso] = {"debt_proj": proj, "spread": sp, "score": score}

    # 4) any country: very large currency drop
    if cfg.get("currency_watch_all_countries"):
        seen = set()
        for iso, c in countries.items():
            if iso in watch:
                continue
            cur = (c["economy"].get("currencies") or [{}])[0]
            code = cur.get("code")
            if not code or code in seen or code in ("USD", "EUR"):
                continue
            seen.add(code)
            mv = fx_move(code)
            key = f"fx_big_{code}"
            on = mv is not None and mv <= -th["currency_drop_1m_pct_any_country"]
            if on and not (state.get("misc") or {}).get(key):
                alerts.append((False, f"{c.get('flag', '')} <b>{html.escape(c['name'])}</b>: 💥 {code} {mv:+.1f}% vs USD in about a month"))
            state.setdefault("misc", {})[key] = on

    # first run: one summary of what is flashing now, instead of individual alerts
    if first_run:
        lines = ["<b>World Economic Dashboard alerts are on.</b>", "Warning signs flashing today:"]
        for iso in sorted(new_signs, key=lambda i: (i not in priority, i)):
            c = debt[iso]
            on = flashing.get(iso, [])
            if iso in priority or len(on) >= 3:
                lines.append(f"{c.get('flag', '')} <b>{html.escape(c['name'])}</b> ({len(on)}): " + "; ".join(html.escape(x) for x in on[:5]))
        lines.append(f'<a href="{SITE}#debt">Open the dashboard</a>')
        messages = ["\n".join(lines)]
    else:
        alerts.sort(key=lambda a: not a[0])
        messages = []
        if alerts:
            body = "\n".join(t for _, t in alerts[:25])
            messages.append(f"<b>Dashboard alerts, {TODAY}</b>\n{body}\n<a href=\"{SITE}#debt\">Open the dashboard</a>")

    results = [send_telegram(session, m) for m in messages]
    status = results[0] if results else "nothing new"
    log(f"Alerts: {len(alerts)} new; Telegram: {status}")

    state = {"signs": new_signs, "values": new_vals, "fx": fxh, "misc": state.get("misc", {}), "updated": TODAY,
             "welcomed": bool(state.get("welcomed")) or (first_run and status == "sent")}
    STATE.write_text(json.dumps(state, ensure_ascii=False, separators=(",", ":")))
    hist = _load(OUT / "alerts.json", {}).get("recent", [])
    hist = [{"date": TODAY, "text": html.unescape(t.replace("<b>", "").replace("</b>", ""))} for _, t in alerts] + hist
    (OUT / "alerts.json").write_text(json.dumps({"updated": TODAY, "telegram": status, "recent": hist[:100]},
                                                ensure_ascii=False, separators=(",", ":")))
    return {"alerts": len(alerts), "telegram": status}
