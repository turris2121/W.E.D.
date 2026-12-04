"use strict";
/* Indicators bundle: one tab per currency (ix-usa, ix-eur, ...), each a correlation matrix between the country's own
   variables and its currency from yearly changes, the ranking against the currency, groups of variables that are the
   same signal, and the best 1-3 variable combinations. Same method as the Mexico tab (site/mexico.js).
   Data: data/indicators/<CODE>.json (scripts/indicators.py). Uses esc() from app.js and the shared #tip tooltip.
   Reuses the Mexico tab's mx-* styles. */

const IX_CODES = ["USA", "EUR", "CHN", "JPN", "GBR", "IND", "RUS", "CAN", "BRA", "KOR", "AUS", "TUR", "IDN", "CHE", "POL", "ARG", "SWE"];
const ixs = { d: {}, loading: {}, focus: {} };

const ixCls = (r) => (r == null ? "r-n" : r >= 0.6 ? "r-p3" : r >= 0.4 ? "r-p2" : r >= 0.2 ? "r-p1" : r > -0.2 ? "r-z" : r > -0.4 ? "r-m1" : r > -0.6 ? "r-m2" : "r-m3");
const ixSgn = (r) => (r == null ? "–" : (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(2));
const ixCell = (r) => (r < 0 ? "−" : "") + Math.abs(r).toFixed(2).replace(/^0/, "");
const ixLab = (d, id) => d.vars[id].label.replace(" (+ = stronger)", "");
const ixFlag = '<span class="mx-tag warn">valued in US$</span>';

function ixTip(html, ev) {
  const t = document.getElementById("tip");
  if (!t) return;
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const ixTipHide = () => { const t = document.getElementById("tip"); if (t) t.hidden = true; };

function ixLoad(code) {
  if (ixs.loading[code]) return ixs.loading[code];
  const pane = document.getElementById("pane-ix-" + code.toLowerCase());
  ixs.loading[code] = fetch(`data/indicators/${code}.json`, { cache: "no-cache" }).then((r) => r.json()).then((d) => {
    ixs.d[code] = d;
    pane.innerHTML = ixSkeleton(d);
    const m = pane.querySelector(".mx-matrix");
    m.addEventListener("mousemove", (ev) => {
      const td = ev.target.closest("td[data-i]");
      m.querySelectorAll("td.hl").forEach((e) => e.classList.remove("hl"));
      if (!td) { ixTipHide(); return; }
      const i = +td.dataset.i, j = +td.dataset.j, [r, n] = d.matrix[i][j];
      td.classList.add("hl");
      ixTip(`<strong>${esc(ixLab(d, d.ids[i]))}</strong><br>vs <strong>${esc(ixLab(d, d.ids[j]))}</strong><br>Correlation ${ixSgn(r)} · ${n} years<br>${
        Math.abs(r) < 0.2 ? "little link" : r > 0 ? "rise and fall together" : "move in opposite directions"}`, ev);
    });
    m.addEventListener("mouseleave", () => { m.querySelectorAll("td.hl").forEach((e) => e.classList.remove("hl")); ixTipHide(); });
    m.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-ixf]");
      if (!b) return;
      ixs.focus[code] = ixs.focus[code] === b.dataset.ixf ? null : b.dataset.ixf;
      m.innerHTML = ixMatrix(d, ixs.focus[code]);
    });
  }).catch(() => {
    pane.innerHTML = '<section class="panel empty">Data for this currency are not available yet.</section>';
  });
  return ixs.loading[code];
}

function ixSkeleton(d) {
  const cur = d.changes[d.ids[0]] || [], yrs = cur.length ? `${cur[0][0]}–${cur[cur.length - 1][0]}` : "";
  const strong = d.single.filter((s) => Math.abs(s.r) >= 0.4 && s.p < 0.05 && !d.vars[s.id].in_pesos);
  const top = strong[0], b3 = d.best["3"]?.[0];
  const sources = [...new Set(Object.values(d.vars).map((v) => v.source).filter((s) => s && s !== "W.E.D."))].join(", ");
  const anyFlag = d.ids.some((k) => d.vars[k].in_pesos);
  return `
    <section class="kpis" aria-label="${esc(d.name)} summary">
      <div class="kpi"><div class="v">${top ? esc(ixLab(d, top.id)) + ` <span class="${top.r >= 0 ? "pos" : "neg"}">${ixSgn(top.r)}</span>` : "–"}</div><div class="l">strongest clear link with the ${esc(d.currency)}${anyFlag ? " (not valued in US$)" : ""}</div></div>
      <div class="kpi"><div class="v">${strong.length} of ${d.single.length}</div><div class="l">variables with a clear link (±0.40 or more, significant)</div></div>
      <div class="kpi"><div class="v">${b3 ? Math.round(b3.adj) + "%" : "–"}</div><div class="l">of the ${esc(d.currency)}'s yearly moves explained by the best 3 variables</div></div>
      <div class="kpi"><div class="v">${esc(yrs)}</div><div class="l">${d.ids.length} variables, yearly changes</div></div>
    </section>
    ${d.note ? `<section class="panel"><p class="intro">${esc(d.note)}</p></section>` : ""}
    <section class="panel">
      <div class="panel-head"><h2>${esc(d.name)}: correlation matrix between all variables</h2><span class="muted">yearly changes ${esc(yrs)}</span></div>
      <p class="muted intro">Each cell is the correlation between the yearly changes of two variables, from −1 to +1. The ${esc(d.currency)} is the first row and column
        (+ = stronger${d.code === "USA" ? " against its trading partners" : " against the US dollar"}). <span class="pos">Blue</span>: they rise and fall together. <span class="neg">Red</span>: one rises when the other falls. Grey: no link.
        Hover a cell for the years used; click a variable's name to highlight its row and column.</p>
      <div class="mx-legend" aria-hidden="true"><span><i class="r-m3"></i>−0.6 or less</span><span><i class="r-m2"></i>−0.4</span><span><i class="r-m1"></i>−0.2</span>
        <span><i class="r-z"></i>near 0</span><span><i class="r-p1"></i>+0.2</span><span><i class="r-p2"></i>+0.4</span><span><i class="r-p3"></i>+0.6 or more</span></div>
      <div class="table-scroll"><table class="mx-matrix">${ixMatrix(d, null)}</table></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Each variable against the ${esc(d.currency)}</h2><span class="muted">yearly changes</span></div>
      <p class="muted intro">Ranked by the strength of the link. "Same direction": share of years in which both were above, or both below, their usual change.
        With about 25 years, a correlation beyond ±0.40 is unlikely to be chance.${anyFlag ? ` ${ixFlag} marks series converted into dollars at the exchange rate, so part of their link with the currency is the conversion itself.` : ""}</p>
      <div class="table-scroll">${ixRank(d)}</div>
    </section>
    ${d.quarterly ? ixFlows(d, "quarterly") : ""}
    ${d.monthly ? ixFlows(d, "monthly") : ""}
    <section class="panel">
      <div class="panel-head"><h2>Variables that are really the same signal</h2><span class="muted">correlation of ±0.75 or more with each other</span></div>
      <p class="muted intro">When two variables move almost together, they carry the same information: count them once.</p>
      <div class="mx-cards">${ixClusters(d)}</div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Best small combinations</h2><span class="muted">share of the ${esc(d.currency)}'s yearly moves explained</span></div>
      <p class="muted intro">Every combination of 1, 2 and 3 variables was tested. "Adjusted" deducts for using more variables, so adding one only helps if it adds information.</p>
      <div class="table-scroll">${ixBest(d)}</div>
    </section>
    <section class="panel about">
      <h2>How it is measured, and who measures it</h2>
      <div class="how-grid">
        <div><h3>Sources</h3><p>${esc(sources)}. FRED is the St. Louis Fed's database, which republishes OECD and IMF series. Inflation, policy rates, credit and house prices come from the BIS, stock indexes from the OECD. Updated daily; the analysis uses complete years only.</p></div>
        <div><h3>Method</h3><p>Every series is turned into yearly averages, then yearly changes: rates, inflation and ratios to GDP in points, everything else in %. Correlations use the years each pair has in common. Same method as the Mexico tab.</p></div>
        <div><h3>Valued in US$</h3><p>Exports, imports, reserves, remittances and foreign investment are converted into dollars. When the currency rises, their dollar value rises with it even if nothing real changed, so their link with the currency is partly accounting.</p></div>
        <div><h3>Limits</h3><p>Correlation is not causation and runs both ways: a weaker currency pushes up prices and can bring rate rises, and crises hit the currency and the economy at the same time (2009, 2020). About 25 yearly observations show strong links, not fine rankings. Not investment advice.</p></div>
      </div>
    </section>`;
}

const IX_QLAB = { fx: "", portfolio_in: "Foreign portfolio inflows", fdi_in: "Foreign direct investment inflows",
  fx_buying: "Residents' purchases of foreign currency", fxi: "Central bank FX intervention (purchases)",
  reserves_chg: "Change in reserves", bonds_chg: "Foreign purchases of government bonds", res_abroad: "Residents' purchases of foreign securities", cb_net_buy: "Central bank net dollar purchases (actual)",
  fx_settle: "Banks' net FX settlement for clients" };

/* capital flows by quarter (d.quarterly) or by month (d.monthly): same-period correlation, and which moves first */
function ixFlows(d, kind = "quarterly") {
  const q = d[kind], M = kind === "monthly", per = M ? "month" : "quarter", pers = M ? "months" : "quarters";
  const lab = (k) => (k === "fx" ? ixLab(d, "fx") : IX_QLAB[k] || k);
  const src = q.sources || {};
  const order = (x) => {
    const a = Math.abs(x.r_lead ?? 0), b = Math.abs(x.r_lag ?? 0);
    if (Math.max(a, b) < 0.2) return x.p < 0.05 ? `same ${per} only` : "no clear link";
    return a > b + 0.05 ? "the flow moves first" : b > a + 0.05 ? `the ${esc(d.currency)} moves first` : "both directions";
  };
  const head = `<thead><tr><th></th>${q.ids.map((k) => `<th><span class="mx-name">${esc(lab(k))}</span></th>`).join("")}</tr></thead>`;
  const body = q.ids.map((a, i) => `<tr class="${i === 0 ? "peso" : ""}"><th>${esc(lab(a))}</th>${q.ids.map((b, j) => {
    if (i === j) return '<td class="self"></td>';
    const c = q.matrix[i][j];
    return c ? `<td class="${ixCls(c[0])}" title="${esc(lab(a))} vs ${esc(lab(b))}: ${ixSgn(c[0])} over ${c[1]} ${pers}">${ixCell(c[0])}</td>` : '<td class="r-n"></td>';
  }).join("")}</tr>`).join("");
  const rows = q.single.map((x) => `<tr><td>${esc(lab(x.id))}${src[x.id]?.valued ? ' <span class="mx-tag warn">valued in US$</span>' : ""}${
      M && src[x.id] ? ` <span class="mx-grp-l">${esc(src[x.id].source)}</span>` : ""}</td><td class="${x.r >= 0 ? "pos" : "neg"}">${ixSgn(x.r)}</td>
    <td>${x.p < 0.01 ? '<span class="mx-tag strong">strong</span>' : x.p < 0.05 ? '<span class="mx-tag">clear</span>' : x.p < 0.1 ? '<span class="mx-tag">weak</span>' : '<span class="mx-tag">none</span>'}</td>
    <td>${ixSgn(x.r_lead)}</td><td>${ixSgn(x.r_lag)}</td><td>${order(x)}</td><td class="muted">${esc(x.from)}–${esc(x.to)}</td></tr>`).join("");
  const Cur = esc(d.currency[0].toUpperCase() + d.currency.slice(1));
  const intro = M
    ? `The same comparison month by month: each month's flow (as % of GDP) against the ${esc(d.currency)}'s % change that month. Monthly flows come from each country's own statistics where they are free to use, the IMF's monthly intervention estimate, and the monthly change in reserves.
       Reserves marked "valued in US$" are the change in the stock of reserves, which also rises when the dollar weakens (non-dollar reserves are worth more), so part of their link is mechanical.`
    : `Money moving in and out of a country acts within months, which yearly averages blur. Here each quarter's flow (as % of GDP) is set against the ${esc(d.currency)}'s % change in the same quarter, about 100 quarters since 2000.`;
  return `<section class="panel">
      <div class="panel-head"><h2>Capital flows, ${per} by ${per}</h2><span class="muted">${M ? "national sources, IMF" : "IMF balance of payments"} · flows as % of GDP</span></div>
      <p class="muted intro">${intro}
        The last columns compare the flow one ${per} earlier with the currency now (does the flow move first?), and the currency one ${per} earlier with the flow now (does the currency move first?).
        FX intervention and reserves are positive when the central bank buys foreign currency; a positive link means it buys when the ${esc(d.currency)} is strong.</p>
      <div class="table-scroll"><table class="mx-matrix">${head}<tbody>${body}</tbody></table></div>
      <div class="table-scroll"><table><thead><tr><th>Flow</th><th>Same ${per}</th><th>Link</th><th>Flow one ${per} earlier</th><th>${Cur} one ${per} earlier</th><th>Which moves first</th><th>${M ? "Months" : "Quarters"}</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>`;
}
const ixQuarterly = (d) => ixFlows(d, "quarterly");

function ixMatrix(d, f) {
  const ids = d.ids, fi = f ? ids.indexOf(f) : -1;
  const head = `<thead><tr><th></th>${ids.map((k) => `<th class="${k === f ? "on" : ""}"><button class="mx-name" data-ixf="${esc(k)}">${esc(ixLab(d, k))}</button></th>`).join("")}</tr></thead>`;
  let grp = null;
  const rows = ids.map((a, i) => {
    const g = d.vars[a].group, sep = g !== grp ? `<tr><th class="mx-grp" colspan="${ids.length + 1}">${esc(g)}</th></tr>` : "";
    grp = g;
    return sep + `<tr class="${i === 0 ? "peso" : ""}${a === f ? " on" : ""}"><th><button class="mx-name" data-ixf="${esc(a)}">${esc(ixLab(d, a))}</button></th>${ids.map((b, j) => {
      if (i === j) return '<td class="self"></td>';
      const c = d.matrix[i][j];
      if (!c) return '<td class="r-n"></td>';
      const dim = fi >= 0 && i !== fi && j !== fi ? " dim" : "";
      return `<td class="${ixCls(c[0])}${dim}" data-i="${i}" data-j="${j}">${ixCell(c[0])}</td>`;
    }).join("")}</tr>`;
  }).join("");
  return head + `<tbody>${rows}</tbody>`;
}

function ixRank(d) {
  const link = (s) => (Math.abs(s.r) >= 0.5 && s.p < 0.01 ? '<span class="mx-tag strong">strong</span>' : Math.abs(s.r) >= 0.4 && s.p < 0.05 ? '<span class="mx-tag">clear</span>'
    : s.p < 0.1 ? '<span class="mx-tag">weak</span>' : '<span class="mx-tag">none</span>');
  return `<table><thead><tr><th>#</th><th>Variable</th><th>Correlation with the ${esc(d.currency)}</th><th></th><th>Share of moves</th><th>Same direction</th><th>Link</th><th>Years</th></tr></thead><tbody>${
    d.single.map((s, i) => {
      const w = Math.abs(s.r) * 50, left = s.r >= 0 ? 50 : 50 - w, v = d.vars[s.id];
      return `<tr><td class="muted">${i + 1}</td><td>${esc(ixLab(d, s.id))} <span class="mx-grp-l">${esc(v.group)}</span>${v.in_pesos ? " " + ixFlag : ""}</td>
        <td><div class="mx-dv"><span style="left:${left}%;width:${w}%;background:var(${s.r >= 0 ? "--dv-p2" : "--dv-m2"})"></span></div></td>
        <td class="${s.r >= 0 ? "pos" : "neg"}">${ixSgn(s.r)}</td><td>${Math.round(s.r2)}%</td><td>${s.hit}%</td><td>${link(s)}</td><td class="muted">${s.from}–${s.to}</td></tr>`;
    }).join("")}</tbody></table>`;
}

function ixClusters(d) {
  const ids = d.ids, n = ids.length, parent = ids.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const pairs = [];
  for (let i = 1; i < n; i++) for (let j = i + 1; j < n; j++) {
    const c = d.matrix[i][j];
    if (c && Math.abs(c[0]) >= 0.75) { parent[find(i)] = find(j); pairs.push([i, j, c[0]]); }
  }
  const groups = {};
  for (let i = 1; i < n; i++) groups[find(i)] = (groups[find(i)] || []).concat(i);
  const list = Object.values(groups).filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
  const curR = Object.fromEntries(d.single.map((s) => [s.id, s.r]));
  return list.map((g) => {
    const ps = pairs.filter(([i, j]) => g.includes(i) && g.includes(j)).sort((a, b) => Math.abs(b[2]) - Math.abs(a[2])).slice(0, 4);
    const best = g.slice().sort((a, b) => Math.abs(curR[ids[b]] ?? 0) - Math.abs(curR[ids[a]] ?? 0))[0];
    return `<div><strong>${g.map((i) => esc(ixLab(d, ids[i]))).join(" · ")}</strong>
      <span class="muted">${ps.map(([i, j, r]) => `${esc(ixLab(d, ids[i]))} vs ${esc(ixLab(d, ids[j]))} ${ixSgn(r)}`).join("; ")}</span>
      <span>Closest to the ${esc(d.currency)}: <strong>${esc(ixLab(d, ids[best]))}</strong> (${ixSgn(curR[ids[best]])})</span></div>`;
  }).join("") || '<div class="muted">No pairs above ±0.75.</div>';
}

function ixBest(d) {
  const rows = [];
  for (const k of ["1", "2", "3"]) for (const b of (d.best[k] || []).slice(0, 3)) rows.push([k, b]);
  return `<table><thead><tr><th>Variables</th><th>Combination</th><th>Explains</th><th>Adjusted</th><th>Years</th></tr></thead><tbody>${
    rows.map(([k, b]) => `<tr><td>${k}</td><td>${b.vars.map((v) => esc(ixLab(d, v)) + (d.vars[v].in_pesos ? " " + ixFlag : "")).join(" + ")}</td>
      <td>${Math.round(b.r2)}%</td><td>${Math.round(b.adj)}%</td><td class="muted">${b.from}–${b.to}</td></tr>`).join("")}</tbody></table>`;
}

(function ixInit() {
  const code = (name) => (name && name.startsWith("ix-") ? name.slice(3).toUpperCase() : null);
  document.addEventListener("tabshow", (ev) => { const c = code(ev.detail.name); if (c && IX_CODES.includes(c)) ixLoad(c); });
  const go = () => { const c = typeof tabState !== "undefined" && code(tabState.active); if (c && IX_CODES.includes(c)) ixLoad(c); };
  if (document.readyState === "complete") go(); else addEventListener("load", go);
})();
