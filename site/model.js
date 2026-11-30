"use strict";
/* Econometric model bundle: Forecasts, Recession risk, Scenarios, Data & track record.
   Data: data/model.json + data/model/*.csv (scripts/model.py). Reuses dbLines() from debt.js.
   Statistical projections, not investment advice. */

const md = { d: null, by: {}, sel: "USA", shock: "oil", size: 30, sortRec: "prob" };
const mdN = (v, d = 1) => (v == null ? na : (+v).toFixed(d));
const mdS = (v, d = 1) => (v == null ? na : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(+v).toFixed(d));
const qx = (q) => +q.slice(0, 4) + (+q.slice(-1) - 1) / 4;
const MD_SHOCKS = {
  oil: { label: "Oil price rises", unit: "%", min: 10, max: 80, step: 10, def: 30, per: 10, note: "A one-off jump in the Brent price that is not reversed." },
  rate: { label: "Central bank raises its rate", unit: " pt", min: 0.25, max: 3, step: 0.25, def: 1, per: 1, note: "A surprise rise in the policy rate, beyond what growth and inflation alone would explain." },
  us: { label: "US slowdown (e.g. tariffs, recession)", unit: " pt", min: 0.5, max: 4, step: 0.5, def: 1, per: 1, note: "US growth lower by this much (annualised) for four quarters; other countries feel it through their exports to the US." },
  china: { label: "China slowdown", unit: " pt", min: 0.5, max: 4, step: 0.5, def: 1, per: 1, note: "China's growth lower by this much for four quarters, passed on through exports to China." },
  partners: { label: "Global trade slowdown", unit: " pt", min: 0.5, max: 4, step: 0.5, def: 1, per: 1, note: "Growth of all trading partners lower by this much for four quarters." },
};

async function initModel() {
  try { md.d = await fetch("data/model.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch {
    for (const t of ["forecast", "recession", "scenario", "modeldata"]) document.getElementById("pane-" + t)?.insertAdjacentHTML("afterbegin", '<div class="panel empty">Model results not available yet.</div>');
    return;
  }
  for (const c of md.d.countries) md.by[c.iso3] = c;
  document.addEventListener("click", (ev) => {
    const p = ev.target.closest("[data-md]");
    if (!p || !p.closest(".md-pane")) return;
    md.sel = p.dataset.md; setTabSub(md.sel); renderMd(tabState.active);
  });
  const sel = document.getElementById("md-shock");
  sel.innerHTML = Object.entries(MD_SHOCKS).map(([k, s]) => `<option value="${k}">${esc(s.label)}</option>`).join("");
  sel.addEventListener("change", () => { md.shock = sel.value; const s = MD_SHOCKS[md.shock]; const sl = document.getElementById("md-size"); sl.min = s.min; sl.max = s.max; sl.step = s.step; sl.value = md.size = s.def; renderScenario(); });
  document.getElementById("md-size").addEventListener("input", (ev) => { md.size = +ev.target.value; renderScenario(); });
  const show = (name, sub) => { if (sub && md.by[sub]) md.sel = sub; renderMd(name); };
  show(tabState.active, tabState.sub);
  document.addEventListener("tabshow", (ev) => show(ev.detail.name, ev.detail.sub));
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => renderMd(tabState.active), 150); });
}

function renderMd(tab) {
  if (tab === "forecast") renderForecast();
  else if (tab === "recession") renderRecession();
  else if (tab === "scenario") renderScenario();
  else if (tab === "modeldata") renderModelData();
}

function mdPicker(id) {
  document.getElementById(id).innerHTML = md.d.countries.map((c) =>
    `<button class="pick" data-md="${esc(c.iso3)}" aria-pressed="${c.iso3 === md.sel}">${esc(c.name)}</button>`).join("");
}

// calendar-year averages from quarterly values (history + forecast)
function mdAnnual(hist, quarters, mean) {
  const all = {};
  for (const [q, v] of hist) all[q] = v;
  quarters.forEach((q, i) => (all[q] = mean[i]));
  const out = {};
  for (const q of Object.keys(all)) (out[q.slice(0, 4)] ||= []).push(all[q]);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v.length === 4).map(([y, v]) => [y, v.reduce((a, b) => a + b, 0) / 4]));
}

/* ---------------- Forecasts ---------------- */
function renderForecast() {
  const d = md.d;
  const y1 = String(+d.countries[0].last_q.slice(0, 4) + 1);
  document.getElementById("md-fc-overview").innerHTML = `<table><thead><tr><th>Economy</th><th class="num">Latest data</th>
    <th class="num">Growth ${y1}: model</th><th class="num">IMF</th><th class="num">OECD</th><th class="num">Inflation in a year</th><th class="num">Policy rate in a year</th><th class="num">Recession risk</th></tr></thead>
    <tbody>${d.countries.map((c) => {
      const yy = String(+c.last_q.slice(0, 4) + 1);
      const imf = c.imf?.growth?.[yy], oe = c.oecd?.GDPV_ANNPCT?.[yy], m = c.annual_growth?.[yy];
      return `<tr data-md="${esc(c.iso3)}" class="${c.iso3 === md.sel ? "on" : ""}"><td>${esc(c.name)}</td><td class="num muted">${esc(c.last_q)}</td>
        <td class="num"><strong>${mdN(m)}%</strong></td><td class="num">${mdN(imf)}%</td><td class="num">${mdN(oe)}%</td>
        <td class="num">${mdN(c.forecast.pi.mean[3])}%</td><td class="num">${c.forecast.r ? mdN(c.forecast.r.mean[3], 2) + "%" : na}</td>
        <td class="num">${c.recession ? Math.round(100 * c.recession.prob) + "%" : na}</td></tr>`;
    }).join("")}</tbody></table>`;
  mdPicker("md-fc-pick");
  const c = md.by[md.sel], el = document.getElementById("md-fc-detail");
  if (!c) return;
  const f = c.forecast, years = [String(+c.last_q.slice(0, 4)), String(+c.last_q.slice(0, 4) + 1)];
  const infl = mdAnnual(f.pi.history, f.pi.quarters, f.pi.mean);
  const un = f.u ? mdAnnual(f.u.history, f.u.quarters, f.u.mean) : {};
  el.innerHTML = `<div class="bd-head"><div><h2>${esc(c.name)}</h2><div class="muted">Data to ${esc(c.last_q)} · model estimated on ${c.n} quarters (${esc(c.sample[0])}–${esc(c.sample[1])})</div></div></div>
    <table class="md-cmp"><thead><tr><th></th>${years.map((y) => `<th class="num">${y} model</th><th class="num">${y} IMF</th><th class="num">${y} OECD</th>`).join("")}</tr></thead><tbody>
      <tr><td>GDP growth</td>${years.map((y) => `<td class="num"><strong>${mdN(c.annual_growth?.[y])}%</strong></td><td class="num">${mdN(c.imf?.growth?.[y])}%</td><td class="num">${mdN(c.oecd?.GDPV_ANNPCT?.[y])}%</td>`).join("")}</tr>
      <tr><td>Inflation</td>${years.map((y) => `<td class="num"><strong>${mdN(infl[y])}%</strong></td><td class="num">${mdN(c.imf?.inflation?.[y])}%</td><td class="num">${mdN(c.oecd?.CPI_YTYPCT?.[y])}%</td>`).join("")}</tr>
      <tr><td>Unemployment</td>${years.map((y) => `<td class="num"><strong>${un[y] != null ? mdN(un[y]) + "%" : na}</strong></td><td class="num">${mdN(c.imf?.unemp?.[y])}%</td><td class="num">${mdN(c.oecd?.UNR?.[y])}%</td>`).join("")}</tr>
    </tbody></table>
    <ul class="reasons">${c.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    <div class="md-charts">${c.endog.map((v) => `<div><h3>${esc(md.d.labels[v])}</h3>
      <div class="legend"><span><span class="sw" style="background:var(--k-pres)"></span>Actual</span><span><span class="sw" style="background:var(--k-leg)"></span>Model projection</span><span><span class="sw dashed"></span>68% range</span></div>
      <div class="chart" id="md-ch-${v}"></div></div>`).join("")}</div>`;
  for (const v of c.endog) {
    const s = f[v], last = s.history[s.history.length - 1];
    const fut = (arr) => [[qx(last[0]), last[1], last[0]], ...s.quarters.map((q, i) => [qx(q), arr[i], q])];
    if (typeof dbLines === "function") dbLines(document.getElementById("md-ch-" + v), [
      { name: "Actual", color: "var(--k-pres)", pts: s.history.map(([q, val]) => [qx(q), val, q]) },
      { name: "Projection", color: "var(--k-leg)", pts: fut(s.mean) },
      { name: "Upper 68%", color: "var(--muted)", pts: fut(s.p84) },
      { name: "Lower 68%", color: "var(--muted)", pts: fut(s.p16) },
    ], { proj: qx(s.quarters[0]), yFmt: (x) => x.toFixed(1), monthly: true, refs: v === "g" ? [[0, ""]] : [] });
  }
}

/* ---------------- Recession risk ---------------- */
function renderRecession() {
  const d = md.d, R = d.recession || {};
  const rows = d.countries.filter((c) => c.recession).sort((a, b) => b.recession.prob - a.recession.prob);
  const st = (p) => (p >= 0.3 ? "concern" : p >= 0.2 ? "watch" : "ok");
  document.getElementById("md-rec-stats").innerHTML = `
    <div><span class="l">Typical chance in any quarter</span><span class="v">${Math.round(100 * (R.base_rate || 0))}%</span></div>
    <div><span class="l">Recessions in the sample</span><span class="v">${R.events ?? na} <span class="muted">quarters before a start, of ${R.n ?? "—"}</span></span></div>
    <div><span class="l">How well it separates (AUC)</span><span class="v">${mdN(R.auc, 2)} <span class="muted">0.5 = coin flip, 1 = perfect</span></span></div>`;
  document.getElementById("md-rec-list").innerHTML = `<div class="bars">${rows.map((c) => `
    <button class="bar-row usp${c.iso3 === md.sel ? " on" : ""}" data-md="${esc(c.iso3)}">
      <span class="bl">${esc(c.name)}</span>
      <span class="bt"><span class="bf" style="width:${Math.min(100, 200 * c.recession.prob)}%;background:var(--st-${st(c.recession.prob)})"></span></span>
      <span class="bp">${Math.round(100 * c.recession.prob)}%</span><span class="bv"><span class="st st-${st(c.recession.prob)}">${st(c.recession.prob) === "concern" ? "■ High" : st(c.recession.prob) === "watch" ? "▲ Elevated" : "● Normal"}</span></span></button>`).join("")}</div>
    <p class="caption">Chance that a technical recession (two quarters of falling GDP) starts within the next four quarters. Bars are drawn on a 0–50% scale.</p>`;
  const c = md.by[md.sel], el = document.getElementById("md-rec-detail");
  if (!c || !c.recession) { el.innerHTML = '<div class="empty">No yield-curve data for this economy, so no recession estimate.</div>'; return; }
  const r = c.recession, max = Math.max(...r.contrib.map((x) => Math.abs(x.push)), 0.1);
  el.innerHTML = `<h2>${esc(c.name)}: ${Math.round(100 * r.prob)}% <span class="muted">(${esc(r.q)})</span></h2>
    <div class="two"><div><h3>What drives the estimate</h3>
      <div class="div-list">${r.contrib.map((x) => `<div class="div-row static"><span class="bl">${esc(x.label)} <span class="muted">${mdN(x.value)}${x.imputed ? " (no data: average used)" : ""}</span></span>
        <span class="div-track"><span class="div-mid"></span><span class="div-bar ${x.push >= 0 ? "up" : "down"}" style="${x.push >= 0 ? `left:50%;width:${(50 * x.push) / max}%` : `left:${50 + (50 * x.push) / max}%;width:${(-50 * x.push) / max}%`}"></span></span>
        <span class="bp">${x.push >= 0 ? "raises" : "lowers"}</span></div>`).join("")}</div>
      <p class="caption">Orange pushes the risk up, blue down, relative to an average quarter.</p></div>
      <div><h3>Estimated risk over time</h3><div class="chart" id="md-rec-hist"></div>
        <p class="caption">Technical recessions since 2000 began in: ${r.recessions.length ? r.recessions.map(esc).join(", ") : "none"}.</p></div></div>`;
  if (typeof dbLines === "function") dbLines(document.getElementById("md-rec-hist"), [{ name: "Recession risk", color: "var(--k-leg)", pts: r.history.map(([q, p]) => [qx(q), 100 * p, q]) }],
    { yFmt: (x) => x.toFixed(0) + "%", monthly: true, zero: true });
}

/* ---------------- Scenarios ---------------- */
function renderScenario() {
  const s = MD_SHOCKS[md.shock], k = md.size / s.per;
  document.getElementById("md-size-l").textContent = `${md.size}${s.unit}`;
  document.getElementById("md-shock-note").textContent = s.note;
  const resp = (c) => c.scenarios?.[md.shock];
  const avg = (a, i0, i1) => a.slice(i0, i1).reduce((x, y) => x + y, 0) / (i1 - i0);
  const rows = md.d.countries.filter(resp).map((c) => {
    const r = resp(c);
    return { c, g: k * avg(r.g, 0, 4), pi: k * avg(r.pi, 0, 8), med: r.g20_median };
  }).sort((a, b) => a.g - b.g);
  const max = Math.max(...rows.map((x) => Math.abs(x.g)), 0.05), maxP = Math.max(...rows.map((x) => Math.abs(x.pi)), 0.05);
  document.getElementById("md-sc-list").innerHTML = `<table><thead><tr><th>Economy</th><th>Growth, next 4 quarters (pt)</th><th class="num"></th><th>Inflation, next 2 years (pt)</th><th class="num"></th></tr></thead><tbody>${rows.map((x) => `
    <tr data-md="${esc(x.c.iso3)}" class="${x.c.iso3 === md.sel ? "on" : ""}"><td>${esc(x.c.name)}${x.med ? ' <span class="badge" title="The country-specific estimate was implausible; the median G20 response is shown">G20 avg</span>' : ""}${md.shock === "us" || md.shock === "china" ? (x.c.scenarios[md.shock + "_weight"] != null ? ` <span class="muted">${x.c.scenarios[md.shock + "_weight"]}% of exports</span>` : "") : ""}</td>
      <td><span class="div-track mini"><span class="div-mid"></span><span class="div-bar ${x.g >= 0 ? "up" : "down"}" style="${x.g >= 0 ? `left:50%;width:${(50 * x.g) / max}%` : `left:${50 + (50 * x.g) / max}%;width:${(-50 * x.g) / max}%`}"></span></span></td><td class="num">${mdS(x.g, 2)}</td>
      <td><span class="div-track mini"><span class="div-mid"></span><span class="div-bar ${x.pi >= 0 ? "up" : "down"}" style="${x.pi >= 0 ? `left:50%;width:${(50 * x.pi) / maxP}%` : `left:${50 + (50 * x.pi) / maxP}%;width:${(-50 * x.pi) / maxP}%`}"></span></span></td><td class="num">${mdS(x.pi, 2)}</td></tr>`).join("")}</tbody></table>
    <p class="caption">Average change versus the baseline forecast, in percentage points: growth over the first four quarters (annualised), inflation over two years. Sorted from hardest hit.</p>`;
  const c = md.by[md.sel], r = c && resp(c);
  const el = document.getElementById("md-sc-detail");
  if (!r) { el.innerHTML = ""; return; }
  el.innerHTML = `<h3>${esc(c.name)}: response over two years ${r.g20_median ? '<span class="badge">G20 median response</span>' : ""}</h3>
    <div class="legend">${["g", "pi", "r"].filter((v) => r[v]).map((v, i) => `<span><span class="sw" style="background:var(--p${i + 1})"></span>${esc(md.d.labels[v])}</span>`).join("")}</div>
    <div class="chart" id="md-sc-chart"></div>`;
  const qs = c.forecast.g.quarters;
  if (typeof dbLines === "function") dbLines(document.getElementById("md-sc-chart"), ["g", "pi", "r"].filter((v) => r[v]).map((v, i) => ({
    name: md.d.labels[v], color: `var(--p${i + 1})`, pts: r[v].map((x, h) => [qx(qs[h]), k * x, qs[h]]) })), { yFmt: (x) => mdS(x, 2), monthly: true, refs: [[0, ""]] });
}

/* ---------------- Data & track record ---------------- */
function renderModelData() {
  const d = md.d, f = d.fields;
  document.getElementById("md-dl").innerHTML = `<p><a class="btn" href="data/model/panel.csv" download>Download the full panel (CSV)</a></p>
    <div class="picker">${d.countries.map((c) => `<a class="pick" href="data/model/${esc(c.iso3)}.csv" download>${esc(c.name)}.csv</a>`).join("")}</div>`;
  const keys = Object.keys(f);
  document.getElementById("md-cov").innerHTML = `<table><thead><tr><th>Economy</th>${keys.map((k) => `<th class="num">${esc(f[k].replace(/_/g, " "))}</th>`).join("")}</tr></thead><tbody>${
    Object.entries(d.coverage).map(([iso, cv]) => `<tr><td>${esc(md.by[iso]?.name || iso)}</td>${keys.map((k) => `<td class="num">${cv[k] ? `<span class="muted">${esc(cv[k][0].slice(0, 4))}–${esc(cv[k][1])}</span>` : na}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const verdict = (t) => (t.model == null ? "" : t.model < 0.9 * Math.min(t.no_change ?? 1e9, t.hist_mean ?? 1e9) ? '<span class="pos">better</span>' : t.model <= 1.05 * Math.min(t.no_change ?? 1e9, t.hist_mean ?? 1e9) ? "about the same" : '<span class="neg">worse</span>');
  document.getElementById("md-track").innerHTML = `<table><thead><tr><th>Economy</th><th>Variable</th><th class="num">Horizon</th><th class="num">Model error</th><th class="num">"No change" error</th><th class="num">"Long-run average" error</th><th>Model vs best simple rule</th><th class="num">Forecasts tested</th></tr></thead><tbody>${
    d.countries.filter((c) => c.track).flatMap((c) => ["g", "pi"].flatMap((v) => ["1", "4"].map((h) => {
      const t = c.track[v][h];
      return `<tr><td>${esc(c.name)}</td><td>${v === "g" ? "GDP growth" : "Inflation"}</td><td class="num">${h}Q</td><td class="num">${mdN(t.model, 2)}</td><td class="num">${mdN(t.no_change, 2)}</td><td class="num">${t.hist_mean != null ? mdN(t.hist_mean, 2) : na}</td><td>${verdict(t)}</td><td class="num">${t.n}</td></tr>`;
    }))).join("")}</tbody></table>`;
}
