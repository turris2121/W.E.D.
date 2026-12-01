"use strict";
/* Bond yields tab (Government): 10-year and 3-month government yields for ~44 countries (OECD), real yields,
   spreads vs the US and Germany, full yield curves for the US, euro area, Japan, UK and Canada (daily), and
   the US yield curve as a recession signal. Data: data/bonds.json (scripts/bonds.py). Reuses dbLines(). */

const bd = { d: null, sel: "USA", curve: "USA", scope: "top", sort: { k: "y10", asc: false } };
const bdPct = (v, d = 2) => (v == null ? na : (+v).toFixed(d) + "%");
const bdPP = (v, d = 2) => (v == null ? na : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${(+v).toFixed(d)}</span>`);
const BD_COLS = [
  ["y10", "10-year", (c) => c.y10, (c) => bdPct(c.y10)],
  ["y3m", "3-month", (c) => c.y3m, (c) => bdPct(c.y3m)],
  ["term", "Slope (10y − 3m)", (c) => c.term, (c) => (c.term == null ? na : `${bdPP(c.term)}${c.term < 0 ? ' <span class="bd-inv">inverted</span>' : ""}`)],
  ["chg", "10y change, 1 year", (c) => c.chg_1y, (c) => bdPP(c.chg_1y)],
  ["real", "Real 10-year", (c) => c.real10, (c) => bdPP(c.real10)],
  ["us", "vs US", (c) => c.spread_us, (c) => bdPP(c.spread_us)],
  ["de", "vs Germany", (c) => c.spread_de, (c) => bdPP(c.spread_de)],
];

async function initBonds() {
  try { bd.d = await fetch("data/bonds.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-bonds").insertAdjacentHTML("afterbegin", '<div class="panel empty">Bond data not available yet.</div>'); return; }
  bd.by = Object.fromEntries(bd.d.countries.map((c) => [c.iso3, c]));
  const pane = document.getElementById("pane-bonds");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]"), sc = ev.target.closest("[data-bds]"), cv = ev.target.closest("[data-bdc]"), row = ev.target.closest("[data-bd]");
    if (th) { const k = th.dataset.k; bd.sort = { k, asc: bd.sort.k === k ? !bd.sort.asc : false }; renderBdTable(); return; }
    if (sc) { bd.scope = sc.dataset.bds; renderBdTable(); return; }
    if (cv) { bd.curve = cv.dataset.bdc; renderBdCurve(); return; }
    if (row) { bd.sel = row.dataset.bd; setTabSub(bd.sel); renderBdTable(); renderBdDetail(); document.getElementById("bd-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => {
    if (sub && bd.by[sub]) bd.sel = sub;
    if (sub && bd.d.curves[sub]) bd.curve = sub;
    renderBdKpis(); renderBdCurve(); renderBdTable(); renderBdDetail(); renderBdSignal();
  };
  if (tabState.active === "bonds") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "bonds") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "bonds") { renderBdCurve(); renderBdDetail(); renderBdSignal(); } }, 150); });
}

function renderBdKpis() {
  const live = bd.d.countries.filter((c) => !c.stale);
  const inv = live.filter((c) => c.term != null && c.term < 0);
  const realTop = live.filter((c) => c.real10 != null).sort((a, b) => b.real10 - a.real10)[0];
  const k = (iso, lab) => { const c = bd.by[iso]; return c ? `<div class="kpi"><div class="v">${bdPct(c.y10)}</div><div class="l">${esc(lab)} 10-year · ${c.chg_1y != null ? `${c.chg_1y > 0 ? "+" : ""}${c.chg_1y.toFixed(2)} pts in a year` : ""}</div></div>` : ""; };
  document.getElementById("bd-kpis").innerHTML = k("USA", "US") + k("DEU", "Germany") + k("JPN", "Japan") +
    `<div class="kpi"><div class="v">${inv.length} of ${live.filter((c) => c.term != null).length}</div><div class="l">yield curves inverted now${inv.length ? ": " + inv.slice(0, 4).map((c) => esc(c.name)).join(", ") : ""}</div></div>` +
    (realTop ? `<div class="kpi"><div class="v">${bdPct(realTop.real10)}</div><div class="l">highest real 10-year yield: ${esc(realTop.flag || "")} ${esc(realTop.name)}</div></div>` : "");
}

function bdShape(pts) {
  const v = pts.filter((p) => p[1] != null);
  if (v.length < 2) return "";
  const s = v.at(-1)[1] - v[0][1];
  return s < -0.1 ? "inverted: short-term rates above long-term ones, a classic warning that markets expect rate cuts and weaker growth"
    : s < 0.25 ? "flat: little extra yield for lending longer" : s > 1.5 ? "steep: investors demand much more for lending long (inflation or debt worries, or rate cuts expected soon)" : "normal: long-term rates a bit above short-term ones";
}

function renderBdCurve() {
  const C = bd.d.curves, c = C[bd.curve];
  document.getElementById("bd-curve-pick").innerHTML = Object.entries(C).map(([k, v]) => `<button data-bdc="${esc(k)}" class="${k === bd.curve ? "on" : ""}">${esc(v.name)}</button>`).join("");
  if (!c) return;
  const ser = [["Today", "var(--k-pres)", c.today], ["A month ago", "var(--muted)", c.month_ago], ["A year ago", "var(--k-leg)", c.year_ago]]
    .map(([n, col, pts]) => ({ name: n, color: col, pts: pts.filter((p) => p[1] != null).map(([m, y]) => [m, y, `${m < 1 ? m * 12 + " months" : m + (m === 1 ? " year" : " years")}`]) }));
  document.getElementById("bd-curve-legend").innerHTML = ser.map((s) => `<span><span class="sw" style="background:${s.color}"></span>${esc(s.name)}</span>`).join("");
  const short = c.today[0], long = c.today.at(-1), ten = c.today.find((p) => p[0] === 10);
  const yearAgo = c.year_ago.find((p) => p[0] === 10);
  document.getElementById("bd-curve-read").innerHTML = `${esc(c.name)}, ${esc(fmtDate(c.date))}: the curve is <strong>${esc(bdShape(c.today))}</strong>.
    ${ten ? ` The 10-year yields ${ten[1].toFixed(2)}%${yearAgo ? `, ${(ten[1] - yearAgo[1]) >= 0 ? "up" : "down"} ${Math.abs(ten[1] - yearAgo[1]).toFixed(2)} points in a year` : ""}.` : ""}
    From ${short[0] < 1 ? short[0] * 12 + " months" : short[0] + (short[0] === 1 ? " year" : " years")} (${short[1].toFixed(2)}%) to ${long[0]} years (${long[1].toFixed(2)}%). <span class="muted">Source: ${esc(c.source)}.</span>`;
  if (typeof dbLines === "function") dbLines(document.getElementById("bd-curve"), ser, { yFmt: (v) => v.toFixed(1) + "%" });
}

function renderBdTable() {
  document.querySelectorAll("#bd-scope button").forEach((b) => b.classList.toggle("on", b.dataset.bds === bd.scope));
  const { k, asc } = bd.sort, col = BD_COLS.find((c) => c[0] === k);
  const rows = bd.d.countries.filter((c) => bd.scope === "all" || c.top25).sort((a, b) => {
    if (a.stale !== b.stale) return a.stale ? 1 : -1;
    const va = col[2](a), vb = col[2](b);
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("bd-table").innerHTML = `<table><thead><tr><th>Country</th>${BD_COLS.map(([key, l]) => `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-bd="${esc(c.iso3)}" class="${c.iso3 === bd.sel ? "on" : ""}${c.stale ? " bd-stale" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)} <span class="muted">${esc(c.month)}${c.stale ? " · old data" : ""}</span></td>
      ${BD_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function bdReading(c) {
  const out = [];
  if (c.stale) out.push(`The OECD series stops in ${c.month}; figures are not current.`);
  if (c.term != null) out.push(c.term < 0 ? `The curve is inverted (3-month ${bdPct(c.y3m)} above 10-year ${bdPct(c.y10)}): markets expect rate cuts, often ahead of a slowdown.` : c.inverted_months_24 >= 6 ? `The curve was inverted for ${c.inverted_months_24} of the last 24 months and has since turned positive.` : "");
  if (c.real10 != null) out.push(c.real10 > 3 ? `A real yield of ${bdPct(c.real10)} (after ${bdPct(c.inflation, 1)} inflation) is high: lenders are well paid, but borrowing is expensive for the government and the economy.`
    : c.real10 < 0 ? `The real yield is negative (${bdPct(c.real10)}): inflation (${bdPct(c.inflation, 1)}) is above the 10-year yield, so lenders lose purchasing power and debt is eroded.` : `The real yield is ${bdPct(c.real10)} after ${bdPct(c.inflation, 1)} inflation.`);
  if (c.spread_us != null && c.spread_us > 3) out.push(`It pays ${c.spread_us.toFixed(1)} points more than US Treasuries: a premium for inflation, currency and default risk.`);
  if (c.spread_de != null && c.spread_de > 1 && c.spread_us != null && c.spread_us <= 3) out.push(`It pays ${c.spread_de.toFixed(2)} points more than German Bunds${["ITA", "FRA", "ESP", "PRT", "GRC", "BEL"].includes(c.iso3) ? ", the spread markets watch for euro-area debt stress" : ""}.`);
  if (c.chg_1y != null && Math.abs(c.chg_1y) >= 0.75) out.push(`The 10-year yield ${c.chg_1y > 0 ? "rose" : "fell"} ${Math.abs(c.chg_1y).toFixed(2)} points in a year${c.chg_1y > 0 ? ", raising the cost of new borrowing and mortgages" : ""}.`);
  return out.filter(Boolean);
}

function renderBdDetail() {
  const c = bd.by[bd.sel], el = document.getElementById("bd-detail");
  if (!c || !el) return;
  const ins = bdReading(c);
  el.innerHTML = `<div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2><div class="muted">Government bond yields, OECD, monthly average, latest ${esc(c.month)}</div></div></div>
    <div class="bd-stats compact">
      <div><span class="l">10-year</span><span class="v">${bdPct(c.y10)} <span class="muted">10-yr range ${bdPct(c.lo_10y)}–${bdPct(c.hi_10y)}</span></span></div>
      <div><span class="l">3-month</span><span class="v">${bdPct(c.y3m)}</span></div>
      <div><span class="l">Slope (10y − 3m)</span><span class="v">${c.term != null ? bdPP(c.term) + " pts" : na}</span></div>
      <div><span class="l">Real 10-year</span><span class="v">${bdPP(c.real10)} <span class="muted">inflation ${bdPct(c.inflation, 1)}</span></span></div>
      <div><span class="l">Spread vs US / Germany</span><span class="v">${bdPP(c.spread_us)} / ${bdPP(c.spread_de)}</span></div>
    </div>
    ${ins.length ? `<ul class="fx-read">${ins.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <h3>10-year and 3-month yields since 2005</h3><div class="chart" id="bd-chart"></div>`;
  const ym = (k) => +k.slice(0, 4) + (+k.slice(5, 7) - 1) / 12;
  if (typeof dbLines === "function") dbLines(document.getElementById("bd-chart"), [
    { name: "10-year", color: "var(--k-pres)", pts: c.series.map(([k, a]) => [ym(k), a, k]) },
    { name: "3-month", color: "var(--k-leg)", pts: c.series.filter((p) => p[2] != null).map(([k, , b]) => [ym(k), b, k]) },
  ], { yFmt: (v) => v.toFixed(1) + "%", monthly: true, refs: [[0, ""]] });
}

function renderBdSignal() {
  const h = bd.d.us_spread, ep = bd.d.inversions;
  if (!h?.length) return;
  const ym = (k) => +k.slice(0, 4) + (+k.slice(5, 7) - 1) / 12;
  if (typeof dbLines === "function") dbLines(document.getElementById("bd-signal"), [{ name: "US 10-year minus 3-month", color: "var(--k-pres)", pts: h.map(([k, v]) => [ym(k), v, k]) }],
    { yFmt: (v) => v.toFixed(1), monthly: true, refs: [[0, "inverted below this line"]] });
  const hits = ep.filter((e) => e.recession).length;
  document.getElementById("bd-episodes").innerHTML = `<table><thead><tr><th>Curve inverted</th><th class="num">Months inverted</th><th>Recession followed?</th></tr></thead><tbody>
    ${ep.map((e) => `<tr><td>${esc(e.start)} → ${esc(e.end)}</td><td class="num">${e.months}</td><td>${e.recession ? `Yes, from ${esc(e.recession)} (${e.lead_months} months after the first inversion)` : '<span class="muted">No recession (so far)</span>'}</td></tr>`).join("")}</tbody></table>
    <p class="caption">${hits} of ${ep.length} inversions since 1982 were followed by a US recession (NBER dates) within 30 months. Recessions: ${h.filter((x) => x[2]).length} months in the period. A signal, not a rule: the ${esc(ep.filter((e) => !e.recession).map((e) => e.start.slice(0, 4)).join(", "))} inversion${ep.filter((e) => !e.recession).length === 1 ? " has" : "s have"} not been followed by one.</p>`;
  const t = bd.d.tips10;
  if (t?.length && typeof dbLines === "function") {
    const dx = (d) => { const x = new Date(d + "T00:00:00Z"); return x.getUTCFullYear() + (x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 31557600000; };
    dbLines(document.getElementById("bd-tips"), [{ name: "US 10-year real yield (TIPS)", color: "var(--k-pres)", pts: t.map(([d, v]) => [dx(d), v, d]) }], { yFmt: (v) => v.toFixed(1) + "%", monthly: true });
  }
}
