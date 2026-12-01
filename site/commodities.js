"use strict";
/* Commodity prices tab (Industry): World Bank Pink Sheet (~60 commodities, monthly) and price indices,
   FRED daily oil and gas. Links to Key materials (who produces it) where names match.
   Reuses dbLines() from debt.js. Data: data/commodities.json (scripts/commodities.py). */

const cm = { d: null, group: "Energy", sel: "Crude oil, Brent", sort: { k: "y1", asc: false }, mat: null };
const cmC = (v, d = 1) => (v == null ? na : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${(+v).toFixed(d)}%</span>`);
const cmP = (v) => (v == null ? na : v >= 1000 ? Math.round(v).toLocaleString("en") : v >= 10 ? v.toFixed(1) : v.toFixed(2));
// Pink Sheet name -> Key materials label (for "who produces it")
const CM_MAT = { "Copper": "Copper", "Aluminum": "Aluminium", "Iron ore, cfr spot": "Iron ore", "Nickel": "Nickel", "Tin": "Tin", "Zinc": null, "Lead": null,
  "Gold": "Gold", "Silver": "Silver", "Platinum": "Platinum", "Phosphate rock": "Phosphate rock", "Potassium chloride": "Potash",
  "Coffee, Arabica": "Coffee", "Coffee, Robusta": "Coffee", "Cocoa": "Cocoa", "Tea, avg 3 auctions": "Tea", "Palm oil": "Palm oil",
  "Soybeans": "Soybeans", "Maize": "Maize", "Wheat, US HRW": "Wheat", "Wheat, US SRW": "Wheat", "Rice, Thai 5%": "Rice", "Rice, Viet Namese 5%": "Rice",
  "Sugar, world": "Sugar cane", "Rubber, RSS3": "Natural rubber", "Rubber, TSR20": "Natural rubber" };
const CM_COLS = [
  ["price", "Price", (i) => i.price, (i) => `${cmP(i.price)} <span class="muted">${esc(i.unit)}</span>`],
  ["m1", "1 month", (i) => i.m1, (i) => cmC(i.m1)],
  ["y1", "1 year", (i) => i.y1, (i) => cmC(i.y1)],
  ["y5", "5 years", (i) => i.y5, (i) => cmC(i.y5, 0)],
  ["avg", "vs 10-year average", (i) => i.vs_10y_avg, (i) => cmC(i.vs_10y_avg, 0)],
  ["range", "Within its 10-year range", (i) => i.range_pos, (i) => (i.range_pos == null ? na : `<span class="cm-range" title="${i.range_pos}% of the way from the 10-year low to the high"><span style="left:${i.range_pos}%"></span></span>`)],
  ["vol", "Volatility", (i) => i.volatility_3y, (i) => (i.volatility_3y == null ? na : i.volatility_3y + "%")],
];

async function initCommodities() {
  try { cm.d = await fetch("data/commodities.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-commodities").insertAdjacentHTML("afterbegin", '<div class="panel empty">Commodity data not available yet.</div>'); return; }
  const pane = document.getElementById("pane-commodities");
  pane.addEventListener("click", (ev) => {
    const g = ev.target.closest("[data-cmg]"), th = ev.target.closest("th[data-k]"), row = ev.target.closest("[data-cm]");
    if (g) { cm.group = g.dataset.cmg; cm.sel = cm.d.groups.find((x) => x.name === cm.group)?.items[0]?.name; setTabSub(cm.sel); renderCmTable(); renderCmDetail(); return; }
    if (th) { const k = th.dataset.k; cm.sort = { k, asc: cm.sort.k === k ? !cm.sort.asc : false }; renderCmTable(); return; }
    if (row) { cm.sel = row.dataset.cm; setTabSub(cm.sel); renderCmTable(); renderCmDetail(); document.getElementById("cm-detail").scrollIntoView({ behavior: "smooth", block: "nearest" }); }
  });
  // sub = a commodity name (#commodities/Copper), e.g. from search or the related links
  const show = (sub) => {
    let n = sub || "";
    try { n = decodeURIComponent(n); } catch { /* keep as is */ }
    const g = n && cm.d.groups.find((x) => x.items.some((i) => i.name === n));
    if (g) { cm.group = g.name; cm.sel = n; }
    renderCmTop(); renderCmTable(); renderCmDetail(); renderCmIdx();
  };
  if (tabState.active === "commodities") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "commodities") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "commodities") { renderCmDetail(); renderCmIdx(); } }, 150); });
  // producers from Key materials (optional)
  fetch("data/materials.json", { cache: "no-cache" }).then((r) => r.json()).then((m) => { cm.mat = m; if (tabState.active === "commodities") renderCmDetail(); }).catch(() => {});
}

function renderCmTop() {
  const idx = Object.fromEntries(cm.d.indices.map((i) => [i.name.trim(), i]));
  const tile = (n, lab) => { const i = idx[n]; return i ? `<div class="kpi"><div class="v">${cmC(i.y1)}</div><div class="l">${esc(lab)} prices, 1 year (index ${i.value})</div></div>` : ""; };
  document.getElementById("cm-kpis").innerHTML = tile("Energy", "Energy") + tile("Food", "Food") + tile("Metals  & Minerals", "Metals & minerals") +
    tile("Fertilizers", "Fertilizer") + tile("Precious Metals", "Precious metals");
  document.getElementById("cm-daily").innerHTML = cm.d.daily.map((x) => `<div class="sk-card static"><span class="sk-n">${esc(x.name)} · daily</span>
    <span class="sk-v">${cmP(x.value)} <span class="muted" style="font-size:12px">${esc(x.unit)}</span></span>
    <span class="sk-ch">${esc(fmtDate(x.date))} · 1 week ${cmC(x.w1)} · 1 month ${cmC(x.m1)}</span></div>`).join("");
  document.getElementById("cm-groups").innerHTML = cm.d.groups.map((g) => `<button data-cmg="${esc(g.name)}" class="${g.name === cm.group ? "on" : ""}">${esc(g.name)}</button>`).join("");
  document.getElementById("cm-asof").textContent = cm.d.updated ? `World Bank Pink Sheet, ${cm.d.updated.replace("Updated on ", "updated ")}` : "";
}

function renderCmTable() {
  document.querySelectorAll("#cm-groups button").forEach((b) => b.classList.toggle("on", b.dataset.cmg === cm.group));
  const g = cm.d.groups.find((x) => x.name === cm.group) || cm.d.groups[0];
  const { k, asc } = cm.sort, col = CM_COLS.find((c) => c[0] === k);
  const rows = g.items.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("cm-table").innerHTML = `<table><thead><tr><th>Commodity</th>${CM_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((i) => `<tr data-cm="${esc(i.name)}" class="${i.name === cm.sel ? "on" : ""}"><td>${esc(i.name)} <span class="muted">${esc(i.month)}</span></td>
      ${CM_COLS.map((c) => `<td class="num">${c[3](i)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderCmDetail() {
  const i = cm.d.groups.flatMap((g) => g.items).find((x) => x.name === cm.sel), el = document.getElementById("cm-detail");
  if (!i || !el) return;
  const ml = CM_MAT[i.name];
  const mat = ml && cm.mat ? cm.mat.items.find((x) => x.label === ml) : null;
  el.innerHTML = `<div class="two"><div><h3>${esc(i.name)}: last 10 years <span class="muted">(${esc(i.unit)}, monthly average)</span></h3><div class="chart" id="cm-chart"></div></div>
    <div><h3>Who produces it</h3>${mat ? `<div class="bars">${mat.top.slice(0, 5).map((t) => `<div class="bar-row"><span class="bl"><span class="flag">${esc(t.flag || "")}</span> ${esc(t.name)}</span>
      <span class="bt"><span class="bf ex" style="width:${t.share}%"></span></span><span class="bp">${t.share.toFixed(0)}%</span><span class="bv"></span></div>`).join("")}</div>
      <p class="caption">Share of world ${esc(mat.label.toLowerCase())} production, ${mat.year} (Key materials tab). When one producer dominates, its weather, politics or export rules move the world price.</p>`
      : '<p class="muted">No production breakdown for this commodity in the Key materials tab.</p>'}</div></div>`;
  const pts = i.series.map(([m, v]) => [+m.slice(0, 4) + (+m.slice(5, 7) - 1) / 12, v, m]);
  if (typeof dbLines === "function") dbLines(document.getElementById("cm-chart"), [{ name: i.name, color: "var(--k-pres)", pts }], { yFmt: cmP, monthly: true });
}

function renderCmIdx() {
  const want = [["Energy", "var(--p1)"], ["Food", "var(--p2)"], ["Metals  & Minerals", "var(--p3)"], ["Precious Metals", "var(--p4)"], ["Fertilizers", "var(--p5)"]];
  const series = want.map(([n, col]) => { const i = cm.d.indices.find((x) => x.name.trim() === n.trim()); return i && { name: n.replace("  ", " "), color: col, pts: i.series.map(([m, v]) => [+m.slice(0, 4) + (+m.slice(5, 7) - 1) / 12, v, m]) }; }).filter(Boolean);
  document.getElementById("cm-idx-legend").innerHTML = series.map((s) => `<span><span class="sw" style="background:${s.color}"></span>${esc(s.name)}</span>`).join("");
  if (typeof dbLines === "function") dbLines(document.getElementById("cm-idx"), series, { yFmt: (v) => v.toFixed(0), monthly: true, refs: [[100, "2010"]] });
}
