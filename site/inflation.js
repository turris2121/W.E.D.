"use strict";
/* Inflation tab (Government): monthly consumer-price inflation for ~60 economies (BIS), what drives it (food, energy,
   core; OECD where current), the gap to central-bank targets, IMF forecasts, and annual inflation with the 5-year
   price rise for ~185 countries (World Bank). Data: data/inflation.json (scripts/inflation.py). Reuses dbLines(). */

const inf = { d: null, sel: "USA", scope: "top", sort: { k: "value", asc: false } };
const infP = (v, d = 1) => (v == null ? na : (+v).toFixed(d) + "%");
const infPP = (v, d = 1) => (v == null ? na : `<span class="${v > 0 ? "neg" : "pos"}">${v > 0 ? "+" : ""}${(+v).toFixed(d)}</span>`);
const INF_COLS = [
  ["value", "Latest", (c) => c.value, (c) => `<strong>${infP(c.value)}</strong>`],
  ["m3", "3 months ago", (c) => c.m3, (c) => infP(c.m3)],
  ["y1", "A year ago", (c) => c.y1, (c) => infP(c.y1)],
  ["trend", "Trend (3 m)", (c) => c.trend, (c) => (c.trend == null ? na : `${infPP(c.trend)} ${c.trend > 0.5 ? "↑" : c.trend < -0.5 ? "↓" : "→"}`)],
  ["gap", "vs target", (c) => c.gap, (c) => (c.gap == null ? na : `${infPP(c.gap)} <span class="muted small">(${c.target}%)</span>`)],
  ["core", "Core", (c) => c.parts?.core?.value, (c) => infP(c.parts?.core?.value)],
  ["food", "Food", (c) => c.parts?.food?.value, (c) => infP(c.parts?.food?.value)],
  ["energy", "Energy", (c) => c.parts?.energy?.value, (c) => infP(c.parts?.energy?.value)],
  ["imf", "IMF next year", (c) => c.imf?.[String(inf.d.year + 1)], (c) => infP(c.imf?.[String(inf.d.year + 1)])],
];
const INF_ACOLS = [
  ["value", "Latest year", (c) => c.value, (c) => `<strong>${infP(c.value)}</strong> <span class="muted small">${esc(c.year)}</span>`],
  ["cum5", "Prices up over 5 years", (c) => c.cum5, (c) => (c.cum5 == null ? na : (c.cum5 > 0 ? "+" : "") + c.cum5.toFixed(0) + "%")],
  ["imf0", "IMF this year", (c) => c.imf?.[String(inf.d.year)], (c) => infP(c.imf?.[String(inf.d.year)])],
  ["imf1", "IMF next year", (c) => c.imf?.[String(inf.d.year + 1)], (c) => infP(c.imf?.[String(inf.d.year + 1)])],
];

async function initInflation() {
  try { inf.d = await fetch("data/inflation.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-inflation").insertAdjacentHTML("afterbegin", '<div class="panel empty">Inflation data not available yet.</div>'); return; }
  inf.by = Object.fromEntries(inf.d.countries.map((c) => [c.iso3, c]));
  inf.byA = Object.fromEntries(inf.d.annual.map((c) => [c.iso3, c]));
  const pane = document.getElementById("pane-inflation");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]"), sc = ev.target.closest("[data-infs]"), row = ev.target.closest("[data-inf]");
    if (th) { const k = th.dataset.k; inf.sort = { k, asc: inf.sort.k === k ? !inf.sort.asc : false }; renderInfTable(); return; }
    if (sc) { inf.scope = sc.dataset.infs; inf.sort = { k: "value", asc: false }; renderInfTable(); return; }
    if (row) { inf.sel = row.dataset.inf; setTabSub(inf.sel); renderInfTable(); renderInfDetail(); document.getElementById("inf-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => {
    if (sub && (inf.by[sub] || inf.byA[sub])) { inf.sel = sub; if (!inf.by[sub]) inf.scope = "annual"; }
    renderInfKpis(); renderInfTable(); renderInfDetail(); renderInfDrivers();
  };
  if (tabState.active === "inflation") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "inflation") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "inflation") renderInfDetail(); }, 150); });
}

function renderInfKpis() {
  const C = inf.d.countries.filter((c) => c.iso3 !== "EA");
  const hi = C.slice().sort((a, b) => b.value - a.value)[0], lo = C.slice().sort((a, b) => a.value - b.value)[0];
  const above = C.filter((c) => c.gap != null && c.gap > 0.5).length, withT = C.filter((c) => c.gap != null).length;
  const up = C.filter((c) => c.trend != null && c.trend > 0.5).length, down = C.filter((c) => c.trend != null && c.trend < -0.5).length;
  document.getElementById("inf-kpis").innerHTML = `
    <div class="kpi"><div class="v">${infP(inf.d.median)}</div><div class="l">typical inflation (median of ${C.length} economies)</div></div>
    <div class="kpi"><div class="v">${above} of ${withT}</div><div class="l">above their central bank's target</div></div>
    <div class="kpi"><div class="v">${up} ↑ · ${down} ↓</div><div class="l">rising vs falling over the last 3 months</div></div>
    <div class="kpi"><div class="v">${esc(hi.flag || "")} ${infP(hi.value)}</div><div class="l">highest: ${esc(hi.name)}</div></div>
    <div class="kpi"><div class="v">${esc(lo.flag || "")} ${infP(lo.value)}</div><div class="l">lowest: ${esc(lo.name)}</div></div>`;
}

function renderInfTable() {
  document.querySelectorAll("#inf-scope button").forEach((b) => b.classList.toggle("on", b.dataset.infs === inf.scope));
  const annual = inf.scope === "annual", cols = annual ? INF_ACOLS : INF_COLS;
  const { k, asc } = inf.sort, col = cols.find((c) => c[0] === k) || cols[0];
  const rows = (annual ? inf.d.annual : inf.d.countries.filter((c) => inf.scope === "all" || c.top25)).slice().sort((a, b) => {
    if (!!a.stale !== !!b.stale) return a.stale ? 1 : -1; // old figures last
    const va = col[2](a), vb = col[2](b);
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("inf-note").textContent = annual ? "Annual average inflation (World Bank) and how much prices rose over the last 5 years, for every country with data." : "Year-on-year change in consumer prices, latest month (BIS). Core = all items except food and energy; food and energy from national statistics via the OECD where current.";
  document.getElementById("inf-table").innerHTML = `<table><thead><tr><th>Country</th>${cols.map(([key, l]) => `<th data-k="${key}" class="num${key === col[0] ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-inf="${esc(c.iso3)}" class="${c.iso3 === inf.sel ? "on" : ""}${c.stale ? " inf-stale" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}${annual ? (c.stale ? ' <span class="muted small">old data</span>' : "") : ` <span class="muted small">${esc(c.month)}</span>`}</td>
      ${cols.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function infReading(c, a) {
  const out = [], y = String(inf.d.year + 1);
  if (c) {
    if (c.gap != null) out.push(Math.abs(c.gap) <= 0.5 ? `Close to the ${esc(c.bank)} target of ${c.target}%.` : c.gap > 0 ? `${c.gap.toFixed(1)} points above the ${esc(c.bank)} target of ${c.target}%: pressure to keep interest rates high.` : `${Math.abs(c.gap).toFixed(1)} points below the ${esc(c.bank)} target of ${c.target}%: room to cut rates (or a sign of weak demand).`);
    if (c.trend != null && Math.abs(c.trend) >= 0.5) out.push(`${c.trend > 0 ? "Rising" : "Falling"}: ${Math.abs(c.trend).toFixed(1)} points ${c.trend > 0 ? "higher" : "lower"} than 3 months ago.`);
    const p = c.parts || {};
    if (p.energy && p.core && p.energy.value - p.core.value > 5) out.push(`Driven by energy (${infP(p.energy.value)}) more than by the rest of the economy: core inflation is ${infP(p.core.value)}. Energy shocks often fade; core inflation is stickier.`);
    else if (p.core && c.value - p.core.value < -0.8) out.push(`Core inflation (${infP(p.core.value)}) is above the headline rate: underlying pressure is stronger than the headline suggests.`);
    if (p.food && p.food.value > c.value + 2) out.push(`Food prices are rising faster (${infP(p.food.value)}), which hits poorer households hardest.`);
    if (c.peak != null && c.peak > c.value * 2 && c.peak > 5) out.push(`Well down from its post-pandemic peak of ${infP(c.peak)} (${esc(c.peak_month)}).`);
    if (c.imf?.[y] != null) out.push(`The IMF expects ${infP(c.imf[y])} next year${c.imf[y] < c.value - 0.5 ? ", easing" : c.imf[y] > c.value + 0.5 ? ", rising" : ""}.`);
  }
  if (a?.stale) out.push(`The latest official annual figure is from ${esc(a.year)}; the country has not reported since, so these numbers are not current.`);
  if (a?.cum5 != null) out.push(`Over the 5 years to ${esc(a.year)}, prices rose ${a.cum5.toFixed(0)}% in total: what cost 100 then costs about ${(100 + a.cum5).toFixed(0)} now.`);
  return out;
}

function renderInfDetail() {
  const c = inf.by[inf.sel], a = inf.byA[inf.sel], el = document.getElementById("inf-detail");
  if (!el || (!c && !a)) return;
  const name = c?.name || a?.name, flag = c?.flag || a?.flag, ins = infReading(c, a);
  const p = c?.parts || {};
  el.innerHTML = `<div class="bd-head"><span class="bd-flag">${esc(flag || "")}</span><div><h2>${esc(name)}</h2>
      <div class="muted">${c ? `Consumer prices, year-on-year, latest ${esc(c.month)} (BIS)` : `Annual inflation, latest ${esc(a.year)} (World Bank); no monthly series`}</div></div></div>
    <div class="bd-stats compact">
      ${c ? `<div><span class="l">Latest</span><span class="v">${infP(c.value)}</span></div>
      <div><span class="l">A year ago</span><span class="v">${infP(c.y1)}</span></div>
      <div><span class="l">10-year average</span><span class="v">${infP(c.avg10)}</span></div>
      ${c.target != null ? `<div><span class="l">Target (${esc(c.bank)})</span><span class="v">${c.target}%</span></div>` : ""}` : `<div><span class="l">${esc(a.year)}</span><span class="v">${infP(a.value)}</span></div>`}
      ${a?.cum5 != null ? `<div><span class="l">Prices up over 5 years</span><span class="v">+${a.cum5.toFixed(0)}%</span></div>` : ""}
      ${Object.keys(p).length ? `<div><span class="l">Core / food / energy</span><span class="v">${infP(p.core?.value)} / ${infP(p.food?.value)} / ${infP(p.energy?.value)}</span></div>` : ""}
    </div>
    ${ins.length ? `<ul class="fx-read">${ins.map((x) => `<li>${x}</li>`).join("")}</ul>` : ""}
    <h3>${c ? "Monthly inflation since 2010" : "Annual inflation"}</h3><div class="chart" id="inf-chart"></div>
    <div class="cx-chips" style="margin-top:8px"><span class="muted">See also:</span>${c?.bank_area ? cxLink("banks", c.bank_area, "Central bank") : ""}${cxLink("bonds", inf.sel, "Real bond yields")}${cxLink("currencies", "", "Currency")}${cxLink("purchasing", inf.sel, "Purchasing power")}</div>`;
  const ym = (k) => +k.slice(0, 4) + (+k.slice(5, 7) - 1) / 12;
  if (typeof dbLines !== "function") return;
  if (c) {
    const ser = [{ name: "Headline", color: "var(--k-pres)", pts: c.series.map(([k, v]) => [ym(k), v, k]) }];
    if (c.core_series?.length) ser.push({ name: "Core (excl. food and energy)", color: "var(--k-leg)", pts: c.core_series.filter(([k]) => k >= "2010-01").map(([k, v]) => [ym(k), v, k]) });
    dbLines(document.getElementById("inf-chart"), ser, { yFmt: (v) => v.toFixed(0) + "%", monthly: true, refs: c.target != null ? [[c.target, "target"]] : [[0, ""]] });
  } else dbLines(document.getElementById("inf-chart"), [{ name: "Inflation", color: "var(--k-pres)", pts: a.series.map(([y, v]) => [+y, v, y]) }], { yFmt: (v) => v.toFixed(0) + "%", refs: [[0, ""]] });
}

function renderInfDrivers() {
  const rows = inf.d.countries.filter((c) => c.parts && Object.keys(c.parts).length >= 2).sort((a, b) => b.value - a.value);
  document.getElementById("inf-drivers").innerHTML = rows.length ? `<table><thead><tr><th>Country</th><th class="num">All items</th><th class="num">Core</th><th class="num">Food</th><th class="num">Energy</th><th class="num">Services</th><th class="num">Goods</th></tr></thead><tbody>
    ${rows.map((c) => `<tr data-inf="${esc(c.iso3)}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)} <span class="muted small">${esc(Object.values(c.parts)[0].month)}</span></td><td class="num"><strong>${infP(c.value)}</strong></td>
      ${["core", "food", "energy", "services", "goods"].map((k) => `<td class="num">${infP(c.parts[k]?.value)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : '<p class="muted">No current breakdown available.</p>';
}
