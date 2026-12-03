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
  const go = () => { if (typeof tabState !== "undefined" && tabState.active === "mexico") mxLoad(); };
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "mexico") mxLoad(); });
  if (document.readyState === "complete") go(); else addEventListener("load", go);
})();
