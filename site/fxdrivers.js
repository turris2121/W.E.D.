"use strict";
/* Exchange rates tab: "What moves this currency". For each currency, the share of its quarterly moves against
   the US dollar that each indicator explains (Shapley/LMG split of R²), each indicator on its own, rolling
   5-year correlations, and the most common driver across currencies. Loads on demand when the tab opens.
   Data: data/fxdrivers.json (scripts/fxdrivers.py). Uses esc() and na from app.js and the shared #tip tooltip. */

const fd = { d: null, sel: "MEX", loading: null };

const fdLab = (c, id) => ((c.iso3 === "USA" && fd.d.drivers_us[id]) || fd.d.drivers[id] || { label: id }).label;
const fdCls = (r) => (r == null ? "r-n" : r >= 0.5 ? "r-p3" : r >= 0.3 ? "r-p2" : r >= 0.15 ? "r-p1" : r > -0.15 ? "r-z" : r > -0.3 ? "r-m1" : r > -0.5 ? "r-m2" : "r-m3");
const fdR = (r) => (r == null ? na : (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(2));
const fdSig = (p) => (p < 0.01 ? "strong" : p < 0.05 ? "yes" : p < 0.1 ? "weak" : "no");
const fdCur = (c) => (c.iso3 === "USA" ? "the US dollar" : `${c.name}'s currency`);

function fdTip(html, ev) {
  const t = document.getElementById("tip");
  if (!t) return;
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const fdTipHide = () => { const t = document.getElementById("tip"); if (t) t.hidden = true; };

/* how a rise in the driver relates to the currency, in words */
function fdDir(c, id, r) {
  if (r == null || Math.abs(r) < 0.1) return "little link";
  const up = r > 0 ? "stronger" : "weaker";
  return `currency ${up} when it rises`;
}

async function fdLoad() {
  if (fd.d || fd.loading) return fd.loading;
  fd.loading = fetch("data/fxdrivers.json", { cache: "no-cache" }).then((r) => r.json()).then((d) => {
    fd.d = d;
    const sel = document.getElementById("fd-country");
    sel.innerHTML = d.countries.slice().sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => `<option value="${esc(c.iso3)}">${esc(c.name)}${c.iso3 === "USA" ? " (US dollar, trade-weighted)" : ""}</option>`).join("");
    if (!d.countries.some((c) => c.iso3 === fd.sel)) fd.sel = d.countries[0].iso3;
    sel.value = fd.sel;
    sel.addEventListener("change", () => { fd.sel = sel.value; fdRender(); });
    const pane = document.getElementById("pane-currencies");
    // follow the currency picked in the table above (euro -> Germany, the largest member)
    pane.addEventListener("click", (ev) => {
      const row = ev.target.closest("[data-fx]");
      if (!row || typeof fxs === "undefined" || !fxs.d) return;
      const cur = fxs.d.currencies.find((x) => x.code === row.dataset.fx);
      const iso = cur && (cur.iso3 === "EA" ? "DEU" : cur.iso3);
      if (iso && fd.d.countries.some((c) => c.iso3 === iso)) { fd.sel = iso; sel.value = iso; fdRender(); }
    });
    const hover = (id, fn) => {
      const el = document.getElementById(id);
      el.addEventListener("mousemove", (ev) => { const t = ev.target.closest("[data-tip]"); if (t) fdTip(fn(t), ev); else fdTipHide(); });
      el.addEventListener("mouseleave", fdTipHide);
    };
    hover("fd-heat", (t) => t.dataset.tip);
    hover("fd-shares", (t) => t.dataset.tip);
    hover("fd-summary", (t) => t.dataset.tip);
    fdRender();
  }).catch(() => {
    document.getElementById("fd-head").innerHTML = '<div class="empty">Currency-driver analysis not available yet.</div>';
  });
  return fd.loading;
}

function fdRender() {
  const c = fd.d.countries.find((x) => x.iso3 === fd.sel);
  if (!c) return;
  const j = c.joint, lab = (id) => fdLab(c, id), byId = Object.fromEntries(c.alone.map((a) => [a.id, a]));
  const top = j ? j.shares[0] : null, topAlone = c.alone[0];

  // headline
  const head = j
    ? `<p class="fd-head">For ${esc(fdCur(c))}, <strong>${esc(lab(top.id))}</strong> accounts for the largest share of its moves against the dollar:
        <strong>${top.share.toFixed(0)}%</strong> of the quarter-to-quarter swings (${esc(fdDir(c, top.id, byId[top.id]?.r))}).
        All ${j.shares.length} indicators together explain <strong>${j.r2.toFixed(0)}%</strong>${j.adj_r2 != null ? ` (${j.adj_r2.toFixed(0)}% after allowing for the number of indicators)` : ""};
        the remaining ${(100 - j.r2).toFixed(0)}% comes from things not measured here: news, flows, politics, risk mood.</p>`
    : `<p class="fd-head">Not enough overlapping data for the joint analysis; on its own, <strong>${esc(lab(topAlone.id))}</strong> lines up with ${topAlone.r2.toFixed(0)}% of the moves.</p>`;
  const flags = c.flags.map((f) => `<div class="fd-flag">${esc(f)}</div>`).join("");
  const period = j ? `${j.from} to ${j.to}, ${j.n} quarters` : `${c.first} to ${c.last}`;
  document.getElementById("fd-head").innerHTML = head + flags +
    `<p class="muted fd-note">Currency: ${esc(c.target)}, quarterly change, ${esc(period)}. Typical quarterly move: ±${c.vol_q.toFixed(1)}%.</p>`;

  // shares (Shapley)
  const sh = j ? j.shares : [];
  const max = Math.max(1, ...sh.map((s) => s.share));
  document.getElementById("fd-shares").innerHTML = sh.map((s, i) => {
    const a = byId[s.id];
    const tip = `<strong>${esc(lab(s.id))}</strong><br>${s.share.toFixed(1)}% of the currency's quarterly moves<br>On its own: r ${fdR(a?.r)}, ${a ? a.r2.toFixed(0) : "–"}% of moves<br>${esc(fdDir(c, s.id, a?.r))}`;
    return `<div class="bar-row${i === 0 ? " lead" : ""}" data-tip="${esc(tip)}"><span class="bl">${esc(lab(s.id))}</span>
      <span class="bt"><span class="bf fd-bar" style="width:${(100 * s.share) / max}%"></span></span>
      <span class="bp">${s.share.toFixed(0)}%</span><span class="bv">${a && Math.abs(a.r) >= 0.1 ? (a.r > 0 ? "↑ stronger" : "↓ weaker") : ""}</span></div>`;
  }).join("") || '<div class="muted">—</div>';
  document.getElementById("fd-shares-note").innerHTML = j
    ? `Bars add up to ${j.r2.toFixed(0)}%, the part of the moves the indicators explain together. "↑ stronger": the currency tends to gain when the indicator rises.`
    : "";

  // each alone
  document.getElementById("fd-alone").innerHTML = `<table class="fd-alone"><thead><tr><th>Indicator</th><th title="Correlation with the currency's quarterly change">Correlation</th>
    <th title="Share of the currency's moves it lines up with on its own (R²)">% of moves</th><th title="Statistically significant?">Significant</th>
    <th title="Correlation with the indicator's change one quarter earlier: does it move first?">Moves first?</th><th>Since</th></tr></thead><tbody>${
    c.alone.map((a) => `<tr><td>${esc(lab(a.id))}</td><td class="${a.r > 0 ? "pos" : "neg"}">${fdR(a.r)}</td><td>${a.r2.toFixed(0)}%</td>
      <td>${fdSig(a.p)}</td><td>${a.r_lead != null && Math.abs(a.r_lead) >= 0.2 ? fdR(a.r_lead) : `<span class="muted">${fdR(a.r_lead)}</span>`}</td><td class="muted">${esc(a.from.slice(0, 4))}</td></tr>`).join("")
  }</tbody></table>`;

  // rolling windows heatmap: rows = drivers by full-sample share, columns = window end years
  const ws = c.windows;
  const order = (sh.length ? sh.map((s) => s.id) : []).concat(c.alone.map((a) => a.id).filter((id) => !sh.some((s) => s.id === id)));
  const rows = order.filter((id) => ws.some((w) => w.r[id] != null));
  const headRow = `<tr><th class="corner"><span>5 years ending</span></th>${ws.map((w) => `<th>${String(w.end).slice(2)}</th>`).join("")}</tr>`;
  const body = rows.map((id) => `<tr><th>${esc(lab(id))}</th>${ws.map((w) => {
    const r = w.r[id];
    if (r == null) return '<td class="rc r-n"></td>';
    const tip = `<strong>${esc(lab(id))}</strong>, ${w.start}–${w.end}<br>Correlation ${fdR(r)} · ${(100 * r * r).toFixed(0)}% of moves<br>${esc(fdDir(c, id, r))}${w.top === id ? "<br><strong>Strongest link in this period</strong>" : ""}`;
    return `<td class="rc ${fdCls(r)}${w.top === id ? " top" : ""}" data-tip="${esc(tip)}">${Math.abs(r) >= 0.3 ? Math.round(Math.abs(r) * 100) / 100 : ""}</td>`;
  }).join("")}</tr>`).join("");
  document.getElementById("fd-heat").innerHTML = ws.length ? `<table class="heat rca fd-heat"><thead>${headRow}</thead><tbody>${body}</tbody></table>` : '<div class="muted">Not enough history.</div>';

  // eras: consecutive windows with the same top driver
  const eras = [];
  for (const w of ws) {
    const last = eras[eras.length - 1];
    if (last && last.id === w.top) { last.to = w.end; last.r.push(w.r[w.top]); } else eras.push({ id: w.top, from: w.end, to: w.end, r: [w.r[w.top]] });
  }
  document.getElementById("fd-eras").innerHTML = eras.length
    ? `<strong>Who led, period by period</strong> (5-year windows ending in): ${eras.map((e) => `${e.from === e.to ? e.from : `${e.from}–${String(e.to).slice(2)}`} <strong>${esc(lab(e.id))}</strong>`).join(" · ")}`
    : "";

  // across currencies
  const S = fd.d.summary.filter((s) => s.top_in.length || s.avg_share >= 1);
  const tot = fd.d.countries.filter((x) => x.joint).length, smax = Math.max(1, ...S.map((s) => s.top_in.length));
  const names = Object.fromEntries(fd.d.countries.map((x) => [x.iso3, x.name]));
  document.getElementById("fd-summary").innerHTML = S.map((s) => {
    const tip = `<strong>${esc(fd.d.drivers[s.id].label)}</strong><br>Biggest driver for ${s.top_in.length} of ${tot} currencies${s.top_in.length ? ": " + s.top_in.map((i) => esc(names[i] || i)).join(", ") : ""}<br>Average share of moves: ${s.avg_share ?? "–"}%`;
    return `<div class="bar-row${s.top_in.includes(c.iso3) ? " lead" : ""}" data-tip="${esc(tip)}"><span class="bl">${esc(fd.d.drivers[s.id].label)}</span>
      <span class="bt"><span class="bf fd-bar" style="width:${(100 * s.top_in.length) / smax}%"></span></span>
      <span class="bp">${s.top_in.length}</span><span class="bv">avg ${s.avg_share ?? "–"}%</span></div>`;
  }).join("") + `<p class="muted fd-note">Number of currencies (of ${tot}) for which each indicator has the biggest share of moves; "avg" is its average share across all of them.
    Oil and stock markets lead in most places partly because both track the global dollar and risk mood: when the dollar weakens and investors take risk, oil and stocks rise and most currencies gain together.</p>`;
}

(function fdInit() {
  const go = () => { if (typeof tabState !== "undefined" && tabState.active === "currencies") fdLoad(); };
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "currencies") fdLoad(); });
  if (document.readyState === "complete") go(); else addEventListener("load", go);
})();
