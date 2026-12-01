"use strict";
/* Purchasing power tab (Society): what each economic class lives on (World Bank PIP, ~170 countries, PPP $),
   pay before and after tax for low, average and high earners (OECD Taxing Wages), and how much taxes and
   transfers equalize incomes (OECD Income Distribution Database). Reuses dbLines() from debt.js.
   Data: data/purchasing.json (scripts/purchasing.py). */

const pp = { d: null, by: {}, sel: "USA", scope: "top", unit: "day", sort: { k: "q1", asc: false }, tsort: { k: "avg", asc: false } };
const PP_UNIT = { day: [1, "a day"], month: [365 / 12, "a month"], year: [365, "a year"] };
const PP_CLASS = ["Poorest 20%", "Lower-middle 20%", "Middle 20%", "Upper-middle 20%", "Richest 20%"];
const PP_BAND_COLOR = { "Extreme poor": "var(--k-leg)", "Poor": "#e8a33d", "Vulnerable": "var(--muted)", "Middle class": "var(--k-pres)", "Rich": "#6b4fbb" };
const ppMoney = (v, unit = pp.unit) => {
  if (v == null) return na;
  const x = v * PP_UNIT[unit][0];
  return "$" + (x >= 1000 ? Math.round(x).toLocaleString("en") : x >= 100 ? x.toFixed(0) : x.toFixed(x >= 10 ? 1 : 2));
};
const ppBand = (v) => (pp.d.bands.find(([, lo, hi]) => v >= lo && (hi == null || v < hi)) || ["Rich"])[0];
const PP_COLS = [
  ["q1", "Poorest 20%", (c) => c.q_day?.[0]], ["q2", "Lower-middle", (c) => c.q_day?.[1]], ["q3", "Middle 20%", (c) => c.q_day?.[2]],
  ["q4", "Upper-middle", (c) => c.q_day?.[3]], ["q5", "Richest 20%", (c) => c.q_day?.[4]], ["t10", "Top 10%", (c) => c.top10_day],
];

async function initPurchasing() {
  try { pp.d = await fetch("data/purchasing.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-purchasing").insertAdjacentHTML("afterbegin", '<div class="panel empty">Purchasing-power data not available yet.</div>'); return; }
  for (const c of pp.d.countries) pp.by[c.iso3] = c;
  const pane = document.getElementById("pane-purchasing");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]"), sc = ev.target.closest("[data-pps]"), un = ev.target.closest("[data-ppu]"), row = ev.target.closest("[data-pp]");
    if (th && th.closest("#pp-table")) { const k = th.dataset.k; pp.sort = { k, asc: pp.sort.k === k ? !pp.sort.asc : false }; renderPpTable(); return; }
    if (th && th.closest("#pp-tax")) { const k = th.dataset.k; pp.tsort = { k, asc: pp.tsort.k === k ? !pp.tsort.asc : false }; renderPpTax(); return; }
    if (sc) { pp.scope = sc.dataset.pps; renderPpTable(); return; }
    if (un) { pp.unit = un.dataset.ppu; renderPpTable(); renderPpDetail(); return; }
    if (row) { pp.sel = row.dataset.pp; setTabSub(pp.sel); renderPpTable(); renderPpTax(); renderPpDetail(); document.getElementById("pp-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => { if (sub && pp.by[sub]) pp.sel = sub; renderPpTable(); renderPpDetail(); renderPpTax(); renderPpRedist(); };
  if (tabState.active === "purchasing") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "purchasing") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "purchasing") { renderPpDetail(); renderPpRedist(); } }, 150); });
}

function ppSorted(rows, sort, cols) {
  const col = cols.find((c) => c[0] === sort.k) || cols[0];
  return rows.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return sort.asc ? va - vb : vb - va;
  });
}

function renderPpTable() {
  document.querySelectorAll("#pp-scope button").forEach((b) => b.classList.toggle("on", b.dataset.pps === pp.scope));
  document.querySelectorAll("#pp-unit button").forEach((b) => b.classList.toggle("on", b.dataset.ppu === pp.unit));
  const cols = [...PP_COLS, ["palma", "Richest 10% vs poorest 40%", (c) => c.palma]];
  const rows = ppSorted(pp.d.countries.filter((c) => c.q_day && (pp.scope === "all" || c.top25)), pp.sort, cols);
  const { k, asc } = pp.sort;
  document.getElementById("pp-table").innerHTML = `<table><thead><tr><th>Country</th>${cols.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-pp="${esc(c.iso3)}" class="${c.iso3 === pp.sel ? "on" : ""}">
      <td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)} <span class="muted">${c.year}${c.welfare === "consumption" ? " · spending" : ""}</span></td>
      ${PP_COLS.map((cl) => { const v = cl[2](c); return `<td class="num"><span class="pp-dot" style="background:${PP_BAND_COLOR[ppBand(v)]}"></span>${ppMoney(v)}</td>`; }).join("")}
      <td class="num">${c.palma != null ? c.palma.toFixed(1) + "×" : na}</td></tr>`).join("")}</tbody></table>`;
}

// The country whose average person lives closest to a given level (same kind of survey when possible)
function ppLookalike(v, self) {
  const pop = (iso) => (typeof state !== "undefined" ? state.countries.find((x) => x.iso3 === iso)?.economy?.population : null) || 0;
  const C = pp.d.countries.filter((c) => c.mean_day && c.iso3 !== self.iso3 && pop(c.iso3) >= 5e6); // familiar countries only
  const near = (pool) => pool.reduce((best, c) => (Math.abs(Math.log(c.mean_day / v)) < Math.abs(Math.log(best.mean_day / v)) ? c : best), pool[0]);
  const same = near(C.filter((c) => c.welfare === self.welfare)); // prefer the same kind of survey (income vs spending)
  return same && Math.abs(Math.log(same.mean_day / v)) <= Math.log(1.25) ? same : near(C);
}

function ppInsights(c) {
  const out = [];
  if (c.q_day) {
    const ratio = c.q_day[4] / c.q_day[0];
    out.push(`The richest fifth lives on ${ratio.toFixed(1)} times what the poorest fifth does.`);
    const lo = ppLookalike(c.q_day[0], c), hi = ppLookalike(c.q_day[4], c);
    if (lo) out.push(`The poorest 20% here live about as well as the average person in ${lo.flag || ""} ${lo.name} (${ppMoney(lo.mean_day, "day")} a day).`);
    if (hi) out.push(`The richest 20% live about as well as the average person in ${hi.flag || ""} ${hi.name} (${ppMoney(hi.mean_day, "day")} a day).`);
    const mc = c.bands?.["Middle class"] || 0, poor = (c.bands?.["Poor"] || 0) + (c.bands?.["Extreme poor"] || 0);
    out.push(`Roughly ${mc}% of people live at the global middle-class level ($12–$120 a day)${poor ? ` and about ${poor}% below the $8.30 poverty line used for upper-middle-income countries` : ""}.`);
  }
  const t = c.tax;
  if (t?.average && t?.low && t?.high) {
    const prog = t.low.kept - t.high.kept;
    out.push(prog >= 8 ? `Taxes on pay are clearly progressive: a low earner keeps ${t.low.kept}% of gross pay, a high earner ${t.high.kept}%.`
      : prog >= 3 ? `Taxes on pay are mildly progressive: low earners keep ${t.low.kept}%, high earners ${t.high.kept}%.`
      : `Taxes on pay are nearly flat: low earners keep ${t.low.kept}%, high earners ${t.high.kept}%.`);
    if (t.family && t.family.kept - t.average.kept >= 5) out.push(`Families get substantial support: a one-earner couple with two children keeps ${t.family.kept}% at the average wage, versus ${t.average.kept}% for a single person, thanks to child benefits and tax credits.`);
  }
  const r = c.redistribution;
  if (r?.gini_cut != null) out.push(r.gini_cut >= 30 ? `Taxes and transfers cut inequality a lot (Gini ${r.gini_market} → ${r.gini_disp}, −${r.gini_cut}%).`
    : r.gini_cut >= 15 ? `Taxes and transfers cut inequality moderately (Gini ${r.gini_market} → ${r.gini_disp}, −${r.gini_cut}%).`
    : `Taxes and transfers barely change inequality (Gini ${r.gini_market} → ${r.gini_disp}, −${r.gini_cut}%): most of the gap between classes comes straight from the market.`);
  return out;
}

function renderPpDetail() {
  const c = pp.by[pp.sel], el = document.getElementById("pp-detail");
  if (!c || !el) return;
  const u = PP_UNIT[pp.unit][1];
  const head = `<div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2>
    <div class="muted">${c.year ? `${c.welfare === "income" ? "Household income after taxes and transfers" : "Household spending (consumption)"} per person, survey ${esc(c.survey || "")} ${c.year} · 2021 PPP dollars` : "No household-survey data from the World Bank"}</div></div></div>`;
  const stats = c.q_day ? `<div class="bd-stats compact">
      <div><span class="l">Average person</span><span class="v">${ppMoney(c.mean_day)} <span class="muted">${u}</span></span></div>
      <div><span class="l">Typical person (median)</span><span class="v">${ppMoney(c.median_day)} <span class="muted">${u}</span></span></div>
      <div><span class="l">Gini (0 = equal, 100 = one has all)</span><span class="v">${c.gini ?? na}</span></div>
      <div><span class="l">Richest 10% vs poorest 40%</span><span class="v">${c.palma != null ? c.palma.toFixed(2) + "×" : na}</span></div></div>` : "";
  const max = c.decile_day ? Math.max(...c.decile_day) : 1;
  const bars = c.decile_day ? `<h3>Each tenth of the population, ${esc(u)} per person</h3><div class="bars pp-bars">${c.decile_day.map((v, i) => `<div class="bar-row">
      <span class="bl">${i === 0 ? "Poorest 10%" : i === 9 ? "Richest 10%" : (i * 10) + "–" + (i * 10 + 10) + "%"}</span>
      <span class="bt"><span class="bf" style="width:${(100 * v) / max}%;background:${PP_BAND_COLOR[ppBand(v)]}"></span></span>
      <span class="bp">${ppMoney(v)}</span><span class="bv muted">${esc(ppBand(v))}</span></div>`).join("")}</div>
    <div class="legend" style="margin-top:8px">${pp.d.bands.map(([n, lo, hi]) => `<span><span class="sw" style="background:${PP_BAND_COLOR[n]}"></span>${esc(n)} ${hi == null ? "over $" + lo : "$" + lo + "–" + hi} a day</span>`).join("")}</div>` : "";
  const t = c.tax;
  const taxRow = (lab, x, note) => x ? `<tr><td>${esc(lab)} <span class="muted">${esc(note)}</span></td><td class="num">$${x.gross.toLocaleString("en")}</td><td class="num">$${x.net.toLocaleString("en")}</td>
      <td class="num">${x.kept}%</td><td><span class="pp-keep"><span style="width:${x.kept}%"></span></span></td></tr>` : "";
  const tax = t ? `<h3>Pay before and after tax, ${esc(t.year)} <span class="muted">(PPP dollars a year)</span></h3>
    <div class="table-scroll"><table class="pp-taxt"><thead><tr><th>Worker</th><th class="num">Before tax</th><th class="num">After tax</th><th class="num">Keeps</th><th></th></tr></thead><tbody>
      ${taxRow("Low earner", t.low, "67% of the average wage")}${taxRow("Average earner", t.average, "single")}${taxRow("High earner", t.high, "167% of the average wage")}
      ${taxRow("Family", t.family, "couple, 2 children, one average wage")}</tbody></table></div>
    <p class="caption">After income tax and employee social contributions, plus cash benefits (child benefits, tax credits). ${t.wedge != null ? `Counting the employer's contributions too, ${t.wedge}% of what an average worker costs the employer goes to the state (the tax wedge).` : ""}</p>`
    : '<p class="muted">OECD Taxing Wages covers OECD members only, so before/after-tax pay is not available for this country.</p>';
  const r = c.redistribution;
  const red = r ? `<h3>Before and after taxes and transfers, whole population, ${esc(r.year)}</h3><div class="bd-stats compact">
      <div><span class="l">Inequality (Gini) before → after</span><span class="v">${r.gini_market} → ${r.gini_disp} <span class="muted">−${r.gini_cut}%</span></span></div>
      ${r.pov_market != null ? `<div><span class="l">Relative poverty before → after</span><span class="v">${r.pov_market}% → ${r.pov_disp}%</span></div>` : ""}
      ${r.tax_share != null ? `<div><span class="l">Taxes paid by households</span><span class="v">${r.tax_share}% <span class="muted">of gross income</span></span></div>` : ""}
      ${r.disp_usd ? `<div><span class="l">Average disposable income</span><span class="v">$${r.disp_usd.toLocaleString("en")} <span class="muted">PPP a year per adult-equivalent</span></span></div>` : ""}</div>` : "";
  const ins = ppInsights(c);
  el.innerHTML = `${head}${stats}${ins.length ? `<ul class="fx-read">${ins.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <div class="two"><div>${bars}</div><div>${tax}${red}</div></div>
    ${c.trend && c.trend.length > 2 ? `<h3>Average ${c.welfare === "income" ? "income" : "spending"} per person over time <span class="muted">(PPP $ a day, comparable surveys)</span></h3><div class="chart" id="pp-trend"></div>` : ""}`;
  if (c.trend && c.trend.length > 2 && typeof dbLines === "function")
    dbLines(document.getElementById("pp-trend"), [{ name: c.name, color: "var(--k-pres)", pts: c.trend.map(([y, v]) => [y, v, String(y)]) }], { yFmt: (v) => "$" + v.toFixed(0) });
}

const PP_TCOLS = [
  ["low", "Low earner keeps", (c) => c.tax.low?.kept], ["avg", "Average keeps", (c) => c.tax.average?.kept], ["high", "High earner keeps", (c) => c.tax.high?.kept],
  ["fam", "Family keeps", (c) => c.tax.family?.kept], ["net", "Average take-home (PPP $/yr)", (c) => c.tax.average?.net], ["wedge", "Tax wedge", (c) => c.tax.wedge],
];
function renderPpTax() {
  const rows = ppSorted(pp.d.countries.filter((c) => c.tax), pp.tsort, PP_TCOLS);
  const { k, asc } = pp.tsort;
  document.getElementById("pp-tax").innerHTML = `<table><thead><tr><th>Country</th>${PP_TCOLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-pp="${esc(c.iso3)}" class="${c.iso3 === pp.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      ${PP_TCOLS.map(([key, , f]) => { const v = f(c); return `<td class="num">${v == null ? na : key === "net" ? "$" + v.toLocaleString("en") : v + "%"}</td>`; }).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderPpRedist() {
  const box = document.getElementById("pp-redist");
  const rows = pp.d.countries.filter((c) => c.redistribution?.gini_cut != null).sort((a, b) => b.redistribution.gini_cut - a.redistribution.gini_cut);
  if (!box || !rows.length) return;
  box.innerHTML = `<div class="pp-db">${rows.map((c) => { const r = c.redistribution; return `<div class="pp-db-row${c.iso3 === pp.sel ? " on" : ""}" data-pp="${esc(c.iso3)}" title="${esc(c.name)} ${r.year}: Gini ${r.gini_market} before, ${r.gini_disp} after taxes and transfers">
      <span class="bl"><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</span>
      <span class="pp-db-track"><span class="pp-db-seg" style="left:${r.gini_disp}%;width:${Math.max(0, r.gini_market - r.gini_disp)}%"></span>
        <span class="pp-db-a" style="left:${r.gini_market}%"></span><span class="pp-db-b" style="left:${r.gini_disp}%"></span></span>
      <span class="bp">−${r.gini_cut}%</span></div>`; }).join("")}</div>`;
}
