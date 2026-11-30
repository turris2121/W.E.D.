"use strict";
/* Taxes tab: tax-to-GDP and what taxes are made of for the 25 largest economies, top income and
   corporate rates, and how much is collected from wealth and inheritance. Reuses dbLines() from debt.js.
   Data: data/taxes.json (scripts/taxes.py). */

const tx = { list: [], by: {}, sel: "USA", sort: { k: "total", asc: false } };
const txN = (v, d = 1) => (v == null ? na : (+v).toFixed(d));
const txR = (x) => (x == null ? null : typeof x === "object" ? x.value : x);
const TX_PARTS = [["personal_income", "Personal income tax", "var(--p1)"], ["corporate", "Corporate tax", "var(--p2)"],
  ["social_security", "Social security", "var(--p3)"], ["payroll", "Payroll taxes", "var(--p6)"], ["property", "Property, wealth & inheritance", "var(--p5)"],
  ["goods_services", "VAT, sales taxes, excises & customs", "var(--p4)"], ["other", "Other", "var(--p7)"]];
const TX_COLS = [
  ["rank", "GDP rank", (c) => c.gdp_rank, (c) => "#" + c.gdp_rank],
  ["total", "Taxes % GDP", (c) => c.total, (c) => txN(c.total)],
  ["pit", "Personal income tax % GDP", (c) => c.mix.personal_income, (c) => txN(c.mix.personal_income)],
  ["corp", "Corporate tax % GDP", (c) => c.mix.corporate, (c) => txN(c.mix.corporate)],
  ["ssc", "Social security % GDP", (c) => c.mix.social_security, (c) => txN(c.mix.social_security)],
  ["vat", "VAT % GDP", (c) => c.mix.vat, (c) => txN(c.mix.vat)],
  ["wealth", "Wealth & inheritance taxes % GDP", (c) => c.wealth_taxes, (c) => txN(c.wealth_taxes, 2)],
  ["toppit", "Top income tax rate %", (c) => txR(c.top_pit), (c) => txN(txR(c.top_pit))],
  ["cit", "Corporate tax rate %", (c) => txR(c.cit), (c) => txN(txR(c.cit))],
];

async function initTaxes() {
  let d;
  try { d = await fetch("data/taxes.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-taxes").insertAdjacentHTML("afterbegin", '<div class="panel empty">Tax data not available yet.</div>'); return; }
  tx.list = d.countries;
  for (const c of tx.list) tx.by[c.iso3] = c;
  const pane = document.getElementById("pane-taxes");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]");
    if (th) { const k = th.dataset.k; tx.sort = { k, asc: tx.sort.k === k ? !tx.sort.asc : k === "rank" }; renderTxTable(); return; }
    const el = ev.target.closest("[data-tx]");
    if (!el) return;
    tx.sel = el.dataset.tx; setTabSub(tx.sel); renderTxTable(); renderTxDetail();
    document.getElementById("tx-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  const show = (sub) => { if (sub && tx.by[sub]) tx.sel = sub; renderTxTable(); renderTxDetail(); };
  if (tabState.active === "taxes") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "taxes") show(ev.detail.sub); });
}

function renderTxTable() {
  const { k, asc } = tx.sort, col = TX_COLS.find((c) => c[0] === k);
  const rows = tx.list.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("tx-table").innerHTML = `<table><thead><tr><th>Country</th>${TX_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-tx="${esc(c.iso3)}" class="${c.iso3 === tx.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      ${TX_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderTxDetail() {
  const c = tx.by[tx.sel], el = document.getElementById("tx-detail");
  if (!c || !el) return;
  if (c.total == null) {
    el.innerHTML = `<div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2></div></div>
      <p class="muted">The OECD's Global Revenue Statistics do not cover ${esc(c.name)}. Corporate tax rate: ${txN(txR(c.cit))}%. See the Fiscal policy tab for total government revenue (IMF).</p>`;
    return;
  }
  const m = c.mix, parts = TX_PARTS.map(([k, n, col]) => [n, m[k], col]).filter((p) => p[1] > 0);
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2><div class="muted">All levels of government, ${c.year}</div></div></div>
    <div class="bd-stats">
      <div><span class="l">Taxes collected</span><span class="v">${txN(c.total)}% <span class="muted">of GDP</span></span></div>
      <div><span class="l">Top income tax rate</span><span class="v">${c.top_pit ? txN(c.top_pit.value) + "%" : na} <span class="muted">${c.top_pit ? "incl. regional, " + c.top_pit.year : "OECD members only"}</span></span></div>
      <div><span class="l">Corporate tax rate</span><span class="v">${txN(txR(c.cit))}%</span></div>
      <div><span class="l">VAT collected</span><span class="v">${m.vat ? txN(m.vat) + "% of GDP" : c.iso3 === "USA" ? "No VAT (state sales taxes)" : na}</span></div>
      <div><span class="l">Wealth taxes</span><span class="v">${txN(m.net_wealth, 2)}% <span class="muted">of GDP</span></span></div>
      <div><span class="l">Inheritance & gift taxes</span><span class="v">${txN(m.inheritance, 2)}% <span class="muted">of GDP</span></span></div>
    </div>
    <div class="two">
      <div><h3>What taxes are made of <span class="muted">(% of GDP)</span></h3>
        <div class="stack big">${parts.map(([n, v, col]) => `<span class="seg" style="width:${(100 * v) / c.total}%;background:${col}" title="${esc(n)}: ${v.toFixed(1)}% of GDP"></span>`).join("")}</div>
        <div class="legend" style="margin-top:6px">${parts.map(([n, v, col]) => `<span><span class="sw" style="background:${col}"></span>${esc(n)} ${v.toFixed(1)}%</span>`).join("")}</div>
        <h3 style="margin-top:12px">Taxes on capital and the wealthy</h3>${dl([
          ["Recurrent wealth tax", m.net_wealth > 0.005 ? txN(m.net_wealth, 2) + "% of GDP" : "None or negligible"],
          ["Inheritance and gift taxes", m.inheritance > 0.005 ? txN(m.inheritance, 2) + "% of GDP" : "None or negligible"],
          ["Taxes on financial transactions", m.financial_transactions > 0.005 ? txN(m.financial_transactions, 2) + "% of GDP" : "None or negligible"],
          ["Real-estate taxes", txN(m.real_estate, 2) + "% of GDP"],
        ])}</div>
      <div><h3>Taxes as % of GDP over time</h3><div class="chart" id="tx-chart"></div></div>
    </div>`;
  if (typeof dbLines === "function") dbLines(document.getElementById("tx-chart"), [{ name: "Taxes", color: "var(--k-pres)", pts: c.total_series }], { yFmt: (v) => v.toFixed(0) + "%", zero: true });
}
