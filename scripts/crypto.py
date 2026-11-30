"""Crypto: the 30 largest crypto-assets by market value, market-wide figures, and sentiment.

Sources (free):
  CoinGecko API (public; an optional free "Demo" key in env COINGECKO_KEY raises the rate limit)
      /coins/markets  price, market cap, volume, supply, 24h/7d/30d/1y change, all-time high
      /global         total market cap, Bitcoin and Ether dominance
      /coins/{id}/market_chart  one year of daily prices for the 10 largest (non-stablecoin) assets
  Alternative.me Crypto Fear & Greed Index (no key), last 365 days
"""
from __future__ import annotations

import os
import time

CG = "https://api.coingecko.com/api/v3"
CG_KEY = os.environ.get("COINGECKO_KEY", "").strip()
FNG = "https://api.alternative.me/fng/"
N = 30
STABLE = {"usdt", "usdc", "dai", "usds", "usde", "fdusd", "tusd", "pyusd", "rlusd", "usd1", "usdd", "usdtb", "eurc", "usdg", "frax"}
GOLD = {"xaut", "paxg"}
PRIVACY = {"xmr", "zec", "dash"}  # anonymity by design; EU AMLR bars regulated providers from handling them from July 2027
RWA = {"figr_heloc", "buidl", "ousg", "usyc", "bcap"}  # tokenised loans, funds or bonds
WRAPPED = {"wbtc", "weth", "steth", "wsteth", "weeth", "cbbtc", "reth", "wbeth", "lbtc", "jitosol", "bnsol", "susde"}


def _get(session, url, params=None, tries=4, timeout=60, pause=0.0):
    last = None
    headers = {"x-cg-demo-api-key": CG_KEY} if CG_KEY and url.startswith(CG) else None
    for a in range(tries):
        try:
            if pause:
                time.sleep(pause)
            r = session.get(url, params=params, timeout=timeout, headers=headers)
            if r.status_code == 429:
                time.sleep(30 * (a + 1))
                raise RuntimeError("HTTP 429")
            if r.status_code in (500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.json()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(4 * (a + 1))
    raise RuntimeError(f"{url}: {str(last).replace(CG_KEY or '~', '***')[:200]}")


def _stable(c):
    s, n = (c.get("symbol") or "").lower(), (c.get("name") or "").lower()
    if s in STABLE:
        return True
    if s in GOLD or s in RWA:
        return False
    p, ch = c.get("current_price") or 0, abs(c.get("price_change_percentage_30d_in_currency") or 0)
    return ("usd" in s or "usd" in n or "dollar" in n or "eur" in s) and 0.9 <= p <= 1.15 and ch < 5


def fetch_crypto(session) -> dict:
    # fetch more than N so wrapped / staked copies of other coins can be dropped and 30 remain
    m = _get(session, f"{CG}/coins/markets", {"vs_currency": "usd", "order": "market_cap_desc", "per_page": 60, "page": 1,
                                             "sparkline": "false", "price_change_percentage": "24h,7d,30d,1y"})
    if not m:
        raise RuntimeError("CoinGecko returned no markets")
    g = (_get(session, f"{CG}/global", pause=2) or {}).get("data", {})
    coins = [c for c in m if (c.get("symbol") or "").lower() not in WRAPPED][:N]
    hist = {}
    for c in [c for c in coins if not _stable(c)][:10]:
        try:
            d = _get(session, f"{CG}/coins/{c['id']}/market_chart", {"vs_currency": "usd", "days": 365, "interval": "daily"},
                     pause=2.5 if CG_KEY else 7)
            hist[c["id"]] = [[int(t / 1000), round(p, 6)] for t, p in d.get("prices", [])]
        except RuntimeError as e:
            print(f"    crypto: history for {c['id']} unavailable ({e})", flush=True)
    fng = []
    try:
        fng = [[int(x["timestamp"]), int(x["value"]), x["value_classification"]] for x in _get(session, FNG, {"limit": 365}).get("data", [])]
    except RuntimeError as e:
        print(f"    crypto: fear & greed unavailable ({e})", flush=True)
    return {"markets": coins, "global": {k: g.get(k) for k in ("total_market_cap", "total_volume", "market_cap_percentage",
                                                                   "market_cap_change_percentage_24h_usd", "active_cryptocurrencies")},
            "history": hist, "fng": fng}


def build_crypto(raw: dict | None) -> dict:
    if not raw:
        return {"coins": []}
    keep = ("id", "symbol", "name", "image", "current_price", "market_cap", "market_cap_rank", "total_volume",
            "circulating_supply", "max_supply", "ath", "ath_change_percentage", "ath_date",
            "price_change_percentage_24h_in_currency", "price_change_percentage_7d_in_currency",
            "price_change_percentage_30d_in_currency", "price_change_percentage_1y_in_currency")
    coins = []
    for c in raw["markets"]:
        x = {k: c.get(k) for k in keep}
        x["symbol"] = (x["symbol"] or "").upper()
        x["stablecoin"] = _stable(c)
        sym = x["symbol"].lower()
        x["kind"] = ("stablecoin" if x["stablecoin"] else "gold token" if sym in GOLD else "tokenised asset" if sym in RWA
                     else "privacy coin" if sym in PRIVACY else "crypto")
        x["supply_issued_pct"] = round(100 * c["circulating_supply"] / c["max_supply"], 1) if c.get("max_supply") and c.get("circulating_supply") else None
        h = raw.get("history", {}).get(c["id"])
        if h:
            # weekly points keep the file small
            x["history"] = h[::7] + ([h[-1]] if (len(h) - 1) % 7 else [])
            rets = [h[i][1] / h[i - 1][1] - 1 for i in range(1, len(h)) if h[i - 1][1]]
            if len(rets) > 30:
                mean = sum(rets) / len(rets)
                x["volatility_1y"] = round(100 * (sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)) ** 0.5 * 365 ** 0.5, 0)
        coins.append(x)
    g = raw.get("global", {})
    tm = (g.get("total_market_cap") or {}).get("usd")
    stable_cap = sum(c["market_cap"] or 0 for c in coins if c["stablecoin"])
    return {"coins": coins, "total_market_cap": tm, "total_volume": (g.get("total_volume") or {}).get("usd"),
            "dominance": {k.upper(): round(v, 1) for k, v in sorted((g.get("market_cap_percentage") or {}).items(), key=lambda kv: -kv[1])[:5]},
            "change_24h": g.get("market_cap_change_percentage_24h_usd"), "n_assets": g.get("active_cryptocurrencies"),
            "stablecoin_share": round(100 * stable_cap / tm, 1) if tm else None,
            "fng": raw.get("fng", [])[:365]}
