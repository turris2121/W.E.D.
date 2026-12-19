"use strict";
/* Mexico > #4 Monetary base: Banxico's monetary base (SF29652) against the peso.
   Yearly ranking from data/mexico.json (same as "What moves the peso"); monthly rows from its "base_monthly" block
   (scripts/mexico.py base_monthly()). Uses esc() from app.js and mxs/mxLoad/mxSgn from mexico.js. */

function mbCorr(xs, ys) {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

// Simple line chart: series = [{vals, col, lab, unit}], one x label per year start.
function mbLines(months, series, { zero = true, aria = "" } = {}) {
  const W = 900, H = 280, L = 48, R = 12, T = 12, B = 28;
  const all = series.flatMap((s) => s.vals.filter((v) => v != null));
  if (!all.length) return '<div class="empty">No data.</div>';
  let lo = Math.min(...all), hi = Math.max(...all);
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
  const x = (i) => L + (W - L - R) * i / Math.max(1, months.length - 1);
  const y = (v) => T + (H - T - B) * (hi - v) / (hi - lo);
  const stepv = Math.pow(10, Math.floor(Math.log10((hi - lo) / 4))), nice = [1, 2, 5, 10].map((k) => k * stepv).find((k) => (hi - lo) / k <= 6);
  let grid = "";
  for (let g = Math.ceil(lo / nice) * nice; g <= hi; g += nice) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" stroke="var(--border)"${Math.abs(g) < 1e-9 ? ' stroke-width="1.5"' : ' stroke-dasharray="3 3"'}/>
      <text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${+g.toFixed(6)}</text>`;
  }
  const every = Math.max(1, Math.ceil(months.length / 12 / 14));
  months.forEach((m, i) => {
    const yr = +m.slice(0, 4);
    if (m.endsWith("-01") && yr % every === 0) grid += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${yr}</text>`;
  });
  const paths = series.map((s) => {
    let d = "", pen = false;
    s.vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1); pen = true; });
    return `<path d="${d}" fill="none" stroke="${s.col}" stroke-width="2"/>`;
  }).join("");
  const legend = series.map((s) => `<span><svg width="20" height="10" aria-hidden="true"><line x1="1" x2="19" y1="5" y2="5" stroke="${s.col}" stroke-width="3"/></svg> ${esc(s.lab)}</span>`).join("");
  return `<div class="muted" style="display:flex;flex-wrap:wrap;gap:18px;font-size:13px;margin-bottom:6px">${legend}</div>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}${paths}</svg>`;
}

function mbRender() {
  const d = mxs.d;
  if (!d) return;
  const s = d.single.find((x) => x.id === "base");
  const rank = d.single.findIndex((x) => x.id === "base") + 1;
  const B = d.base_monthly;
  const rows = B ? B.rows.map((r) => Object.fromEntries(B.cols.map((c, i) => [c, r[i]]))) : [];
  const last = rows[rows.length - 1];
  const fmtG = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(1) + "%");

  document.getElementById("mb-kpis").innerHTML = (s ? `
    <div class="kpi"><div class="v">#${rank} of ${d.single.length}</div><div class="l">place among the variables that move the peso</div></div>
    <div class="kpi"><div class="v">${Math.round(s.r2)}%</div><div class="l">of the peso's yearly moves the base alone explains (${s.from}–${s.to})</div></div>
    <div class="kpi"><div class="v"><span class="${s.r >= 0 ? "pos" : "neg"}">${mxSgn(s.r)}</span></div><div class="l">yearly correlation with the peso: faster base growth, weaker peso</div></div>` : "")
    + (last ? `
    <div class="kpi"><div class="v">${(last.base_mxn_bn / 1000).toFixed(2)} tn</div><div class="l">pesos in the base, ${esc(last.month)} (${fmtG(last.g12_mxn)} in 12 months)</div></div>
    <div class="kpi"><div class="v">US$${Math.round(last.base_usd_bn)} bn</div><div class="l">the same base in dollars at ${last.per_usd.toFixed(2)} pesos per US$</div></div>
    <div class="kpi"><div class="v">${last.target == null ? "–" : last.target.toFixed(2) + "%"}</div><div class="l">Banxico's target rate, ${esc(last.month)} average</div></div>` : "");

  const box = document.getElementById("mb-chart"), box2 = document.getElementById("mb-usd");
  if (!rows.length) {
    const msg = '<div class="empty">The monthly figures appear after the next daily data update.</div>';
    box.innerHTML = msg; box2.innerHTML = msg;
    document.getElementById("mb-asof").textContent = "";
    return;
  }
  const r12 = rows.filter((r) => r.g12_mxn != null);
  const months = r12.map((r) => r.month);
  const both = r12.filter((r) => r.peso_12m != null);
  const c = mbCorr(both.map((r) => r.g12_mxn), both.map((r) => r.peso_12m));
  box.innerHTML = mbLines(months, [
    { vals: r12.map((r) => r.g12_mxn), col: "var(--k-leg)", lab: "Monetary base, growth in 12 months (pesos)" },
    { vals: r12.map((r) => r.peso_12m), col: "var(--k-pres)", lab: "Peso, change in 12 months (+ = stronger)" },
  ], { aria: "12-month growth of the monetary base and 12-month change of the peso, monthly" })
    + `<p class="muted">Monthly correlation of the two lines: <strong>${mxSgn(c)}</strong> over ${both.length} months
       (${esc(both[0].month)} to ${esc(both[both.length - 1].month)}). Neighbouring months share 11 of their 12 months, so this overstates how sure the link is.</p>`;
  box2.innerHTML = mbLines(rows.map((r) => r.month), [
    { vals: rows.map((r) => r.base_usd_bn), col: "var(--k-ref)", lab: "Monetary base in US$ billion (pesos ÷ FIX monthly average)" },
  ], { zero: true, aria: "Monetary base in US dollars, monthly" });
  document.getElementById("mb-asof").textContent = `Banxico ${B.series[1]} · monthly ${rows[0].month} to ${last.month}`;
  mbReal(rows);
}

/* The base against the real interest rate (TIIE 28 days minus headline inflation): over time, scatter, and lags. */
function mbReal(rows) {
  const a = document.getElementById("mb-real"), b = document.getElementById("mb-scatter"), c = document.getElementById("mb-lag");
  if (!a || !b || !c) return;
  const ok = rows.filter((r) => r.g12_mxn != null && r.real_rate != null);
  if (!ok.length) { a.innerHTML = b.innerHTML = c.innerHTML = '<div class="empty">The real-rate figures appear after the next daily data update.</div>'; return; }
  const lastR = ok[ok.length - 1];
  a.innerHTML = mbLines(ok.map((r) => r.month), [
    { vals: ok.map((r) => r.g12_mxn), col: "var(--k-leg)", lab: "Monetary base, growth in 12 months (%)" },
    { vals: ok.map((r) => r.real_rate), col: "var(--k-pres)", lab: "Real interest rate: TIIE 28 days − inflation (%)" },
  ], { aria: "12-month growth of the monetary base and the real interest rate, monthly" })
    + `<p class="muted">Latest, ${esc(lastR.month)}: real rate <strong>${lastR.real_rate.toFixed(2)}%</strong> (TIIE ${lastR.tiie.toFixed(2)}% − inflation ${lastR.infl.toFixed(2)}%),
       base growth <strong>${lastR.g12_mxn.toFixed(1)}%</strong>.</p>`;

  // Scatter: real rate (x) against base growth (y), coloured by period.
  const P = [{ lab: "2001–2008", to: "2008-12", col: "var(--k-other)" }, { lab: "2009–2019", to: "2019-12", col: "var(--k-pres)" }, { lab: "2020 on", to: "9999", col: "var(--k-leg)" }];
  const per = (m) => P.find((p) => m <= p.to);
  const W = 900, H = 340, L = 48, R = 12, T = 12, B = 36;
  const xs = ok.map((r) => r.real_rate), ys = ok.map((r) => r.g12_mxn);
  const xlo = Math.floor(Math.min(...xs)) - 0.5, xhi = Math.ceil(Math.max(...xs)) + 0.5, ylo = Math.floor(Math.min(0, ...ys)) - 1, yhi = Math.ceil(Math.max(...ys)) + 1;
  const X = (v) => L + (W - L - R) * (v - xlo) / (xhi - xlo), Y = (v) => T + (H - T - B) * (yhi - v) / (yhi - ylo);
  let g = "";
  for (let v = Math.ceil(xlo); v <= xhi; v += xhi - xlo > 12 ? 2 : 1) g += `<line x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${H - B}" stroke="var(--border)"${v === 0 ? ' stroke-width="1.5"' : ' stroke-dasharray="3 3"'}/><text x="${X(v)}" y="${H - B + 16}" text-anchor="middle" font-size="11" fill="var(--muted)">${v}%</text>`;
  for (let v = Math.ceil(ylo / 5) * 5; v <= yhi; v += 5) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--border)"${v === 0 ? ' stroke-width="1.5"' : ' stroke-dasharray="3 3"'}/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${v}%</text>`;
  g += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" font-size="12" fill="var(--text-2)">Real interest rate (TIIE − inflation)</text>
        <text x="14" y="${(T + H - B) / 2}" text-anchor="middle" font-size="12" fill="var(--text-2)" transform="rotate(-90 14 ${(T + H - B) / 2})">Base growth in 12 months</text>`;
  const dots = ok.map((r) => `<circle cx="${X(r.real_rate).toFixed(1)}" cy="${Y(r.g12_mxn).toFixed(1)}" r="3.2" fill="${per(r.month).col}" fill-opacity="0.7"><title>${r.month}: real rate ${r.real_rate.toFixed(2)}%, base ${r.g12_mxn > 0 ? "+" : ""}${r.g12_mxn.toFixed(1)}%</title></circle>`).join("");
  const corrs = P.map((p, i) => { const s = ok.filter((r) => per(r.month) === p); return { ...p, n: s.length, r: mbCorr(s.map((r) => r.real_rate), s.map((r) => r.g12_mxn)) }; });
  const all = mbCorr(xs, ys);
  b.innerHTML = `<div class="muted" style="display:flex;flex-wrap:wrap;gap:18px;font-size:13px;margin-bottom:6px">${corrs.map((p) =>
      `<span><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill="${p.col}"/></svg> ${p.lab}: correlation ${mxSgn(p.r)} (${p.n} months)</span>`).join("")}
      <span>All months: <strong>${mxSgn(all)}</strong> (${ok.length})</span></div>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Scatter of the real interest rate against monetary base growth, one dot per month">${g}${dots}</svg>`;

  // Lags: correlation of base growth this month with the real rate k months earlier.
  const byM = Object.fromEntries(rows.map((r) => [r.month, r]));
  const back = (m, k) => { let y = +m.slice(0, 4), mo = +m.slice(5, 7) - k; while (mo < 1) { mo += 12; y--; } return `${y}-${String(mo).padStart(2, "0")}`; };
  const lags = Array.from({ length: 13 }, (_, k) => {
    const pr = rows.filter((r) => r.g12_mxn != null && byM[back(r.month, k)]?.real_rate != null);
    return { k, n: pr.length, r: mbCorr(pr.map((r) => byM[back(r.month, k)].real_rate), pr.map((r) => r.g12_mxn)) };
  });
  const best = lags.reduce((a2, x) => (x.r != null && (a2 == null || Math.abs(x.r) > Math.abs(a2.r)) ? x : a2), null);
  const cw = 900, ch = 220, cl = 48, cb = 30, ct = 12, bw = (cw - cl - 12) / 13;
  const cy = (v) => ct + (ch - ct - cb) * (1 - v) / 2;
  let lg = "";
  for (const v of [-1, -0.5, 0, 0.5, 1]) lg += `<line x1="${cl}" x2="${cw - 12}" y1="${cy(v)}" y2="${cy(v)}" stroke="var(--border)"${v === 0 ? ' stroke-width="1.5"' : ' stroke-dasharray="3 3"'}/><text x="${cl - 6}" y="${cy(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${mxSgn(v, 1)}</text>`;
  lg += lags.map((x) => x.r == null ? "" : `<rect x="${cl + x.k * bw + bw * 0.15}" y="${Math.min(cy(0), cy(x.r))}" width="${bw * 0.7}" height="${Math.abs(cy(x.r) - cy(0))}" fill="${x.r >= 0 ? "var(--dv-p2)" : "var(--dv-m2)"}"${best && x.k === best.k ? ' stroke="var(--text)" stroke-width="1.5"' : ""}><title>Real rate ${x.k} months earlier: ${mxSgn(x.r)} (${x.n} months)</title></rect>
      <text x="${cl + x.k * bw + bw / 2}" y="${ch - 10}" text-anchor="middle" font-size="11" fill="var(--muted)">${x.k}</text>`).join("");
  c.innerHTML = `<svg class="mx-s-svg" viewBox="0 0 ${cw} ${ch}" role="img" aria-label="Correlation of base growth with the real rate 0 to 12 months earlier">${lg}</svg>
    <p class="muted">Months the real rate comes before the base (0 = same month). ${best ? `The strongest link is with the rate <strong>${best.k ? best.k + " month" + (best.k === 1 ? "" : "s") + " earlier" : "in the same month"}</strong> (${mxSgn(best.r)}).` : ""}
    Neighbouring months overlap, so these correlations look surer than they are.</p>`;
}

(() => {
  const go = () => { if (typeof mxLoad === "function") mxLoad().then(mbRender); };
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "base") go(); });
})();
