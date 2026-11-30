"use strict";
/* Supply chains tab: NY Fed Global Supply Chain Pressure Index, shipping chokepoints (IMF PortWatch),
   and import dependence on a single supplier for key goods (from the Trade tab's Comtrade data).
   Reuses dbLines() from debt.js. Data: data/supply.json (scripts/supply.py). */

const sc = { d: null, cp: null, dep: "USA" };
const scS = (v, d = 0) => (v == null ? na : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(+v).toFixed(d));

async function initSupply() {
  try { sc.d = await fetch("data/supply.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-supply").insertAdjacentHTML("afterbegin", '<div class="panel empty">Supply-chain data not available yet.</div>'); return; }
  sc.cp = sc.d.chokepoints[0]?.id || null;
  const pane = document.getElementById("pane-supply");
  pane.addEventListener("click", (ev) => {
    const c = ev.target.closest("[data-cp]"), d = ev.target.closest("[data-dep]");
    if (c) { sc.cp = c.dataset.cp; renderScChoke(); }
    if (d) { sc.dep = d.dataset.dep; setTabSub(sc.dep); renderScDep(); }
  });
  const show = (sub) => { if (sub && sc.d.dependence.some((x) => x.iso3 === sub)) sc.dep = sub; renderScPressure(); renderScChoke(); renderScDep(); };
  if (tabState.active === "supply") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "supply") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "supply") { renderScPressure(); renderScChoke(); } }, 150); });
}

function renderScPressure() {
  const g = sc.d.gscpi, l = sc.d.gscpi_latest, p = sc.d.gscpi_peak;
  document.getElementById("sc-pressure-stats").innerHTML = l ? `
    <div><span class="l">Pressure now (${esc(fmtDate(l[0]))})</span><span class="v">${l[1].toFixed(2)} <span class="muted">standard deviations from normal</span></span></div>
    <div><span class="l">Reading</span><span class="v">${l[1] >= 2 ? "Severe stress" : l[1] >= 1 ? "Elevated" : l[1] > -0.5 ? "About normal" : "Unusually loose"}</span></div>
    <div><span class="l">Record high</span><span class="v">${p[1].toFixed(2)} <span class="muted">${esc(fmtDate(p[0]))}</span></span></div>` : "";
  const ym = g.filter((r) => r[0] >= "2015").map(([m, v]) => [+m.slice(0, 4) + (+m.slice(5, 7) - 1) / 12, v, m]);
  if (typeof dbLines === "function") dbLines(document.getElementById("sc-pressure"), [{ name: "GSCPI", color: "var(--k-pres)", pts: ym }],
    { refs: [[0, "normal"]], yFmt: (v) => v.toFixed(1), monthly: true });
}

function renderScChoke() {
  const list = sc.d.chokepoints, el = document.getElementById("sc-choke-table");
  if (!list.length) {
    el.innerHTML = `<div class="empty">IMF PortWatch did not answer on the last update${sc.d.errors?.chokepoints ? " (" + esc(sc.d.errors.chokepoints) + ")" : ""}. It will be retried on the next weekly run.</div>`;
    document.getElementById("sc-choke-chart").innerHTML = ""; return;
  }
  el.innerHTML = `<table><thead><tr><th>Chokepoint</th><th class="num">Ships/day, last 30 days</th><th class="num">vs 2023</th><th class="num">vs a year ago</th><th class="num">Tankers/day</th><th class="num">Container ships/day</th><th class="num">Cargo capacity/day (t)</th></tr></thead>
    <tbody>${list.map((c) => `<tr data-cp="${esc(c.id)}" class="${c.id === sc.cp ? "on" : ""}"><td>${esc(c.name)}</td>
      <td class="num">${c.transits_30d ?? na}</td>
      <td class="num"><span class="${c.vs_2023_pct <= -20 ? "neg" : c.vs_2023_pct >= 10 ? "pos" : ""}">${scS(c.vs_2023_pct)}%</span></td>
      <td class="num">${scS(c.vs_1y_pct)}%</td><td class="num">${c.tankers_30d ?? na}</td><td class="num">${c.containers_30d ?? na}</td>
      <td class="num">${c.capacity_30d != null ? compact.format(c.capacity_30d) : na}</td></tr>`).join("")}</tbody></table>`;
  const c = list.find((x) => x.id === sc.cp) || list[0];
  document.getElementById("sc-choke-title").textContent = `${c.name}: ships per day, monthly average`;
  if (typeof dbLines === "function") dbLines(document.getElementById("sc-choke-chart"), [{ name: c.name, color: "var(--k-pres)",
    pts: c.monthly.map(([m, v]) => [+m.slice(0, 4) + (+m.slice(5, 7) - 1) / 12, v, m]) }],
    { refs: c.transits_2023 ? [[c.transits_2023, "2023 average"]] : [], yFmt: (v) => v.toFixed(0), monthly: true, zero: true });
}

function renderScDep() {
  const dep = sc.d.dependence, el = document.getElementById("sc-dep");
  if (!dep.length) { el.innerHTML = '<div class="empty">No trade data.</div>'; return; }
  const c = dep.find((x) => x.iso3 === sc.dep) || dep[0];
  const name = (iso) => (typeof tr !== "undefined" && tr.E?.[iso]?.name) || iso;
  const flag = (iso) => (typeof tr !== "undefined" && tr.E?.[iso]?.flag) || "";
  document.getElementById("sc-dep-picker").innerHTML = dep.map((x) =>
    `<button class="pick" data-dep="${esc(x.iso3)}" aria-pressed="${x.iso3 === c.iso3}"><span class="flag">${esc(x.flag || "")}</span>${esc(x.name)}</button>`).join("");
  el.innerHTML = `<p class="muted">${esc(c.name)}'s imports of each key good in ${c.year}: the share bought from its single biggest supplier, and from China.</p>
    <div class="bars">${c.goods.slice().sort((a, b) => b.top_share - a.top_share).map((g) => `
      <div class="bar-row dep-row" title="${esc(g.suppliers.map(([s, v]) => `${name(s)} ${v}%`).join(" · "))}">
        <span class="bl">${esc(g.good)}</span>
        <span class="bt"><span class="bf ${g.top_share >= 50 ? "im" : "ex"}" style="width:${g.top_share}%"></span></span>
        <span class="bp">${g.top_share >= 99.5 ? "≈100" : g.top_share.toFixed(0)}%</span>
        <span class="bv">${esc(flag(g.top))} ${esc(name(g.top))}${g.top !== "CHN" && g.china_share >= 5 ? ` · China ${g.china_share.toFixed(0)}%` : ""}</span></div>`).join("")}</div>
    <p class="caption">Orange = one supplier sells half or more of what ${esc(c.name)} imports. Shares use the importer's own total; suppliers outside the economies in the Trade tab (e.g. Taiwan, Malaysia) count as "others", so true concentration can be higher. Exporter and importer figures differ slightly, so a share can read as ≈100%.</p>`;
}
