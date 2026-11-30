"use strict";
/* Exchange rates tab (Government): ~37 currencies against the US dollar (ECB daily reference rates,
   BIS monthly for the rest), the broad dollar index (FRED) and BIS real effective exchange rates.
   Changes are shown as the currency's value against the dollar: + = the currency got stronger.
   Reuses dbLines() from debt.js. Data: data/currencies.json (scripts/currencies.py). */

const fxs = { d: null, sel: "EUR", scope: "top", sort: { k: "ytd", asc: false } };
const fxC = (v, d = 1) => (v == null ? na : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${(+v).toFixed(d)}%</span>`);
const fxN = (v) => (v == null ? na : v >= 1000 ? Math.round(v).toLocaleString("en") : v >= 100 ? v.toFixed(1) : v >= 10 ? v.toFixed(2) : v.toFixed(4));
const fxReer = (r) => (!r ? na : `<span class="${Math.abs(r.vs_10y_avg) < 5 ? "muted" : r.vs_10y_avg > 0 ? "fx-dear" : "fx-cheap"}">${r.vs_10y_avg > 0 ? "+" : ""}${r.vs_10y_avg.toFixed(0)}%</span>`);
const FX_COLS = [
  ["rate", "Per US$1", (c) => c.per_usd, (c) => fxN(c.per_usd)],
  ["w1", "1 week", (c) => c.w1, (c) => fxC(c.w1)],
  ["m1", "1 month", (c) => c.m1, (c) => fxC(c.m1)],
  ["ytd", "This year", (c) => c.ytd, (c) => fxC(c.ytd)],
  ["y1", "1 year", (c) => c.y1, (c) => fxC(c.y1)],
  ["y5", "5 years", (c) => c.y5, (c) => fxC(c.y5, 0)],
  ["y10", "10 years", (c) => c.y10, (c) => fxC(c.y10, 0)],
  ["reer", "Real value vs 10-yr avg", (c) => c.reer?.vs_10y_avg, (c) => fxReer(c.reer)],
  ["vol", "Volatility", (c) => c.volatility_1y, (c) => (c.volatility_1y == null ? na : c.volatility_1y + "%")],
];

async function initCurrencies() {
  try { fxs.d = await fetch("data/currencies.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-currencies").insertAdjacentHTML("afterbegin", '<div class="panel empty">Exchange-rate data not available yet.</div>'); return; }
  const pane = document.getElementById("pane-currencies");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]"), sc = ev.target.closest("[data-fxs]"), row = ev.target.closest("[data-fx]");
    if (th) { const k = th.dataset.k; fxs.sort = { k, asc: fxs.sort.k === k ? !fxs.sort.asc : false }; renderFxTable(); return; }
    if (sc) { fxs.scope = sc.dataset.fxs; renderFxTable(); return; }
    if (row) { fxs.sel = row.dataset.fx; setTabSub(fxs.sel); renderFxTable(); renderFxDetail(); document.getElementById("fx-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  pane.addEventListener("input", (ev) => { if (ev.target.closest("#fx-conv")) renderFxConv(); });
  const opts = fxs.d.currencies.slice().sort((a, b) => a.code.localeCompare(b.code))
    .map((c) => `<option value="${esc(c.code)}">${esc(c.code)} · ${esc(c.country)}</option>`).join("");
  document.getElementById("fx-from").innerHTML = '<option value="USD">USD · United States</option>' + opts;
  document.getElementById("fx-to").innerHTML = '<option value="USD">USD · United States</option>' + opts;
  document.getElementById("fx-from").value = "USD";
  document.getElementById("fx-to").value = "EUR";
  const show = (sub) => { if (sub && fxs.d.currencies.some((c) => c.code === sub)) fxs.sel = sub; renderFxTop(); renderFxTable(); renderFxDetail(); renderFxConv(); };
  if (tabState.active === "currencies") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "currencies") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "currencies") { renderFxTop(); renderFxDetail(); } }, 150); });
}

function renderFxTop() {
  const cs = fxs.d.currencies.filter((c) => c.ytd != null), dol = fxs.d.dollar;
  const weaker = cs.filter((c) => c.ytd < -0.5).length;
  const best = cs.slice().sort((a, b) => b.ytd - a.ytd)[0], worst = cs.slice().sort((a, b) => a.ytd - b.ytd)[0];
  document.getElementById("fx-kpis").innerHTML = `
    ${dol ? `<div class="kpi"><div class="v">${dol.value.toFixed(1)}</div><div class="l">Broad US dollar index · this year ${fxC(dol.ytd)}</div></div>` : ""}
    <div class="kpi"><div class="v">${weaker} of ${cs.length}</div><div class="l">currencies lost value against the dollar this year</div></div>
    <div class="kpi"><div class="v">${esc(best.flag || "")} ${esc(best.code)} ${fxC(best.ytd)}</div><div class="l">strongest this year</div></div>
    <div class="kpi"><div class="v">${esc(worst.flag || "")} ${esc(worst.code)} ${fxC(worst.ytd)}</div><div class="l">weakest this year</div></div>`;
  if (!dol) return;
  const r = dol.reer;
  document.getElementById("fx-dollar-note").innerHTML = `The Federal Reserve's broad index measures the dollar against the currencies of 26 trading partners, weighted by trade (2006 = 100).
    It is ${fxC(dol.y1)} over a year and ${fxC(dol.y5, 0)} over five years.${r ? ` After adjusting for inflation (BIS real effective rate), the dollar is ${Math.abs(r.vs_10y_avg).toFixed(0)}% ${r.vs_10y_avg >= 0 ? "above" : "below"} its 10-year average${r.vs_10y_avg > 5 ? ": historically expensive, which makes US imports cheap and US exports harder to sell" : r.vs_10y_avg < -5 ? ": historically cheap" : ""}.` : ""}`;
  const pts = dol.series.map(([dte, v]) => { const t = new Date(dte + "T00:00:00Z"); return [t.getUTCFullYear() + (t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 31557600000, v, dte]; });
  if (typeof dbLines === "function") dbLines(document.getElementById("fx-dollar"), [{ name: "Broad dollar index", color: "var(--k-pres)", pts }], { yFmt: (v) => v.toFixed(0), monthly: true });
}

function renderFxTable() {
  document.querySelectorAll("#fx-scope button").forEach((b) => b.classList.toggle("on", b.dataset.fxs === fxs.scope));
  const { k, asc } = fxs.sort, col = FX_COLS.find((c) => c[0] === k);
  const rows = fxs.d.currencies.filter((c) => fxs.scope === "all" || c.g20).sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("fx-table").innerHTML = `<table><thead><tr><th>Currency</th>${FX_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-fx="${esc(c.code)}" class="${c.code === fxs.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span><strong>${esc(c.code)}</strong> <span class="muted">${esc(c.country)}${c.source === "BIS monthly" ? " · monthly" : ""}</span></td>
      ${FX_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function fxReading(c) {
  const out = [], r = c.reer;
  if (c.code === "SAR" || c.code === "HKD" || c.code === "DKK") out.push(c.code === "DKK" ? "The krone is pegged to the euro, so it moves with the euro against the dollar." : "This currency is pegged to the US dollar, so it barely moves; the central bank keeps the rate fixed.");
  if (c.y5 != null && c.y5 < -40) out.push(`It has lost ${Math.abs(c.y5).toFixed(0)}% of its dollar value in five years, a sign of high inflation: prices rise faster than abroad, so the currency keeps sliding.`);
  if (r) {
    if (r.vs_10y_avg > 10) out.push(`Adjusted for inflation it is ${r.vs_10y_avg.toFixed(0)}% above its 10-year average: expensive. Imports are cheap for locals, but exporters and tourism lose competitiveness.`);
    else if (r.vs_10y_avg < -10) out.push(`Adjusted for inflation it is ${Math.abs(r.vs_10y_avg).toFixed(0)}% below its 10-year average: cheap. Exports and tourism are competitive, but imports (fuel, machinery) cost more.`);
    else out.push("Adjusted for inflation it is close to its 10-year average.");
    if (c.y5 != null && c.y5 < -15 && r.vs_10y_avg > -5) out.push("It fell against the dollar but not in real terms: local inflation was higher, so the fall mostly offset faster price growth.");
  }
  if (c.volatility_1y != null && c.volatility_1y > 12) out.push(`Volatile: day-to-day swings add up to ${c.volatility_1y}% a year, more than most major currencies.`);
  return out;
}

function renderFxDetail() {
  const c = fxs.d.currencies.find((x) => x.code === fxs.sel), el = document.getElementById("fx-detail");
  if (!c || !el) return;
  const read = fxReading(c);
  el.innerHTML = `<div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.code)} · ${esc(c.country)}</h2>
      <div class="muted">${esc(c.source === "ECB daily" ? "Daily ECB reference rate, " + fmtDate(c.date) : "Monthly BIS average, " + c.date)}</div></div></div>
    <div class="bd-stats compact">
      <div><span class="l">US$1 buys</span><span class="v">${fxN(c.per_usd)} ${esc(c.code)}</span></div>
      <div><span class="l">1 ${esc(c.code)} buys</span><span class="v">US$${fxN(c.usd_value)}</span></div>
      <div><span class="l">This year / 1 year</span><span class="v">${fxC(c.ytd)} / ${fxC(c.y1)}</span></div>
      <div><span class="l">5 / 10 years</span><span class="v">${fxC(c.y5, 0)} / ${fxC(c.y10, 0)}</span></div>
      <div><span class="l">Real value vs 10-year average</span><span class="v">${fxReer(c.reer)}</span></div>
    </div>
    ${read.length ? `<ul class="fx-read">${read.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    <div class="two"><div><h3>${esc(c.code)} per US dollar, last two years <span class="muted">(up = weaker ${esc(c.code)})</span></h3><div class="chart" id="fx-chart"></div></div>
    <div><h3>Real effective exchange rate <span class="muted">(BIS, 2020 = 100; up = more expensive)</span></h3><div class="chart" id="fx-reer"></div></div></div>`;
  const toX = (dte) => (dte.length === 7 ? +dte.slice(0, 4) + (+dte.slice(5, 7) - 1) / 12 : (() => { const t = new Date(dte + "T00:00:00Z"); return t.getUTCFullYear() + (t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 31557600000; })());
  if (typeof dbLines !== "function") return;
  dbLines(document.getElementById("fx-chart"), [{ name: c.code, color: "var(--k-pres)", pts: c.series.map(([dte, v]) => [toX(dte), v, dte]) }], { yFmt: fxN, monthly: true });
  if (c.reer) {
    const avg = c.reer.value / (1 + c.reer.vs_10y_avg / 100);
    dbLines(document.getElementById("fx-reer"), [{ name: "Real effective rate", color: "var(--k-leg)", pts: c.reer.series.map(([m, v]) => [toX(m), v, m]) }], { yFmt: (v) => v.toFixed(0), monthly: true, refs: [[avg, "10-yr avg"]] });
  } else document.getElementById("fx-reer").innerHTML = '<p class="muted">The BIS does not publish a real effective rate for this currency.</p>';
}

function renderFxConv() {
  const amt = parseFloat(document.getElementById("fx-amt").value) || 0, from = document.getElementById("fx-from").value, to = document.getElementById("fx-to").value;
  const per = (code) => (code === "USD" ? 1 : fxs.d.currencies.find((c) => c.code === code)?.per_usd);
  const a = per(from), b = per(to);
  document.getElementById("fx-out").innerHTML = a && b ? `= <strong>${fxN((amt / a) * b)} ${esc(to)}</strong> <span class="muted">(1 ${esc(from)} = ${fxN(b / a)} ${esc(to)}; reference rate, banks and exchange offices charge a margin)</span>` : "";
}
