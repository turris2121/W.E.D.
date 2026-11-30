"use strict";
/* Stock market indices tab (Industry): daily US/Japan benchmarks and the VIX (FRED), monthly national
   share-price indices for ~48 countries (OECD) with local-currency and US-dollar returns.
   Reuses dbLines() from debt.js. Data: data/stocks.json (scripts/stocks.py). Not investment advice. */

const sk = { d: null, daily: "SP500", sel: "USA", scope: "top", sort: { k: "y1", asc: false } };
const skC = (v, d = 1) => (v == null ? na : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${(+v).toFixed(d)}%</span>`);
const SK_COLS = [
  ["m1", "1 month", (c) => c.m1, (c) => skC(c.m1)],
  ["y1", "1 year", (c) => c.y1, (c) => skC(c.y1)],
  ["y1u", "1 year in US$", (c) => c.y1_usd, (c) => skC(c.y1_usd)],
  ["y5", "5 years", (c) => c.y5, (c) => skC(c.y5, 0)],
  ["y5u", "5 years in US$", (c) => c.y5_usd, (c) => skC(c.y5_usd, 0)],
  ["y10", "10 years", (c) => c.y10, (c) => skC(c.y10, 0)],
  ["peak", "Below peak", (c) => c.from_peak, (c) => (c.from_peak > -0.5 ? '<span class="muted">at peak</span>' : skC(c.from_peak, 0))],
];

async function initStocks() {
  try { sk.d = await fetch("data/stocks.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-stocks").insertAdjacentHTML("afterbegin", '<div class="panel empty">Stock data not available yet.</div>'); return; }
  const pane = document.getElementById("pane-stocks");
  pane.addEventListener("click", (ev) => {
    const dc = ev.target.closest("[data-skd]"), th = ev.target.closest("th[data-k]"), sc = ev.target.closest("[data-sks]"), row = ev.target.closest("[data-sk]");
    if (dc) { sk.daily = dc.dataset.skd; renderSkDaily(); return; }
    if (th) { const k = th.dataset.k; sk.sort = { k, asc: sk.sort.k === k ? !sk.sort.asc : false }; renderSkTable(); return; }
    if (sc) { sk.scope = sc.dataset.sks; renderSkTable(); return; }
    if (row) { sk.sel = row.dataset.sk; setTabSub(sk.sel); renderSkTable(); renderSkDetail(); document.getElementById("sk-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => { if (sub && sk.d.countries.some((c) => c.area === sub)) sk.sel = sub; renderSkDaily(); renderSkTable(); renderSkDetail(); };
  if (tabState.active === "stocks") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "stocks") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "stocks") { renderSkDaily(); renderSkDetail(); } }, 150); });
}

function renderSkDaily() {
  const d = sk.d.daily;
  document.getElementById("sk-cards").innerHTML = d.map((x) => {
    const vix = x.id === "VIXCLS";
    return `<button class="sk-card${x.id === sk.daily ? " on" : ""}" data-skd="${esc(x.id)}">
      <span class="sk-n">${esc(x.name)}</span>
      <span class="sk-v">${x.value.toLocaleString("en", { maximumFractionDigits: vix ? 2 : 0 })}</span>
      <span class="sk-ch">${vix ? `<span class="muted">${x.value < 15 ? "calm" : x.value < 25 ? "normal" : x.value < 35 ? "stressed" : "panic"}</span>` : `1 day ${skC(x.d1)} · YTD ${skC(x.ytd)}`}</span>
    </button>`;
  }).join("");
  const x = d.find((v) => v.id === sk.daily) || d[0];
  if (!x) return;
  const vix = x.id === "VIXCLS";
  document.getElementById("sk-daily-detail").innerHTML = `
    <div class="bd-stats compact">
      <div><span class="l">Last close (${esc(fmtDate(x.date))})</span><span class="v">${x.value.toLocaleString("en", { maximumFractionDigits: 2 })}</span></div>
      <div><span class="l">1 week / 1 month</span><span class="v">${skC(x.w1)} / ${skC(x.m1)}</span></div>
      <div><span class="l">Year to date / 1 year</span><span class="v">${skC(x.ytd)} / ${skC(x.y1)}</span></div>
      <div><span class="l">5 years</span><span class="v">${skC(x.y5, 0)}</span></div>
      ${vix ? "" : `<div><span class="l">Below its high</span><span class="v">${x.from_peak > -0.5 ? "At a record" : skC(x.from_peak)}</span></div>
      <div><span class="l">Volatility (1 year)</span><span class="v">${x.volatility_1y}% <span class="muted">annualised</span></span></div>`}
    </div>
    <h3>${esc(x.name)}, about the last 18 months</h3><div class="chart" id="sk-daily-chart"></div>
    ${vix ? '<p class="caption">The VIX is the volatility that options traders expect for the S&P 500 over the next 30 days. Below 15 is calm, 15–25 normal, above 30 stressed; it spikes in sell-offs (above 80 in 2008 and March 2020).</p>' : ""}`;
  const pts = x.series.map(([dte, v]) => { const t = new Date(dte + "T00:00:00Z"); return [t.getUTCFullYear() + (t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 31557600000, v, dte]; });
  if (typeof dbLines === "function") dbLines(document.getElementById("sk-daily-chart"), [{ name: x.name, color: "var(--k-pres)", pts }],
    { yFmt: (v) => v.toLocaleString("en", { maximumFractionDigits: vix ? 1 : 0 }), monthly: true, refs: vix ? [[20, ""]] : [] });
}

function renderSkTable() {
  document.querySelectorAll("#sk-scope button").forEach((b) => b.classList.toggle("on", b.dataset.sks === sk.scope));
  const { k, asc } = sk.sort, col = SK_COLS.find((c) => c[0] === k);
  const rows = sk.d.countries.filter((c) => sk.scope === "all" || c.top25).sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("sk-table").innerHTML = `<table><thead><tr><th>Market</th><th>Main index</th>${SK_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-sk="${esc(c.area)}" class="${c.area === sk.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      <td class="muted">${esc(c.benchmark || "")}</td>${SK_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderSkDetail() {
  const c = sk.d.countries.find((x) => x.area === sk.sel), el = document.getElementById("sk-detail");
  if (!c || !el) return;
  const fx = c.y5 != null && c.y5_usd != null ? c.y5 - c.y5_usd : null;
  el.innerHTML = `<div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2>
      <div class="muted">National share-price index (OECD, monthly, latest ${esc(c.month)})${c.benchmark ? " · best-known index: " + esc(c.benchmark) : ""}</div></div></div>
    <div class="bd-stats compact">
      <div><span class="l">1 year</span><span class="v">${skC(c.y1)} <span class="muted">in US$ ${c.y1_usd != null ? (c.y1_usd > 0 ? "+" : "") + c.y1_usd + "%" : "—"}</span></span></div>
      <div><span class="l">5 years</span><span class="v">${skC(c.y5, 0)} <span class="muted">in US$ ${c.y5_usd != null ? (c.y5_usd > 0 ? "+" : "") + c.y5_usd + "%" : "—"}</span></span></div>
      <div><span class="l">10 / 20 years</span><span class="v">${skC(c.y10, 0)} / ${skC(c.y20, 0)}</span></div>
      <div><span class="l">Below its peak</span><span class="v">${c.from_peak > -0.5 ? "At a record" : skC(c.from_peak, 0)} <span class="muted">peak ${esc(c.peak)}</span></span></div>
    </div>
    ${fx != null && Math.abs(fx) >= 15 ? `<p class="muted">The currency ${fx > 0 ? "lost" : "gained"} value against the dollar over five years, so a dollar investor earned ${fx > 0 ? "much less" : "more"} than the local index shows.</p>` : ""}
    <h3>Index over ten years <span class="muted">(2015 = 100, local currency)</span></h3><div class="chart" id="sk-chart"></div>`;
  const pts = c.series.map(([m, v]) => [+m.slice(0, 4) + (+m.slice(5, 7) - 1) / 12, v, m]);
  if (typeof dbLines === "function") dbLines(document.getElementById("sk-chart"), [{ name: c.name, color: "var(--k-pres)", pts }], { yFmt: (v) => v.toFixed(0), monthly: true, refs: [[100, "2015"]] });
}
