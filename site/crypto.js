"use strict";
/* Crypto tab: the 30 largest crypto-assets (CoinGecko), market-wide figures, Fear & Greed,
   and one-year price charts for the 10 largest non-stablecoins. Reuses dbLines() from debt.js.
   Data: data/crypto.json (scripts/crypto.py). Not investment advice. */

const cr = { d: null, sel: "bitcoin", sort: { k: "rank", asc: true } };
const crP = (v) => (v == null ? na : v >= 1000 ? "$" + Math.round(v).toLocaleString("en") : v >= 1 ? "$" + v.toFixed(2) : "$" + v.toPrecision(3));
const crC = (v) => (v == null ? na : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${v.toFixed(1)}%</span>`);
const CR_COLS = [
  ["rank", "#", (c) => c.market_cap_rank, (c) => c.market_cap_rank],
  ["price", "Price", (c) => c.current_price, (c) => crP(c.current_price)],
  ["d1", "24h", (c) => c.price_change_percentage_24h_in_currency, (c) => crC(c.price_change_percentage_24h_in_currency)],
  ["d7", "7 days", (c) => c.price_change_percentage_7d_in_currency, (c) => crC(c.price_change_percentage_7d_in_currency)],
  ["d30", "30 days", (c) => c.price_change_percentage_30d_in_currency, (c) => crC(c.price_change_percentage_30d_in_currency)],
  ["y1", "1 year", (c) => c.price_change_percentage_1y_in_currency, (c) => crC(c.price_change_percentage_1y_in_currency)],
  ["mcap", "Market value", (c) => c.market_cap, (c) => "$" + compact.format(c.market_cap || 0)],
  ["vol", "24h volume", (c) => c.total_volume, (c) => "$" + compact.format(c.total_volume || 0)],
  ["ath", "From all-time high", (c) => c.ath_change_percentage, (c) => crC(c.ath_change_percentage)],
  ["volat", "Volatility (1y)", (c) => c.volatility_1y, (c) => (c.volatility_1y == null ? na : c.volatility_1y + "%")],
  ["supply", "Supply issued", (c) => c.supply_issued_pct, (c) => (c.supply_issued_pct == null ? '<span class="muted">no cap</span>' : c.supply_issued_pct + "%")],
];

async function initCrypto() {
  try { cr.d = await fetch("data/crypto.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-crypto").insertAdjacentHTML("afterbegin", '<div class="panel empty">Crypto data not available yet.</div>'); return; }
  const pane = document.getElementById("pane-crypto");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]");
    if (th) { const k = th.dataset.k; cr.sort = { k, asc: cr.sort.k === k ? !cr.sort.asc : k === "rank" }; renderCrTable(); return; }
    const el = ev.target.closest("[data-cr]");
    if (el && cr.d.coins.find((c) => c.id === el.dataset.cr)?.history) { cr.sel = el.dataset.cr; renderCrTable(); renderCrChart(); }
  });
  const show = () => { renderCrKpis(); renderCrTable(); renderCrChart(); renderCrFng(); };
  if (tabState.active === "crypto") show();
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "crypto") show(); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "crypto") { renderCrChart(); renderCrFng(); } }, 150); });
}

function renderCrKpis() {
  const d = cr.d, f = d.fng?.[0];
  const tiles = [
    ["$" + compact.format(d.total_market_cap || 0), `Total crypto market value (${d.change_24h != null ? (d.change_24h > 0 ? "+" : "") + d.change_24h.toFixed(1) + "% in 24h" : ""})`],
    [(d.dominance?.BTC ?? "—") + "%", "Bitcoin's share of the whole market"],
    [(d.stablecoin_share ?? "—") + "%", "Share held in stablecoins (crypto dollars)"],
    [f ? `${f[1]} · ${f[2]}` : "—", "Fear & Greed index (0 = extreme fear, 100 = extreme greed)"],
  ];
  document.getElementById("cr-kpis").innerHTML = tiles.map(([v, l]) => `<div class="kpi"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`).join("");
}

function renderCrTable() {
  const { k, asc } = cr.sort, col = CR_COLS.find((c) => c[0] === k);
  const rows = cr.d.coins.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("cr-table").innerHTML = `<table><thead><tr>${CR_COLS.slice(0, 1).map(([key, l]) => `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${l}</th>`).join("")}<th>Asset</th>${CR_COLS.slice(1).map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-cr="${esc(c.id)}" class="${c.id === cr.sel ? "on" : ""}${c.history ? "" : " nohist"}">
      <td class="num">${c.market_cap_rank ?? ""}</td>
      <td>${c.image ? `<img src="${esc(c.image)}" alt="" class="cr-ic">` : ""}<strong>${esc(c.symbol)}</strong> <span class="muted">${esc(c.name)}</span>${c.kind !== "crypto" ? ` <span class="badge cr-${esc(c.kind.replace(/\s/g, "-"))}">${esc(c.kind)}</span>` : ""}</td>
      ${CR_COLS.slice(1).map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderCrChart() {
  const c = cr.d.coins.find((x) => x.id === cr.sel) || cr.d.coins.find((x) => x.history);
  const box = document.getElementById("cr-chart");
  if (!c || !box) return;
  document.getElementById("cr-chart-title").textContent = `${c.name} (${c.symbol}): price over the last year, US$`;
  const pts = (c.history || []).map(([t, p]) => { const d = new Date(t * 1000); return [d.getUTCFullYear() + d.getUTCMonth() / 12 + d.getUTCDate() / 365, p, d.toISOString().slice(0, 10)]; });
  if (typeof dbLines === "function") dbLines(box, [{ name: c.symbol, color: "var(--k-pres)", pts }], { yFmt: (v) => crP(v).replace(/<[^>]+>/g, ""), monthly: true });
}

function renderCrFng() {
  const box = document.getElementById("cr-fng");
  const f = (cr.d.fng || []).slice().reverse();
  if (!box || !f.length) return;
  const pts = f.map(([t, v]) => { const d = new Date(t * 1000); return [d.getUTCFullYear() + d.getUTCMonth() / 12 + d.getUTCDate() / 365, v, d.toISOString().slice(0, 10)]; });
  if (typeof dbLines === "function") dbLines(box, [{ name: "Fear & Greed", color: "var(--k-leg)", pts }], { yFmt: (v) => v.toFixed(0), monthly: true, zero: true, refs: [[25, "fear"], [75, "greed"]] });
}
