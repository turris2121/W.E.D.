"use strict";
/* Indicators > Border crossings: one tab per US-Mexico port (bx-<code>) plus a summary of all ports (bx-all).
   Data: data/border.json (scripts/border.py): BTS trucks and trains entering the US, Census value of imports from
   Mexico by land at that port. Three charts per tab: trucks, trains (ports with rail), trucks + trains; each with the
   value as a line on the left axis. A year picker shows the 12 months of one year; "By year" compares the years.
   Uses esc() from app.js and the shared #tip tooltip. */

const BX = { d: null, loading: null, year: {}, view: {} };
const BX_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const bxUSD = (v) => (v == null ? "–" : Math.abs(v) >= 1e9 ? "$" + (v / 1e9).toFixed(2) + " B"
  : Math.abs(v) >= 1e6 ? "$" + (v / 1e6).toFixed(1) + " M" : "$" + Math.round(v).toLocaleString("en-US"));
const bxN = (v) => (v == null ? "–" : Math.round(v).toLocaleString("en-US"));
const bxSum = (a) => { const x = a.filter((v) => v != null); return x.length ? x.reduce((s, v) => s + v, 0) : null; };

function bxTip(html, ev) {
  const t = document.getElementById("tip");
  if (!t) return;
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const bxTipHide = () => { const t = document.getElementById("tip"); if (t) t.hidden = true; };

// The "all ports" series: month-by-month sums over every port.
function bxAll(d) {
  const n = d.months.length, sum = (k) => Array.from({ length: n }, (_, i) => bxSum(d.ports.map((p) => p[k][i])));
  return { code: "all", name: "All US-Mexico crossings", state: "", rail: true, trucks: sum("trucks"), trains: sum("trains"), value: sum("value") };
}

// Rows for the chart: the 12 months of a year, or one row per year.
function bxRows(d, p, view, year) {
  const pick = (i) => ({ trucks: p.trucks[i], trains: p.trains[i], value: p.value[i] });
  if (view === "years") {
    const years = [...new Set(d.months.map((m) => m.slice(0, 4)))];
    return years.map((y) => {
      const idx = d.months.map((m, i) => (m.startsWith(y) ? i : -1)).filter((i) => i >= 0);
      const have = idx.filter((i) => p.trucks[i] != null);
      const lastM = have.length ? +d.months[have[have.length - 1]].slice(5) : 0;
      return { label: y + (lastM && lastM < 12 ? `*` : ""), title: y + (lastM && lastM < 12 ? ` (Jan–${BX_MON[lastM - 1]} only)` : ""),
               trucks: bxSum(idx.map((i) => p.trucks[i])), trains: bxSum(idx.map((i) => p.trains[i])),
               value: idx.some((i) => p.value[i] == null && p.trucks[i] != null) ? null : bxSum(idx.map((i) => p.value[i])) };
    });
  }
  return BX_MON.map((mn, k) => {
    const i = d.months.indexOf(`${year}-${String(k + 1).padStart(2, "0")}`);
    return { label: mn, title: `${mn} ${year}`, ...(i < 0 ? { trucks: null, trains: null, value: null } : pick(i)) };
  });
}

// Bars = count (right axis), line = value in US$ (left axis). Each axis is coloured like its series.
function bxChart(rows, countKey, countName) {
  const W = 900, H = 290, L = 70, R = 70, T = 16, B = 34, pw = W - L - R, ph = H - T - B, n = rows.length, bw = pw / n;
  const cnt = rows.map((r) => (countKey === "both" ? bxSum([r.trucks, r.trains]) : r[countKey]));
  const nice = (v) => { if (!v) return 1; const e = 10 ** Math.floor(Math.log10(v)), m = v / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e; };
  const cMax = nice(Math.max(0, ...cnt.filter((v) => v != null)) * 1.05);
  const vMax = nice(Math.max(0, ...rows.map((r) => r.value).filter((v) => v != null)) * 1.05);
  const yC = (v) => T + ph * (1 - v / cMax), yV = (v) => T + ph * (1 - v / vMax);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="bx-svg" role="img" aria-label="${esc(countName)} and value by ${rows.length === 12 ? "month" : "year"}">`;
  for (let g = 0; g <= 4; g++) {
    const y = T + ph * (1 - g / 4);
    s += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="bx-grid"/>`
      + `<text x="${L - 8}" y="${y + 4}" text-anchor="end" class="bx-ax bx-ax-v">${bxUSD(vMax * g / 4).replace(".00 B", " B")}</text>`
      + `<text x="${W - R + 8}" y="${y + 4}" class="bx-ax bx-ax-c">${bxN(cMax * g / 4)}</text>`;
  }
  rows.forEach((r, i) => {
    const x = L + i * bw, v = cnt[i];
    if (v != null && v > 0) {
      const h = Math.max(1, yC(0) - yC(v)), bx = x + bw * 0.18, w = bw * 0.64, rr = Math.min(4, h, w / 2);
      s += `<path class="bx-bar" d="M${bx},${yC(0)} v${-(h - rr)} q0,${-rr} ${rr},${-rr} h${w - 2 * rr} q${rr},0 ${rr},${rr} v${h - rr} z"/>`;
    }
    s += `<text x="${x + bw / 2}" y="${H - 12}" text-anchor="middle" class="bx-ax">${esc(r.label)}</text>`;
  });
  let path = "", pen = false;
  rows.forEach((r, i) => {
    if (r.value == null) { pen = false; return; }
    path += `${pen ? "L" : "M"}${(L + (i + 0.5) * bw).toFixed(1)},${yV(r.value).toFixed(1)} `; pen = true;
  });
  if (path) s += `<path class="bx-line" d="${path}"/>`;
  rows.forEach((r, i) => { if (r.value != null) s += `<circle class="bx-dot" cx="${L + (i + 0.5) * bw}" cy="${yV(r.value)}" r="4"/>`; });
  rows.forEach((r, i) => { s += `<rect class="bx-hit" data-i="${i}" x="${L + i * bw}" y="${T}" width="${bw}" height="${ph}"/>`; });
  s += `<text x="${L - 8}" y="${T - 4}" text-anchor="end" class="bx-ax bx-ax-v">US$</text>`
    + `<text x="${W - R + 8}" y="${T - 4}" class="bx-ax bx-ax-c">${esc(countName.toLowerCase())}</text></svg>`;
  return s;
}

function bxLegend(countName) {
  return `<div class="bx-legend"><span><i class="bx-k-bar"></i>${esc(countName)} entering the US (bars, right axis)</span>`
    + `<span><i class="bx-k-line"></i>Value of imports from Mexico by land, US$ (line, left axis)</span></div>`;
}

function bxCharts(d, p, view, year) {
  const rows = bxRows(d, p, view, year), list = [["trucks", "Trucks"]];
  if (p.rail) list.push(["trains", "Trains"]);
  list.push(["both", "Trucks + trains"]);
  return list.map(([k, nm]) => `<section class="panel bx-chart" data-k="${k}"><div class="panel-head"><h3>${nm}</h3></div>`
    + bxLegend(nm) + bxChart(rows, k, nm) + `</section>`).join("")
    + (p.rail ? "" : `<p class="muted">No trains cross here, so the trains chart is left out.</p>`);
}

function bxTable(d, p, view, year) {
  const rows = bxRows(d, p, view, year);
  const per = (r) => { const c = bxSum([r.trucks, r.trains]); return r.value != null && c ? r.value / c : null; };
  return `<div class="table-scroll"><table class="bx-table"><thead><tr><th>${view === "years" ? "Year" : "Month"}</th><th class="num">Trucks</th>`
    + (p.rail ? `<th class="num">Trains</th>` : "") + `<th class="num">Value by land (US$)</th><th class="num">US$ per crossing</th></tr></thead><tbody>`
    + rows.map((r) => `<tr><td>${esc(r.title)}</td><td class="num">${bxN(r.trucks)}</td>` + (p.rail ? `<td class="num">${bxN(r.trains)}</td>` : "")
      + `<td class="num">${bxUSD(r.value)}</td><td class="num">${bxUSD(per(r))}</td></tr>`).join("") + `</tbody></table></div>`;
}

// "All ports" table: one row per port for the chosen year, or all years.
function bxPortsTable(d, view, year) {
  const idx = d.months.map((m, i) => (view === "years" || m.startsWith(year) ? i : -1)).filter((i) => i >= 0);
  const rows = d.ports.map((p) => ({ p, trucks: bxSum(idx.map((i) => p.trucks[i])), trains: bxSum(idx.map((i) => p.trains[i])),
                                       value: bxSum(idx.map((i) => p.value[i])) })).sort((a, b) => (b.trucks || 0) - (a.trucks || 0));
  return `<div class="table-scroll"><table class="bx-table"><thead><tr><th>Port</th><th class="num">Trucks</th><th class="num">Trains</th>`
    + `<th class="num">Value by land (US$)</th><th class="num">US$ per crossing</th></tr></thead><tbody>`
    + rows.map((r) => { const c = bxSum([r.trucks, r.trains]);
      return `<tr><td><a href="#bx-${r.p.code}">${esc(r.p.name)}</a>, ${esc(r.p.state)}</td><td class="num">${bxN(r.trucks)}</td><td class="num">${r.p.rail ? bxN(r.trains) : "–"}</td>`
        + `<td class="num">${bxUSD(r.value)}</td><td class="num">${bxUSD(r.value != null && c ? r.value / c : null)}</td></tr>`; }).join("")
    + `</tbody></table></div>`;
}

function bxNotes(d) {
  const tb = d.transborder || "";
  return `<p class="muted bx-notes">Trucks and trains: <a href="https://data.bts.gov/Research-and-Statistics/Border-Crossing-Entry-Data/keg4-3bc2" target="_blank" rel="noopener">BTS Border Crossing/Entry Data</a>
    (from CBP), counted when they enter the US, loaded or empty; latest month ${esc(d.last.counts || "–")}.
    Value: <a href="https://www.census.gov/foreign-trade" target="_blank" rel="noopener">US Census Bureau</a>, general imports from Mexico at that port minus air and vessel,
    so it is <strong>truck and train together</strong> (and pipelines); latest month ${esc(d.last.value || "not available yet")}.
    Value by truck and by train separately exists in <a href="https://www.bts.gov/transborder" target="_blank" rel="noopener">BTS TransBorder Freight</a>, but bts.gov refuses automated downloads${tb ? ` (last check: ${esc(tb)})` : ""}.
    "US$ per crossing" = value ÷ (trucks + trains); trucks include empty ones, so it understates what a loaded truck carries.
    Figures are revised for several months. Updated ${esc((d.updated || "").slice(0, 10))}.${d.census_error ? ` <span class="neg">Census values could not be read on the last update.</span>` : ""}</p>`;
}

function bxRender(code) {
  const d = BX.d, pane = document.getElementById("pane-bx-" + code);
  if (!d || !pane) return;
  const p = code === "all" ? bxAll(d) : d.ports.find((x) => x.code === code);
  if (!p) { pane.innerHTML = '<section class="panel empty">No data for this port.</section>'; return; }
  const years = [...new Set(d.months.map((m) => m.slice(0, 4)))];
  const view = BX.view[code] || "months", year = BX.year[code] || years[years.length - 1];
  const head = code === "all" ? "All 22 US-Mexico crossings with truck traffic" : `${p.name}, ${p.state} (port ${p.code})`;
  pane.innerHTML = `<section class="panel"><div class="panel-head"><h2>${esc(head)}: trucks and trains entering the US, and the value Mexico sends</h2></div>
    ${code === "all" ? '<p class="muted intro">Each crossing is a US port of entry, which can include more than one bridge.</p>' : ""}
    <div class="filters bx-ctl"><label>Year <select data-bx="year">${years.map((y) => `<option${y === year ? " selected" : ""}>${y}</option>`).join("")}</select></label>
    <div class="seg" role="group" aria-label="View"><button type="button" data-bx="months" aria-pressed="${view === "months"}"${view === "months" ? ' class="on"' : ""}>Month by month</button>
    <button type="button" data-bx="years" aria-pressed="${view === "years"}"${view === "years" ? ' class="on"' : ""}>Year by year</button></div></div>
    <p class="muted">${view === "years" ? "Each bar is one year; * marks a year that is not complete yet." : `The 12 months of ${year}. Pick another year above.`} Hover a bar for the figures.</p></section>`
    + bxCharts(d, p, view, year)
    + `<section class="panel"><div class="panel-head"><h3>${view === "years" ? "Year by year" : `Month by month, ${year}`}</h3></div>${bxTable(d, p, view, year)}</section>`
    + (code === "all" ? `<section class="panel"><div class="panel-head"><h3>By port, ${view === "years" ? `${years[0]}–${years[years.length - 1]}` : year}</h3></div>${bxPortsTable(d, view, year)}</section>` : "")
    + `<section class="panel">${bxNotes(d)}</section>`;
  pane.querySelector('[data-bx="year"]').addEventListener("change", (ev) => { BX.year[code] = ev.target.value; BX.view[code] = "months"; bxRender(code); });
  pane.querySelectorAll("button[data-bx]").forEach((b) => b.addEventListener("click", () => { BX.view[code] = b.dataset.bx; bxRender(code); }));
  const rows = bxRows(d, p, view, year);
  pane.querySelectorAll(".bx-chart").forEach((sec) => {
    const k = sec.dataset.k, svg = sec.querySelector("svg");
    svg.addEventListener("mousemove", (ev) => {
      const h = ev.target.closest(".bx-hit");
      svg.querySelectorAll(".bx-hit.on").forEach((e) => e.classList.remove("on"));
      if (!h) { bxTipHide(); return; }
      h.classList.add("on");
      const r = rows[+h.dataset.i], c = bxSum([r.trucks, r.trains]);
      bxTip(`<strong>${esc(r.title)}</strong><br>${k !== "trains" ? `Trucks ${bxN(r.trucks)}<br>` : ""}${k !== "trucks" && p.rail ? `Trains ${bxN(r.trains)}<br>` : ""}`
        + `Value by land ${bxUSD(r.value)}${r.value != null && c ? `<br>US$ per crossing ${bxUSD(r.value / c)}` : ""}`, ev);
    });
    svg.addEventListener("mouseleave", () => { svg.querySelectorAll(".bx-hit.on").forEach((e) => e.classList.remove("on")); bxTipHide(); });
  });
}

function bxShow(name) {
  if (!name.startsWith("bx-")) return;
  const code = name.slice(3);
  if (!BX.loading) {
    BX.loading = fetch("data/border.json", { cache: "no-cache" }).then((r) => r.json()).then((d) => { BX.d = d; })
      .catch(() => { BX.d = null; });
  }
  BX.loading.then(() => {
    if (BX.d) bxRender(code);
    else document.getElementById("pane-" + name).innerHTML = '<section class="panel empty">Border data are not available yet.</section>';
  });
}

document.addEventListener("tabshow", (ev) => bxShow(ev.detail.name));
if (typeof tabState !== "undefined" && tabState.active) bxShow(tabState.active);
