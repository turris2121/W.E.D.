"use strict";
/* Housing tab (Society): house prices (BIS), affordability (OECD), household debt, and what moves with
   house prices across ~55 countries. Reuses dbLines() from debt.js. Data: data/housing.json (scripts/housing.py). */

const ho = { d: null, by: {}, sel: "USA", scope: "top", sort: { k: "real5y", asc: false } };
const hoS = (v, d = 1) => (v == null ? na : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${(+v).toFixed(d)}%</span>`);
const hoN = (v, d = 0) => (v == null ? na : (+v).toFixed(d));
const HO_COLS = [
  ["yoy", "Real change, 1 year", (c) => c.real_yoy, (c) => hoS(c.real_yoy)],
  ["nyoy", "Nominal change, 1 year", (c) => c.nominal_yoy, (c) => hoS(c.nominal_yoy)],
  ["real5y", "Real change, 5 years", (c) => c.real_5y, (c) => hoS(c.real_5y, 0)],
  ["real10y", "Real change, 10 years", (c) => c.real_10y, (c) => hoS(c.real_10y, 0)],
  ["peak", "Below real peak", (c) => c.from_peak, (c) => (c.from_peak > -0.5 ? '<span class="muted">at peak</span>' : hoS(c.from_peak, 0))],
  ["pti", "Price-to-income vs long-run avg", (c) => c.price_income_vs_avg?.value, (c) => (c.price_income_vs_avg ? hoN(c.price_income_vs_avg.value) + "%" : na)],
  ["ptr", "Price-to-rent vs long-run avg", (c) => c.price_rent_vs_avg?.value, (c) => (c.price_rent_vs_avg ? hoN(c.price_rent_vs_avg.value) + "%" : na)],
  ["debt", "Household debt % GDP", (c) => c.hh_debt?.value, (c) => hoN(c.hh_debt?.value)],
  ["ptax", "Property tax % GDP", (c) => c.property_tax?.value, (c) => (c.property_tax ? c.property_tax.value.toFixed(2) : na)],
];

async function initHousing() {
  try { ho.d = await fetch("data/housing.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-housing").insertAdjacentHTML("afterbegin", '<div class="panel empty">Housing data not available yet.</div>'); return; }
  for (const c of ho.d.countries) ho.by[c.iso3] = c;
  const pane = document.getElementById("pane-housing");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]"), sc = ev.target.closest("[data-hos]"), row = ev.target.closest("[data-ho]");
    if (th) { const k = th.dataset.k; ho.sort = { k, asc: ho.sort.k === k ? !ho.sort.asc : false }; renderHoTable(); return; }
    if (sc) { ho.scope = sc.dataset.hos; renderHoTable(); return; }
    if (row) { ho.sel = row.dataset.ho; setTabSub(ho.sel); renderHoTable(); renderHoDetail(); document.getElementById("ho-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => { if (sub && ho.by[sub]) ho.sel = sub; renderHoTable(); renderHoDetail(); renderHoCorr(); };
  if (tabState.active === "housing") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "housing") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "housing") renderHoDetail(); }, 150); });
}

function renderHoTable() {
  document.querySelectorAll("#ho-scope button").forEach((b) => b.classList.toggle("on", b.dataset.hos === ho.scope));
  const { k, asc } = ho.sort, col = HO_COLS.find((c) => c[0] === k);
  const rows = ho.d.countries.filter((c) => ho.scope === "all" || c.top25).sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("ho-table").innerHTML = `<table><thead><tr><th>Country</th><th>Latest</th>${HO_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-ho="${esc(c.iso3)}" class="${c.iso3 === ho.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      <td class="muted">${esc(c.last_q)}</td>${HO_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderHoDetail() {
  const c = ho.by[ho.sel], el = document.getElementById("ho-detail");
  if (!c || !el) return;
  const pti = c.price_income_vs_avg, ptr = c.price_rent_vs_avg;
  const val = pti ? (pti.value >= 120 ? "expensive relative to incomes" : pti.value <= 90 ? "cheap relative to incomes" : "close to its long-run relation to incomes") : null;
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2><div class="muted">Residential property prices, latest ${esc(c.last_q)}</div></div></div>
    <div class="bd-stats">
      <div><span class="l">Real price change, 1 year</span><span class="v">${hoS(c.real_yoy)} <span class="muted">nominal ${c.nominal_yoy != null ? (c.nominal_yoy > 0 ? "+" : "") + c.nominal_yoy.toFixed(1) + "%" : "—"}</span></span></div>
      <div><span class="l">Real change, 5 / 10 years</span><span class="v">${hoS(c.real_5y, 0)} / ${hoS(c.real_10y, 0)}</span></div>
      <div><span class="l">Versus the real peak</span><span class="v">${c.from_peak > -0.5 ? "At a record high" : hoS(c.from_peak, 0)} <span class="muted">peak ${esc(c.peak_q)}</span></span></div>
      <div><span class="l">Price-to-income</span><span class="v">${pti ? hoN(pti.value) + "%" : na} <span class="muted">${pti ? "of its long-run average: " + val : "not in OECD data"}</span></span></div>
      <div><span class="l">Price-to-rent</span><span class="v">${ptr ? hoN(ptr.value) + "%" : na} <span class="muted">${ptr ? "of its long-run average" : ""}</span></span></div>
      <div><span class="l">Household debt</span><span class="v">${c.hh_debt ? hoN(c.hh_debt.value) + "% of GDP" : na} <span class="muted">${c.hh_debt?.change_10y != null ? (c.hh_debt.change_10y > 0 ? "+" : "") + c.hh_debt.change_10y + " pts in 10 years" : ""}</span></span></div>
      <div><span class="l">Recurrent property taxes</span><span class="v">${c.property_tax ? c.property_tax.value.toFixed(2) + "% of GDP" : na}</span></div>
      <div><span class="l">Prices vs interest rates</span><span class="v">${c.rate_corr != null ? "r = " + c.rate_corr.toFixed(2) : na} <span class="muted">${c.rate_corr != null ? (c.rate_corr <= -0.3 ? "higher rates were followed by weaker prices" : c.rate_corr >= 0.3 ? "prices and rates rose together (booms raise rates)" : "little relation") : ""}</span></span></div>
    </div>
    <h3>House prices since 2000 <span class="muted">(index, 2010 = 100)</span></h3>
    <div class="legend"><span><span class="sw" style="background:var(--k-pres)"></span>Real (after inflation)</span><span><span class="sw" style="background:var(--k-leg)"></span>Nominal</span></div>
    <div class="chart" id="ho-chart"></div>`;
  const qx = (s) => (s || []).map(([q, v]) => [+q.slice(0, 4) + (+q.slice(-1) - 1) / 4, v, q]);
  if (typeof dbLines === "function") dbLines(document.getElementById("ho-chart"), [
    { name: "Real", color: "var(--k-pres)", pts: qx(c.real_series) }, { name: "Nominal", color: "var(--k-leg)", pts: qx(c.nominal_series) },
  ], { refs: [[100, "2010"]], yFmt: (v) => v.toFixed(0), monthly: true });
}

function renderHoCorr() {
  const d = ho.d, el = document.getElementById("ho-corr");
  el.innerHTML = `<p class="muted intro">Each bar is the correlation (r, from −1 to +1) between a factor and how much real house prices changed over the last five years, across ${d.countries.length} countries. Solid bars are statistically meaningful at roughly the 95% level; faint bars could be chance.</p>
    <div class="div-list">${d.correlations.map((x) => `<div class="div-row static">
      <span class="bl">${esc(x.label)} <span class="muted">n=${x.n}</span></span>
      <span class="div-track"><span class="div-mid"></span><span class="div-bar ${x.r >= 0 ? "up" : "down"}" style="${x.r >= 0 ? `left:50%;width:${50 * x.r}%` : `left:${50 + 50 * x.r}%;width:${-50 * x.r}%`};opacity:${x.significant ? 1 : 0.35}"></span></span>
      <span class="bp">${x.r > 0 ? "+" : ""}${x.r.toFixed(2)}</span></div>`).join("")}</div>
    <p class="caption">Within countries over time: in ${d.rate_corr_negative} of ${d.rate_corr_n} countries, a higher central-bank rate was followed four quarters later by weaker real price growth (median r = ${d.rate_corr_median?.toFixed(2)}). Correlation is not causation: fast-growing, higher-inflation economies tend to see both rising incomes and rising house prices.</p>`;
}
