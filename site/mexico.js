"use strict";
/* Mexico tab (Government): correlation matrix between Mexico's own variables and the peso, from yearly changes.
   Each variable against the peso, groups of variables that are the same signal, and the best 1-3 variable combinations.
   Data: data/mexico.json (scripts/mexico.py, Banxico + INEGI). Uses esc() and na from app.js and the shared #tip tooltip. */

const mxs = { d: null, loading: null, focus: null };

const mxCls = (r) => (r == null ? "r-n" : r >= 0.6 ? "r-p3" : r >= 0.4 ? "r-p2" : r >= 0.2 ? "r-p1" : r > -0.2 ? "r-z" : r > -0.4 ? "r-m1" : r > -0.6 ? "r-m2" : "r-m3");
const mxSgn = (r, d = 2) => (r == null ? "–" : (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(d));
const mxCell = (r) => (r < 0 ? "−" : "") + Math.abs(r).toFixed(2).replace(/^0/, "");
const mxLab = (id) => mxs.d.vars[id].label.replace(" (+ = stronger)", "");

function mxTip(html, ev) {
  const t = document.getElementById("tip");
  if (!t) return;
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const mxTipHide = () => { const t = document.getElementById("tip"); if (t) t.hidden = true; };

function mxLoad() {
  if (mxs.loading) return mxs.loading;
  mxs.loading = fetch("data/mexico.json", { cache: "no-cache" }).then((r) => r.json()).then((d) => {
    mxs.d = d;
    const m = document.getElementById("mx-matrix");
    m.addEventListener("mousemove", (ev) => {
      const td = ev.target.closest("td[data-i]");
      m.querySelectorAll("td.hl").forEach((e) => e.classList.remove("hl"));
      if (!td) { mxTipHide(); return; }
      const i = +td.dataset.i, j = +td.dataset.j, [r, n] = d.matrix[i][j];
      td.classList.add("hl");
      mxTip(`<strong>${esc(mxLab(d.ids[i]))}</strong><br>vs <strong>${esc(mxLab(d.ids[j]))}</strong><br>Correlation ${mxSgn(r)} · ${n} years<br>${
        Math.abs(r) < 0.2 ? "little link" : r > 0 ? "rise and fall together" : "move in opposite directions"}`, ev);
    });
    m.addEventListener("mouseleave", () => { m.querySelectorAll("td.hl").forEach((e) => e.classList.remove("hl")); mxTipHide(); });
    m.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-mxf]");
      if (!b) return;
      mxs.focus = mxs.focus === b.dataset.mxf ? null : b.dataset.mxf;
      mxMatrix();
    });
    mxRender();
  }).catch(() => {
    document.getElementById("mx-kpis").innerHTML = '<div class="panel empty">Mexico data not available yet.</div>';
    const pk = document.getElementById("pd-kpis");
    if (pk) pk.innerHTML = '<div class="panel empty">Public debt data not available yet.</div>';
  });
  return mxs.loading;
}

function mxRender() {
  const d = mxs.d, peso = d.changes.peso;
  const yrs = peso.length ? `${peso[0][0]}–${peso[peso.length - 1][0]}` : "";
  document.getElementById("mx-span").textContent = `${d.ids.length} variables · yearly changes ${yrs}`;
  const strong = d.single.filter((s) => Math.abs(s.r) >= 0.4 && s.p < 0.05 && !d.vars[s.id].in_pesos);
  const realTop = strong[0];
  document.getElementById("mx-kpis").innerHTML = `
    <div class="kpi"><div class="v">${d.now.per_usd.toFixed(2)}</div><div class="l">pesos per US$, ${esc(d.now.month)} (FIX monthly average)</div></div>
    <div class="kpi"><div class="v">${realTop ? esc(mxLab(realTop.id)) : "–"} ${realTop ? `<span class="pos">${mxSgn(realTop.r)}</span>` : ""}</div><div class="l">strongest link with the peso (not counted in pesos)</div></div>
    <div class="kpi"><div class="v">${strong.length} of ${d.single.length}</div><div class="l">variables with a clear link to the peso (±0.40 or more, significant)</div></div>
    <div class="kpi"><div class="v">${d.best["3"]?.[0] ? Math.round(d.best["3"][0].adj) + "%" : "–"}</div><div class="l">of the peso's yearly moves explained by the best 3 variables</div></div>`;
  mxMatrix(); mxRank(); mxClusters(); mxBest();
  const q = document.getElementById("mx-quarterly");
  if (q && typeof ixFlows === "function") {
    const dd = { quarterly: d.quarterly, monthly: d.monthly, currency: "peso", vars: { fx: { label: "Peso vs US$" } } };
    q.innerHTML = (d.quarterly ? ixFlows(dd, "quarterly") : "") + (d.monthly ? ixFlows(dd, "monthly") : "");
  }
  if (d.seasonal) { mxSeason(); mxSeasonYears(); mxPesoYears(); }
  if (d.rategap) mxRateGap();
  if (d.debt) mxDebt();
  if (d.curves) mxCurve();
}

/* calendar pattern of each monthly flow: which months regularly run above / below their year's average */
const MX_SLAB = { bonds_chg: "Foreign purchases of government bonds", remit: "Remittances", reserves_chg: "Change in reserves",
  fxi: "FX intervention (IMF estimate)", fx: "Peso vs US$ (reference)" };
const MX_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MX_SNOTE = {
  bonds_chg: "Month-on-month change in foreigners' holdings of government securities (pesos), converted to US$ at the month's FIX rate.",
  remit: "Monthly remittances received, US$ million, not seasonally adjusted.",
  reserves_chg: "Change in the end-of-month stock of international reserves, US$ million.",
  fxi: "IMF's monthly estimate of spot FX intervention (proxy, % of GDP); + = Banxico buying dollars.",
  fx: "% change of the monthly average of the FIX rate, signed so + = the peso got stronger.",
};
const mxUpCls = (u) => (u >= 80 ? "r-p3" : u >= 65 ? "r-p2" : u >= 55 ? "r-p1" : u > 45 ? "r-z" : u > 35 ? "r-m1" : u > 20 ? "r-m2" : "r-m3");
const mxSrcUrl = (s) => (s.source === "IMF" ? "https://data.imf.org/" : "https://www.banxico.org.mx/SieInternet/");

function mxSeason() {
  const S = mxs.d.seasonal, box = document.getElementById("mx-season");
  if (!box) return;
  if (!mxs.sfocus || !S.rows[mxs.sfocus]) mxs.sfocus = S.ids.includes("remit") ? "remit" : S.ids[0];
  const head = `<thead><tr><th></th>${MX_MON.map((m) => `<th>${m}</th>`).join("")}</tr></thead>`;
  const body = S.ids.map((k) => {
    const r = S.rows[k];
    return `<tr class="${k === "fx" ? "mx-s-ref" : ""}${k === mxs.sfocus ? " on" : ""}"><th><button class="mx-name" data-mxs="${esc(k)}">${esc(MX_SLAB[k] || k)}</button></th>${
      r.months.map((m, i) => `<td class="${mxUpCls(m.up)}${m.verdict !== "mixed" ? " reg" : ""}" data-k="${esc(k)}" data-m="${i}">${
        m.verdict === "up" ? "▲" : m.verdict === "down" ? "▼" : ""}${m.up}%</td>`).join("")}</tr>`;
  }).join("");
  const srcs = S.ids.map((k) => {
    const r = S.rows[k];
    return `<div><strong>${esc(MX_SLAB[k])}</strong>
      <span><a href="${mxSrcUrl(r)}" target="_blank" rel="noopener">${esc(r.source === "IMF" ? "IMF data portal" : "Banxico SIE")}</a> · series <code>${esc(r.series)}</code></span>
      <span class="muted">${esc(MX_SNOTE[k] || "")}</span>
      <span class="muted">Shown as ${esc(r.unit)} · ${esc(r.from)}–${esc(r.to)} (${r.years} complete years)</span>
      ${r.valued ? '<span><span class="mx-tag warn">valued in US$</span> <span class="muted">also moves with the dollar\'s value against other reserve currencies</span></span>' : ""}</div>`;
  }).join("");
  box.innerHTML = `<section class="panel">
    <div class="panel-head"><h2>Seasonality: which months flows regularly go up or down</h2><span class="muted">complete calendar years · each month against its year's average</span></div>
    <p class="muted intro">For every complete year, each month's flow is compared with that year's own monthly average, which removes the trend and the size of the flow and leaves only the calendar pattern.
      Each cell is the share of years in which that month was <em>above</em> its year's average. <span class="pos">Blue</span>: usually above. <span class="neg">Red</span>: usually below.
      ▲ / ▼ (outlined) mark months that are <strong>regularly</strong> up or down: 65% of years or more in one direction and unlikely to be chance (sign test, p &lt; 0.05). This is a calendar pattern, not a forecast.</p>
    <div class="mx-legend"><span><i class="r-m3"></i>20% or less</span><span><i class="r-m2"></i>35%</span><span><i class="r-m1"></i>45%</span><span><i class="r-z"></i>about half</span><span><i class="r-p1"></i>55%</span><span><i class="r-p2"></i>65%</span><span><i class="r-p3"></i>80% or more of years above</span></div>
    <div class="mx-season">
      <div class="mx-s-main">
        <div class="table-scroll"><table class="mx-matrix mx-s-heat" id="mx-s-heat">${head}<tbody>${body}</tbody></table></div>
        <div id="mx-s-bars"></div>
      </div>
      <aside class="mx-s-src"><h3>Where the data comes from</h3><div class="mx-cards">${srcs}</div>
        <p class="muted">Flows are scaled to % of monthly GDP (IMF yearly GDP in US$ ÷ 12) so years of different size weigh alike. Built by <code>scripts/mexico.py</code>, updated daily.</p></aside>
    </div></section>`;
  mxSBars();
  const t = document.getElementById("mx-s-heat");
  t.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-mxs]") || ev.target.closest("td[data-k]");
    if (!b) return;
    mxs.sfocus = b.dataset.mxs || b.dataset.k;
    t.querySelectorAll("tr.on").forEach((e) => e.classList.remove("on"));
    b.closest("tr").classList.add("on");
    mxSBars();
  });
  t.addEventListener("mousemove", (ev) => {
    const td = ev.target.closest("td[data-k]");
    if (!td) { mxTipHide(); return; }
    const r = S.rows[td.dataset.k], m = r.months[+td.dataset.m];
    mxTip(`<strong>${esc(MX_SLAB[td.dataset.k])}</strong> · ${MX_MON[+td.dataset.m]}<br>Above its year's average in ${m.up}% of ${m.n} years<br>
      Typical gap vs the year's average: ${mxSgn(m.median, 3)} (middle half ${mxSgn(m.q1, 3)} to ${mxSgn(m.q3, 3)})<br>
      ${m.verdict === "up" ? "Regularly up" : m.verdict === "down" ? "Regularly down" : "No regular direction"} · sign test p = ${m.p < 0.001 ? "<0.001" : m.p.toFixed(3)}`, ev);
  });
  t.addEventListener("mouseleave", mxTipHide);
}

/* bars for the selected flow: mean gap vs the year's average by month, whiskers = middle half of the years */
function mxSBars() {
  const k = mxs.sfocus, r = mxs.d.seasonal.rows[k], box = document.getElementById("mx-s-bars");
  const W = 720, H = 240, L = 52, R = 10, T = 16, B = 26, pw = (W - L - R) / 12;
  const lo = Math.min(0, ...r.months.map((m) => Math.min(m.q1, m.mean))), hi = Math.max(0, ...r.months.map((m) => Math.max(m.q3, m.mean)));
  const pad = (hi - lo) * 0.06 || 1, y0 = lo - pad, y1 = hi + pad;
  const y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const step = Math.pow(10, Math.floor(Math.log10((y1 - y0) / 4))), mult = [1, 2, 5, 10].find((m) => (y1 - y0) / (step * m) <= 5) || 10;
  const tk = [];
  for (let v = Math.ceil(y0 / (step * mult)) * step * mult; v <= y1; v += step * mult) tk.push(+v.toFixed(6));
  const dec = step * mult >= 1 ? 0 : Math.min(3, -Math.floor(Math.log10(step * mult)));
  const grid = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)" stroke-width="${v === 0 ? 1.5 : 1}"${v === 0 ? "" : ' stroke-dasharray="2 3"'}/>
    <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-2)">${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(dec)}</text>`).join("");
  const bars = r.months.map((m, i) => {
    const x = L + i * pw, bw = pw - 10, cx = x + pw / 2, top = y(Math.max(0, m.mean)), bot = y(Math.min(0, m.mean)), h = Math.max(1, bot - top);
    const fill = m.verdict === "up" ? "var(--dv-p2)" : m.verdict === "down" ? "var(--dv-m2)" : "var(--muted)";
    const rr = Math.min(4, h / 2), up = m.mean >= 0;
    const path = up ? `M${x + 5},${bot} V${top + rr} Q${x + 5},${top} ${x + 5 + rr},${top} H${x + 5 + bw - rr} Q${x + 5 + bw},${top} ${x + 5 + bw},${top + rr} V${bot} Z`
      : `M${x + 5},${top} V${bot - rr} Q${x + 5},${bot} ${x + 5 + rr},${bot} H${x + 5 + bw - rr} Q${x + 5 + bw},${bot} ${x + 5 + bw},${bot - rr} V${top} Z`;
    return `<g data-m="${i}"><rect x="${x}" y="${T}" width="${pw}" height="${H - T - B}" fill="transparent"/>
      <path d="${path}" fill="${fill}" opacity="${m.verdict === "mixed" ? 0.55 : 1}"/>
      <line x1="${cx}" x2="${cx}" y1="${y(m.q1)}" y2="${y(m.q3)}" stroke="var(--text-2)" stroke-width="1.5"/>
      <line x1="${cx - 4}" x2="${cx + 4}" y1="${y(m.q1)}" y2="${y(m.q1)}" stroke="var(--text-2)" stroke-width="1.5"/>
      <line x1="${cx - 4}" x2="${cx + 4}" y1="${y(m.q3)}" y2="${y(m.q3)}" stroke="var(--text-2)" stroke-width="1.5"/>
      <text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--text-2)">${MX_MON[i]}</text></g>`;
  }).join("");
  box.innerHTML = `<h3 class="mx-s-title">${esc(MX_SLAB[k])}: average gap vs the year's average, by month <span class="muted">(${esc(r.unit)})</span></h3>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(MX_SLAB[k])}: average monthly gap against the year's average">${grid}${bars}</svg>
    <div class="mx-legend"><span><i style="background:var(--dv-p2)"></i>regularly up</span><span><i style="background:var(--dv-m2)"></i>regularly down</span><span><i style="background:var(--muted);opacity:.55"></i>no regular direction</span><span>│ whisker: middle half of the years</span></div>`;
  const svg = box.querySelector("svg");
  svg.addEventListener("mousemove", (ev) => {
    const g = ev.target.closest("g[data-m]");
    if (!g) { mxTipHide(); return; }
    const m = r.months[+g.dataset.m];
    mxTip(`<strong>${MX_MON[+g.dataset.m]}</strong> · ${esc(MX_SLAB[k])}<br>Average gap ${mxSgn(m.mean, 3)} · median ${mxSgn(m.median, 3)}<br>Above the year's average in ${m.up}% of ${m.n} years`, ev);
  });
  svg.addEventListener("mouseleave", mxTipHide);
}

function mxMatrix() {
  const d = mxs.d, ids = d.ids, f = mxs.focus, fi = f ? ids.indexOf(f) : -1;
  const head = `<tr><th></th>${ids.map((k) => `<th class="${k === f ? "on" : ""}"><button class="mx-name" data-mxf="${esc(k)}">${esc(mxLab(k))}</button></th>`).join("")}</tr>`;
  let grp = null;
  const rows = ids.map((a, i) => {
    const g = d.vars[a].group, sep = g !== grp ? `<tr><th class="mx-grp" colspan="${ids.length + 1}">${esc(g)}</th></tr>` : "";
    grp = g;
    return sep + `<tr class="${a === "peso" ? "peso" : ""}${a === f ? " on" : ""}"><th><button class="mx-name" data-mxf="${esc(a)}">${esc(mxLab(a))}</button></th>${ids.map((b, j) => {
      if (i === j) return '<td class="self"></td>';
      const c = d.matrix[i][j];
      if (!c) return '<td class="r-n"></td>';
      const dim = fi >= 0 && i !== fi && j !== fi ? " dim" : "";
      return `<td class="${mxCls(c[0])}${dim}" data-i="${i}" data-j="${j}">${mxCell(c[0])}</td>`;
    }).join("")}</tr>`;
  }).join("");
  document.getElementById("mx-matrix").innerHTML = `<thead>${head}</thead><tbody>${rows}</tbody>`;
}

function mxRank() {
  const d = mxs.d;
  const link = (s) => (Math.abs(s.r) >= 0.5 && s.p < 0.01 ? '<span class="mx-tag strong">strong</span>' : Math.abs(s.r) >= 0.4 && s.p < 0.05 ? '<span class="mx-tag">clear</span>'
    : s.p < 0.1 ? '<span class="mx-tag">weak</span>' : '<span class="mx-tag">none</span>');
  document.getElementById("mx-rank").innerHTML = `<table><thead><tr><th>#</th><th>Variable</th><th>Correlation with the peso</th><th></th><th>Share of moves</th><th>Same direction</th><th>Link</th><th>Years</th></tr></thead><tbody>${
    d.single.map((s, i) => {
      const w = Math.abs(s.r) * 50, left = s.r >= 0 ? 50 : 50 - w, v = d.vars[s.id];
      return `<tr><td class="muted">${i + 1}</td><td>${esc(mxLab(s.id))} <span class="mx-grp-l">${esc(v.group)}</span>${v.in_pesos ? ' <span class="mx-tag warn">counted in pesos</span>' : ""}</td>
        <td><div class="mx-dv"><span style="left:${left}%;width:${w}%;background:var(${s.r >= 0 ? "--dv-p2" : "--dv-m2"})"></span></div></td>
        <td class="${s.r >= 0 ? "pos" : "neg"}">${mxSgn(s.r)}</td><td>${Math.round(s.r2)}%</td><td>${s.hit}%</td><td>${link(s)}</td><td class="muted">${s.from}–${s.to}</td></tr>`;
    }).join("")}</tbody></table>`;
}

/* groups: variables (other than the peso) linked by |r| >= 0.75, joined into connected groups */
function mxClusters() {
  const d = mxs.d, ids = d.ids, n = ids.length, parent = ids.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const pairs = [];
  for (let i = 1; i < n; i++) for (let j = i + 1; j < n; j++) {
    const c = d.matrix[i][j];
    if (c && Math.abs(c[0]) >= 0.75) { parent[find(i)] = find(j); pairs.push([i, j, c[0]]); }
  }
  const groups = {};
  for (let i = 1; i < n; i++) groups[find(i)] = (groups[find(i)] || []).concat(i);
  const list = Object.values(groups).filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
  const pesoR = Object.fromEntries(d.single.map((s) => [s.id, s.r]));
  document.getElementById("mx-clusters").innerHTML = list.map((g) => {
    const ps = pairs.filter(([i, j]) => g.includes(i) && g.includes(j)).sort((a, b) => Math.abs(b[2]) - Math.abs(a[2])).slice(0, 4);
    const best = g.slice().sort((a, b) => Math.abs(pesoR[ids[b]] ?? 0) - Math.abs(pesoR[ids[a]] ?? 0))[0];
    return `<div><strong>${g.map((i) => esc(mxLab(ids[i]))).join(" · ")}</strong>
      <span class="muted">${ps.map(([i, j, r]) => `${esc(mxLab(ids[i]))} vs ${esc(mxLab(ids[j]))} ${mxSgn(r)}`).join("; ")}</span>
      <span>Closest to the peso: <strong>${esc(mxLab(ids[best]))}</strong> (${mxSgn(pesoR[ids[best]])})</span></div>`;
  }).join("") || '<div class="muted">No pairs above ±0.75.</div>';
}

function mxBest() {
  const d = mxs.d, rows = [];
  for (const k of ["1", "2", "3"]) for (const b of (d.best[k] || []).slice(0, 3)) rows.push([k, b]);
  document.getElementById("mx-best").innerHTML = `<table><thead><tr><th>Variables</th><th>Combination</th><th>Explains</th><th>Adjusted</th><th>Years</th></tr></thead><tbody>${
    rows.map(([k, b]) => `<tr><td>${k}</td><td>${b.vars.map((v) => esc(mxLab(v)) + (d.vars[v].in_pesos ? ' <span class="mx-tag warn">in pesos</span>' : "")).join(" + ")}</td>
      <td>${Math.round(b.r2)}%</td><td>${Math.round(b.adj)}%</td><td class="muted">${b.from}–${b.to}</td></tr>`).join("")}</tbody></table>`;
}

(function mxInit() {
  const go = () => { if (typeof tabState !== "undefined" && ["mexico", "pubdebt"].includes(tabState.active)) mxLoad(); };
  document.addEventListener("tabshow", (ev) => { if (["mexico", "pubdebt"].includes(ev.detail.name)) mxLoad(); });
  if (document.readyState === "complete") go(); else addEventListener("load", go);
})();

/* three monthly averages across years: all years; without outliers by the 2-SD rule (more than 2 standard deviations
   from that month's mean); without outliers by the robust rule (more than 3 x 1.4826 x median absolute deviation from
   that month's median, which crisis years cannot widen) */
const MX_AV = {
  avg: { dash: "", cap: "butt", lab: "average", leg: "average, all years" },
  sd: { dash: "10 5", cap: "butt", lab: "w/o outliers: 2 SD", leg: "without outliers, 2 standard deviations from the mean" },
  mad: { dash: "0.1 6", cap: "round", lab: "w/o outliers: robust", leg: "without outliers, robust (3 MAD from the median)" },
};
function mxAvgs(byYear, used) {
  const A = { avg: [], sd: { trim: [], out: [] }, mad: { trim: [], out: [] } };
  const med = (a) => { const s = [...a].sort((p, q) => p - q), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  for (let i = 0; i < 12; i++) {
    const pts = used.map((y) => [y, byYear[y][i]]).filter(([, v]) => v != null), v = pts.map((p) => p[1]), n = v.length;
    if (!n) { A.avg.push(null); for (const r of ["sd", "mad"]) { A[r].trim.push(null); A[r].out.push([]); } continue; }
    const mean = v.reduce((a, b) => a + b, 0) / n;
    const sd = n > 2 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    const m = med(v), mad = 1.4826 * med(v.map((x) => Math.abs(x - m)));
    const bad = { sd: (x) => sd > 0 && Math.abs(x - mean) > 2 * sd, mad: (x) => mad > 0 && Math.abs(x - m) > 3 * mad };
    A.avg.push(mean);
    for (const r of ["sd", "mad"]) {
      const keep = pts.filter(([, x]) => !bad[r](x));
      A[r].trim.push(keep.reduce((a, p) => a + p[1], 0) / keep.length);
      A[r].out.push(pts.filter(([, x]) => bad[r](x)).map((p) => p[0]));
    }
  }
  return A;
}
/* the three lines in ink, told apart by pattern (solid / dashed / dotted); removed points: ring = 2 SD, cross = robust */
function mxAvgSvg(A, byYear, x, y, path) {
  const ser = { avg: A.avg, sd: A.sd.trim, mad: A.mad.trim };
  const ln = (k) => `<path d="${path(ser[k])}" fill="none" stroke="var(--surface)" stroke-width="7" stroke-linejoin="round"/>
    <path d="${path(ser[k])}" fill="none" stroke="var(--text)" stroke-width="3" stroke-dasharray="${MX_AV[k].dash}" stroke-linecap="${MX_AV[k].cap}" stroke-linejoin="round"/>`;
  const marks = A.sd.out.flatMap((ys, i) => ys.map((yr) => `<circle class="mx-out" cx="${x(i)}" cy="${y(byYear[yr][i])}" r="7" fill="none" stroke="var(--text)" stroke-width="1.5"/>`))
    .concat(A.mad.out.flatMap((ys, i) => ys.map((yr) => {
      const cx = x(i), cy = y(byYear[yr][i]), d = 4.5, p = `M${cx - d},${cy - d} L${cx + d},${cy + d} M${cx - d},${cy + d} L${cx + d},${cy - d}`;
      return `<g class="mx-out"><path d="${p}" stroke="var(--surface)" stroke-width="5"/><path d="${p}" stroke="var(--text)" stroke-width="2"/></g>`;
    }))).join("");
  const li = A.avg.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0).pop();
  const labs = Object.keys(ser).map((k) => ({ k, y: y(ser[k][li]) })).sort((a, b) => a.y - b.y);
  for (let j = 1; j < labs.length; j++) if (labs[j].y - labs[j - 1].y < 13) labs[j].y = labs[j - 1].y + 13;
  const sw = (k) => `<line x1="0" x2="18" y1="0" y2="0" stroke="var(--text)" stroke-width="2.5" stroke-dasharray="${MX_AV[k].dash}" stroke-linecap="${MX_AV[k].cap}"/>`;
  return `${ln("avg")}${ln("sd")}${ln("mad")}${marks}${labs.map((l) => `<g transform="translate(${x(li) + 8},${l.y})">${sw(l.k)}
    <text x="22" y="4" font-size="11" font-weight="700" fill="var(--text)">${MX_AV[l.k].lab}</text></g>`).join("")}`;
}
const mxAvgLegend = (A, used) => Object.keys(MX_AV).map((k) => `<span><svg width="30" height="10" aria-hidden="true"><line x1="2" x2="28" y1="5" y2="5" stroke="var(--text)" stroke-width="3" stroke-dasharray="${MX_AV[k].dash}" stroke-linecap="${MX_AV[k].cap}"/></svg> ${MX_AV[k].leg}${k === "avg" ? ` (${used} years)` : ""}</span>`).join("")
  + `<span><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="var(--text)" stroke-width="1.5"/></svg> left out by 2 SD (${A.sd.out.flat().length})</span>
  <span><svg width="12" height="12" aria-hidden="true"><path d="M2,2 L10,10 M2,10 L10,2" stroke="var(--text)" stroke-width="2"/></svg> left out by robust (${A.mad.out.flat().length})</span>`;
const mxOutTip = (A, i, fmt) => `<br>Average: <strong>${fmt(A.avg[i])}</strong>
  <br>Without outliers, 2 SD: <strong>${fmt(A.sd.trim[i])}</strong>${A.sd.out[i].length ? ` <span class="muted">(left out ${A.sd.out[i].join(", ")})</span>` : ""}
  <br>Without outliers, robust: <strong>${fmt(A.mad.trim[i])}</strong>${A.mad.out[i].length ? ` <span class="muted">(left out ${A.mad.out[i].join(", ")})</span>` : ""}`;

/* bottom of the tab: summary table of regular months, then each year as a line (x = months, y = the flow) */
function mxSeasonYears() {
  const S = mxs.d.seasonal, box = document.getElementById("mx-season-years");
  if (!box) return;
  if (!mxs.yfocus || !S.rows[mxs.yfocus]) mxs.yfocus = S.ids.includes("remit") ? "remit" : S.ids[0];
  const reg = (k, v) => S.rows[k].months.map((m, i) => (m.verdict === v ? MX_MON[i] : null)).filter(Boolean).join(", ") || '<span class="muted">none</span>';
  const rows = S.ids.map((k) => {
    const r = S.rows[k];
    return `<tr><td>${esc(MX_SLAB[k])}</td><td><a href="${mxSrcUrl(r)}" target="_blank" rel="noopener">${esc(r.source === "IMF" ? "IMF" : "Banxico SIE")}</a></td>
      <td><code>${esc(r.series)}</code></td><td class="muted">${esc(r.from)}–${esc(r.to)}</td><td class="pos">${reg(k, "up")}</td><td class="neg">${reg(k, "down")}</td></tr>`;
  }).join("");
  const btns = S.ids.map((k) => `<button class="mx-s-btn${k === mxs.yfocus ? " on" : ""}" data-mxy="${esc(k)}" aria-pressed="${k === mxs.yfocus}">${esc(MX_SLAB[k])}</button>`).join("");
  box.innerHTML = `<section class="panel">
      <div class="panel-head"><h2>Regular months by flow</h2><span class="muted">summary of the seasonality chart</span></div>
      <p class="muted intro">"Regularly" = the month was above (or below) its year's average in 65% of complete years or more, and unlikely to be chance (sign test, p &lt; 0.05).</p>
      <div class="table-scroll"><table><thead><tr><th>Flow</th><th>Source</th><th>Series</th><th>Complete years</th><th>Regularly up</th><th>Regularly down</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Each year, month by month</h2><span class="muted">one line per year · older years lighter, recent years darker</span></div>
      <p class="muted intro">The flow's actual value each month, one line per year, so you can see whether the calendar pattern repeats. Three thick ink lines summarise the years: the average of complete years (solid), the average without outliers by the 2-standard-deviation rule (dashed; removed points ringed ○) and by the robust median ± 3 MAD rule (dotted; removed points marked ✕). Hover a line to pick out its year.</p>
      <div class="mx-s-btns" role="group" aria-label="Flow">${btns}</div>
      <div id="mx-y-chart"></div>
    </section>`;
  box.querySelector(".mx-s-btns[aria-label='Flow']").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-mxy]");
    if (!b) return;
    mxs.yfocus = b.dataset.mxy;
    box.querySelectorAll("[data-mxy]").forEach((e) => { e.classList.toggle("on", e === b); e.setAttribute("aria-pressed", e === b); });
    mxYChart();
  });
  mxYChart();
}

function mxYChart() {
  const k = mxs.yfocus, r = mxs.d.seasonal.rows[k], box = document.getElementById("mx-y-chart");
  const yrs = Object.keys(r.byyear).sort(), full = yrs.filter((y) => r.byyear[y].every((v) => v != null));
  const A = mxAvgs(r.byyear, full);
  const W = 860, H = 380, L = 56, R = 150, T = 14, B = 28, pw = (W - L - R) / 11;
  const all = yrs.flatMap((y) => r.byyear[y].filter((v) => v != null));
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all), pad = (hi - lo) * 0.04 || 1, y0 = lo - pad, y1 = hi + pad;
  const x = (i) => L + i * pw, y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const step = Math.pow(10, Math.floor(Math.log10((y1 - y0) / 4))), mult = [1, 2, 5, 10].find((m) => (y1 - y0) / (step * m) <= 6) || 10, st = step * mult;
  const tk = [];
  for (let v = Math.ceil(y0 / st) * st; v <= y1; v += st) tk.push(+v.toFixed(6));
  const dec = st >= 1 ? 0 : Math.min(3, -Math.floor(Math.log10(st)));
  const fmt = (v, d = dec) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
  const grid = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)" stroke-width="${v === 0 ? 1.5 : 1}"${v === 0 ? "" : ' stroke-dasharray="2 3"'}/>
    <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-2)">${fmt(v)}</text>`).join("")
    + MX_MON.map((m, i) => `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--text-2)">${m}</text>`).join("");
  const path = (vals) => vals.reduce((p, v, i) => (v == null ? p : p + `${p && vals[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`), "");
  const n = yrs.length, last = yrs[n - 1];
  const lines = yrs.map((yr, j) => {
    const t = n > 1 ? Math.round(15 + 85 * j / (n - 1)) : 100;
    return `<path class="mx-y-line" data-y="${yr}" d="${path(r.byyear[yr])}" fill="none" stroke="color-mix(in oklab, var(--dv-p3) ${t}%, var(--dv-p1))" stroke-width="1.5" stroke-linejoin="round"/>`;
  }).join("");
  const lv = r.byyear[last], li = lv.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0).pop();
  const labs = (li >= 0 ? `<circle cx="${x(li)}" cy="${y(lv[li])}" r="4" fill="var(--dv-p3)" stroke="var(--surface)" stroke-width="2"/>
       <text x="${x(li) + 8}" y="${y(lv[li]) - 6}" font-size="11" font-weight="600" fill="var(--text)">${last}</text>` : "");
  box.innerHTML = `<h3 class="mx-s-title">${esc(MX_SLAB[k])} <span class="muted">(${esc(r.unit)}) · ${esc(yrs[0])}–${esc(last)}</span></h3>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(MX_SLAB[k])}: one line per year, by month">${grid}
      <g class="mx-y-lines">${lines}</g>
      ${mxAvgSvg(A, r.byyear, x, y, path)}${labs}
      <line class="mx-y-x" y1="${T}" y2="${H - B}" stroke="var(--text-2)" stroke-width="1" visibility="hidden"/>
      <rect x="${L - pw / 2}" y="${T}" width="${W - L - R + pw}" height="${H - T - B}" fill="transparent"/></svg>
    <div class="mx-legend"><span><i style="background:linear-gradient(90deg, color-mix(in oklab, var(--dv-p3) 15%, var(--dv-p1)), var(--dv-p3))"></i>${esc(yrs[0])} → ${esc(last)}</span>
      ${mxAvgLegend(A, full.length)}${
      full.length < n ? `<span class="muted">${n - full.length} incomplete year(s) shown up to their last month</span>` : ""}</div>`;
  const svg = box.querySelector("svg"), xl = svg.querySelector(".mx-y-x");
  svg.addEventListener("mousemove", (ev) => {
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const i = Math.max(0, Math.min(11, Math.round((p.x - L) / pw)));
    let best = null, bd = Infinity;
    for (const yr of yrs) { const v = r.byyear[yr][i]; if (v != null && Math.abs(y(v) - p.y) < bd) { bd = Math.abs(y(v) - p.y); best = yr; } }
    xl.setAttribute("x1", x(i)); xl.setAttribute("x2", x(i)); xl.setAttribute("visibility", "visible");
    svg.querySelectorAll(".mx-y-line").forEach((e) => { const on = e.dataset.y === best; e.classList.toggle("hl", on); e.classList.toggle("dim", !on); });
    const hl = svg.querySelector(".mx-y-line.hl"); if (hl) hl.parentNode.appendChild(hl);
    const v = best ? r.byyear[best][i] : null;
    mxTip(`<strong>${MX_MON[i]} ${esc(best || "")}</strong> · ${esc(MX_SLAB[k])}<br>${v == null ? "–" : fmt(v, 3)} <span class="muted">${esc(r.unit)}</span>${mxOutTip(A, i, (v) => fmt(v, 3))}`, ev);
  });
  svg.addEventListener("mouseleave", () => {
    xl.setAttribute("visibility", "hidden"); mxTipHide();
    svg.querySelectorAll(".mx-y-line").forEach((e) => e.classList.remove("hl", "dim"));
  });
}

/* crisis years for the peso: editorial summary of the cause (W.E.D.); the peso figures in the table are computed from the data */
const MX_CRISES = [
  { yrs: ["2002", "2003"], name: "US slowdown and war risk", cause: "The US slowed after the dot-com bust; Argentina had defaulted (Dec 2001); investors turned risk-averse before the Iraq war (2003)." },
  { yrs: ["2008", "2009"], name: "Global financial crisis", cause: "Lehman Brothers' collapse (Sep 2008) froze dollar funding worldwide. Mexican companies with large FX-derivative bets (e.g. Comercial Mexicana) had to buy dollars, and Banxico sold reserves. Calm returned in 2009 with the Fed's swap line and the IMF's Flexible Credit Line." },
  { yrs: ["2011"], name: "Euro debt crisis, US downgrade", cause: "The euro-area sovereign debt crisis spread to Italy and Spain, and S&P downgraded the US after the debt-ceiling fight (Aug 2011); money left emerging markets." },
  { yrs: ["2013"], name: "Taper tantrum", cause: "The Fed signalled (May 2013) it would slow its bond buying; US yields jumped and emerging-market currencies sold off." },
  { yrs: ["2014", "2015"], name: "Oil collapse and Fed lift-off", cause: "Oil prices fell by more than half from mid-2014, hitting Pemex and public revenue; the Fed prepared its first rate rise (Dec 2015); China devalued the yuan (Aug 2015)." },
  { yrs: ["2016"], name: "US election", cause: "Oil and China fears early in the year, Brexit (Jun), then Donald Trump's election (Nov) with threats to end NAFTA, tax remittances and build a border wall." },
  { yrs: ["2018"], name: "NAFTA talks and Mexican election", cause: "NAFTA renegotiation stalled under tariff threats (May), uncertainty before the July election, then the new government's cancellation of the Texcoco airport (Oct)." },
  { yrs: ["2020"], name: "COVID-19", cause: "The pandemic and the Saudi-Russia oil price war (Mar 2020) caused a global dash for dollars; Pemex and Mexico's credit ratings were cut." },
  { yrs: ["2024"], name: "Mexican election and judicial reform", cause: "Morena's landslide (Jun 2024) opened the way to a constitutional supermajority and the judicial reform; the unwinding of yen carry trades (Aug) and Trump's re-election with tariff threats (Nov) added to it." },
  { yrs: ["2026"], name: "Narrowing rate gap with the US", cause: "Banxico kept cutting its rate (7.00% in January, 6.50% from June) while the US fed funds rate rose again from September (3.63% to 3.88%), so the gap fell from about 3.4 points to 2.6 by October. Holding pesos instead of dollars paid less, and carry-trade money left." },
];
const MX_CRISIS_YRS = MX_CRISES.flatMap((c) => c.yrs);

/* table of crises, below the peso chart: cause, the peso's worst month and its change over the year (from the data) */
function mxCrisisTable(r) {
  const yearChg = (y) => { const v = r.byyear[y] || []; let c = 1; v.forEach((x) => { if (x != null) c *= 1 + x / 100; }); return 100 * (c - 1); };
  const worst = (y) => (r.byyear[y] || []).reduce((w, x, i) => (x != null && (w == null || x < w[0]) ? [x, i] : w), null);
  const pc = (v) => `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%</span>`;
  const rows = MX_CRISES.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td>${c.yrs.join("–")}</td><td class="mx-cause">${esc(c.cause)}</td>
    <td>${c.yrs.map((y) => { const w = worst(y); return w ? `${MX_MON[w[1]]} ${y}: ${pc(w[0])}` : "–"; }).join("<br>")}</td>
    <td>${c.yrs.map((y) => { const n = (r.byyear[y] || []).filter((x) => x != null).length; return `${y}${n < 12 ? ` <span class="muted">(to ${MX_MON[n - 1]})</span>` : ""}: ${pc(yearChg(y))}`; }).join("<br>")}</td>
    <td><button class="mx-s-btn" data-pc="${c.yrs.join(",")}">Show on chart</button></td></tr>`).join("");
  return `<section class="panel">
    <div class="panel-head"><h2>Crisis years for the peso, and their cause</h2><span class="muted">peso figures: Banxico FIX, + = stronger · causes: W.E.D. summary</span></div>
    <p class="muted intro">The years in which a shock hit the peso hardest since 2000 (the current year counts up to its latest month). The two peso columns are calculated from the data on this page: the month with the steepest fall (change in the monthly average FIX rate) and the change over the whole year (December to December).
      "Show on chart" puts just those years on the chart above; the "Crisis years" button shows them all at once.</p>
    <div class="table-scroll"><table class="mx-crisis"><thead><tr><th>Crisis</th><th>Years</th><th>Cause</th><th>Worst month</th><th>Peso over the year</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

/* peso, one line per year (2000-2025 by default). Every year keeps a fixed style: one of 3 colour-blind-safe hues or the
   ink colour, x one of 4 marker shapes, x solid or dashed, so 32 distinct combinations and colour is never the only cue */
const MX_YC = ["var(--yr-1)", "var(--yr-2)", "var(--yr-3)", "var(--yr-4)"];
const MX_YS = ["circle", "square", "triangle", "diamond"];
const MX_YD = ["", "6 3"];
const mxYStyle = (j) => ({ c: MX_YC[j % 4], shape: MX_YS[Math.floor(j / 4) % 4], dash: MX_YD[Math.floor(j / 16) % 2] });
function mxMark(shape, cx, cy, fill, s = 4.5) {
  const ring = `stroke="var(--surface)" stroke-width="1"`;
  if (shape === "square") return `<rect x="${cx - s}" y="${cy - s}" width="${2 * s}" height="${2 * s}" fill="${fill}" ${ring}/>`;
  if (shape === "triangle") return `<path d="M${cx},${cy - s * 1.25} L${cx + s * 1.15},${cy + s * 0.85} L${cx - s * 1.15},${cy + s * 0.85} Z" fill="${fill}" ${ring}/>`;
  if (shape === "diamond") return `<path d="M${cx},${cy - s * 1.3} L${cx + s * 1.3},${cy} L${cx},${cy + s * 1.3} L${cx - s * 1.3},${cy} Z" fill="${fill}" ${ring}/>`;
  return `<circle cx="${cx}" cy="${cy}" r="${s}" fill="${fill}" ${ring}/>`;
}
const mxSwatch = (st, w = 34) => `<svg width="${w}" height="12" viewBox="0 0 ${w} 12" aria-hidden="true" style="vertical-align:-1px">
  <line x1="1" x2="${w - 1}" y1="6" y2="6" stroke="${st.c}" stroke-width="2" stroke-dasharray="${st.dash}"/>${mxMark(st.shape, w / 2, 6, st.c, 4)}</svg>`;

function mxPesoYears() {
  const r = mxs.d.seasonal?.rows?.fx, box = document.getElementById("mx-peso-years");
  if (!r || !box) return;
  const yrs = Object.keys(r.byyear).sort();
  const full = yrs.filter((y) => y >= "2000" && y <= "2025");
  if (!mxs.pyrs) mxs.pyrs = new Set(full);
  if (!mxs.pmode) mxs.pmode = "month";
  const sty = Object.fromEntries(yrs.map((y, j) => [y, mxYStyle(j)]));
  box.innerHTML = `<section class="panel">
    <div class="panel-head"><h2>The peso, year by year</h2><span class="muted">FIX rate, Banxico SIE SF17908 · + = the peso got stronger against the US$</span></div>
    <p class="muted intro">One line per year, ${esc(full[0])}–${esc(full[full.length - 1])}: did the peso go up or down each month? Every year has its own fixed combination of
      colour, marker shape and line pattern (the colours are chosen to stay distinct with colour blindness), shown in the legend. <strong>Hover the chart</strong> to pick out the nearest year:
      its line is drawn thick and the others fade. Click years below to hide or show them. The three thick ink lines summarise the complete years shown: the average (solid), the average without outliers by the 2-standard-deviation rule (dashed; removed points ringed ○) and by the robust median ± 3 MAD rule (dotted; removed points marked ✕).</p>
    <div class="mx-s-btns" role="group" aria-label="Measure">
      <button class="mx-s-btn${mxs.pmode === "month" ? " on" : ""}" data-pm="month" aria-pressed="${mxs.pmode === "month"}">Change that month</button>
      <button class="mx-s-btn${mxs.pmode === "ytd" ? " on" : ""}" data-pm="ytd" aria-pressed="${mxs.pmode === "ytd"}">Change since the start of the year</button>
      <button class="mx-s-btn" data-pa="all">Show ${esc(full[0])}–${esc(full[full.length - 1])}</button>
      <button class="mx-s-btn" data-pa="crisis">Crisis years</button>
      <button class="mx-s-btn" data-pa="calm">Years without a crisis</button>
      <button class="mx-s-btn" data-pa="none">Hide all</button></div>
    <div id="mx-py-chart"></div>
    <div class="mx-yr-chips" role="group" aria-label="Years (legend)">${yrs.map((y) => {
      const on = mxs.pyrs.has(y);
      return `<button class="mx-yr-chip${on ? " on" : ""}${MX_CRISIS_YRS.includes(y) ? " crisis" : ""}" data-py="${y}" aria-pressed="${on}"${
        MX_CRISIS_YRS.includes(y) ? ` title="${esc(MX_CRISES.find((c) => c.yrs.includes(y)).name)}"` : ""}>${mxSwatch(sty[y], 28)}${y}${MX_CRISIS_YRS.includes(y) ? '<span class="mx-cr-tag">crisis</span>' : ""}</button>`;
    }).join("")}</div></section>${mxCrisisTable(r)}`;
  box.querySelector(".mx-s-btns").addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.dataset.pm) mxs.pmode = b.dataset.pm;
    if (b.dataset.pa === "all") mxs.pyrs = new Set(full);
    if (b.dataset.pa === "none") mxs.pyrs = new Set();
    if (b.dataset.pa === "crisis") mxs.pyrs = new Set(MX_CRISIS_YRS);
    if (b.dataset.pa === "calm") mxs.pyrs = new Set(full.filter((y) => !MX_CRISIS_YRS.includes(y)));
    mxPesoYears();
  });
  box.querySelector(".mx-crisis").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-pc]"); if (!b) return;
    mxs.pyrs = new Set(b.dataset.pc.split(","));
    mxPesoYears();
    document.getElementById("mx-py-chart").scrollIntoView({ behavior: "smooth", block: "center" });
  });
  box.querySelector(".mx-yr-chips").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-py]"); if (!b) return;
    const y = b.dataset.py;
    if (mxs.pyrs.has(y)) mxs.pyrs.delete(y); else mxs.pyrs.add(y);
    mxPesoYears();
  });
  mxPYChart(yrs, sty);
}

function mxPYChart(yrs, sty) {
  const r = mxs.d.seasonal.rows.fx, box = document.getElementById("mx-py-chart");
  const val = (y) => {
    const m = r.byyear[y];
    if (mxs.pmode === "month") return m;
    let c = 1;  // compounded from the monthly % changes: change since the end of the previous December
    return m.map((v) => (v == null ? null : (c *= 1 + v / 100, 100 * (c - 1))));
  };
  const shown = yrs.filter((y) => mxs.pyrs.has(y));
  const V = Object.fromEntries(shown.map((y) => [y, val(y)]));
  const full = shown.filter((yr) => V[yr].every((v) => v != null)), A = full.length ? mxAvgs(V, full) : null;
  const W = 860, H = 440, L = 56, R = 150, T = 22, B = 30, pw = (W - L - R) / 11;
  const all = shown.flatMap((y) => V[y].filter((v) => v != null));
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all), pad = (hi - lo) * 0.04 || 1, y0 = lo - pad, y1 = hi + pad;
  const x = (i) => L + i * pw, y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const step = Math.pow(10, Math.floor(Math.log10((y1 - y0) / 4))), st = step * ([1, 2, 5, 10].find((m) => (y1 - y0) / (step * m) <= 6) || 10);
  const tk = []; for (let v = Math.ceil(y0 / st) * st; v <= y1; v += st) tk.push(+v.toFixed(6));
  const fmt = (v, d = st >= 1 ? 0 : 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d) + "%";
  const path = (vals) => vals.reduce((p, v, i) => (v == null ? p : p + `${p && vals[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`), "");
  const grid = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? "var(--text-2)" : "var(--border)"}" stroke-width="${v === 0 ? 1.5 : 1}"${v === 0 ? "" : ' stroke-dasharray="2 3"'}/>
    <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-2)">${fmt(v)}</text>`).join("")
    + MX_MON.map((m, i) => `<text x="${x(i)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-2)">${m}</text>`).join("")
    + `<text x="${L + 4}" y="${T - 8}" font-size="11" font-weight="600" fill="var(--text-2)">▲ peso stronger</text>
       <text x="${L + 4}" y="${H - B - 6}" font-size="11" font-weight="600" fill="var(--text-2)">▼ peso weaker</text>`;
  const many = shown.length > 8, ms = many ? 3 : 4.5;
  const lines = shown.map((yr) => {
    const s = sty[yr], vals = V[yr], li = vals.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0).pop();
    return `<g class="mx-pyl" data-y="${yr}">
      <path d="${path(vals)}" fill="none" stroke="${s.c}" stroke-width="${many ? 1.5 : 2.5}" stroke-dasharray="${s.dash}" stroke-linejoin="round"/>
      ${vals.map((v, i) => (v == null ? "" : mxMark(s.shape, x(i), y(v), s.c, ms))).join("")}
      ${li >= 0 ? `<text class="mx-pyl-lab" x="${x(li) + 9}" y="${y(vals[li]) + 4}" font-size="12" font-weight="700" fill="var(--text)">${yr}</text>` : ""}</g>`;
  }).join("");
  box.innerHTML = `<svg class="mx-s-svg mx-py-svg${many ? " many" : ""}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Peso change by month, one line per year, ${shown.length} years">${grid}
      <g class="mx-pyls">${lines}</g>${A ? `<g class="mx-avgs">${mxAvgSvg(A, V, x, y, path)}</g>` : ""}
      <line class="mx-y-x" y1="${T}" y2="${H - B}" stroke="var(--text-2)" stroke-width="1" visibility="hidden"/>
      <rect x="${L - pw / 2}" y="${T}" width="${W - L - R + pw}" height="${H - T - B}" fill="transparent"/></svg>
    ${A ? `<div class="mx-legend">${mxAvgLegend(A, full.length)}</div>` : ""}
    <p class="muted" style="font-size:12px;margin:4px 0 0">${shown.length} years shown. ${mxs.pmode === "month"
      ? "Each point: % change in the month's average FIX rate against the month before."
      : "Each point: % change in the peso from the previous December's average to that month's average, compounded from the monthly changes."}</p>`;
  if (!shown.length) return;
  const svg = box.querySelector("svg"), xl = svg.querySelector(".mx-y-x"), g = svg.querySelector(".mx-pyls");
  svg.addEventListener("mousemove", (ev) => {
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const i = Math.max(0, Math.min(11, Math.round((p.x - L) / pw)));
    let best = null, bd = Infinity;
    for (const yr of shown) { const v = V[yr][i]; if (v != null && Math.abs(y(v) - p.y) < bd) { bd = Math.abs(y(v) - p.y); best = yr; } }
    xl.setAttribute("x1", x(i)); xl.setAttribute("x2", x(i)); xl.setAttribute("visibility", "visible");
    svg.classList.add("hov");
    g.querySelectorAll(".mx-pyl").forEach((e) => e.classList.toggle("hl", e.dataset.y === best));
    const hl = g.querySelector(".mx-pyl.hl"); if (hl) g.appendChild(hl);
    const vals = shown.map((yr) => V[yr][i]).filter((v) => v != null);
    const up = vals.filter((v) => v > 0).length;
    mxTip(`${best ? `${mxSwatch(sty[best], 28)} <strong>${best}, ${MX_MON[i]}</strong>: ${fmt(V[best][i], 2)}<br>` : ""}
      <span class="muted">${MX_MON[i]} across the ${vals.length} years shown: peso stronger in ${up}, weaker in ${vals.length - up}</span>${A ? mxOutTip(A, i, (v) => fmt(v, 2)) : ""}`, ev);
  });
  svg.addEventListener("mouseleave", () => {
    xl.setAttribute("visibility", "hidden"); mxTipHide(); svg.classList.remove("hov");
    g.querySelectorAll(".mx-pyl.hl").forEach((e) => e.classList.remove("hl"));
  });
}

/* rate gap (Banxico target − US fed funds) and the peso, two panels on one time axis (never a dual axis);
   crisis years shaded; correlations from scripts/mexico.py rate_gap() */
function mxRateGap() {
  const g = mxs.d.rategap, box = document.getElementById("mx-rategap");
  if (!g || !box) return;
  const rng = mxs.grange || "all";
  const all = g.rows, last = all[all.length - 1][0];
  const from = rng === "5y" ? `${+last.slice(0, 4) - 5}${last.slice(4)}` : rng === "2y" ? `${+last.slice(0, 4) - 2}${last.slice(4)}` : all[0][0];
  const R = all.filter((r) => r[0] >= from);
  const W = 860, L = 56, Rr = 20, x0 = L, x1 = W - Rr, P1 = [22, 190], P2 = [248, 420], H = 448;
  const t = (m) => +m.slice(0, 4) + (+m.slice(5, 7) - 1) / 12;
  const ta = t(R[0][0]), tb = t(R[R.length - 1][0]) || ta + 1;
  const x = (m) => x0 + (x1 - x0) * (t(m) - ta) / (tb - ta || 1);
  const scale = (vals, [top, bot], inv) => {
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.08 || 0.5, a = lo - pad, b = hi + pad;
    const f = (v) => (inv ? top + (bot - top) * (v - a) / (b - a) : bot - (bot - top) * (v - a) / (b - a));
    const step = Math.pow(10, Math.floor(Math.log10((b - a) / 4))), st = step * ([1, 2, 5, 10].find((m) => (b - a) / (step * m) <= 5) || 10);
    const tk = []; for (let v = Math.ceil(a / st) * st; v <= b; v += st) tk.push(+v.toFixed(6));
    return { f, tk, dec: st >= 1 ? 0 : 1 };
  };
  const G = scale(R.map((r) => r[3]).concat([0]), P1, false), Pz = scale(R.map((r) => r[4]), P2, true);
  const line = (k, f) => R.map((r, i) => `${i ? "L" : "M"}${x(r[0]).toFixed(1)},${f(r[k]).toFixed(1)}`).join("");
  const axis = (S, [top, bot], unit) => S.tk.map((v) => `<line x1="${x0}" x2="${x1}" y1="${S.f(v)}" y2="${S.f(v)}" stroke="var(--border)" stroke-dasharray="2 3"/>
    <text x="${x0 - 6}" y="${S.f(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-2)">${v.toFixed(S.dec)}${unit}</text>`).join("");
  const y0 = +R[0][0].slice(0, 4), y1 = +R[R.length - 1][0].slice(0, 4), span = y1 - y0;
  const years = []; for (let y = y0; y <= y1; y++) years.push(y);
  const every = span > 12 ? 2 : 1;
  const xt = years.filter((y) => t(`${y}-01`) >= ta && (y - y0) % every === 0).map((y) => `<line x1="${x(`${y}-01`)}" x2="${x(`${y}-01`)}" y1="${P2[1]}" y2="${P2[1] + 4}" stroke="var(--text-2)"/>
    <text x="${x(`${y}-01`)}" y="${P2[1] + 17}" text-anchor="middle" font-size="11" fill="var(--text-2)">${y}</text>`).join("");
  const shade = (typeof MX_CRISES !== "undefined" ? MX_CRISES : []).flatMap((c) => c.yrs.map((y) => [y, c.name])).map(([y, n]) => {
    const a = Math.max(ta, +y), b = Math.min(tb, +y + 1);
    if (b <= a) return "";
    const xa = x0 + (x1 - x0) * (a - ta) / (tb - ta), xb = x0 + (x1 - x0) * (b - ta) / (tb - ta);
    return [P1, P2].map(([top, bot]) => `<rect x="${xa}" y="${top}" width="${xb - xa}" height="${bot - top}" fill="var(--surface-2)"><title>${esc(y)}: ${esc(n)}</title></rect>`).join("");
  }).join("");
  const zero = G.f(0) >= P1[0] && G.f(0) <= P1[1] ? `<line x1="${x0}" x2="${x1}" y1="${G.f(0)}" y2="${G.f(0)}" stroke="var(--text-2)" stroke-width="1.5"/>` : "";
  const lr = R[R.length - 1];
  const sg = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2);
  const read = (r) => (Math.abs(r) < 0.1 ? "almost no link" : r > 0 ? "a wider gap went with a stronger peso" : "a wider gap went with a weaker peso");
  const btn = (k, l) => `<button class="mx-s-btn${rng === k ? " on" : ""}" data-gr="${k}" aria-pressed="${rng === k}">${l}</button>`;
  box.innerHTML = `<section class="panel">
    <div class="panel-head"><h2>Rate gap with the US vs the peso</h2><span class="muted">Banxico SIE SF61745 − FRED FEDFUNDS · peso: Banxico SIE SF17908 (FIX) · monthly averages</span></div>
    <p class="muted intro">Top: Banxico's target rate minus the US fed funds rate, in percentage points. A wide gap pays investors to hold pesos instead of dollars (the "carry trade"); a narrowing gap removes part of that reward.
      Bottom: pesos per US dollar, drawn <strong>upside down</strong> so that up = stronger peso in both panels. Shaded bands are the crisis years in the table above.</p>
    <div class="mx-s-btns" role="group" aria-label="Period">${btn("all", `Since ${all[0][0].slice(0, 4)}`)}${btn("5y", "Last 5 years")}${btn("2y", "Last 2 years")}</div>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rate gap between Mexico and the US, and the peso, by month">
      ${shade}${axis(G, P1, "")}${zero}${axis(Pz, P2, "")}${xt}
      <text x="${x0}" y="${P1[0] - 8}" font-size="12" font-weight="700" fill="var(--text)">Rate gap, points <tspan font-weight="400" fill="var(--text-2)">(Banxico − Fed) · now ${lr[3].toFixed(2)}</tspan></text>
      <text x="${x0}" y="${P2[0] - 8}" font-size="12" font-weight="700" fill="var(--text)">Pesos per US$ <tspan font-weight="400" fill="var(--text-2)">(▲ stronger peso, axis inverted) · now ${lr[4].toFixed(2)}</tspan></text>
      <path d="${line(3, G.f)}" fill="none" stroke="var(--yr-1)" stroke-width="2" stroke-linejoin="round"/>
      <path d="${line(4, Pz.f)}" fill="none" stroke="var(--yr-2)" stroke-width="2" stroke-linejoin="round"/>
      <line class="mx-y-x" y1="${P1[0]}" y2="${P2[1]}" stroke="var(--text-2)" stroke-width="1" visibility="hidden"/>
      <circle class="mx-g-d1" r="4.5" fill="var(--yr-1)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
      <circle class="mx-g-d2" r="4.5" fill="var(--yr-2)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
      <rect x="${x0}" y="${P1[0]}" width="${x1 - x0}" height="${P2[1] - P1[0]}" fill="transparent"/></svg>
    <div class="mx-cards mx-g-stats">
      <div><strong>${sg(g.r12[0])}</strong><span class="muted">12-month changes, ${g.r12[1]} months: ${read(g.r12[0])}</span></div>
      <div><strong>${sg(g.r1[0])}</strong><span class="muted">same-month changes: ${read(g.r1[0])}</span></div>
      <div><strong>${sg(g.r1_lead[0])}</strong><span class="muted">gap change one month earlier vs the peso: does the gap move first?</span></div>
    </div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Correlations over ${esc(all[0][0])}–${esc(last)}, the peso as % change (+ = stronger). A negative value does not mean the carry trade doesn't matter: Banxico usually raises its rate <em>because</em> the peso is falling
      (as in 2016–17), which widens the gap while the peso is weak, so cause and effect run both ways. Episodes like 2026, where the gap narrowed by choice and the peso then fell, are the clearer test.</p>
  </section>`;
  box.querySelector(".mx-s-btns").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-gr]"); if (!b) return;
    mxs.grange = b.dataset.gr; mxRateGap();
  });
  const svg = box.querySelector("svg"), xl = svg.querySelector(".mx-y-x"), d1 = svg.querySelector(".mx-g-d1"), d2 = svg.querySelector(".mx-g-d2");
  svg.addEventListener("mousemove", (ev) => {
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    let best = R[0], bd = Infinity;
    for (const r of R) { const d = Math.abs(x(r[0]) - p.x); if (d < bd) { bd = d; best = r; } }
    const cx = x(best[0]);
    xl.setAttribute("x1", cx); xl.setAttribute("x2", cx); xl.setAttribute("visibility", "visible");
    d1.setAttribute("cx", cx); d1.setAttribute("cy", G.f(best[3])); d1.setAttribute("visibility", "visible");
    d2.setAttribute("cx", cx); d2.setAttribute("cy", Pz.f(best[4])); d2.setAttribute("visibility", "visible");
    const k = R.indexOf(best), prev = k >= 12 ? R[k - 12] : null;
    const cr = (typeof MX_CRISES !== "undefined" ? MX_CRISES : []).find((c) => c.yrs.includes(best[0].slice(0, 4)));
    mxTip(`<strong>${MX_MON[+best[0].slice(5, 7) - 1]} ${best[0].slice(0, 4)}</strong>${cr ? ` <span class="mx-cr-tag">${esc(cr.name)}</span>` : ""}<br>
      Banxico ${best[1].toFixed(2)}% − Fed ${best[2].toFixed(2)}% = gap <strong>${best[3].toFixed(2)}</strong> pts${prev ? ` <span class="muted">(${sg(best[3] - prev[3])} in 12 months)</span>` : ""}<br>
      Peso <strong>${best[4].toFixed(2)}</strong> per US$${prev ? ` <span class="muted">(${sg(100 * (prev[4] / best[4] - 1))}% in 12 months, + = stronger)</span>` : ""}`, ev);
  });
  svg.addEventListener("mouseleave", () => { [xl, d1, d2].forEach((e) => e.setAttribute("visibility", "hidden")); mxTipHide(); });
}

/* yield curve (overnight to 30 years) at each Banxico target-rate change from 2008, and one per month 2000-2007;
   a shape strip over all dates, a slider, the curve against the previous one, and the dates the shape changed.
   Data: d.curves from scripts/mexico.py yield_curves() (Banxico SIE auction yields) */
const MX_SHAPE = {
  normal: { lab: "Normal", fill: "var(--dv-p2)", pat: "", desc: "slopes up: longer maturities pay more" },
  flat: { lab: "Flat", fill: "var(--dv-z)", pat: "", desc: "long rates within 0.5 point of the overnight rate" },
  inverted: { lab: "Inverted", fill: "var(--dv-m2)", pat: "url(#mx-pat-hatch)", desc: "long rates at least 0.5 point below the overnight rate" },
  humped: { lab: "Humped", fill: "var(--dv-p1)", pat: "url(#mx-pat-dots)", desc: "the middle of the curve sits at least 0.5 point above both ends" },
};
const MX_CPATS = `<defs>
  <pattern id="mx-pat-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="var(--dv-m2)"/><line x1="0" y1="0" x2="0" y2="5" stroke="var(--surface)" stroke-width="1.6"/></pattern>
  <pattern id="mx-pat-dots" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="var(--dv-p1)"/><circle cx="2.5" cy="2.5" r="1.1" fill="var(--text)"/></pattern></defs>`;
const mxShapeSw = (k, w = 14, h = 12) => `<svg width="${w}" height="${h}" aria-hidden="true" style="vertical-align:-2px">${MX_CPATS}<rect width="${w}" height="${h}" rx="2" fill="${MX_SHAPE[k].pat || MX_SHAPE[k].fill}" stroke="var(--border)"/></svg>`;
const mxCDate = (c) => (c.kind === "monthly" ? `${MX_MON[+c.date.slice(5, 7) - 1]} ${c.date.slice(0, 4)}` : `${+c.date.slice(8, 10)} ${MX_MON[+c.date.slice(5, 7) - 1]} ${c.date.slice(0, 4)}`);
const mxCWhat = (c) => (c.kind === "monthly" ? "monthly snapshot (month averages; no official rate target before 2008)"
  : `Banxico ${c.bp > 0 ? "raised" : "cut"} ${Math.abs(c.bp)} bp to ${c.to.toFixed(2)}%`);
const MX_TEN = { 1: "1d", 28: "28d", 91: "3m", 182: "6m", 364: "1y", 1095: "3y", 1825: "5y", 3650: "10y", 7300: "20y", 10950: "30y" };

function mxCurve() {
  const C = mxs.d.curves, cs = C.curves, box = document.getElementById("mx-curve");
  if (!box || !cs?.length) return;
  if (mxs.ci == null || mxs.ci >= cs.length) mxs.ci = cs.length - 1;
  const nDec = cs.filter((c) => c.kind === "decision").length, nMon = cs.length - nDec;
  const rows = C.changes.map((z) => {
    const c = cs[z.i];
    return `<tr data-ci="${z.i}"><td><button class="mx-name" data-ci="${z.i}">${esc(mxCDate(c))}</button></td>
      <td>${mxShapeSw(z.from)} ${MX_SHAPE[z.from].lab} → ${mxShapeSw(z.to)} <strong>${MX_SHAPE[z.to].lab}</strong></td>
      <td class="${z.spread >= 0 ? "pos" : "neg"}">${z.spread > 0 ? "+" : z.spread < 0 ? "−" : ""}${Math.abs(z.spread).toFixed(2)}</td>
      <td class="muted">${esc(mxCWhat(c))}</td></tr>`;
  }).join("");
  const src = Object.entries(C.tenors).map(([k, t]) => `<span><strong>${esc(MX_TEN[t.days] || t.label)}</strong> <code>${esc(t.series)}</code></span>`).join(" · ");
  const now = cs[cs.length - 1];
  box.innerHTML = `<section class="panel mx-extra"><details class="more"${mxs.copen ? " open" : ""}>
    <summary>Extra details: yield curve at each Banxico rate decision
      <span class="muted">· now ${mxShapeSw(now.shape)} ${MX_SHAPE[now.shape].lab}, ${esc(C.tenors[now.long].label)} − overnight ${now.spread > 0 ? "+" : ""}${now.spread.toFixed(2)} pts · ${C.changes.length} shape changes since 2000</span></summary>
    <div class="panel-head"><h2>Yield curve at each Banxico rate decision</h2><span class="muted">${nDec} rate changes since 2008 · ${nMon} monthly snapshots 2000–2007 · Banxico SIE</span></div>
    <p class="muted intro">Each curve shows what the Mexican government pays to borrow for different lengths of time, from overnight to 30 years. Normally it slopes up: lending for longer pays more.
      When it flattens or inverts (short rates above long ones), markets expect rates to fall, usually because Banxico is holding rates high to fight inflation or defend the peso.
      Move the slider or click the strip to see the curve on each date; the faint dashed line is the curve on the date before.</p>
    <div class="mx-legend">${Object.keys(MX_SHAPE).map((k) => `<span>${mxShapeSw(k)} <strong>${MX_SHAPE[k].lab}</strong>: ${MX_SHAPE[k].desc}</span>`).join("")}</div>
    <div id="mx-c-strip"></div>
    <div class="mx-c-ctl">
      <button class="mx-s-btn" data-cs="-1" aria-label="Previous date">◀</button>
      <input type="range" id="mx-c-range" min="0" max="${cs.length - 1}" step="1" value="${mxs.ci}" aria-label="Date">
      <button class="mx-s-btn" data-cs="1" aria-label="Next date">▶</button>
      <span id="mx-c-label" class="mx-c-label" aria-live="polite"></span></div>
    <div id="mx-c-chart"></div>
    <div id="mx-c-info" class="mx-cards mx-c-info"></div>
    <h3 class="mx-s-title">When the curve changed shape (${C.changes.length} times)</h3>
    <div class="table-scroll mx-c-tbl"><table><thead><tr><th>Date</th><th>Shape</th><th>Long rate − overnight (pts)</th><th>What happened</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0"><strong>Sources (Banxico SIE):</strong> ${src}; overnight before 2008: bank funding rate <code>${esc(C.funding)}</code>.
      <a href="https://www.banxico.org.mx/SieInternet/" target="_blank" rel="noopener">Banxico SIE</a>.
      <strong>Method:</strong> from 2008 the overnight point is the new target rate; the other points are the first CETES / Bonos M auction on or after the decision (within 10 days), else the latest before it
      (CETES up to 14–21 days old, bonds up to 45 days; older points are left out). 2000–2007: month averages of the same series, with the funding rate as overnight.
      The shape compares the overnight rate with the 10-year bond (5- or 3-year before the 10-year existed, mid-2001).</p>
  </details></section>`;
  box.querySelector("details").addEventListener("toggle", (ev) => { mxs.copen = ev.target.open; });
  const rng = box.querySelector("#mx-c-range");
  rng.addEventListener("input", () => mxCurveShow(+rng.value));
  box.querySelector(".mx-c-ctl").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-cs]"); if (!b) return;
    mxCurveShow(Math.max(0, Math.min(cs.length - 1, mxs.ci + +b.dataset.cs)));
  });
  box.querySelector(".mx-c-tbl").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-ci]"); if (!b) return;
    mxCurveShow(+b.dataset.ci);
    document.getElementById("mx-c-strip").scrollIntoView({ behavior: "smooth", block: "center" });
  });
  mxCurveStrip();
  mxCurveShow(mxs.ci);
}

function mxCurveStrip() {
  const cs = mxs.d.curves.curves, box = document.getElementById("mx-c-strip");
  const W = 860, L = 8, R = 8, top = 16, h = 26, cw = (W - L - R) / cs.length;
  const firstDec = cs.findIndex((c) => c.kind === "decision");
  const cells = cs.map((c, i) => `<rect x="${(L + i * cw).toFixed(2)}" y="${top}" width="${Math.max(1, cw - 1).toFixed(2)}" height="${c.kind === "monthly" ? h - 6 : h}"
    ${c.kind === "monthly" ? 'transform="translate(0,3)"' : ""} fill="${MX_SHAPE[c.shape].pat || MX_SHAPE[c.shape].fill}"/>`).join("");
  let lastY = null;
  const ticks = cs.map((c, i) => {
    const y = c.date.slice(0, 4);
    if (y === lastY) return ""; lastY = y;
    if (+y % 2 && i !== firstDec) return "";
    return `<text x="${(L + i * cw).toFixed(1)}" y="${top + h + 14}" font-size="10" fill="var(--text-2)">${y}</text>`;
  }).join("");
  const div = firstDec > 0 ? `<line x1="${L + firstDec * cw - 0.5}" x2="${L + firstDec * cw - 0.5}" y1="2" y2="${top + h + 4}" stroke="var(--text)" stroke-width="1.5"/>
    <text x="${L + firstDec * cw - 4}" y="11" text-anchor="end" font-size="10" fill="var(--text-2)">◀ monthly snapshots</text>
    <text x="${L + firstDec * cw + 4}" y="11" font-size="10" fill="var(--text-2)">rate decisions ▶</text>` : "";
  box.innerHTML = `<svg class="mx-s-svg mx-c-strip" viewBox="0 0 ${W} ${top + h + 20}" role="img" aria-label="Shape of the yield curve on each date">${MX_CPATS}${cells}${div}${ticks}
    <rect class="mx-c-sel" y="${top - 3}" height="${h + 6}" width="${Math.max(4, cw + 2)}" fill="none" stroke="var(--text)" stroke-width="2" rx="2"/></svg>`;
  const svg = box.querySelector("svg");
  const at = (ev) => { const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; const p = pt.matrixTransform(svg.getScreenCTM().inverse()); return Math.max(0, Math.min(cs.length - 1, Math.floor((p.x - L) / cw))); };
  svg.addEventListener("mousemove", (ev) => {
    const c = cs[at(ev)];
    mxTip(`<strong>${esc(mxCDate(c))}</strong> ${mxShapeSw(c.shape)} ${MX_SHAPE[c.shape].lab}<br>${esc(mxCWhat(c))}<br>Long rate − overnight: ${c.spread > 0 ? "+" : ""}${c.spread.toFixed(2)} pts`, ev);
  });
  svg.addEventListener("mouseleave", mxTipHide);
  svg.addEventListener("click", (ev) => mxCurveShow(at(ev)));
  mxs.cstrip = { L, cw };
}

function mxCurveShow(i) {
  const C = mxs.d.curves, cs = C.curves, c = cs[i], prev = i > 0 ? cs[i - 1] : null;
  mxs.ci = i;
  const rng = document.getElementById("mx-c-range"); if (rng && +rng.value !== i) rng.value = i;
  const sel = document.querySelector("#mx-c-strip .mx-c-sel");
  if (sel && mxs.cstrip) sel.setAttribute("x", (mxs.cstrip.L + i * mxs.cstrip.cw - 1).toFixed(2));
  document.getElementById("mx-c-label").innerHTML = `<strong>${esc(mxCDate(c))}</strong> · ${esc(mxCWhat(c))} · ${mxShapeSw(c.shape)} <strong>${MX_SHAPE[c.shape].lab}</strong>`;
  const W = 860, H = 340, L = 50, R = 70, T = 16, B = 34;
  const lx = (d) => Math.log10(d), xa = lx(1), xb = lx(10950);
  const x = (d) => L + (W - L - R) * (lx(d) - xa) / (xb - xa);
  const ys = c.pts.map((p) => p.y).concat(prev ? prev.pts.map((p) => p.y) : []);
  const lo = Math.max(0, Math.min(...ys) - 0.5), hi = Math.max(...ys) + 0.5;
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const st = hi - lo > 8 ? 2 : hi - lo > 4 ? 1 : 0.5;
  const tk = []; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) tk.push(+v.toFixed(2));
  const grid = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)" stroke-dasharray="2 3"/>
    <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-2)">${v.toFixed(st < 1 ? 1 : 0)}%</text>`).join("")
    + Object.entries(MX_TEN).map(([d, l]) => `<line x1="${x(+d)}" x2="${x(+d)}" y1="${H - B}" y2="${H - B + 4}" stroke="var(--text-2)"/>
    <text x="${x(+d)}" y="${H - B + 17}" text-anchor="middle" font-size="11" fill="var(--text-2)">${l}</text>`).join("")
    + `<text x="${(L + W - R) / 2}" y="${H - 2}" text-anchor="middle" font-size="11" fill="var(--text-2)">maturity (log scale)</text>`;
  const path = (pts) => pts.map((p, j) => `${j ? "L" : "M"}${x(p.d).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
  const pv = prev ? `<path d="${path(prev.pts)}" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="5 4"/>
    ${prev.pts.map((p) => `<circle cx="${x(p.d)}" cy="${y(p.y)}" r="3" fill="var(--surface)" stroke="var(--muted)" stroke-width="1.5"/>`).join("")}` : "";
  const cur = `<path d="${path(c.pts)}" fill="none" stroke="var(--surface)" stroke-width="6" stroke-linejoin="round"/>
    <path d="${path(c.pts)}" fill="none" stroke="var(--text)" stroke-width="2.5" stroke-linejoin="round"/>
    ${c.pts.map((p, j) => (p.k === "on" ? `<rect x="${x(p.d) - 5}" y="${y(p.y) - 5}" width="10" height="10" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/>`
      : `<circle cx="${x(p.d)}" cy="${y(p.y)}" r="4.5" fill="var(--text)" stroke="var(--surface)" stroke-width="2"/>`)).join("")}`;
  const first = c.pts[0], lastP = c.pts[c.pts.length - 1];
  const labs = `<text x="${x(first.d) + 9}" y="${y(first.y) + (first.y > (c.pts[1]?.y ?? first.y) ? -8 : 16)}" font-size="11" font-weight="700" fill="var(--text)">${first.y.toFixed(2)}% overnight</text>
    <text x="${x(lastP.d) + 8}" y="${y(lastP.y) + 4}" font-size="11" font-weight="700" fill="var(--text)">${lastP.y.toFixed(2)}%</text>`;
  const box = document.getElementById("mx-c-chart");
  box.innerHTML = `<svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Yield curve on ${esc(mxCDate(c))}">${grid}${pv}${cur}${labs}
    <rect x="${L - 10}" y="${T}" width="${W - L - R + 20}" height="${H - T - B}" fill="transparent"/></svg>
    <div class="mx-legend"><span><svg width="30" height="12" aria-hidden="true"><line x1="1" x2="29" y1="6" y2="6" stroke="var(--text)" stroke-width="2.5"/><circle cx="15" cy="6" r="4" fill="var(--text)"/></svg> ${esc(mxCDate(c))}</span>
      ${prev ? `<span><svg width="30" height="12" aria-hidden="true"><line x1="1" x2="29" y1="6" y2="6" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="5 4"/><circle cx="15" cy="6" r="3" fill="var(--surface)" stroke="var(--muted)" stroke-width="1.5"/></svg> date before: ${esc(mxCDate(prev))}</span>` : ""}
      <span><svg width="12" height="12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" fill="var(--accent)"/></svg> overnight rate (${c.kind === "monthly" ? "bank funding rate" : "Banxico target"})</span></div>`;
  const svg = box.querySelector("svg");
  svg.addEventListener("mousemove", (ev) => {
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const q = c.pts.reduce((b, z) => (Math.abs(x(z.d) - p.x) < Math.abs(x(b.d) - p.x) ? z : b), c.pts[0]);
    const pq = prev?.pts.find((z) => z.k === q.k);
    const ten = C.tenors[q.k];
    mxTip(`<strong>${esc(ten.label)}</strong> · ${q.y.toFixed(2)}%${pq ? ` <span class="muted">(${q.y - pq.y >= 0 ? "+" : "−"}${Math.abs(q.y - pq.y).toFixed(2)} vs date before)</span>` : ""}<br>
      <span class="muted">Banxico SIE <code>${esc(q.s)}</code> · ${c.kind === "monthly" ? `average of ${esc(q.t)}` : q.k === "on" ? `target from ${esc(q.t)}` : `auction of ${esc(q.t)}`}</span>`, ev);
  });
  svg.addEventListener("mouseleave", mxTipHide);
  const by = Object.fromEntries(c.pts.map((p) => [p.k, p])), pby = prev ? Object.fromEntries(prev.pts.map((p) => [p.k, p])) : {};
  const sg = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2);
  const lk = c.long, lname = C.tenors[lk].label;
  const chg = (k) => (by[k] && pby[k] ? sg(by[k].y - pby[k].y) : "–");
  document.getElementById("mx-c-info").innerHTML = `
    <div><span class="muted">Shape</span><strong>${mxShapeSw(c.shape)} ${MX_SHAPE[c.shape].lab}</strong><span class="muted">${MX_SHAPE[c.shape].desc}</span></div>
    <div><span class="muted">${esc(lname)} − overnight</span><strong class="${c.spread >= 0 ? "pos" : "neg"}">${sg(c.spread)} pts</strong><span class="muted">${prev ? `date before: ${sg(prev.spread)}` : ""}</span></div>
    <div><span class="muted">1 year − overnight</span><strong class="${(c.short_spread ?? 0) >= 0 ? "pos" : "neg"}">${c.short_spread == null ? "–" : sg(c.short_spread) + " pts"}</strong><span class="muted">short end of the curve</span></div>
    <div><span class="muted">Change since the date before</span><strong>overnight ${chg("on")} · 1y ${chg("c364")} · 10y ${chg("m10")}</strong><span class="muted">points</span></div>`;
}

/* public-sector net debt: when it is decided, created and published (fixed text, checked against the law in Dec 2026),
   and its monthly pattern from Banxico SG193 (scripts/mexico.py debt_pattern) */
const MX_DEBT_CAL = [
  ["By Apr 1", "Pre-Criterios: Hacienda's first numbers for next year's budget", "LFPRH art. 42-I"],
  ["By Sep 8", "Paquete Económico: income law, spending budget and the deficit target (RFSP), which sets most of next year's debt growth", "Constitution art. 74-IV"],
  ["By Oct 20", "Chamber of Deputies approves the income law, including the net borrowing ceiling", "LFPRH art. 42-IV"],
  ["By Oct 31", "Senate approves the income law", "LFPRH art. 42-IV"],
  ["By Nov 15", "Chamber of Deputies approves the spending budget. In a year a new president takes office, Nov 15 is instead the deadline to send the whole package", "Constitution art. 74-IV"],
];
function mxDebt() {
  const D = mxs.d.debt, box = document.getElementById("mx-debt");
  if (!D || !box) return;
  const sg = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
  const ym = (m) => `${MX_MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  const by = D.by_month, vals = by.map((b) => b.median);
  const W = 860, L = 48, R = 12, T = 18, B = 190, H = 214;
  const hi = Math.max(0.5, ...vals) * 1.12, lo = Math.min(0, ...vals) * 1.12 - 0.1;
  const y = (v) => T + (B - T) * (hi - v) / (hi - lo), bw = (W - L - R) / 12;
  const grid = [-0.5, 0, 0.5, 1, 1.5, 2, 2.5].filter((v) => v >= lo && v <= hi).map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? "var(--border)" : "var(--text-2)"}" ${v ? 'stroke-dasharray="2 3"' : 'stroke-width="1.5"'}/>
    <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-2)">${sg(v)}%</text>`).join("");
  const bars = by.map((b, i) => {
    const x = L + i * bw + bw * 0.18, top = Math.min(y(b.median), y(0)), h = Math.abs(y(b.median) - y(0));
    return `<g><title>${MX_MON[i]}: usual change ${sg(b.median, 2)}% (median), average ${sg(b.mean, 2)}%; rose in ${b.up}% of ${b.n} years</title>
      <rect x="${x}" y="${top}" width="${bw * 0.64}" height="${Math.max(h, 1)}" rx="2" fill="${b.median >= 1.5 ? "var(--yr-1)" : b.median <= 0.4 ? "var(--yr-2)" : "var(--text-2)"}"/>
      <text x="${x + bw * 0.32}" y="${b.median >= 0 ? top - 4 : top + h + 12}" text-anchor="middle" font-size="11" fill="var(--text)">${sg(b.median)}</text>
      <text x="${x + bw * 0.32}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--text-2)">${MX_MON[i]}</text></g>`;
  }).join("");
  const top = [...by].sort((a, b) => b.median - a.median)[0], flat = by.filter((b) => b.median <= 0.4).map((b) => MX_MON[b.m - 1]);
  const P = D.peso, url = "https://www.banxico.org.mx/SieInternet/";
  const kp = document.getElementById("pd-kpis");
  if (kp) kp.innerHTML = `
    <div class="kpi"><div class="v">MXN ${(D.last.level / 1000).toFixed(1)} trn</div><div class="l">public-sector net debt, ${esc(ym(D.last.month))}</div></div>
    <div class="kpi"><div class="v">${D.last.yoy != null ? sg(D.last.yoy) + "%" : "–"}</div><div class="l">change from a year earlier</div></div>
    <div class="kpi"><div class="v">+${P.slope.toFixed(2)}%</div><div class="l">debt change when the peso weakens 1% in a month</div></div>
    <div class="kpi"><div class="v">${MX_MON[top.m - 1]} ${sg(top.median)}%</div><div class="l">month it usually rises most (median)</div></div>`;
  const big = D.big.map(([m, d, f, r]) => `<tr><td>${esc(ym(m))}</td><td class="num">${sg(d, 2)}%</td><td class="num">${sg(f, 2)}%</td>
    <td class="num">${sg(d - r, 2)}%</td><td class="num"><strong>${sg(r, 2)}%</strong></td></tr>`).join("");
  box.innerHTML = `<section class="panel">
    <div class="panel-head"><h2>Public debt: when it is decided, created and published</h2><span class="muted">Banxico SIE ${esc(D.series[1])} (public-sector net debt) · peso: ${esc(D.peso_series[1])} (FIX) · monthly, ${esc(ym(D.from))}–${esc(ym(D.to))}</span></div>
    <p class="muted intro">Latest: ${esc(ym(D.last.month))}${D.last.yoy != null ? `, ${sg(D.last.yoy)}% from a year earlier` : ""}. Debt is created by <strong>Hacienda (the government)</strong>, not the central bank:
      Banxico only runs the auctions as the government's financial agent and publishes the figures; the law does not let it lend to the government.</p>
    <div class="how-grid">
      <div><h3>1. The yearly budget calendar</h3><table class="mx-debt-cal"><tbody>${MX_DEBT_CAL.map(([d, w, s]) => `<tr><td><strong>${esc(d)}</strong></td><td>${esc(w)} <span class="muted">(${esc(s)})</span></td></tr>`).join("")}</tbody></table></div>
      <div><h3>2. How the debt is created</h3><p><strong>Every week</strong>: auctions of CETES, Bonos M, Udibonos and Bondes, usually on Tuesdays, on the quarterly calendar Hacienda publishes before each quarter.
        <strong>A few times a year</strong>: bonds sold abroad in dollars or euros, often in January. <strong>One-offs</strong>: support for Pemex, or changes in what is counted
        (in 2009 Pemex's Pidiregas project liabilities became public debt; that jump is left out here).</p></div>
      <div><h3>3. When it is published</h3><p>Hacienda's <strong>monthly</strong> public finance and debt report about 30 days after each month ends, and a fuller <strong>quarterly</strong> report
        (end of Jan, Apr, Jul and Oct). Banxico's series updates after it. <a href="https://www.finanzaspublicas.hacienda.gob.mx/" target="_blank" rel="noopener">Hacienda: public finance</a></p></div>
      <div><h3>4. The peso moves it every month</h3><p>Part of the debt is in dollars, so a weaker peso raises it with no new borrowing. When the peso weakened 1% in a month, the debt rose about
        <strong>${P.slope.toFixed(2)}%</strong> that month. The peso explains about <strong>${Math.round(100 * P.r2)}%</strong> of monthly changes (correlation ${sg(P.r, 2)}, ${D.n} months).</p></div>
    </div>
    <h3>Usual change by month</h3>
    <p class="muted intro">Median % change in each calendar month. It rises most in <strong>${MX_MON[top.m - 1]}</strong>${top.m === 12 ? " (year-end spending)" : ""}${flat.length ? ` and is about flat in <strong>${esc(flat.join(", "))}</strong>` : ""}.
      March and April are annual tax-return season (companies by March 31, individuals in April), which brings in cash. Hover a bar for the average and how often it rose.</p>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Usual monthly change of Mexico's public-sector net debt by calendar month">${grid}${bars}</svg>
    <h3>Months the peso does not explain</h3>
    <p class="muted intro">The 8 largest surprises: the debt's change minus the part expected from the peso's move that month. Look for one-off borrowing, Pemex support or accounting changes in Hacienda's report for these months.</p>
    <div class="table-scroll"><table><thead><tr><th>Month</th><th>Debt change</th><th>Peso (+ = weaker)</th><th>Expected from peso and usual pace</th><th>Unexplained</th></tr></thead><tbody>${big}</tbody></table></div>
    <p class="muted">Sources: <a href="${url}" target="_blank" rel="noopener">Banxico SIE</a> ${esc(D.series[1])}, ${esc(D.peso_series[1])}. Calendar: Constitution art. 74-IV; Federal Budget and Fiscal Responsibility Law (LFPRH) art. 42. Not investment advice.</p>
  </section>${mxDebtCal()}`;
}

/* the debt dates of the Mexico calendar (mxdates.js), in full: deadlines and reports listed, weekly auctions summed up */
function mxDebtCal() {
  if (typeof mxdRows !== "function") return "";
  const today = mxdToday(), all = mxdRows().filter((e) => e.tabs.includes("pubdebt") && e.d >= today);
  const auc = all.filter((e) => e.cat === "auction"), rest = all.filter((e) => e.cat !== "auction");
  const byMonth = {};
  for (const e of rest) (byMonth[e.d.slice(0, 7)] ||= []).push(e);
  return `<section class="panel">
    <div class="panel-head"><h2>Debt calendar</h2><span class="muted">${rest.length} dates to ${esc(MXD_UNTIL)} · also in the Mexico calendar tab</span></div>
    <p class="muted intro">Budget deadlines, Hacienda's debt reports, Banxico and the data that shape the debt.
      Plus <strong>${auc.length} weekly bond auctions</strong>${auc.length ? `, the next on <strong>${esc(mxdFmt(auc[0].d))}</strong>` : ""} (results published by Banxico, usually on Tuesdays).</p>
    <div class="mxd-months">${Object.entries(byMonth).map(([m, evs]) => `<div><h3>${esc(MON3[+m.slice(5, 7) - 1])} ${esc(m.slice(0, 4))}</h3>
      <ul class="mxd-list">${evs.map((e) => mxdItem(e)).join("")}</ul></div>`).join("")}</div>
    <p><button class="mxd-link" type="button" data-mxd-go="pubdebt">Open the Mexico calendar →</button></p>
  </section>`;
}
