"use strict";
/* Mexico > #3 Imports: Mexico's imports (INEGI 33226, US$) against the peso, from yearly changes.
   Reads the same data/mexico.json as the "What moves the peso" tab (mxLoad() in mexico.js), so nothing new is fetched.
   Uses esc() from app.js and mxs/mxLoad/mxSgn from mexico.js. */

function imRender() {
  const d = mxs.d;
  if (!d) return;
  const s = d.single.find((x) => x.id === "imports");
  const rank = d.single.findIndex((x) => x.id === "imports") + 1;
  const ii = d.ids.indexOf("imports"), ie = d.ids.indexOf("exports");
  const rx = ii >= 0 && ie >= 0 && d.matrix[ii][ie] ? d.matrix[ii][ie][0] : null;
  const im = d.changes.imports || [], pe = Object.fromEntries(d.changes.peso || []);
  const last = im[im.length - 1];
  const v = d.vars.imports;

  document.getElementById("im-kpis").innerHTML = s ? `
    <div class="kpi"><div class="v">#${rank} of ${d.single.length}</div><div class="l">place among the variables that move the peso</div></div>
    <div class="kpi"><div class="v">${Math.round(s.r2)}%</div><div class="l">of the peso's yearly moves that imports alone explain (${s.from}–${s.to})</div></div>
    <div class="kpi"><div class="v"><span class="${s.r >= 0 ? "pos" : "neg"}">${mxSgn(s.r)}</span></div><div class="l">correlation with the peso · same direction in ${s.hit}% of years</div></div>
    <div class="kpi"><div class="v">${rx == null ? "–" : mxSgn(rx)}</div><div class="l">correlation with exports (#1): nearly the same signal</div></div>
    <div class="kpi"><div class="v">${last ? (last[1] > 0 ? "+" : "") + last[1].toFixed(1) + "%" : "–"}</div><div class="l">change in imports in ${last ? last[0] : "–"} (US$)</div></div>` : '<div class="panel empty">Imports data not available yet.</div>';

  // Paired bars per year: imports change and peso change (+ = stronger peso).
  const rows = im.filter(([y]) => pe[y] != null).map(([y, x]) => [y, x, pe[y]]);
  const W = 900, H = 300, L = 40, R = 10, T = 14, B = 30;
  const mx = Math.max(10, ...rows.flatMap(([, a, b]) => [Math.abs(a), Math.abs(b)]));
  const top = Math.ceil(mx / 10) * 10;
  const y = (val) => T + (H - T - B) * (top - val) / (2 * top);
  const step = rows.length ? (W - L - R) / rows.length : 1, bw = Math.max(2, step * 0.36);
  let grid = "";
  for (let g = -top; g <= top; g += top / 2) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" stroke="var(--border)"${g === 0 ? ' stroke-width="1.5"' : ' stroke-dasharray="3 3"'}/>
      <text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${g > 0 ? "+" : ""}${g}%</text>`;
  }
  const bars = rows.map(([yr, a, b], i) => {
    const x0 = L + i * step + step * 0.12;
    const bar = (val, x, col, lab) => `<rect x="${x}" y="${Math.min(y(0), y(val))}" width="${bw}" height="${Math.abs(y(val) - y(0))}" fill="${col}"><title>${yr} · ${lab}: ${val > 0 ? "+" : ""}${val.toFixed(1)}%</title></rect>`;
    return bar(a, x0, "var(--k-leg)", "imports") + bar(b, x0 + bw, "var(--k-pres)", "peso (+ = stronger)")
      + (i % 2 === 0 ? `<text x="${x0 + bw}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--muted)">${yr}</text>` : "");
  }).join("");
  document.getElementById("im-chart").innerHTML = rows.length ? `
    <div class="muted" style="display:flex;gap:18px;font-size:13px;margin-bottom:6px">
      <span><svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" fill="var(--k-leg)"/></svg> Imports, change in the year (US$)</span>
      <span><svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" fill="var(--k-pres)"/></svg> Peso, change in the year (+ = stronger)</span></div>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Yearly change of Mexico's imports and of the peso">${grid}${bars}</svg>` : '<div class="empty">No yearly data.</div>';

  document.getElementById("im-asof").textContent = v ? `INEGI series ${v.series} · monthly data ${v.first} to ${v.last}` : "";
}

(() => {
  const go = () => { if (typeof mxLoad === "function") mxLoad().then(imRender); };
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "imports") go(); });
})();
