"use strict";
/* Production tab: what the 25 largest economies make (value added by sector, share of world
   manufacturing), how GDP is used (consumption, investment, government, trade), jobs by sector,
   and monthly industrial production. Reuses dbLines() from debt.js for line charts.
   Data: data/production.json (scripts/production.py). */

const pr = { list: [], by: {}, sel: "USA", sort: { k: "share", asc: false }, world: null };
const prN = (v, d = 1) => (v == null ? na : (+v).toFixed(d));
const prR = (x) => (x == null ? null : typeof x === "object" ? x.value : x);
const prY = (x) => (x && x.year ? ` <span class="muted">(${x.year})</span>` : "");
const prS = (v, d = 1) => (v == null ? na : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(+v).toFixed(d));

function prTip(html, ev) {
  const t = document.getElementById("tip");
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const prTipHide = () => { document.getElementById("tip").hidden = true; };

const PR_COLS = [
  ["rank", "GDP rank", (c) => c.gdp_rank, (c) => "#" + c.gdp_rank],
  ["share", "Share of world manufacturing %", (c) => prR(c.world_manuf_share), (c) => prN(prR(c.world_manuf_share))],
  ["manuf", "Manufacturing % GDP", (c) => prR(c.sectors.manuf), (c) => prN(prR(c.sectors.manuf))],
  ["services", "Services % GDP", (c) => prR(c.sectors.services), (c) => prN(prR(c.sectors.services), 0)],
  ["agri", "Agriculture % GDP", (c) => prR(c.sectors.agri), (c) => prN(prR(c.sectors.agri))],
  ["hitech", "High-tech share of manufacturing %", (c) => prR(c.hitech), (c) => prN(prR(c.hitech), 0)],
  ["cons", "Household consumption % GDP", (c) => prR(c.expenditure.consumption), (c) => prN(prR(c.expenditure.consumption), 0)],
  ["inv", "Investment % GDP", (c) => prR(c.expenditure.investment), (c) => prN(prR(c.expenditure.investment), 0)],
  ["exp", "Exports % GDP", (c) => prR(c.expenditure.exports), (c) => prN(prR(c.expenditure.exports), 0)],
  ["ip", "Industrial output, year on year %", (c) => c.production.industry?.yoy, (c) => (c.production.industry?.yoy == null ? na : `<span class="${c.production.industry.yoy >= 0 ? "pos" : "neg"}">${prS(c.production.industry.yoy)}</span>`)],
  ["growth", "GDP growth %", (c) => prR(c.growth), (c) => prS(prR(c.growth))],
];

async function initProduction() {
  let d;
  try { d = await fetch("data/production.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-production").insertAdjacentHTML("afterbegin", '<div class="panel empty">Production data not available yet.</div>'); return; }
  pr.list = d.countries; pr.world = d.world_manuf_usd;
  for (const c of pr.list) pr.by[c.iso3] = c;
  const pane = document.getElementById("pane-production");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]");
    if (th) { const k = th.dataset.k; pr.sort = { k, asc: pr.sort.k === k ? !pr.sort.asc : k === "rank" }; renderPrTable(); return; }
    const el = ev.target.closest("[data-pr]");
    if (!el) return;
    pr.sel = el.dataset.pr; setTabSub(pr.sel);
    renderPrTable(); renderPrShare(); renderPrDetail();
    document.getElementById("pr-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  pane.addEventListener("mouseleave", prTipHide);
  const show = (sub) => { if (sub && pr.by[sub]) pr.sel = sub; renderPrTable(); renderPrShare(); renderPrDetail(); };
  if (tabState.active === "production") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "production") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "production") renderPrDetail(); }, 150); });
}

function renderPrTable() {
  const { k, asc } = pr.sort, col = PR_COLS.find((c) => c[0] === k);
  const rows = pr.list.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("pr-table").innerHTML = `<table><thead><tr><th>Country</th>${PR_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-pr="${esc(c.iso3)}" class="${c.iso3 === pr.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      ${PR_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

// Share of world manufacturing, now vs 2005 (light outer bar = 2005, dark inner = latest).
function renderPrShare() {
  const rows = pr.list.filter((c) => c.world_manuf_share).sort((a, b) => b.world_manuf_share.value - a.world_manuf_share.value);
  const max = Math.max(...rows.map((c) => Math.max(c.world_manuf_share.value, c.world_manuf_share_2005 || 0)), 1);
  const yr = rows[0]?.world_manuf_share.year;
  document.getElementById("pr-share").innerHTML = `<div class="bars">${rows.map((c) => {
    const now = c.world_manuf_share.value, then = c.world_manuf_share_2005;
    return `<button class="bar-row usp${c.iso3 === pr.sel ? " on" : ""}" data-pr="${esc(c.iso3)}" data-tip="${esc(c.name)}|${now}|${then ?? ""}|${c.manuf_usd?.value ?? ""}">
      <span class="bl"><span class="flag">${esc(c.flag || "")}</span> ${esc(c.name)}</span>
      <span class="bt">${then != null ? `<span class="bf conc5" style="width:${(100 * then) / max}%"></span>` : ""}<span class="bf conc3" style="width:${(100 * now) / max}%"></span></span>
      <span class="bp">${now.toFixed(1)}%</span><span class="bv">${then != null ? (now >= then ? "▲ " : "▼ ") + "from " + then.toFixed(1) : ""}</span></button>`;
  }).join("")}</div><p class="caption">Manufacturing value added in current US dollars as a share of the world total (${yr}; world = $${compact.format(pr.world?.value || 0)}). Exchange-rate moves shift these shares from year to year.</p>`;
  document.querySelectorAll("#pr-share [data-tip]").forEach((el) => {
    el.addEventListener("mousemove", (ev) => { const [n, a, b, u] = el.dataset.tip.split("|"); prTip(`<strong>${esc(n)}</strong><br>${(+a).toFixed(1)}% of world manufacturing (${yr})${b ? `<br>${(+b).toFixed(1)}% in 2005` : ""}${u ? `<br>$${compact.format(+u)} of value added` : ""}`, ev); });
    el.addEventListener("mouseleave", prTipHide);
  });
}

function renderPrDetail() {
  const c = pr.by[pr.sel], el = document.getElementById("pr-detail");
  if (!c || !el) return;
  const s = c.sectors, e = c.expenditure, j = c.jobs, ind = c.production.industry, man = c.production.manufacturing;
  const manuf = prR(s.manuf), industry = prR(s.industry);
  const secParts = [["Agriculture", prR(s.agri), "var(--p3)"], ["Mining, energy & construction", industry != null && manuf != null ? industry - manuf : null, "var(--p4)"],
    ["Manufacturing", manuf, "var(--p2)"], ["Services", prR(s.services), "var(--p1)"]].filter((p) => p[1] != null);
  const rest = 100 - secParts.reduce((a, p) => a + p[1], 0);
  if (rest > 0.5) secParts.push(["Taxes less subsidies on products", rest, "var(--p7)"]);
  const expRows = [["Household consumption", prR(e.consumption)], ["Investment (gross capital formation)", prR(e.investment)],
    ["Government consumption", prR(e.government)], ["Exports", prR(e.exports)], ["Imports (subtracted)", prR(e.imports) != null ? -prR(e.imports) : null]];
  const maxE = Math.max(...expRows.map((r) => Math.abs(r[1] || 0)), 1);
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2>
      <div class="muted">#${c.gdp_rank} economy · GDP $${compact.format(c.gdp_usd || 0)}</div></div></div>
    <div class="bd-stats">
      <div><span class="l">Share of world manufacturing</span><span class="v">${prN(prR(c.world_manuf_share))}% <span class="muted">${c.world_manuf_share_2005 != null ? "2005: " + c.world_manuf_share_2005.toFixed(1) + "%" : ""}</span></span></div>
      <div><span class="l">Manufacturing value added</span><span class="v">$${compact.format(prR(c.manuf_usd) || 0)}${prY(c.manuf_usd)}</span></div>
      <div><span class="l">Medium & high-tech share of manufacturing</span><span class="v">${prN(prR(c.hitech), 0)}%${prY(c.hitech)}</span></div>
      <div><span class="l">Output per worker</span><span class="v">$${compact.format(prR(c.output_per_worker) || 0)} <span class="muted">constant 2021 PPP $</span></span></div>
      <div><span class="l">Industrial output, latest month</span><span class="v">${ind ? `<span class="${ind.yoy >= 0 ? "pos" : "neg"}">${prS(ind.yoy)}%</span> <span class="muted">vs a year earlier, ${esc(fmtDate(ind.period))}</span>` : '<span class="muted">no monthly OECD series</span>'}</span></div>
      <div><span class="l">GDP growth</span><span class="v">${prS(prR(c.growth))}%${prY(c.growth)}</span></div>
    </div>
    <div class="two">
      <div><h3>What the economy produces <span class="muted">(value added, % of GDP, ${s.services?.year || ""})</span></h3>
        <div class="stack big">${secParts.map(([n, v, col]) => `<span class="seg" style="width:${Math.max(0, v)}%;background:${col}" title="${esc(n)}: ${v.toFixed(1)}%"></span>`).join("")}</div>
        <div class="legend" style="margin-top:6px">${secParts.map(([n, v, col]) => `<span><span class="sw" style="background:${col}"></span>${esc(n)} ${v.toFixed(1)}%</span>`).join("")}</div>
        <h3 style="margin-top:14px">Where people work <span class="muted">(% of jobs, ILO)</span></h3>${dl([
          ["Agriculture", prR(j.emp_agri) != null ? prN(prR(j.emp_agri)) + "%" : na],
          ["Industry (incl. manufacturing, construction)", prR(j.emp_ind) != null ? prN(prR(j.emp_ind)) + "%" : na],
          ["Services", prR(j.emp_serv) != null ? prN(prR(j.emp_serv)) + "%" : na],
        ])}</div>
      <div><h3>How GDP is used <span class="muted">(% of GDP, ${e.consumption?.year || ""})</span></h3>
        <div class="div-list">${expRows.map(([n, v]) => v == null ? "" : `<div class="div-row static"><span class="bl">${esc(n)}</span>
          <span class="div-track"><span class="div-mid"></span><span class="div-bar ${v >= 0 ? "up neutral-up" : "down"}" style="${v >= 0 ? `left:50%;width:${(50 * v) / maxE}%` : `left:${50 + (50 * v) / maxE}%;width:${(50 * -v) / maxE}%`}"></span></span>
          <span class="bp">${v.toFixed(0)}%</span></div>`).join("")}</div>
        <p class="caption">GDP = consumption + investment + government + exports − imports (plus small statistical discrepancies). A low consumption share and high investment share, as in China, means growth leans on building and exporting rather than households.</p></div>
    </div>
    <div class="two">
      <div><h3>Industrial production, monthly index <span class="muted">(seasonally adjusted)</span></h3>
        ${ind || man ? `<div class="legend"><span><span class="sw" style="background:var(--k-pres)"></span>Industry (excl. construction)</span><span><span class="sw" style="background:var(--k-leg)"></span>Manufacturing</span></div>` : ""}
        <div class="chart" id="pr-ip"></div></div>
      <div><h3>Share of world manufacturing over time</h3><div class="chart" id="pr-sh"></div></div>
    </div>`;
  if (typeof dbLines === "function") {
    const ym = (s) => (s || []).map(([p, v]) => [+p.slice(0, 4) + (+p.slice(5, 7) - 1) / 12, v, p]);
    const box = document.getElementById("pr-ip");
    if (ind || man) dbLines(box, [
      { name: "Industry", color: "var(--k-pres)", pts: ym(ind?.series) },
      { name: "Manufacturing", color: "var(--k-leg)", pts: ym(man?.series) },
    ], { yFmt: (v) => v.toFixed(0), monthly: true });
    else box.innerHTML = '<div class="empty">The OECD has no monthly industrial production series for this country' + (c.iso3 === "CHN" ? " (China publishes growth rates only, not an index)." : ".") + "</div>";
    dbLines(document.getElementById("pr-sh"), [{ name: "Share", color: "var(--k-pres)", pts: c.manuf_share_series.filter((p) => p[0] >= 2000) }], { yFmt: (v) => v.toFixed(1) + "%", zero: true });
  }
}
